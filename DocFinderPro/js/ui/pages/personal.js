/* Notifications, Favorites/Watchlist, Saved Searches, Recent Activity, Recycle Bin, User Profile */
(function () {
  'use strict';
  const UI = DF.ui, esc = UI.esc, U = DF.util;

  DF.pages.notifications = {
    title: 'Notifications',
    async render(el, p) {
      const r = await UI.call('GET', '/notifications', { type: p.type, from: p.from, to: p.to, unread: p.unread === '1', priority: p.priority, limit: 500 });
      if (!r) return;
      const go = (patch) => DF.shell.go('notifications', Object.assign({}, p, patch));
      const filters = { type: p.type, from: p.from, to: p.to, unread: p.unread === '1', priority: p.priority };
      const filtered = !!(p.type || p.from || p.to || p.unread === '1' || p.priority);
      el.innerHTML = `
        <div class="d-flex align-items-center mb-3 flex-wrap gap-2"><h1 class="df-page-title">Notification Center</h1><span class="badge rounded-pill text-bg-danger">${r.unread} unread</span>
          <button class="btn btn-sm btn-outline-primary ms-auto" data-all ${r.unread ? '' : 'disabled'}><i class="bi bi-check2-all"></i> Mark all as read</button>
          <button class="btn btn-sm btn-outline-danger" data-clear-list ${r.total ? '' : 'disabled'}><i class="bi bi-trash3"></i> Clear ${filtered ? 'shown' : 'all'} (${r.total.toLocaleString()})</button></div>
        <div class="df-card mb-3"><div class="df-card-body d-flex flex-wrap gap-2 align-items-end">
          <div><label class="form-label fs-7 mb-0">Type</label><select class="form-select form-select-sm" data-f="type"><option value="">All types</option>${Object.entries(DF.NOTIFICATION_TYPES).map(([k, t]) => `<option value="${k}" ${p.type === k ? 'selected' : ''}>${t.label}</option>`).join('')}</select></div>
          <div><label class="form-label fs-7 mb-0">Priority</label><select class="form-select form-select-sm" data-f="priority"><option value="">Any</option>${['critical', 'high', 'normal', 'low'].map(x => `<option ${p.priority === x ? 'selected' : ''}>${x}</option>`).join('')}</select></div>
          <div><label class="form-label fs-7 mb-0">From</label><input type="date" class="form-control form-control-sm" data-f="from" value="${esc(p.from || '')}"></div>
          <div><label class="form-label fs-7 mb-0">To</label><input type="date" class="form-control form-control-sm" data-f="to" value="${esc(p.to || '')}"></div>
          <div class="form-check ms-2"><input class="form-check-input" type="checkbox" id="nu" data-f="unread" ${p.unread === '1' ? 'checked' : ''}><label class="form-check-label" for="nu">Unread only</label></div>
          ${filtered ? '<a href="#/notifications" class="btn btn-sm btn-light ms-auto" data-reset><i class="bi bi-x-circle"></i> Reset filters</a>' : ''}
        </div></div>
        <div class="df-card">${r.items.length ? r.items.map(n => `
          <div class="df-notif ${n.read ? '' : 'unread'}">${UI.notifIcon(n.type)}
            <div class="flex-grow-1 min-w-0">
              <div class="d-flex gap-2 align-items-center flex-wrap"><span class="fw-semibold">${n.document_id ? `<a href="#/document/${esc(n.document_id)}">${esc(n.title)}</a>` : esc(n.title)}</span>
                ${n.priority !== 'normal' ? `<span class="badge text-bg-${{ critical: 'danger', high: 'warning', low: 'light border' }[n.priority]}">${esc(n.priority)}</span>` : ''}${n.watched ? '<span class="badge text-bg-primary"><i class="bi bi-eye"></i> Watched</span>' : ''}</div>
              <div class="fs-7 text-muted-2 text-truncate">${esc((DF.NOTIFICATION_TYPES[n.type] || {}).label || n.type)} · ${esc(n.message)}</div>
            </div>
            <div class="text-end flex-shrink-0"><div class="fs-8 text-muted-2">${U.formatDate(n.created_at)}</div><button class="btn btn-link btn-sm p-0" data-read="${esc(n.id)}" data-v="${n.read ? 0 : 1}">${n.read ? 'Mark unread' : 'Mark read'}</button><button class="btn btn-link btn-sm p-0 ms-2 text-danger" data-clear1="${esc(n.id)}" title="Remove from my list"><i class="bi bi-x-lg"></i></button></div>
          </div>`).join('') : UI.empty('bi-bell-slash', 'No notifications match these filters.')}</div>`;
      el.querySelectorAll('[data-f]').forEach(i => i.onchange = () => go({ [i.dataset.f]: i.type === 'checkbox' ? (i.checked ? '1' : '') : i.value }));
      el.querySelector('[data-all]').onclick = async () => { await UI.call('POST', '/notifications/read-all'); DF.shell.reload(); };
      el.querySelector('[data-clear-list]').onclick = async () => {
        if (!(await UI.confirm(`Remove ${r.total.toLocaleString()} ${filtered ? 'notifications matching these filters' : 'notifications'} from your list? Other users keep theirs. Documents are not affected.`, { title: 'Clear notifications', ok: 'Clear', kind: 'danger' }))) return;
        const c = await UI.call('POST', '/notifications/clear', filters);
        if (c) { UI.toast(`${c.cleared.toLocaleString()} notifications cleared`, 'success'); DF.shell.go('notifications', {}); }
      };
      el.querySelectorAll('[data-clear1]').forEach(b => b.onclick = async () => { if (await UI.call('POST', `/notifications/${b.dataset.clear1}/clear`)) DF.shell.reload(); });
      el.querySelectorAll('[data-read]').forEach(b => b.onclick = async () => { await UI.call('POST', `/notifications/${b.dataset.read}/read`, { read: b.dataset.v === '1' }); DF.shell.reload(); });
    }
  };

  DF.pages.favorites = {
    title: 'Favorites & Watchlist',
    async render(el) {
      const r = await UI.call('GET', '/favorites'); if (!r) return;
      el.innerHTML = `<h1 class="df-page-title mb-1">Favorites & Watchlist</h1><p class="text-muted-2 fs-7">Watched documents raise high-priority notifications when they change, get a new revision, are superseded, deleted or expire.</p>
        <div class="df-card">${r.length ? r.map(f => `<div class="d-flex align-items-center border-bottom"><div class="flex-grow-1">${UI.docRow(f.document, { showSnippet: false })}</div>
          <div class="pe-3 d-flex flex-column gap-1"><div class="form-check form-switch"><input class="form-check-input" type="checkbox" id="w-${esc(f.id)}" data-watch="${esc(f.document_id)}" ${f.watch ? 'checked' : ''}><label class="form-check-label fs-7" for="w-${esc(f.id)}">Watch</label></div>
          <button class="btn btn-sm btn-outline-danger" data-rm="${esc(f.id)}"><i class="bi bi-x-lg"></i> Remove</button></div></div>`).join('') : UI.empty('bi-star', 'No favorites yet. Use the ☆ button on any document.')}</div>`;
      UI.bindDocActions(el);
      el.querySelectorAll('[data-watch]').forEach(i => i.onchange = async () => { await UI.call('POST', '/favorites', { document_id: i.dataset.watch, watch: i.checked }); UI.toast(i.checked ? 'Watching' : 'Not watching', 'success'); });
      el.querySelectorAll('[data-rm]').forEach(b => b.onclick = async () => { await UI.call('DELETE', `/favorites/${b.dataset.rm}`); DF.shell.reload(); });
    }
  };

  DF.pages.saved = {
    title: 'Saved Searches',
    async render(el) {
      const [saved, hist] = await Promise.all([UI.call('GET', '/saved-searches'), UI.call('GET', '/search/history')]);
      const link = (q, f, sort) => '#/search?' + new URLSearchParams(Object.entries(DF.searchParams.paramsFromFilters(q, f || {}, sort)).filter(([, v]) => v)).toString();
      const fsum = (f) => Object.entries(f || {}).filter(([, v]) => v && (!Array.isArray(v) || v.length)).map(([k, v]) => `<span class="badge text-bg-light border me-1">${esc(k)}: ${esc(typeof v === 'object' ? (Array.isArray(v) ? v.join(', ') : Object.values(v).filter(Boolean).join('→')) : v)}</span>`).join('');
      el.innerHTML = `<h1 class="df-page-title mb-3">Saved Searches</h1>
        <div class="row g-3"><div class="col-lg-7"><div class="df-card"><div class="df-card-header"><h6><i class="bi bi-bookmark-fill text-primary"></i> My saved searches</h6></div>
          ${saved && saved.length ? saved.map(s => `<div class="df-notif"><div class="flex-grow-1 min-w-0"><a class="fw-semibold" href="${link(s.q, s.filters, s.sort)}">${esc(s.name)}</a><div class="fs-7 text-muted-2">“${esc(s.q || '*')}” ${fsum(s.filters)}</div></div><button class="btn btn-sm btn-outline-danger" data-del="${esc(s.id)}" aria-label="Delete"><i class="bi bi-trash"></i></button></div>`).join('') : UI.empty('bi-bookmark', 'No saved searches. Use “Save” on the search page.')}</div></div>
        <div class="col-lg-5"><div class="df-card"><div class="df-card-header"><h6><i class="bi bi-clock-history text-primary"></i> Search history</h6><button class="btn btn-sm btn-link ms-auto" data-clear>Clear</button></div>
          ${hist && hist.length ? hist.map(h => `<div class="df-notif"><div class="flex-grow-1 min-w-0"><a href="${link(h.q, h.filters)}">${esc(h.q || '(filters only)')}</a> ${fsum(h.filters)}<div class="fs-8 text-muted-2">${h.results} results · ${U.timeAgo(h.created_at)}</div></div></div>`).join('') : UI.empty('bi-search', 'No history')}</div></div></div>`;
      el.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => { await UI.call('DELETE', `/saved-searches/${b.dataset.del}`); DF.shell.reload(); });
      el.querySelector('[data-clear]').onclick = async () => { await UI.call('DELETE', '/search/history'); DF.shell.reload(); };
    }
  };

  const ACTION_LABEL = { 'auth.login': 'Signed in', 'auth.logout': 'Signed out', search: 'Searched', 'document.view': 'Viewed', 'document.preview': 'Previewed', 'document.download': 'Downloaded', 'document.compare': 'Compared documents', 'ai.chat': 'Asked AI', 'ai.summarize': 'AI summary' };
  DF.pages.activity = {
    title: 'Recent Activity',
    async render(el) {
      const r = await UI.call('GET', '/activity'); if (!r) return;
      el.innerHTML = `<h1 class="df-page-title mb-3">Recent Activity</h1><div class="df-card"><div class="table-responsive"><table class="table table-hover mb-0"><thead><tr><th>When</th><th>Action</th><th>Detail</th><th>Result</th></tr></thead><tbody>
        ${r.map(a => `<tr><td class="fs-7 text-nowrap">${U.formatDate(a.created_at)}</td><td>${esc(ACTION_LABEL[a.action] || a.action)}</td><td class="fs-7">${a.detail && a.detail.document_id ? `<a href="#/document/${esc(a.detail.document_id)}">${esc(a.detail.name || 'document')}</a>` : a.detail && a.detail.q !== undefined ? `<a href="#/search?q=${encodeURIComponent(a.detail.q)}">“${esc(a.detail.q)}”</a> · ${a.detail.results} results` : esc(JSON.stringify(a.detail || {})).slice(0, 120)}</td><td><span class="badge text-bg-${a.outcome === 'success' ? 'success' : 'danger'}">${esc(a.outcome)}</span></td></tr>`).join('') || '<tr><td colspan="4">' + UI.empty('bi-clock', 'No activity yet') + '</td></tr>'}
      </tbody></table></div></div>`;
    }
  };

  DF.pages.recycle = {
    title: 'Recycle Bin',
    async render(el, p) {
      const page = parseInt(p.page || '1', 10);
      const r = await UI.call('GET', '/search', { q: '', filters: { only_deleted: true, include_deleted: true }, sort: 'modified_desc', page, record: false });
      if (!r) return;
      el.innerHTML = `<h1 class="df-page-title mb-1">Recycle Bin</h1><p class="text-muted-2 fs-7">Documents that were deleted or moved at their source. DocFinder never deletes source files — these entries are kept for history and audit.</p>
        <div class="df-card">${r.items.length ? r.items.map(d => UI.docRow(d, { showSnippet: false })).join('') : UI.empty('bi-trash', 'Recycle Bin is empty')}${UI.pagination(r.total, r.page, r.pageSize)}</div>`;
      UI.bindDocActions(el);
      el.querySelectorAll('[data-page]').forEach(b => b.onclick = () => DF.shell.go('recycle', { page: b.dataset.page }));
    }
  };

  DF.pages.profile = {
    title: 'User Profile',
    async render(el) {
      const me = await UI.call('GET', '/auth/me'); if (!me) return;
      el.innerHTML = `<h1 class="df-page-title mb-3">User Profile</h1><div class="row g-3"><div class="col-lg-5"><div class="df-card"><div class="df-card-body text-center">
          <div class="df-avatar mx-auto mb-2" style="width:80px;height:80px;font-size:1.8rem">${esc(UI.initials(me.display_name))}</div>
          <h5 class="mb-0">${esc(me.display_name)}</h5><div class="text-muted-2">@${esc(me.username)}</div>
          <div class="mt-2"><span class="badge text-bg-primary">${esc(me.role_label)}</span> ${me.department ? `<span class="badge text-bg-light border">${esc(me.department)}</span>` : ''}</div>
          <div class="fs-7 text-muted-2 mt-2">Last sign-in: ${U.formatDate(me.last_login_at)}</div>
          <div class="text-start mt-3 fs-7"><b>Permissions:</b> ${me.permissions.map(x => `<span class="badge text-bg-light border me-1">${esc(x === '*' ? 'all (administrator)' : x)}</span>`).join('')}</div>
        </div></div></div>
        <div class="col-lg-7"><div class="df-card"><div class="df-card-header"><h6>Change password</h6></div><div class="df-card-body"><form data-pw class="row g-2" style="max-width:420px">
          <div class="col-12"><label class="form-label">Current password</label><input type="password" class="form-control" name="old_password" required autocomplete="current-password"></div>
          <div class="col-12"><label class="form-label">New password</label><input type="password" class="form-control" name="new_password" required autocomplete="new-password"></div>
          <div class="col-12"><button class="btn btn-primary">Update password</button></div></form></div></div></div></div>`;
      el.querySelector('[data-pw]').onsubmit = async (e) => { e.preventDefault(); const r = await UI.call('POST', '/auth/password', Object.fromEntries(new FormData(e.target))); if (r) { UI.toast('Password updated', 'success'); e.target.reset(); } };
    }
  };
})();
