/* UI helpers & shared components. All dynamic text is escaped with esc(). */
(function () {
  'use strict';
  const U = DF.util;
  const esc = U.escapeHtml;

  const UI = { esc };

  UI.toast = (msg, kind = 'primary', ms = 4000) => {
    let box = document.querySelector('.df-toasts');
    if (!box) { box = document.createElement('div'); box.className = 'df-toasts'; document.body.appendChild(box); }
    const el = document.createElement('div');
    el.className = `alert alert-${kind} shadow-sm mb-0 py-2 px-3 fade show`; el.setAttribute('role', 'status');
    el.innerHTML = esc(msg);
    box.appendChild(el);
    setTimeout(() => { el.classList.remove('show'); setTimeout(() => el.remove(), 300); }, ms);
  };

  /** Call the internal API; shows an error toast and returns null on failure. */
  UI.call = async (method, path, body, { quiet = false, onAccessFixed } = {}) => {
    const fn = { GET: DF.api.get, POST: DF.api.post, PUT: DF.api.put, DELETE: DF.api.del }[method];
    const r = method === 'GET' ? await fn(path, body) : await fn(path, body);
    if (!r.ok) {
      if (r.access && !quiet) UI.accessModal(r.access, onAccessFixed);          // explain what to do instead of a bare error
      else if (!quiet && r.status !== 401) UI.toast(r.error, r.status >= 500 ? 'danger' : 'warning');
      return null;
    }
    return r.data;
  };

  // ---------- "cannot open the original file" help (per PC: folder permission, Windows sign-in, folder choice) ----------
  UI.accessHelp = (a) => {
    if (!a) return '';
    const s = a.source || {};
    const loc = s.location || '';
    const copy = loc ? `<div class="input-group input-group-sm my-2" style="max-width:560px"><input class="form-control font-monospace" readonly value="${esc(loc)}" data-loc><button class="btn btn-outline-secondary" type="button" data-copy-loc><i class="bi bi-clipboard"></i> Copy</button></div>` : '';
    const folderHint = `In the folder window, type ${loc ? `<code>${esc(loc)}</code>` : 'the server path'} into the address bar${s.root_name ? ` and select the folder <b>${esc(s.root_name)}</b> (or the share above it)` : ''}.`;
    const body = {
      needs_connect: `<div class="fw-semibold"><i class="bi bi-plug"></i> This PC is not allowed to open files from “${esc(s.name)}” yet</div>
        <div class="fs-7 mt-1">Click the button and choose the folder once. ${folderHint} The browser remembers it (choose “Allow on every visit” if offered).</div>
        <div class="mt-2 d-flex gap-2 flex-wrap"><button class="btn btn-sm btn-warning" data-acc-connect><i class="bi bi-folder2-open"></i> Allow this PC to open files</button></div>`,
      needs_login: `<div class="fw-semibold"><i class="bi bi-key"></i> The file server needs your Windows sign-in</div>
        <div class="fs-7 mt-1">${esc(a.message)}</div>
        <ol class="fs-7 mt-2 mb-1 ps-3">
          <li>Press <kbd>Win</kbd> + <kbd>R</kbd> (or open File Explorer) and paste the server path:${copy || ` <b>${esc(s.root_name || s.name)}</b>`}</li>
          <li>Enter the <b>user name and password</b> for the server (ask IT if you do not have them) and tick <b>Remember my credentials</b>.</li>
          <li>When the folder opens in File Explorer, come back here and click <b>Retry</b>.</li>
        </ol>
        <div class="fs-8 text-muted-2">DocFinder cannot type the password for you: Windows keeps the server sign-in, the browser only uses it. If no sign-in window appears, your Windows account has no access to this share — ask IT.</div>
        <div class="mt-2 d-flex gap-2 flex-wrap"><button class="btn btn-sm btn-primary" data-acc-retry><i class="bi bi-arrow-clockwise"></i> Retry</button><button class="btn btn-sm btn-outline-secondary" data-acc-pick><i class="bi bi-folder2-open"></i> Choose the folder again</button></div>`,
      wrong_folder: `<div class="fw-semibold"><i class="bi bi-folder-x"></i> Wrong folder selected on this PC</div>
        <div class="fs-7 mt-1">${esc(a.message)}</div><div class="fs-7 mt-1">${folderHint}</div>${copy}
        <div class="mt-2"><button class="btn btn-sm btn-warning" data-acc-pick><i class="bi bi-folder2-open"></i> Choose the folder again</button></div>`,
      not_found: `<div class="fw-semibold"><i class="bi bi-file-earmark-x"></i> File not found at the source</div><div class="fs-7 mt-1">${esc(a.message)} The next sync on the indexing PC updates the index.</div>
        <div class="mt-2"><button class="btn btn-sm btn-outline-primary" data-acc-retry><i class="bi bi-arrow-clockwise"></i> Retry</button></div>`
    }[a.code] || `<div class="fs-7">${esc(a.message)}</div><div class="mt-2"><button class="btn btn-sm btn-outline-primary" data-acc-retry><i class="bi bi-arrow-clockwise"></i> Retry</button></div>`;
    return `<div class="alert ${a.code === 'not_found' ? 'alert-secondary' : 'alert-warning'} df-access-help">${body}</div>`;
  };

  /** Wire the buttons of UI.accessHelp inside `root`; onFixed() runs after a successful connect / on Retry. */
  UI.bindAccessHelp = (root, a, onFixed) => {
    if (!a || !root) return;
    const s = a.source || {};
    const connect = async (pick) => {
      const r = await UI.call('POST', `/admin/sources/${s.id}/connect`, { pick }, { onAccessFixed: onFixed });
      if (r) { UI.toast(`Connected: ${r.connected}`, 'success'); onFixed && onFixed(); }
    };
    const q = (sel) => root.querySelector(sel);
    if (q('[data-acc-connect]')) q('[data-acc-connect]').onclick = () => connect(false);
    if (q('[data-acc-pick]')) q('[data-acc-pick]').onclick = () => connect(true);
    if (q('[data-acc-retry]')) q('[data-acc-retry]').onclick = () => onFixed && onFixed();
    if (q('[data-copy-loc]')) q('[data-copy-loc]').onclick = async () => {
      const inp = q('[data-loc]');
      try { await navigator.clipboard.writeText(inp.value); } catch (e) { inp.select(); document.execCommand('copy'); }
      UI.toast('Path copied — paste it into Win+R or File Explorer', 'success');
    };
  };

  /** Shown instead of a bare "Permission denied" when the user's ROLE lacks a permission. */
  UI.roleBlocked = (perm) => {
    const me = DF.auth.current() || {}; const role = (DF.ROLES[me.role] || {}).label || me.role;
    const what = { preview: 'preview documents', download: 'download documents' }[perm] || perm;
    return `<div class="df-empty"><i class="bi bi-shield-lock"></i>Your role <b>${esc(role)}</b> is not allowed to ${esc(what)}.
      <div class="fs-7 text-muted-2 mt-1">Ask an administrator to give you the role <b>User</b>, or to tick “${esc(perm)}” for ${esc(role)} in Admin Panel → Roles &amp; Permissions.</div></div>`;
  };

  UI.accessModal = (a, onFixed) => {
    const d = UI.modal({ title: 'Cannot open the original file', size: 'lg', body: UI.accessHelp(a), footer: '<button class="btn btn-light" data-bs-dismiss="modal">Close</button>' });
    UI.bindAccessHelp(d.el, a, () => { d.close(); onFixed && onFixed(); });
  };

  UI.modal = ({ title, body, footer = '', size = 'lg', onShown }) => {
    const el = document.createElement('div');
    el.className = 'modal fade'; el.tabIndex = -1;
    el.innerHTML = `<div class="modal-dialog modal-${size} modal-dialog-scrollable"><div class="modal-content">
      <div class="modal-header"><h5 class="modal-title">${title}</h5><button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button></div>
      <div class="modal-body">${body}</div>${footer ? `<div class="modal-footer">${footer}</div>` : ''}</div></div>`;
    document.body.appendChild(el);
    const m = new bootstrap.Modal(el);
    el.addEventListener('hidden.bs.modal', () => { el.dispatchEvent(new Event('df:closed')); m.dispose(); el.remove(); });
    if (onShown) el.addEventListener('shown.bs.modal', () => onShown(el, m), { once: true });
    m.show();
    return { el, modal: m, close: () => m.hide() };
  };

  UI.confirm = (message, { title = 'Confirm', ok = 'OK', kind = 'primary' } = {}) => new Promise((resolve) => {
    let result = false;
    const d = UI.modal({ title: esc(title), size: 'md', body: `<p class="mb-0">${esc(message)}</p>`, footer: `<button class="btn btn-light" data-bs-dismiss="modal">Cancel</button><button class="btn btn-${kind}" data-ok>${esc(ok)}</button>` });
    d.el.querySelector('[data-ok]').onclick = () => { result = true; d.close(); };
    d.el.addEventListener('df:closed', () => resolve(result));
  });

  UI.prompt = (label, { title = 'Input', value = '', type = 'text' } = {}) => new Promise((resolve) => {
    let result = null;
    const d = UI.modal({ title: esc(title), size: 'md', body: `<label class="form-label">${esc(label)}</label><input class="form-control" type="${type}" value="${esc(value)}" data-in>`, footer: `<button class="btn btn-light" data-bs-dismiss="modal">Cancel</button><button class="btn btn-primary" data-ok>OK</button>`, onShown: (el) => el.querySelector('[data-in]').focus() });
    const ok = () => { result = d.el.querySelector('[data-in]').value; d.close(); };
    d.el.querySelector('[data-ok]').onclick = ok;
    d.el.querySelector('[data-in]').onkeydown = (e) => { if (e.key === 'Enter') ok(); };
    d.el.addEventListener('df:closed', () => resolve(result));
  });

  UI.fileType = (t) => DF.FILE_TYPES[t] || DF.FILE_TYPES.other;
  UI.fileIcon = (t, size = '') => { const f = UI.fileType(t); return `<i class="bi ${f.icon} ${size}" style="color:${f.color}"></i>`; };

  UI.sourceIcon = (type) => (DF.connectors.get(type) || { icon: 'bi-folder' }).icon;
  UI.statusDot = (state) => `<span class="df-dot ${esc(state)}"></span>`;
  UI.statusLabel = (state) => ({ online: 'Online', offline: 'Offline', needs_permission: 'Needs access', not_configured: 'Not configured', disabled: 'Disabled', degraded: 'Degraded', running: 'Running' }[state] || state);

  /** Highlight query terms in already-escaped text. */
  UI.highlight = (text, terms) => {
    let h = esc(text);
    const ts = (terms || []).filter(t => t && t.length >= 2).map(t => esc(t)).sort((a, b) => b.length - a.length);
    if (!ts.length) return h;
    const re = new RegExp('(' + ts.map(U.escapeRegex).join('|') + ')', 'gi');
    return h.replace(/(<[^>]*>)|([^<]+)/g, (m, tag, txt) => tag ? tag : txt.replace(re, '<mark>$1</mark>'));
  };

  UI.revisionBadges = (d) => {
    let s = '';
    if (d.revision) s += `<span class="badge text-bg-light border">Rev ${esc(d.revision)}</span> `;
    if (d.status === 'deleted') s += '<span class="badge text-bg-dark">Deleted</span> ';
    else {
      if (d.is_latest_revision && d.revision) s += '<span class="badge df-badge-latest">Latest</span> ';
      if (d.is_latest_approved) s += '<span class="badge text-bg-success-subtle text-success-emphasis border border-success-subtle">Latest Approved</span> ';
      if (d.is_superseded) s += '<span class="badge df-badge-super">Superseded</span> ';
    }
    if (d.approval_status && d.approval_status !== 'Unknown') {
      const c = { Approved: 'success', 'Pending Review': 'warning', Draft: 'secondary', Obsolete: 'dark' }[d.approval_status] || 'secondary';
      s += `<span class="badge text-bg-${c} bg-opacity-75">${esc(d.approval_status)}</span> `;
    }
    if (d.expires_at && d.expires_at < U.nowUtc() && d.status !== 'deleted') s += '<span class="badge text-bg-danger">Expired</span> ';
    return s;
  };

  /** One search-result / document row. */
  /** Engineering document category pill (Schematic Control, Enclosure, BOM, …). */
  UI.categoryBadge = (d) => {
    if (!d.doc_category || !DF.classifier) return '';
    const c = DF.classifier.byId(d.doc_category); if (!c) return '';
    const tip = (d.category_reason || []).join(', ');
    return `<span class="df-cat-badge" style="--c:${esc(c.color)}" title="${esc('Auto-classified' + (d.category_confidence ? ' (' + d.category_confidence + ' confidence)' : '') + (tip ? ': ' + tip : ''))}"><i class="bi ${esc(c.icon)}"></i>${esc(c.label)}</span>`;
  };

  UI.docRow = (d, { terms = [], selected = false, showSnippet = true } = {}) => `
    <div class="df-result ${selected ? 'selected' : ''}" data-doc="${esc(d.id)}">
      <div class="df-ficon">${UI.fileIcon(d.file_type)}</div>
      <div class="df-thumb d-none d-md-grid">${UI.fileIcon(d.file_type)}</div>
      <div class="flex-grow-1 min-w-0">
        <div class="d-flex align-items-center gap-2 flex-wrap">
          <a href="#/document/${esc(d.id)}" class="df-result-title">${UI.highlight(d.name, terms)}</a>${UI.revisionBadges(d)}${UI.categoryBadge(d)}
        </div>
        <div class="df-result-path">/${esc(d.path.split('/').slice(0, -1).join('/'))}${d.path.includes('/') ? '/' : ''}</div>
        ${showSnippet && d.snippet ? `<div class="df-result-snippet">${UI.highlight(d.snippet, terms)}</div>` : ''}
        <div class="df-result-meta">
          <span><i class="bi bi-calendar3"></i> Updated: ${U.formatDate(d.modified_at)}</span>
          <span><i class="bi bi-hdd"></i> ${U.formatBytes(d.size)}</span>
          <span><i class="bi ${UI.sourceIcon(d.source_type)}"></i> ${esc(d.source_name || '')}</span>
          ${d.project ? `<span><i class="bi bi-kanban"></i> ${esc(d.project)}</span>` : ''}
          ${d.document_number ? `<span><i class="bi bi-hash"></i> ${esc(d.document_number)}</span>` : ''}
          ${d.department ? `<span><i class="bi bi-building"></i> ${esc(d.department)}</span>` : ''}
        </div>
      </div>
      <div class="d-flex align-items-start gap-2 flex-shrink-0">
        <div class="btn-group">
          <button class="btn btn-sm btn-outline-secondary" data-act="preview" data-id="${esc(d.id)}">Preview</button>
          <button class="btn btn-sm btn-outline-secondary dropdown-toggle dropdown-toggle-split" data-bs-toggle="dropdown" aria-label="More actions"></button>
          <ul class="dropdown-menu dropdown-menu-end">
            <li><a class="dropdown-item" href="#/document/${esc(d.id)}"><i class="bi bi-info-circle me-2"></i>Details</a></li>
            <li><a class="dropdown-item" href="#/document/${esc(d.id)}?tab=revisions"><i class="bi bi-clock-history me-2"></i>Revision history</a></li>
            <li><button class="dropdown-item" data-act="download" data-id="${esc(d.id)}"><i class="bi bi-download me-2"></i>Download</button></li>
            <li><button class="dropdown-item" data-act="watch" data-id="${esc(d.id)}"><i class="bi bi-eye me-2"></i>Watch changes</button></li>
            <li><button class="dropdown-item" data-act="copy" data-path="${esc(d.path)}"><i class="bi bi-clipboard me-2"></i>Copy path</button></li>
          </ul>
        </div>
        <button class="btn btn-sm btn-link text-secondary p-1" data-act="fav" data-id="${esc(d.id)}" title="Add to favorites" aria-label="Add to favorites"><i class="bi bi-star fs-5"></i></button>
      </div>
    </div>`;

  /** Shared click handling for docRow actions inside a container. */
  UI.bindDocActions = (root) => {
    // Pages re-render into the same persistent container, so bind once per root:
    // replace any earlier handler instead of stacking another (which opened N previews per click).
    if (root._dfDocActions) root.removeEventListener('click', root._dfDocActions);
    root._dfDocActions = async (e) => {
      const b = e.target.closest('[data-act]'); if (!b || !root.contains(b)) return;
      const id = b.dataset.id;
      switch (b.dataset.act) {
        case 'preview': e.preventDefault(); UI.previewModal(id); break;
        case 'download': e.preventDefault(); UI.download(id); break;
        case 'fav': { e.preventDefault(); const r = await UI.call('POST', '/favorites', { document_id: id, watch: false }); if (r) { UI.toast('Added to favorites', 'success'); b.innerHTML = '<i class="bi bi-star-fill text-warning fs-5"></i>'; } break; }
        case 'watch': { e.preventDefault(); const r = await UI.call('POST', '/favorites', { document_id: id, watch: true }); if (r) UI.toast('Watching this document — changes will be highlighted in Notifications', 'success'); break; }
        case 'copy': e.preventDefault(); try { await navigator.clipboard.writeText(b.dataset.path); UI.toast('Path copied', 'success'); } catch (x) { UI.toast(b.dataset.path); } break;
        default: break;
      }
    };
    root.addEventListener('click', root._dfDocActions);
  };

  UI.download = async (id) => {
    const r = await UI.call('GET', `/documents/${id}/download`, null, { onAccessFixed: () => UI.download(id) });
    if (r) U.download(r.name, r.blob);
  };

  UI.renderPreview = (container, p) => {
    if (!p) { container.innerHTML = '<div class="df-empty"><i class="bi bi-exclamation-circle"></i>Preview unavailable</div>'; return; }
    const warn = p.access ? UI.accessHelp(p.access) + (p.text ? '<div class="fs-8 text-muted-2 mb-1"><i class="bi bi-info-circle"></i> Text saved in the index:</div>' : '')
      : p.warning ? `<div class="alert alert-warning py-2">${esc(p.warning)}</div>` : '';
    const note = p.note ? `<div class="alert alert-info py-2">${esc(p.note)}</div>` : '';
    if (p.kind === 'pdf') container.innerHTML = `<iframe class="df-preview-frame" src="${p.url}" title="PDF preview"></iframe>`;
    else if (p.kind === 'image') {
      container.innerHTML = `${p.note ? `<div class="alert alert-info py-2">${esc(p.note)}</div>` : ''}
        <div class="d-flex align-items-center gap-2 mb-2 fs-7"><div class="btn-group btn-group-sm" role="group" aria-label="Zoom">
          <button class="btn btn-outline-secondary active" data-zoom="fit" title="Fit to window"><i class="bi bi-arrows-angle-contract"></i> Fit</button>
          <button class="btn btn-outline-secondary" data-zoom="1" title="Actual size"><i class="bi bi-zoom-in"></i> 100%</button></div>
          <button class="btn btn-sm btn-outline-secondary" data-rotate title="Rotate 90°"><i class="bi bi-arrow-clockwise"></i></button>
          <span class="text-muted-2 ms-auto" data-size></span></div>
        <div class="df-image-view" data-view><img src="${p.url}" alt="${esc(p.name || 'Preview')}" data-img></div>`;
      const img = container.querySelector('[data-img]'), view = container.querySelector('[data-view]');
      let rot = 0;
      img.onload = () => { container.querySelector('[data-size]').textContent = `${(p.width || img.naturalWidth).toLocaleString()} × ${(p.height || img.naturalHeight).toLocaleString()} px`; };
      img.onerror = () => { view.innerHTML = '<div class="df-empty"><i class="bi bi-image"></i>This image could not be displayed. Use Download to open it.</div>'; };
      const zoom = (z) => { view.classList.toggle('actual', z === '1'); container.querySelectorAll('[data-zoom]').forEach(b => b.classList.toggle('active', b.dataset.zoom === z)); };
      container.querySelectorAll('[data-zoom]').forEach(b => b.onclick = () => zoom(b.dataset.zoom));
      img.onclick = () => zoom(view.classList.contains('actual') ? 'fit' : '1');
      container.querySelector('[data-rotate]').onclick = () => { rot = (rot + 90) % 360; img.style.transform = rot ? `rotate(${rot}deg)` : ''; };
    }
    else if (p.kind === 'table') {
      container.innerHTML = warn + (p.tables || []).map(t => `<h6 class="mt-2">${esc(t.name)}</h6><div class="df-table-wrap"><table class="table table-sm table-bordered table-striped mb-3"><tbody>${t.rows.map(r => `<tr>${r.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`).join('');
    } else if (p.kind === 'text') container.innerHTML = warn + note + (p.access && !p.text ? '' : `<div class="df-preview-text">${esc(p.text || '(no extractable text)')}</div>`);
    else container.innerHTML = note + '<div class="df-empty"><i class="bi bi-file-earmark"></i>No preview</div>';
    if (p.url) container._revoke = p.url;
  };

  let previewBusy = false;
  UI.previewModal = async (id) => {
    // One preview at a time: ignore repeat clicks while one is opening or open.
    if (previewBusy || document.querySelector('.modal.show [data-pv]')) return;
    previewBusy = true;
    let doc;
    try { doc = await UI.call('GET', `/documents/${id}`); } finally { previewBusy = false; }
    if (!doc) return;
    const d = UI.modal({
      title: `${UI.fileIcon(doc.file_type)} ${esc(doc.name)} ${UI.revisionBadges(doc)}`, size: 'xl',
      body: '<div data-pv><div class="text-center p-5"><div class="spinner-border text-primary"></div></div></div>',
      footer: `<a class="btn btn-light" href="#/document/${esc(id)}" data-bs-dismiss="modal">Details</a>${doc.can_download && doc.status !== 'deleted' ? '<button class="btn btn-primary" data-dl><i class="bi bi-download"></i> Download</button>' : ''}`
    });
    if (d.el.querySelector('[data-dl]')) d.el.querySelector('[data-dl]').onclick = () => UI.download(id);
    const pv = d.el.querySelector('[data-pv]');
    if (!doc.can_preview) { pv.innerHTML = UI.roleBlocked('preview'); return; }
    const load = async () => {
      const p = await UI.call('GET', `/documents/${id}/preview`);
      UI.renderPreview(pv, p);
      UI.bindAccessHelp(pv, p && p.access, load);
    };
    await load();
    d.el.addEventListener('df:closed', () => { if (pv._revoke) URL.revokeObjectURL(pv._revoke); });
  };

  UI.pagination = (total, page, pageSize) => {
    const pages = Math.max(1, Math.ceil(total / pageSize));
    if (pages <= 1) return '';
    const btn = (p, label, dis, act) => `<li class="page-item ${dis ? 'disabled' : ''} ${act ? 'active' : ''}"><button class="page-link" data-page="${p}">${label}</button></li>`;
    let s = btn(page - 1, '<i class="bi bi-chevron-left"></i>', page <= 1);
    const from = Math.max(1, page - 2), to = Math.min(pages, from + 4);
    for (let p = from; p <= to; p++) s += btn(p, p, false, p === page);
    s += btn(page + 1, '<i class="bi bi-chevron-right"></i>', page >= pages);
    return `<nav class="d-flex align-items-center justify-content-center gap-3 py-2"><ul class="pagination pagination-sm mb-0">${s}</ul><span class="fs-7 text-muted-2">Go to: <input type="number" min="1" max="${pages}" value="${page}" class="form-control form-control-sm d-inline-block" style="width:64px" data-goto> of ${pages}</span></nav>`;
  };

  UI.empty = (icon, text, extra = '') => `<div class="df-empty"><i class="bi ${icon}"></i>${esc(text)}${extra}</div>`;

  UI.notifIcon = (type) => {
    const t = DF.NOTIFICATION_TYPES[type] || { icon: 'bi-bell', color: 'secondary' };
    return `<span class="ic bg-${t.color}"><i class="bi ${t.icon}"></i></span>`;
  };

  UI.initials = (name) => String(name || '?').split(/\s+/).map(x => x[0]).join('').slice(0, 2).toUpperCase();

  DF.ui = UI;
})();
