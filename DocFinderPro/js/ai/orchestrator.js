/* AI Orchestrator: request queue (protects the single Master-PC GPU), timeout,
 * health monitoring and graceful degradation. When AI is disabled or offline
 * every AI call fails fast with a clear message and Core Search is unaffected. */
(function () {
  'use strict';
  const state = { status: 'disabled', message: 'AI module disabled', models: [], lastCheck: null, active: 0, queue: [], served: 0, failed: 0, avgMs: 0 };
  let timer = null;

  const cfg = () => DF.settings.get().ai;
  /** Settings handed to an adapter: adds the provider label used in error messages. */
  const runCfg = (c) => { const p = DF.aiRuntime.provider(c.runtime); return Object.assign({}, c, { _label: p ? p.label.replace(/ \(.*\)$/, '') : c.runtime }); };

  async function healthCheck() {
    const c = cfg();
    const prev = state.status;
    if (!c.enabled) { Object.assign(state, { status: 'disabled', message: 'AI module disabled (Admin → AI Assistant)', models: [] }); emit(); return state; }
    const rt = DF.aiRuntime.get(c.runtime);
    const label = runCfg(c)._label;
    if (!rt) { Object.assign(state, { status: 'offline', message: 'Unknown AI provider ' + c.runtime }); emit(); return state; }
    if (DF.aiRuntime.isCloud(c.runtime) && !c.apiKey) { Object.assign(state, { status: 'offline', models: [], message: `${label}: API key not set (Admin → AI Assistant)` }); state.lastCheck = DF.util.nowUtc(); emit(); return state; }
    const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 8000);
    try {
      const h = await rt.health(runCfg(c), ctl.signal);
      const m0 = String(c.chatModel || '');
      const hasModel = !!m0 && h.models.some(m => m === m0 || m.startsWith(m0 + ':') || m0.startsWith(m));
      Object.assign(state, { status: hasModel ? 'online' : 'degraded', models: h.models, message: hasModel ? `${label} · ${m0}` : `Model "${m0}" not found for this ${DF.aiRuntime.isCloud(c.runtime) ? 'API key' : 'runtime'}` });
    } catch (e) {
      Object.assign(state, { status: 'offline', models: [], message: e.httpStatus ? e.message : `${label} unreachable at ${c.baseUrl} (${e.name === 'AbortError' ? 'timeout' : e.message})` });
    } finally { clearTimeout(to); state.lastCheck = DF.util.nowUtc(); }
    if (prev === 'online' && state.status === 'offline') {
      DF.notify.create({ type: 'ai_service_offline', title: 'AI service offline', message: state.message }).catch(() => {});
    }
    emit(); return state;
  }
  function emit() { DF.events.emit('ai:status', Object.assign({}, state, { queue: state.queue.length })); }

  function schedule() {
    clearInterval(timer);
    const c = cfg();
    if (c.enabled) timer = setInterval(healthCheck, Math.max(15, c.healthCheckSeconds) * 1000);
    healthCheck();
  }

  async function pump() {
    const c = cfg();
    while (state.active < c.maxConcurrent && state.queue.length) {
      const job = state.queue.shift(); state.active++; emit();
      const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), c.timeoutSeconds * 1000);
      const t0 = performance.now();
      DF.aiRuntime.get(c.runtime).chat(runCfg(c), job.messages, ctl.signal, job.opts)
        .then(r => { state.served++; const ms = performance.now() - t0; state.avgMs = state.avgMs ? state.avgMs * 0.8 + ms * 0.2 : ms; job.resolve(r); })
        .catch(e => { state.failed++; job.reject(Object.assign(e.name === 'AbortError' ? new Error(`AI request timed out after ${c.timeoutSeconds}s`) : e, { status: 504 })); if (e.name !== 'AbortError') healthCheck(); })
        .finally(() => { clearTimeout(to); state.active--; emit(); pump(); });
    }
  }

  DF.ai = {
    state: () => Object.assign({}, state, { queue: state.queue.length }),
    healthCheck, schedule,
    available: () => state.status === 'online' || state.status === 'degraded',
    /** Queue a chat completion. Rejects immediately when AI is unavailable or the queue is full. */
    chat(messages, opts = {}) {
      const c = cfg();
      if (!c.enabled) return Promise.reject(Object.assign(new Error('AI module is disabled. Core search remains available.'), { status: 503 }));
      if (state.status === 'offline') return Promise.reject(Object.assign(new Error('AI service is offline. Core search remains available.'), { status: 503 }));
      if (state.queue.length >= c.maxQueue) return Promise.reject(Object.assign(new Error('AI queue is full, please try again shortly'), { status: 429 }));
      return new Promise((resolve, reject) => { state.queue.push({ messages, opts, resolve, reject }); emit(); pump(); });
    }
  };
  /** Cloud data policy. With a cloud provider, documents in blocked categories or sources never reach the
   *  provider: not their text, not their names. Locked categories (DF.AI_CLOUD_LOCKED) always apply. */
  const norm = (x) => String(x || '').toLowerCase().replace(/[_\s-]+/g, ' ').trim();
  /** Folder rules of blocked categories, from the saved AND the default category list, so a file inside
   *  e.g. "B_FUNDAMENTAL DESIGN SHEET" stays blocked even if the category was renamed, edited or deleted. */
  function blockedFolders() {
    const ids = DF.aiPolicy.blockedCategories();
    const lists = [(DF.settings.get().classification || {}).categories || [], DF.DEFAULT_CONFIG.classification.categories];
    const out = new Set();
    for (const list of lists) for (const c of list) if (ids.includes(c.id)) for (const f of (c.folders || [])) if (!/[*?]/.test(f)) out.add(norm(f));
    return out;
  }
  function inBlockedFolder(path) {
    const f = blockedFolders(); if (!f.size) return false;
    return String(path || '').split(/[\\/]+/).slice(0, -1).some(seg => f.has(norm(seg)));
  }
  DF.aiPolicy = {
    isCloud: () => DF.aiRuntime.isCloud(cfg().runtime),
    blockedCategories: () => Array.from(new Set([...(DF.AI_CLOUD_LOCKED || []), ...(cfg().cloudBlockedCategories || [])])),
    /** true when this document may be given to the configured provider */
    allowDoc(d) {
      if (!d || !DF.aiPolicy.isCloud()) return true;
      const cats = new Set([d.doc_category, ...(d.doc_categories || [])].filter(Boolean));
      if (DF.aiPolicy.blockedCategories().some(c => cats.has(c))) return false;
      if (inBlockedFolder(d.path)) return false;
      if ((cfg().cloudBlockedSources || []).includes(d.source_id)) return false;
      return true;
    },
    reason(d) {
      const cats = DF.settings.get().classification.categories || [];
      const hit = DF.aiPolicy.blockedCategories().find(c => d && (d.doc_category === c || (d.doc_categories || []).includes(c)));
      const name = hit ? ((cats.find(x => x.id === hit) || {}).label || hit) : 'this source';
      return `${name} documents are never sent to a cloud AI provider (company data policy).`;
    }
  };

  DF.events.on('settings:changed', (s) => { if (s === 'ai') schedule(); });
})();
