/* App shell: login/setup screens, layout (topbar, sidebar, status bar) and hash router. */
(function () {
  'use strict';
  const UI = DF.ui, esc = UI.esc, U = DF.util;
  DF.pages = {};
  const root = () => document.getElementById('app');

  const NAV = [
    { route: 'home', icon: 'bi-house-door-fill', label: 'Home' },
    { route: 'search', icon: 'bi-search', label: 'Search' },
    { route: 'favorites', icon: 'bi-star-fill', label: 'Favorites & Watchlist' },
    { route: 'saved', icon: 'bi-bookmark-fill', label: 'Saved Searches' },
    { route: 'notifications', icon: 'bi-bell-fill', label: 'Notifications', badge: true },
    { route: 'activity', icon: 'bi-clock-history', label: 'Recent Activity' },
    { route: 'recycle', icon: 'bi-trash3-fill', label: 'Recycle Bin' },
    { sep: true, label: 'Administration', perm: ['*', 'sources.view', 'health.view'].concat(DF.ADMIN_PERMISSIONS) },
    { route: 'admin', icon: 'bi-gear-fill', label: 'Admin Panel', perm: ['*'].concat(DF.ADMIN_PERMISSIONS) },
    { route: 'sources', icon: 'bi-hdd-stack-fill', label: 'Source Management', perm: 'sources.view' },
    { route: 'indexing', icon: 'bi-arrow-repeat', label: 'Indexing Monitor', perm: 'sources.view' },
    { route: 'health', icon: 'bi-heart-pulse-fill', label: 'System Health', perm: 'health.view' },
    { sep: true },
    { route: 'help', icon: 'bi-question-circle-fill', label: 'Help & Support' }
  ];

  /** Company logo (Settings → Branding); falls back to nothing if the image is missing. */
  function companyLogo() {
    const b = DF.settings.get().branding || {};
    return b.logoUrl ? `<img class="df-company-logo" src="${esc(b.logoUrl)}" alt="${esc(b.companyName || 'Company logo')}" data-logo>` : '';
  }
  function bindLogo() { document.querySelectorAll('img[data-logo]').forEach(i => { i.onerror = () => { const n = i.nextElementSibling; i.remove(); if (n && n.classList.contains('df-brand-divider')) n.remove(); }; }); }

  // ---------------- Login / Setup ----------------
  function authScreen(setup) {
    root().innerHTML = `
      <div class="df-login"><div class="card shadow-lg"><div class="card-body p-4">
        ${companyLogo() ? `<div class="text-center mb-3">${companyLogo()}</div>` : ''}
        <div class="d-flex align-items-center gap-2 mb-3"><div class="df-logo"><i class="bi bi-binoculars-fill"></i></div>
          <div><div class="df-brand-name">${esc(DF.APP.name)}</div><div class="df-brand-sub">${esc(DF.APP.tagline)}</div></div></div>
        ${setup ? '<div class="alert alert-info py-2 fs-7">First run: create the administrator account for this DocFinder installation.</div>' : ''}
        <form data-f novalidate>
          ${setup ? '<div class="mb-2"><label class="form-label">Display name</label><input class="form-control" name="display_name" autocomplete="name"></div>' : ''}
          <div class="mb-2"><label class="form-label">Username</label><input class="form-control" name="username" required autocomplete="username" autofocus></div>
          <div class="mb-3"><label class="form-label">Password</label><input class="form-control" type="password" name="password" required autocomplete="${setup ? 'new-password' : 'current-password'}">
            ${setup ? '<div class="form-text">At least 8 characters with letters and numbers.</div>' : ''}</div>
          <div class="text-danger fs-7 mb-2" data-err></div>
          <button class="btn btn-primary w-100" type="submit">${setup ? 'Create administrator' : 'Sign in'}</button>
        </form>
        ${setup ? `<div class="df-or my-3"><span>or</span></div>
          <button class="btn btn-outline-primary w-100" type="button" data-join><i class="bi bi-hdd-network"></i> Join the company's shared workspace (NAS)</button>
          <div class="fs-8 text-muted-2 mt-1">Choose the DocFinder data folder on the NAS, e.g. <code>\\192.168.0.16\daihen\daihen\Mos\DocFinderData</code>. Users, roles and the search index come from there.</div>
          <div class="fs-7 mt-2" data-join-msg></div>` : ''}
        <div class="fs-8 text-muted-2 mt-3">v${esc(DF.APP.version)} · Runs locally in your browser · Internal LAN only</div>
      </div></div></div>`;
    bindLogo();
    const join = root().querySelector('[data-join]');
    if (join) join.onclick = async () => {
      const msg = root().querySelector('[data-join-msg]');
      const off = DF.events.on('shared:status', (x) => { if (x.progress) msg.innerHTML = `<span class="spinner-border spinner-border-sm"></span> Downloading ${esc(x.progress.what)}: ${x.progress.done} / ${x.progress.total}`; });
      try {
        join.disabled = true; msg.textContent = 'Connecting…';
        await DF.shared.connect({ pick: true });
        await DF.shared.pull();
        if (!(await DF.auth.hasAnyUser())) { msg.innerHTML = '<span class="text-danger">This folder has no DocFinder users yet. Ask the administrator to connect the shared workspace on the indexing PC first.</span>'; join.disabled = false; return; }
        Shell.start();
      } catch (e) { msg.innerHTML = `<span class="text-danger">${esc(e.message)}</span>`; join.disabled = false; }
      finally { off(); }
    };
    const f = root().querySelector('[data-f]');
    f.onsubmit = async (e) => {
      e.preventDefault();
      const fd = Object.fromEntries(new FormData(f));
      const errEl = f.querySelector('[data-err]'); errEl.textContent = '';
      f.querySelector('button').disabled = true;
      let r = setup ? await DF.api.post('/setup/admin', fd) : { ok: true };
      if (r.ok) r = await DF.api.post('/auth/login', { username: fd.username, password: fd.password });
      f.querySelector('button').disabled = false;
      if (!r.ok) { errEl.textContent = r.error; return; }
      Shell.start();
    };
  }

  // ---------------- Layout ----------------
  function layout(me) {
    const nav = NAV.filter(n => !n.perm || DF.authz.canAny(n.perm)).map(n => n.sep
      ? `<div class="df-nav-sep"></div>${n.label ? `<div class="df-nav-label">${esc(n.label)}</div>` : ''}`
      : `<a href="#/${n.route}" data-route="${n.route}"><i class="bi ${n.icon}"></i><span class="flex-grow-1">${esc(n.label)}</span>${n.badge ? '<span class="badge rounded-pill text-bg-danger d-none" data-nav-badge></span>' : ''}</a>`).join('');
    root().innerHTML = `
      <header class="df-topbar">
        <button class="btn btn-light df-mobile-toggle" data-navtoggle aria-label="Menu"><i class="bi bi-list"></i></button>
        <a class="df-brand${companyLogo() ? ' df-brand-has-logo' : ''}" href="#/home">${companyLogo() ? companyLogo() + '<span class="df-brand-divider"></span>' : '<div class="df-logo"><i class="bi bi-binoculars-fill"></i></div>'}
          <div class="df-brand-text"><div class="df-brand-name">${esc(DF.APP.name)}</div><div class="df-brand-sub">${esc(DF.APP.tagline)}</div></div></a>
        <form class="df-global-search" data-gsearch role="search" autocomplete="off">
          <i class="bi bi-search lead-icon"></i>
          <input class="form-control" name="q" placeholder="Search documents, content, project or document number…" aria-label="Search">
          <button class="btn btn-primary" type="submit" aria-label="Search"><i class="bi bi-search"></i></button>
          <div class="df-suggest d-none" data-suggest></div>
        </form>
        <div class="df-top-actions">
          <a class="df-bell" href="#/notifications" aria-label="Notifications"><i class="bi bi-bell"></i><span class="badge rounded-pill text-bg-danger d-none" data-bell></span></a>
          <div class="dropdown">
            <a href="#" class="d-flex align-items-center gap-2 text-decoration-none text-reset" data-bs-toggle="dropdown">
              <div class="df-avatar">${esc(UI.initials(me.display_name))}</div>
              <div class="df-user-name lh-sm"><div class="fw-semibold">${esc(me.display_name)}</div><div class="fs-8 text-muted-2">${esc(me.role_label)}</div></div>
              <i class="bi bi-chevron-down fs-8"></i></a>
            <ul class="dropdown-menu dropdown-menu-end">
              <li><a class="dropdown-item" href="#/profile"><i class="bi bi-person me-2"></i>User Profile</a></li>
              <li><a class="dropdown-item" href="#/activity"><i class="bi bi-clock-history me-2"></i>My Activity</a></li>
              <li><hr class="dropdown-divider"></li>
              <li><button class="dropdown-item text-danger" data-logout><i class="bi bi-box-arrow-right me-2"></i>Sign out</button></li>
            </ul>
          </div>
        </div>
      </header>
      <nav class="df-sidebar" aria-label="Main navigation">
        <div class="df-nav">${nav}</div>
        <a class="df-ai-card mt-3" href="#/ai"><i class="bi bi-cpu fs-3"></i><div><div class="fw-semibold">AI Assistant</div><div class="fs-8" data-ai-side>${UI.statusDot('disabled')} Disabled</div></div></a>
        <div class="df-sidebar-foot">${esc(DF.APP.name)} v${esc(DF.APP.version)}<br>On-premise · Internal LAN</div>
      </nav>
      <main class="df-main" id="df-page" tabindex="-1"></main>
      <footer class="df-statusbar">
        <span data-ai-bar><i class="bi bi-cpu"></i> AI: disabled</span>
        <span data-idx-bar class="text-truncate" style="max-width:40%"></span>
        <span data-shared-bar class="text-truncate"></span>
        <span class="df-feat ms-auto"><i class="bi bi-check-circle-fill ok"></i> Full-text Search</span>
        <span class="df-feat"><i class="bi bi-check-circle-fill ok"></i> Revision Tracking</span>
        <span class="df-feat"><i class="bi bi-check-circle-fill ok"></i> Permission Filter</span>
        <span class="df-feat" data-sem><i class="bi bi-hourglass-split"></i> Semantic Search (Phase 3)</span>
      </footer>`;
    bindLogo();

    root().querySelector('[data-navtoggle]').onclick = () => document.body.classList.toggle('df-nav-open');
    root().querySelector('[data-logout]').onclick = async () => { await DF.api.post('/auth/logout'); location.hash = ''; Shell.start(); };
    bindGlobalSearch(root().querySelector('[data-gsearch]'));
  }

  function bindGlobalSearch(form) {
    const input = form.querySelector('input'); const box = form.querySelector('[data-suggest]');
    let items = [], idx = -1;
    const hide = () => { box.classList.add('d-none'); idx = -1; };
    const render = () => {
      box.innerHTML = items.map((s, i) => `<a href="#/document/${esc(s.id)}" class="${i === idx ? 'active' : ''}">${UI.fileIcon(s.file_type)}<span class="min-w-0"><span class="d-block text-truncate">${esc(s.name)}</span><span class="d-block fs-8 text-muted-2 text-truncate">${esc(s.path)}</span></span></a>`).join('');
      box.classList.toggle('d-none', !items.length);
    };
    input.addEventListener('input', U.debounce(async () => {
      const r = await DF.api.get('/search/suggest', { q: input.value });
      items = r.ok ? r.data : []; idx = -1; render();
    }, 200));
    input.addEventListener('keydown', (e) => {
      if (box.classList.contains('d-none')) return;
      if (e.key === 'ArrowDown') { idx = Math.min(items.length - 1, idx + 1); render(); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { idx = Math.max(-1, idx - 1); render(); e.preventDefault(); }
      else if (e.key === 'Escape') hide();
      else if (e.key === 'Enter' && idx >= 0) { e.preventDefault(); location.hash = '#/document/' + items[idx].id; hide(); }
    });
    input.addEventListener('blur', () => setTimeout(hide, 200));
    form.onsubmit = (e) => { e.preventDefault(); hide(); Shell.go('search', { q: input.value.trim() }); };
  }

  async function refreshBadges() {
    const r = await DF.api.get('/notifications', { unread: true, limit: 1 });
    if (!r.ok) return;
    for (const el of document.querySelectorAll('[data-bell],[data-nav-badge]')) { el.textContent = r.data.unread > 99 ? '99+' : r.data.unread; el.classList.toggle('d-none', !r.data.unread); }
  }

  function renderAiStatus(s) {
    const enabled = DF.settings.get().ai.enabled;
    const st = enabled ? s.status : 'disabled';
    const side = document.querySelector('[data-ai-side]'); const bar = document.querySelector('[data-ai-bar]');
    if (side) side.innerHTML = `${UI.statusDot(st)} ${esc(UI.statusLabel(st))}`;
    if (bar) bar.innerHTML = st === 'online' ? `<i class="bi bi-check-circle-fill ok"></i> <b>LLM Agent Ready</b> · ${esc(s.message)}${s.queue ? ` · queue ${s.queue}` : ''}`
      : `<i class="bi bi-cpu"></i> AI ${esc(UI.statusLabel(st))} — core search unaffected`;
  }

  function renderIndexStatus(job) {
    const el = document.querySelector('[data-idx-bar]'); if (!el) return;
    if (job && job.status === 'running') el.innerHTML = `<span class="spinner-border spinner-border-sm"></span> Indexing ${esc(job.source_name)}: ${job.stats.scanned} scanned · ${job.stats.new} new · ${job.stats.updated} updated`;
    else el.innerHTML = '';
  }

  function renderSharedStatus() {
    const el = document.querySelector('[data-shared-bar]'); if (!el || !DF.shared) return;
    const s = DF.shared.status();
    if (s.needsPermission && !s.connected) { el.innerHTML = `<button class="btn btn-warning btn-sm py-0" data-shared-reconnect><i class="bi bi-hdd-network"></i> Reconnect shared index</button>`; el.querySelector('button').onclick = async () => { if (await UI.call('POST', '/shared/reconnect')) UI.toast('Shared index connected', 'success'); renderSharedStatus(); }; return; }
    if (!s.connected) { el.innerHTML = ''; return; }
    const what = s.busy ? `<span class="spinner-border spinner-border-sm"></span> ${s.busy === 'publishing' ? 'Publishing' : 'Updating'} shared index${s.progress ? ` ${s.progress.done}/${s.progress.total}` : ''}`
      : `<i class="bi bi-hdd-network${s.error ? ' text-warning' : ' ok'}"></i> Shared index${s.generation ? ' #' + s.generation : ''} · ${s.mode === 'publisher' ? 'this PC publishes' : 'read from NAS'}${s.error ? ' · ' + esc(s.error) : ''}`;
    el.innerHTML = `<a href="#/admin?tab=shared" class="text-reset text-decoration-none">${what}</a>`;
  }

  // ---------------- Router ----------------
  let current = null;
  let cleanups = [];            // page-scoped resources (event listeners, blob URLs)
  let renderSeq = 0;            // ignore stale renders when the user navigates quickly
  const visited = [];           // in-app navigation history for the Back button
  function runCleanups() { const c = cleanups; cleanups = []; c.forEach(fn => { try { fn(); } catch (e) { /* ignore */ } }); }
  function parseHash() {
    const h = location.hash.replace(/^#\/?/, '');
    const [path, qs] = h.split('?');
    const parts = path.split('/').filter(Boolean);
    return { page: parts[0] || 'home', arg: parts[1] ? decodeURIComponent(parts[1]) : null, params: Object.fromEntries(new URLSearchParams(qs || '')) };
  }
  async function route() {
    if (!DF.auth.current() || !el()) return; // login or setup screen is showing
    const r = parseHash();
    const page = DF.pages[r.page] || DF.pages.home;
    document.body.classList.remove('df-nav-open');
    if (page.perm && !DF.authz.canAny(page.perm)) { el().innerHTML = UI.empty('bi-shield-lock', 'You do not have permission to view this page.'); return; }
    for (const a of document.querySelectorAll('.df-nav a')) a.classList.toggle('active', a.dataset.route === r.page || (!DF.pages[r.page] && a.dataset.route === 'home'));
    runCleanups();
    // A modal left open (e.g. preview) must not cover the next page.
    document.querySelectorAll('.modal.show').forEach(m => { const i = bootstrap.Modal.getInstance(m); if (i) i.hide(); else m.remove(); });
    document.querySelectorAll('.modal-backdrop').forEach(b => b.remove());
    document.body.classList.remove('modal-open'); document.body.style.removeProperty('overflow'); document.body.style.removeProperty('padding-right');
    const seq = ++renderSeq;
    const h = location.hash || '#/home';
    if (visited[visited.length - 1] !== h) { visited.push(h); if (visited.length > 50) visited.shift(); }
    current = page;
    document.title = `${page.title || ''} · ${DF.APP.name}`;
    el().innerHTML = '<div class="text-center p-5"><div class="spinner-border text-primary"></div></div>';
    try { await page.render(el(), r.params, r.arg); }
    catch (e) { if (seq !== renderSeq) return; DF.log.error('ui', 'Page render failed', e); el().innerHTML = UI.empty('bi-bug', 'Something went wrong while loading this page: ' + e.message); }
    if (seq !== renderSeq) return;
    el().focus({ preventScroll: true });
  }
  const el = () => document.getElementById('df-page');

  const Shell = {
    go(page, params) { const qs = params ? new URLSearchParams(Object.entries(params).filter(([, v]) => v !== '' && v != null)).toString() : ''; const h = `#/${page}${qs ? '?' + qs : ''}`; if (location.hash === h) route(); else location.hash = h; },
    reload: route,
    /** Subscribe to an app event only while the current page is shown. */
    listen(evt, fn) { cleanups.push(DF.events.on(evt, fn)); },
    /** Run fn when the user leaves (or reloads) the current page. */
    onLeave(fn) { cleanups.push(fn); },
    /** In-app Back: previous DocFinder page, or a fallback route. */
    back(fallback = '#/search') {
      visited.pop();
      const prev = visited.pop();
      location.hash = prev || fallback;
    },
    async start() {
      const st = await DF.api.get('/setup/status');
      if (st.ok && st.data.needsSetup) return authScreen(true);
      if (!DF.auth.current()) await DF.auth.restore();
      if (!DF.auth.current()) return authScreen(false);
      const me = await UI.call('GET', '/auth/me');
      runCleanups(); visited.length = 0;
      layout(me);
      refreshBadges(); renderAiStatus(DF.ai.state()); renderIndexStatus(DF.indexer.status().running); renderSharedStatus();
      route();
    }
  };

  window.addEventListener('hashchange', route);
  DF.events.on('notifications:changed', U.debounce(refreshBadges, 300));
  DF.events.on('ai:status', renderAiStatus);
  DF.events.on('indexing:progress', renderIndexStatus);
  DF.events.on('indexing:done', () => renderIndexStatus(null));
  DF.events.on('shared:status', U.debounce(renderSharedStatus, 200));
  DF.events.on('shared:role', () => { if (DF.auth.current()) Shell.start(); });
  DF.events.on('auth:required', () => { if (!DF.auth.current()) Shell.start(); });
  ['click', 'keydown'].forEach(ev => document.addEventListener(ev, U.debounce(() => DF.auth.current() && DF.auth.touch(), 1000), { passive: true }));

  DF.shell = Shell;
})();
