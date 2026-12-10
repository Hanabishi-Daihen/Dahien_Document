/* Document Detail, Preview, Revision History and Compare */
(function () {
  'use strict';
  const UI = DF.ui, esc = UI.esc, U = DF.util;

  async function compareModal(a, b) {
    const r = await UI.call('POST', '/documents/compare', { a, b }); if (!r) return;
    UI.modal({
      title: '<i class="bi bi-layout-split"></i> Compare documents', size: 'xl',
      body: `<div class="row g-2 mb-2"><div class="col"><div class="alert alert-danger py-2 mb-0"><b>A:</b> ${esc(r.a.name)}</div></div><div class="col"><div class="alert alert-success py-2 mb-0"><b>B:</b> ${esc(r.b.name)}</div></div></div>
        <table class="table table-sm"><thead><tr><th>Field</th><th>A</th><th>B</th></tr></thead><tbody>${r.metadata.map(m => `<tr class="${m.changed ? 'table-warning' : ''}"><td>${esc(m.field)}</td><td class="text-break">${esc(m.a == null ? '-' : m.a)}</td><td class="text-break">${esc(m.b == null ? '-' : m.b)}</td></tr>`).join('')}</tbody></table>
        <h6>Content changes <span class="badge text-bg-success">+${r.stats.added}</span> <span class="badge text-bg-danger">-${r.stats.removed}</span> <span class="badge text-bg-light border">${r.stats.same} unchanged lines</span></h6>
        <div class="df-diff">${r.diff.length ? r.diff.map(x => `<div class="${x.op === '+' ? 'add' : 'del'}">${x.op} ${esc(x.t)}</div>`).join('') : '<div class="p-3 text-muted-2">No text differences detected.</div>'}</div>`
    });
  }
  DF.compareModal = compareModal;

  DF.pages.document = {
    title: 'Document',
    async render(el, params, id) {
      const d = await UI.call('GET', `/documents/${id}`);
      if (!d) { el.innerHTML = UI.empty('bi-file-earmark-x', 'Document not found or access denied.'); return; }
      const tab = params.tab || 'overview';
      const row = (k, v) => `<tr><th class="text-muted-2 fw-normal" style="width:34%">${k}</th><td class="text-break">${v}</td></tr>`;
      const fmtList = (a) => (a && a.length ? a.map(x => `<span class="badge text-bg-light border me-1">${esc(x)}</span>`).join('') : '-');
      el.innerHTML = `
        <nav class="fs-7 mb-2"><button type="button" class="btn btn-link btn-sm p-0" data-back><i class="bi bi-arrow-left"></i> Back</button></nav>
        <div class="df-card mb-3"><div class="df-card-body d-flex gap-3 align-items-start flex-wrap">
          <div style="font-size:2.6rem">${UI.fileIcon(d.file_type)}</div>
          <div class="flex-grow-1 min-w-0">
            <h1 class="df-page-title text-break">${esc(d.name)}</h1>
            <div class="mt-1">${UI.revisionBadges(d)}</div>
            <div class="df-result-path mt-1"><i class="bi ${UI.sourceIcon(d.source_type)}"></i> ${esc(d.source_name)} › /${esc(d.path)}</div>
          </div>
          <div class="d-flex gap-2 flex-wrap">
            ${d.can_download && d.status !== 'deleted' ? '<button class="btn btn-primary" data-dl><i class="bi bi-download"></i> Download</button>' : ''}
            ${d.web_url ? `<a class="btn btn-outline-primary" href="${esc(d.web_url)}" target="_blank" rel="noopener noreferrer"><i class="bi bi-box-arrow-up-right"></i> Open in M365</a>` : ''}
            <button class="btn btn-outline-secondary" data-fav>${d.favorite ? '<i class="bi bi-star-fill text-warning"></i> Favorited' : '<i class="bi bi-star"></i> Favorite'}</button>
            <button class="btn btn-outline-secondary" data-watch>${d.favorite && d.favorite.watch ? '<i class="bi bi-eye-fill text-primary"></i> Watching' : '<i class="bi bi-eye"></i> Watch'}</button>
            <button class="btn btn-outline-secondary" data-copy title="Copy path"><i class="bi bi-clipboard"></i></button>
          </div>
        </div></div>
        ${d.is_superseded ? `<div class="alert alert-warning"><i class="bi bi-layers"></i> This revision is <b>superseded</b>. <a href="#/document/${esc(d.superseded_by)}">Open the latest revision</a>.</div>` : ''}
        ${d.status === 'deleted' ? `<div class="alert alert-dark"><i class="bi bi-trash"></i> This file was removed from its source on ${U.formatDate(d.deleted_at)}. Metadata is kept for history.</div>` : ''}
        <ul class="nav nav-tabs mb-3" role="tablist">
          ${[['overview', 'Overview'], ['preview', 'Preview'], ['revisions', 'Revision History'], ['content', 'Extracted Text'], ['ai', 'AI Summary']].map(([k, l]) => `<li class="nav-item"><button class="nav-link ${tab === k ? 'active' : ''}" data-tab="${k}">${l}</button></li>`).join('')}
        </ul>
        <div data-pane></div>`;

      const pane = el.querySelector('[data-pane]');
      const panes = {
        overview: () => {
          pane.innerHTML = `<div class="row g-3"><div class="col-lg-7"><div class="df-card"><div class="df-card-header"><h6>Metadata</h6></div><table class="table table-sm mb-0"><tbody>
            ${row('Title', esc(d.title || '-'))}${row('Document Number', fmtList(d.document_numbers))}${row('Project', fmtList(d.project_numbers))}
            ${row('Document Category', d.doc_category ? `${UI.categoryBadge(d)} <span class="fs-8 text-muted-2">${esc(d.category_confidence || '')} confidence${(d.category_reason || []).length ? ' · ' + esc(d.category_reason.join(', ')) : ''}</span>` : '<span class="text-muted-2">Unclassified</span>')}
            ${row('Revision', esc(d.revision || '-'))}${row('Approval Status', esc(d.approval_status))}${row('Department', esc(d.department || '-'))}
            ${row('Owner / Author', esc(d.owner || '-'))}${row('Last Modified By', esc(d.last_modified_by || '-'))}
            ${row('Date Created', d.created_at ? U.formatDate(d.created_at) : '<span class="text-muted-2">Not available from source</span>')}
            ${row('Date Modified', U.formatDate(d.modified_at))}${row('Date Indexed', U.formatDate(d.indexed_at))}${row('First Seen', U.formatDate(d.first_seen_at))}
            ${row('Expires', d.expires_at ? U.formatDate(d.expires_at, false) : '-')}
            ${row('File Type / Size', `${esc(d.ext.toUpperCase())} · ${U.formatBytes(d.size)}${d.page_count ? ' · ' + d.page_count + ' pages' : ''}`)}
            ${row('Content Hash', `<code class="fs-8">${esc(d.content_hash || '-')}</code>`)}
            ${row('Extraction', esc(d.extraction_method || '-'))}
            ${row('Tags', `<span data-tags>${fmtList(d.tags)}</span> ${DF.authz.can('indexing.run') ? '<button class="btn btn-link btn-sm p-0 ms-1" data-edit-tags>Edit</button>' : ''}`)}
          </tbody></table></div></div>
          <div class="col-lg-5"><div class="df-card"><div class="df-card-header"><h6>Revision status</h6></div><div class="df-card-body fs-7">
            <div class="mb-1">${d.is_latest_revision ? '<i class="bi bi-check-circle-fill text-success"></i> Latest Revision' : '<i class="bi bi-dash-circle text-secondary"></i> Not the latest revision'}</div>
            <div class="mb-1">${d.is_latest_modified ? '<i class="bi bi-check-circle-fill text-success"></i> Latest Modified in its family' : '<i class="bi bi-dash-circle text-secondary"></i> A newer modified file exists in its family'}</div>
            <div class="mb-1">${d.is_latest_approved ? '<i class="bi bi-patch-check-fill text-success"></i> Latest Approved Revision' : '<i class="bi bi-dash-circle text-secondary"></i> Not the latest approved revision'}</div>
            <div class="mt-2 text-muted-2">Revision, approval status, project and document number are detected from the file name, folder and content using the rules in Admin → Settings → Metadata.</div>
          </div></div></div></div>`;
          const et = pane.querySelector('[data-edit-tags]');
          if (et) et.onclick = async () => {
            const v = await UI.prompt('Tags (comma separated)', { title: 'Edit tags', value: (d.tags || []).join(', ') });
            if (v == null) return;
            const r = await UI.call('PUT', `/documents/${d.id}/tags`, { tags: v.split(',') });
            if (r) { d.tags = r; pane.querySelector('[data-tags]').innerHTML = fmtList(r); UI.toast('Tags saved', 'success'); }
          };
        },
        preview: async () => {
          if (!d.can_preview) { pane.innerHTML = UI.roleBlocked('preview'); return; }
          pane.innerHTML = '<div class="text-center p-5"><div class="spinner-border text-primary"></div></div>';
          const p = await UI.call('GET', `/documents/${d.id}/preview`);
          UI.renderPreview(pane, p);
          if (pane._revoke) { const url = pane._revoke; pane._revoke = null; DF.shell.onLeave(() => URL.revokeObjectURL(url)); }
          UI.bindAccessHelp(pane, p && p.access, () => panes.preview());
        },
        revisions: async () => {
          const r = await UI.call('GET', `/documents/${d.id}/versions`); if (!r) return;
          pane.innerHTML = `
            <div class="df-card mb-3"><div class="df-card-header"><h6>Revisions in this document family</h6><span class="fs-7 text-muted-2">Files with the same base name (revision tokens removed)</span>
              <button class="btn btn-sm btn-primary ms-auto" data-cmp disabled><i class="bi bi-layout-split"></i> Compare selected</button></div>
              <div class="table-responsive"><table class="table table-hover mb-0 align-middle"><thead><tr><th></th><th>File</th><th>Revision</th><th>Status</th><th>Modified</th><th>Size</th><th>Source</th></tr></thead><tbody>
              ${r.family.map(x => `<tr class="${x.id === d.id ? 'table-primary' : ''}"><td><input type="checkbox" class="form-check-input" data-sel="${esc(x.id)}" aria-label="Select for compare"></td><td><a href="#/document/${esc(x.id)}">${esc(x.name)}</a><div class="fs-8 text-muted-2">${esc(x.path)}</div></td><td>${esc(x.revision || '-')}</td><td>${UI.revisionBadges(x)}</td><td class="fs-7">${U.formatDate(x.modified_at)}</td><td class="fs-7">${U.formatBytes(x.size)}</td><td class="fs-7">${esc(x.source_name)}</td></tr>`).join('')}
              </tbody></table></div></div>
            <div class="df-card"><div class="df-card-header"><h6>Change history of this file</h6></div><div class="table-responsive"><table class="table table-sm mb-0"><thead><tr><th>#</th><th>Change</th><th>Revision</th><th>Modified</th><th>Indexed</th><th>Size</th><th>Hash</th></tr></thead><tbody>
              ${r.versions.map(v => `<tr><td>${v.version_no}</td><td><span class="badge text-bg-${{ created: 'success', modified: 'primary', deleted: 'dark', restored: 'info' }[v.change_type] || 'secondary'}">${esc(v.change_type)}</span></td><td>${esc(v.revision || '-')}</td><td class="fs-7">${U.formatDate(v.modified_at)}</td><td class="fs-7">${U.formatDate(v.indexed_at)}</td><td class="fs-7">${U.formatBytes(v.size)}</td><td><code class="fs-8">${esc((v.content_hash || '').slice(0, 22))}…</code></td></tr>`).join('')}
            </tbody></table></div></div>`;
          const btn = pane.querySelector('[data-cmp]');
          const sel = () => Array.from(pane.querySelectorAll('[data-sel]:checked')).map(i => i.dataset.sel);
          pane.querySelectorAll('[data-sel]').forEach(i => i.onchange = () => { btn.disabled = sel().length !== 2; });
          btn.onclick = () => { const [a, b] = sel(); compareModal(a, b); };
        },
        content: () => {
          pane.innerHTML = `<div class="df-card"><div class="df-card-header"><h6>Indexed text</h6><span class="fs-7 text-muted-2">${esc(d.content_method || '')} · first 3,000 characters</span></div><div class="df-card-body"><div class="df-preview-text">${esc(d.content_preview || '(no text extracted)')}</div></div></div>`;
        },
        ai: () => {
          if (!DF.aiPolicy.allowDoc(d)) {
            pane.innerHTML = `<div class="alert alert-warning d-flex gap-2"><i class="bi bi-shield-lock fs-4"></i><div><b>AI is not available for this document.</b><br>${esc(DF.aiPolicy.reason(d))} The AI provider in use is a cloud service. Search, preview and download work as usual.</div></div>`;
            return;
          }
          pane.innerHTML = `<div class="row g-3"><div class="col-lg-6"><div class="df-card h-100"><div class="df-card-header"><h6><i class="bi bi-stars text-primary"></i> Summarize document</h6></div><div class="df-card-body"><p class="fs-7 text-muted-2">Read-only summary generated by the configured AI with citations to pages of this document.</p><button class="btn btn-primary" data-sum ${DF.settings.get().ai.enabled ? '' : 'disabled'}>Summarize</button><div class="mt-3" data-sumout></div></div></div></div><div class="col-lg-6" data-ask></div></div>`;
          const b = pane.querySelector('[data-sum]');
          b.onclick = async () => {
            const out = pane.querySelector('[data-sumout]'); out.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Summarizing…'; b.disabled = true;
            const r = await DF.api.post('/ai/summarize', { document_id: d.id }); b.disabled = false;
            out.innerHTML = r.ok ? `<div class="df-msg assistant mw-100">${DF.aiPanel.renderAnswer({ content: r.data.answer, citations: r.data.citations, verified: r.data.verified })}</div>` : `<div class="text-danger">${esc(r.error)}</div>`;
          };
          DF.aiPanel(pane.querySelector('[data-ask]'), { documentIds: [d.id] });
        }
      };
      el.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => { el.querySelectorAll('[data-tab]').forEach(x => x.classList.toggle('active', x === b)); panes[b.dataset.tab](); history.replaceState(null, '', `#/document/${d.id}?tab=${b.dataset.tab}`); });
      (panes[tab] || panes.overview)();

      el.querySelector('[data-back]').onclick = () => DF.shell.back();
      const dl = el.querySelector('[data-dl]'); if (dl) dl.onclick = () => UI.download(d.id);
      el.querySelector('[data-copy]').onclick = async () => { try { await navigator.clipboard.writeText(d.path); UI.toast('Path copied', 'success'); } catch (e) { UI.toast(d.path); } };
      el.querySelector('[data-fav]').onclick = async () => {
        if (d.favorite) { await UI.call('DELETE', `/favorites/${d.favorite.id}`); } else { await UI.call('POST', '/favorites', { document_id: d.id, watch: false }); }
        DF.shell.reload();
      };
      el.querySelector('[data-watch]').onclick = async () => { await UI.call('POST', '/favorites', { document_id: d.id, watch: !(d.favorite && d.favorite.watch) }); DF.shell.reload(); };
    }
  };
})();
