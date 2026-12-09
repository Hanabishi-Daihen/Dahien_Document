/* AI Orchestrator: request queue (protects the single Master-PC GPU), timeout,
 * health monitoring and graceful degradation. When AI is disabled or offline
 * every AI call fails fast with a clear message and Core Search is unaffected. */
(function () {
  'use strict';
  const state = { status: 'disabled', message: 'AI module disabled', models: [], lastCheck: null, active: 0, queue: [], served: 0, failed: 0, avgMs: 0 };
  let timer = null;

  const cfg = () => DF.settings.get().ai;

  async function healthCheck() {
    const c = cfg();
    const prev = state.status;
    if (!c.enabled) { Object.assign(state, { status: 'disabled', message: 'AI module disabled (Admin → Settings → Local AI)', models: [] }); emit(); return state; }
    const rt = DF.aiRuntime.get(c.runtime);
    if (!rt) { Object.assign(state, { status: 'offline', message: 'Unknown runtime ' + c.runtime }); emit(); return state; }
    const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 5000);
    try {
      const h = await rt.health(c, ctl.signal);
      const hasModel = h.models.some(m => m === c.chatModel || m.startsWith(c.chatModel + ':') || c.chatModel.startsWith(m));
      Object.assign(state, { status: hasModel ? 'online' : 'degraded', models: h.models, message: hasModel ? `${rt.label} · ${c.chatModel}` : `Model "${c.chatModel}" not found in runtime` });
    } catch (e) {
      Object.assign(state, { status: 'offline', models: [], message: `${rt.label} unreachable at ${c.baseUrl} (${e.name === 'AbortError' ? 'timeout' : e.message})` });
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
      DF.aiRuntime.get(c.runtime).chat(c, job.messages, ctl.signal)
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
    chat(messages) {
      const c = cfg();
      if (!c.enabled) return Promise.reject(Object.assign(new Error('AI module is disabled. Core search remains available.'), { status: 503 }));
      if (state.status === 'offline') return Promise.reject(Object.assign(new Error('AI service is offline. Core search remains available.'), { status: 503 }));
      if (state.queue.length >= c.maxQueue) return Promise.reject(Object.assign(new Error('AI queue is full, please try again shortly'), { status: 429 }));
      return new Promise((resolve, reject) => { state.queue.push({ messages, resolve, reject }); emit(); pump(); });
    }
  };
  DF.events.on('settings:changed', (s) => { if (s === 'ai') schedule(); });
})();
