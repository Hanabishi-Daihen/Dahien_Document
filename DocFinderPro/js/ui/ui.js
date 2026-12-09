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
  UI.call = async (method, path, body, { quiet = false } = {}) => {
    const fn = { GET: DF.api.get, POST: DF.api.post, PUT: DF.api.put, DELETE: DF.api.del }[method];
    const r = method === 'GET' ? await fn(path, body) : await fn(path, body);
    if (!r.ok) { if (!quiet && r.status !== 401) UI.toast(r.error, r.status >= 500 ? 'danger' : 'warning'); return null; }
    return r.data;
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
    root.addEventListener('click', async (e) => {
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
    });
  };

  UI.download = async (id) => {
    const r = await UI.call('GET', `/documents/${id}/download`);
    if (r) U.download(r.name, r.blob);
  };

  UI.renderPreview = (container, p) => {
    if (!p) { container.innerHTML = '<div class="df-empty"><i class="bi bi-exclamation-circle"></i>Preview unavailable</div>'; return; }
    const warn = p.warning ? `<div class="alert alert-warning py-2">${esc(p.warning)}${p.connect_source ? `<div class="mt-2"><button class="btn btn-sm btn-warning" data-connect-src="${esc(p.connect_source.id)}"><i class="bi bi-plug"></i> Allow this PC to open files from "${esc(p.connect_source.name)}"</button> <span class="fs-8">Select the same folder once (e.g. the \\\\server\\share path).</span></div>` : ''}</div>` : '';
    const note = p.note ? `<div class="alert alert-info py-2">${esc(p.note)}</div>` : '';
    if (p.kind === 'pdf') container.innerHTML = `<iframe class="df-preview-frame" src="${p.url}" title="PDF preview"></iframe>`;
    else if (p.kind === 'image') container.innerHTML = `<div class="text-center"><img src="${p.url}" class="img-fluid border rounded" alt="Preview"></div>`;
    else if (p.kind === 'table') {
      container.innerHTML = warn + (p.tables || []).map(t => `<h6 class="mt-2">${esc(t.name)}</h6><div class="df-table-wrap"><table class="table table-sm table-bordered table-striped mb-3"><tbody>${t.rows.map(r => `<tr>${r.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`).join('');
    } else if (p.kind === 'text') container.innerHTML = warn + note + `<div class="df-preview-text">${esc(p.text || '(no extractable text)')}</div>`;
    else container.innerHTML = note + '<div class="df-empty"><i class="bi bi-file-earmark"></i>No preview</div>';
    if (p.url) container._revoke = p.url;
  };

  UI.previewModal = async (id) => {
    const doc = await UI.call('GET', `/documents/${id}`); if (!doc) return;
    const d = UI.modal({
      title: `${UI.fileIcon(doc.file_type)} ${esc(doc.name)} ${UI.revisionBadges(doc)}`, size: 'xl',
      body: '<div data-pv><div class="text-center p-5"><div class="spinner-border text-primary"></div></div></div>',
      footer: `<a class="btn btn-light" href="#/document/${esc(id)}" data-bs-dismiss="modal">Details</a><button class="btn btn-primary" data-dl><i class="bi bi-download"></i> Download</button>`
    });
    d.el.querySelector('[data-dl]').onclick = () => UI.download(id);
    const pv = d.el.querySelector('[data-pv]');
    const load = async () => {
      const p = await UI.call('GET', `/documents/${id}/preview`);
      UI.renderPreview(pv, p);
      const cb = pv.querySelector('[data-connect-src]');
      if (cb) cb.onclick = async () => { if (await UI.call('POST', `/admin/sources/${cb.dataset.connectSrc}/connect`, {})) { UI.toast('Folder connected on this PC', 'success'); load(); } };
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
