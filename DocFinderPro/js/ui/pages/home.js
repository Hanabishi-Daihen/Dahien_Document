/* Home / Dashboard */
(function () {
  'use strict';
  const UI = DF.ui, esc = UI.esc, U = DF.util;

  /** Reusable AI assistant panel (also used on the AI page). */
  DF.aiPanel = function (container, { compact = true, documentIds = null } = {}) {
    const st = DF.ai.state(); const a = DF.settings.get().ai; const enabled = a.enabled;
    const p = DF.aiRuntime.provider(a.runtime); const cloud = !!(p && p.cloud);
    const modeKey = 'df_ai_mode';
    let mode = a.allowAgent ? (sessionStorage.getItem(modeKey) || a.defaultMode || 'llm') : 'llm';
    if (!a.allowAgent && mode === 'agent') mode = 'llm';
    const modeBtns = a.allowAgent ? `<div class="btn-group btn-group-sm ms-auto" role="group" aria-label="AI mode" data-modes>
        <input type="radio" class="btn-check" name="aimode-${container.id || 'p'}" value="llm" ${mode === 'llm' ? 'checked' : ''}><label class="btn btn-outline-primary" for="" title="Answer from the best matching passages — fast"><i class="bi bi-lightning"></i> LLM</label>
        <input type="radio" class="btn-check" name="aimode-${container.id || 'p'}" value="agent" ${mode === 'agent' ? 'checked' : ''}><label class="btn btn-outline-primary" for="" title="AI searches and reads documents itself (read-only tools) — slower, deeper"><i class="bi bi-robot"></i> Agent</label></div>` : '<span class="badge text-bg-light border ms-auto">LLM</span>';
    container.innerHTML = `
      <div class="df-card df-ai-panel h-100 d-flex flex-column">
        <div class="df-card-header flex-wrap gap-2"><i class="bi bi-cpu text-primary fs-5"></i><h6>AI Assistant – Ask DocFinder</h6>${modeBtns}</div>
        ${enabled && cloud ? `<div class="px-3 pt-2 fs-8 text-muted-2" data-cloudnote><i class="bi bi-cloud"></i> ${esc(p.label)} (cloud) · <i class="bi bi-shield-lock"></i> Design Sheet${(a.cloudBlockedCategories || []).length > 1 || (a.cloudBlockedSources || []).length ? ' and other protected documents are' : ' is'} never sent</div>` : ''}
        ${!enabled || st.status === 'offline' ? `<div class="alert alert-light border m-3 mb-0 fs-7"><i class="bi bi-info-circle"></i> ${enabled ? 'AI is offline' + (st.message ? ' — ' + esc(st.message) : '') + '.' : 'AI module is not enabled yet.'} Search, preview and notifications work normally.${DF.authz.can('settings.manage') ? ' <a href="#/admin?tab=ai">Configure AI</a>' : ''}</div>` : ''}
        <div class="df-chat flex-grow-1" data-chat><div class="text-muted-2 fs-7">ถามคำถามเกี่ยวกับเอกสารของคุณ เช่น “แสดงเอกสารล่าสุดของ Project PP0984B และสรุปการเปลี่ยนแปลง” — คำตอบอ้างอิงเฉพาะเอกสารที่คุณมีสิทธิ์เข้าถึง</div></div>
        <form class="p-3 border-top d-flex gap-2" data-ask><input class="form-control" name="m" placeholder="ถามเพิ่มเติมได้เลย… / Ask about your documents" maxlength="2000" ${enabled ? '' : 'disabled'}><button class="btn btn-primary" ${enabled ? '' : 'disabled'} aria-label="Send"><i class="bi bi-send-fill"></i></button></form>
      </div>`;
    // radio labels: wire each label to the input just before it (ids must be unique per panel)
    container.querySelectorAll('[data-modes] input').forEach((i, n) => { i.id = `am-${n}-${Math.random().toString(36).slice(2, 8)}`; i.nextElementSibling.setAttribute('for', i.id); i.onchange = () => { mode = i.value; sessionStorage.setItem(modeKey, mode); }; });
    const chat = container.querySelector('[data-chat]'); let convId = null;
    const add = (role, html) => { const d = document.createElement('div'); d.className = 'df-msg ' + role; d.innerHTML = html; chat.appendChild(d); chat.scrollTop = chat.scrollHeight; return d; };
    container.querySelector('[data-ask]').onsubmit = async (e) => {
      e.preventDefault(); const inp = e.target.m; const m = inp.value.trim(); if (!m) return;
      inp.value = ''; add('user', esc(m));
      const wait = add('assistant', `<span class="spinner-border spinner-border-sm"></span> ${mode === 'agent' ? 'Agent กำลังค้นหาและอ่านเอกสาร (อาจใช้เวลาหลายรอบ)…' : 'กำลังค้นหาและวิเคราะห์เอกสาร…'}`);
      const r = await DF.api.post('/ai/chat', { message: m, conversation_id: convId, document_ids: documentIds, mode });
      if (!r.ok) { wait.innerHTML = `<span class="text-danger">${esc(r.error)}</span>`; return; }
      convId = r.data.conversation_id;
      wait.innerHTML = DF.aiPanel.renderAnswer(r.data.message, r.data.suspicious);
    };
  };
  const TOOL_LABEL = { search_documents: ['bi-search', 'Search'], read_document: ['bi-book', 'Read'], get_document_info: ['bi-info-circle', 'Info'], '(limit)': ['bi-stopwatch', 'Limit'] };
  DF.aiPanel.renderSteps = (steps) => !steps || !steps.length ? '' : `<details class="fs-8 mt-2"><summary class="text-muted-2"><i class="bi bi-robot"></i> Agent steps (${steps.length})</summary><ol class="ps-3 mb-0 mt-1">${steps.map(s => {
    const [ic, l] = TOOL_LABEL[s.tool] || ['bi-gear', s.tool];
    const arg = s.args.query || s.args.focus || '';
    return `<li><i class="bi ${ic}"></i> ${esc(l)}${arg ? ` “${esc(String(arg).slice(0, 80))}”` : ''} <span class="text-muted-2">→ ${esc(s.result || '')}</span></li>`;
  }).join('')}</ol></details>`;
  DF.aiPanel.renderAnswer = (msg, suspicious) => {
    const cites = (msg.citations || []).map(c => `<a class="cite" href="#/document/${esc(c.document_id)}">[${esc(c.sid)}] ${esc(c.name)}${c.revision ? ' · Rev ' + esc(c.revision) : ''}${c.page_label || c.page ? ' · ' + esc(c.page_label || 'p.' + c.page) : ''}</a>`).join('');
    const modeBadge = msg.mode === 'agent' ? '<span class="badge text-bg-primary-subtle text-primary-emphasis border mb-1"><i class="bi bi-robot"></i> Agent</span><br>' : '';
    return `${modeBadge}${esc(msg.content)}${cites ? `<hr class="my-2"><div class="fs-8 text-muted-2">Citations</div>${cites}` : ''}${DF.aiPanel.renderSteps(msg.steps)}${!msg.verified ? '<div class="badge text-bg-warning mt-1">Unverified citations</div>' : ''}${suspicious ? '<div class="badge text-bg-danger mt-1">Some sources contained instruction-like text (ignored)</div>' : ''}`;
  };

  DF.pages.home = {
    title: 'Home',
    async render(el) {
      const data = await UI.call('GET', '/dashboard'); if (!data) { el.innerHTML = ''; return; }
      const t = data.totals;
      const tiles = data.sources.slice(0, 4).map(s => `<div class="df-source-tile"><i class="bi ${UI.sourceIcon(s.type)} text-primary"></i><div class="fw-semibold mt-1 text-truncate">${esc(s.name)}</div><div class="fs-7">${UI.statusDot(s.status.state)} ${esc(UI.statusLabel(s.status.state))}</div></div>`).join('');
      const allOnline = data.sources.length && data.sources.every(s => s.status.state === 'online');
      const kpi = (icon, color, v, l, href) => `<div class="col-6 col-md-4 col-xl"><a href="${href}" class="df-card df-kpi text-decoration-none text-reset h-100"><div class="ic" style="background:${color}1a;color:${color}"><i class="bi ${icon}"></i></div><div><div class="v">${v.toLocaleString()}</div><div class="l">${l}</div></div></a></div>`;
      el.innerHTML = `
        <section class="df-hero mb-3"><div class="row align-items-center g-3">
          <div class="col-lg-5"><h1>Find the right document,<br>faster than ever</h1><p class="mb-0 opacity-75">Search across all company data sources — file name, content, project and revision.</p></div>
          <div class="col-lg-7"><div class="d-flex gap-2 flex-wrap justify-content-lg-end">${tiles || `<div class="df-source-tile"><i class="bi bi-plus-circle text-primary"></i><div class="fw-semibold mt-1">No sources yet</div><div class="fs-7">${DF.authz.can('sources.manage') ? '<a href="#/sources">Add a source</a>' : 'Ask your administrator'}</div></div>`}
            ${data.sources.length ? `<div class="df-source-tile"><i class="bi bi-check2-square ${allOnline ? 'text-success' : 'text-warning'}"></i><div class="fw-semibold mt-1">All Sources</div><div class="fs-7">${UI.statusDot(allOnline ? 'online' : 'needs_permission')} ${allOnline ? 'Ready' : 'Check sources'}</div></div>` : ''}</div></div>
        </div></section>
        <div class="row g-3 mb-3">
          ${kpi('bi-files', '#1d6ff2', t.documents, 'Total Documents', '#/search')}
          ${kpi('bi-file-earmark-plus', '#16a34a', t.new_documents, 'New (7 days)', '#/search?sort=indexed_desc')}
          ${kpi('bi-pencil-square', '#0891b2', t.recently_modified, 'Modified (7 days)', '#/search?sort=modified_desc')}
          ${kpi('bi-arrow-up-circle', '#7c3aed', t.latest_revisions, 'Latest Revisions', '#/search?rs=latest')}
          ${kpi('bi-hourglass-split', '#f59e0b', t.pending_review, 'Pending Review', '#/search?approval=Pending%20Review')}
          ${kpi('bi-exclamation-octagon', '#dc2626', t.expired, 'Expired', '#/search?expired=1')}
        </div>
        <div class="row g-3">
          <div class="col-xl-8">
            <div class="df-card mb-3"><div class="df-card-body">
              <form class="input-group input-group-lg" data-qs><span class="input-group-text bg-white"><i class="bi bi-search text-primary"></i></span><input class="form-control" name="q" placeholder="Search for documents, or ask AI…"><button class="btn btn-primary">Search</button></form>
              <div class="d-flex flex-wrap gap-2 mt-3">${Object.entries(DF.FILE_TYPES).filter(([k]) => k !== 'text' && (data.byType[k] || !(DF.settings.get().indexing.scope.fileTypes || []).length || DF.settings.get().indexing.scope.fileTypes.includes(k))).map(([k, f]) => `<a class="df-chip text-decoration-none" href="#/search?types=${k}"><i class="bi ${f.icon}" style="color:${f.color}"></i>${f.label}<span class="count">${data.byType[k] || 0}</span></a>`).join('')}
                <a class="df-chip text-decoration-none ms-auto" href="#/search?adv=1"><i class="bi bi-funnel"></i> Advanced Search</a></div>
            </div></div>
            <div class="df-card mb-3"><div class="df-card-header"><i class="bi bi-clock text-primary"></i><h6>Recently Modified Documents</h6><a class="ms-auto fs-7" href="#/search?sort=modified_desc">View all <i class="bi bi-arrow-right"></i></a></div>
              <div data-recent>${data.recent.length ? data.recent.map(d => UI.docRow(d, { showSnippet: false })).join('') : UI.empty('bi-folder2-open', 'No documents indexed yet.', DF.authz.can('sources.view') ? '<div class="mt-2"><a class="btn btn-primary btn-sm" href="#/sources">Go to Source Management</a></div>' : '')}</div></div>
            <div class="row g-3">
              <div class="col-md-6"><div class="df-card h-100"><div class="df-card-header"><i class="bi bi-hdd-stack text-primary"></i><h6>Source Connection Status</h6></div><div class="df-card-body p-0">
                ${data.sources.length ? `<table class="table table-sm mb-0"><tbody>${data.sources.map(s => `<tr><td class="ps-3"><i class="bi ${UI.sourceIcon(s.type)}"></i> ${esc(s.name)}</td><td>${UI.statusDot(s.status.state)} <span class="fs-7">${esc(UI.statusLabel(s.status.state))}</span></td><td class="fs-7 text-muted-2 pe-3">${s.document_count || 0} docs</td></tr>`).join('')}</tbody></table>` : UI.empty('bi-hdd', 'No sources configured')}
              </div></div></div>
              <div class="col-md-6"><div class="df-card h-100"><div class="df-card-header"><i class="bi bi-arrow-repeat text-primary"></i><h6>Indexing Status</h6>${DF.authz.can('sources.view') ? '<a class="ms-auto fs-7" href="#/indexing">Monitor</a>' : ''}</div><div class="df-card-body">
                ${data.indexing.running ? `<div><span class="spinner-border spinner-border-sm text-primary"></span> Indexing <b>${esc(data.indexing.running.source_name)}</b> — ${data.indexing.running.stats.scanned} files scanned</div>` : '<div class="text-success"><i class="bi bi-check-circle"></i> Idle</div>'}
                ${data.jobs.slice(0, 3).map(j => `<div class="fs-7 mt-2 d-flex justify-content-between"><span>${esc(j.source_name)} · <span class="badge text-bg-${j.status === 'completed' ? 'success' : j.status === 'running' ? 'primary' : 'danger'}">${esc(j.status)}</span></span><span class="text-muted-2">${U.timeAgo(j.started_at)}</span></div>`).join('')}
              </div></div></div>
            </div>
          </div>
          <div class="col-xl-4">
            <div class="df-card mb-3"><div class="df-card-header"><i class="bi bi-bell-fill text-primary"></i><h6>Notifications</h6><span class="badge rounded-pill text-bg-danger" data-nc></span><a href="#/notifications" class="ms-auto fs-7">View All <i class="bi bi-arrow-right"></i></a></div><div data-notifs></div></div>
            <div data-ai></div>
          </div>
        </div>`;
      el.querySelector('[data-qs]').onsubmit = (e) => { e.preventDefault(); DF.shell.go('search', { q: e.target.q.value.trim() }); };
      UI.bindDocActions(el);
      const n = await UI.call('GET', '/notifications', { limit: 5 });
      if (n) {
        el.querySelector('[data-nc]').textContent = n.unread || '';
        el.querySelector('[data-notifs]').innerHTML = n.items.length ? n.items.map(x => `<a class="df-notif text-decoration-none text-reset ${x.read ? '' : 'unread'}" href="${x.document_id ? '#/document/' + esc(x.document_id) : '#/notifications'}">${UI.notifIcon(x.type)}<div class="min-w-0 flex-grow-1"><div class="fw-semibold text-truncate">${esc(x.title)}</div><div class="fs-8 text-muted-2 text-truncate">${esc(x.message)}</div></div><div class="fs-8 text-muted-2">${U.formatTime(x.created_at)}</div></a>`).join('') : UI.empty('bi-bell-slash', 'No notifications');
      }
      DF.aiPanel(el.querySelector('[data-ai]'));
    }
  };
})();
