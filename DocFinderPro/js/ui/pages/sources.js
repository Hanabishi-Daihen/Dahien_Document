/* Source Management */
(function () {
  'use strict';
  const UI = DF.ui, esc = UI.esc, U = DF.util;

  function accessModal(s, users) {
    const d = UI.modal({
      title: `Access — ${esc(s.name)}`, size: 'md',
      body: `<p class="fs-7 text-muted-2">Leave everything unchecked to allow all users. Administrators always have access. File-level permissions of Windows / Microsoft 365 still apply on top of this.</p>
        <div class="fw-semibold mb-1">Roles</div>${Object.entries(DF.ROLES).filter(([k]) => k !== 'admin').map(([k, r]) => `<div class="form-check"><input class="form-check-input" type="checkbox" value="${k}" id="ar-${k}" data-role ${(s.allowed_roles || []).includes(k) ? 'checked' : ''}><label class="form-check-label" for="ar-${k}">${esc(r.label)}</label></div>`).join('')}
        <div class="fw-semibold mt-2 mb-1">Specific users</div>${users.map(u => `<div class="form-check"><input class="form-check-input" type="checkbox" value="${esc(u.id)}" id="au-${esc(u.id)}" data-user ${(s.allowed_users || []).includes(u.id) ? 'checked' : ''}><label class="form-check-label" for="au-${esc(u.id)}">${esc(u.display_name)} (@${esc(u.username)})</label></div>`).join('')}`,
      footer: '<button class="btn btn-light" data-bs-dismiss="modal">Cancel</button><button class="btn btn-primary" data-save>Save</button>'
    });
    d.el.querySelector('[data-save]').onclick = async () => {
      const roles = Array.from(d.el.querySelectorAll('[data-role]:checked')).map(i => i.value);
      const us = Array.from(d.el.querySelectorAll('[data-user]:checked')).map(i => i.value);
      if (await UI.call('PUT', `/admin/sources/${s.id}`, { allowed_roles: roles, allowed_users: us })) { d.close(); UI.toast('Access updated', 'success'); DF.shell.reload(); }
    };
  }

  // ---------- Index scope + analysis ----------
  const MODE_INFO = {
    important: ['Important documents only', 'Recommended for large shares. Opens only files whose <b>name or folder</b> matches a document category (Schematic, BOM, Order, …). All other files are still found by name, folder and project.'],
    all: ['All readable files', 'Opens every PDF / Excel / Word file to search inside it. Slowest on large shares.'],
    none: ['Never open files', 'Fastest. Files are found by name, folder and project only.']
  };
  const READABLE_TYPES = () => Object.entries(DF.FILE_TYPES).filter(([, t]) => t.exts.some(e => DF.extractors.EXTRACTABLE.has(e)));
  const gb = (b) => U.formatBytes(b || 0);
  const scopeSummary = (s) => {
    const sc = s.scope_effective || {}; const bits = [];
    if ((sc.fileTypes || []).length) bits.push('Sync: ' + sc.fileTypes.map(t => (DF.FILE_TYPES[t] || {}).label || t).join(', '));
    bits.push(MODE_INFO[sc.content] ? MODE_INFO[sc.content][0] : sc.content);
    if ((sc.skipFolders || []).length) bits.push(`${sc.skipFolders.length} folder rule${sc.skipFolders.length > 1 ? 's' : ''} skipped`);
    if ((sc.skipExtensions || []).length) bits.push('skip .' + sc.skipExtensions.join(', .'));
    return bits.join(' · ') + (s.scope_inherited ? ' (default)' : '');
  };

  function planTiles(plan, note) {
    if (!plan) return '';
    const tile = (cls, icon, label, v, hint) => `<div class="col-4"><div class="border rounded p-2 h-100 ${cls}"><div class="fs-8 text-muted-2"><i class="bi ${icon}"></i> ${label}</div><div class="fw-semibold">${(v.files || 0).toLocaleString()} files</div><div class="fs-8">${gb(v.bytes)} ${hint}</div></div></div>`;
    return `<div class="row g-2 mb-1" data-plan>${tile('df-plan-read', 'bi-file-earmark-text', 'Read content', plan.content, 'to download')}${tile('', 'bi-tag', 'Name &amp; metadata only', plan.meta, 'not opened')}${tile('', 'bi-slash-circle', 'Not indexed', plan.skip, 'skipped')}</div>${note ? `<div class="fs-8 text-muted-2">${note}</div>` : ''}`;
  }

  function analysisHtml(a) {
    if (!a) return `<p class="fs-7 text-muted-2 mb-2">Lists every file of this source <b>without opening any file</b> (name, size and date only) and shows what the scope on the left would read. On a large share this takes a few minutes.</p>`;
    const folderRows = a.folders.slice(0, 25).map(f => `<tr><td class="text-truncate" style="max-width:260px" title="${esc(f.path)}">${f.depth > 1 ? '<span class="text-muted-2 ms-2">└ </span>' : ''}${esc(f.depth > 1 ? f.path.split('/').pop() : f.path)}</td><td class="text-end">${f.files.toLocaleString()}</td><td class="text-end text-nowrap">${gb(f.bytes)}</td><td class="text-end"><button class="btn btn-link btn-sm p-0" data-skipdir="${esc(f.path)}" title="Do not index this folder">Skip</button></td></tr>`).join('');
    return `<div class="fs-7 mb-2"><b>${a.files.toLocaleString()}</b> files · <b>${gb(a.bytes)}</b> · analysed ${U.timeAgo(a.at)} in ${Math.round(a.elapsed_ms / 1000)} s${a.complete ? '' : ' <span class="badge text-bg-warning">stopped early</span>'}</div>
      <div data-plan-box>${planTiles(a.plan)}</div>
      <div class="row g-3 mt-1">
        <div class="col-md-6"><div class="fw-semibold fs-7 mb-1">By file type</div><table class="table table-sm fs-7 mb-0"><thead><tr><th>Type</th><th class="text-end">Files</th><th class="text-end">Size</th></tr></thead><tbody>
          ${a.types.map(t => `<tr><td>${UI.fileIcon(t.type)} ${esc(t.label)}${t.readable ? '' : ' <span class="fs-8 text-muted-2">(never opened)</span>'}</td><td class="text-end">${t.files.toLocaleString()}</td><td class="text-end text-nowrap">${gb(t.bytes)}</td></tr>`).join('')}</tbody></table>
          <div class="fw-semibold fs-7 mt-2 mb-1">Extensions</div><div class="fs-8">${a.exts.map(e => `<span class="badge text-bg-light border me-1 mb-1">.${esc(e.ext)} ${e.files.toLocaleString()} · ${gb(e.bytes)}</span>`).join('')}</div>
          ${a.categories.length ? `<div class="fw-semibold fs-7 mt-2 mb-1">Important documents found by name/folder</div><div>${a.categories.map(c => `${UI.categoryBadge({ doc_category: c.id })} <span class="fs-8 me-2">${c.files.toLocaleString()}</span>`).join('')}</div>` : ''}</div>
        <div class="col-md-6"><div class="fw-semibold fs-7 mb-1">Largest folders</div><div class="df-table-wrap" style="max-height:320px"><table class="table table-sm fs-7 mb-0"><thead><tr><th>Folder</th><th class="text-end">Files</th><th class="text-end">Size</th><th></th></tr></thead><tbody>${folderRows}</tbody></table></div></div>
      </div>
      ${a.warnings && a.warnings.length ? `<div class="fs-8 text-warning mt-2">${a.warnings.length} folder(s) could not be read, e.g. ${esc(a.warnings[0])}</div>` : ''}`;
  }

  function scopeModal(s) {
    const sc = s.scope_effective;
    const d = UI.modal({
      title: `Index scope — ${esc(s.name)}`, size: 'xl',
      body: `<div class="row g-4">
        <div class="col-lg-5"><form data-scope>
          <div class="form-check form-switch mb-2"><input class="form-check-input" type="checkbox" id="sc-inh" name="inherit" ${s.scope_inherited ? 'checked' : ''}><label class="form-check-label fs-7" for="sc-inh">Use the default scope from Settings</label></div>
          <fieldset data-fields>
          <div class="fw-semibold mb-1">File types to sync</div>
          <div class="d-flex flex-wrap gap-3 fs-7">${Object.entries(DF.FILE_TYPES).filter(([k]) => k !== 'other').concat([['other', DF.FILE_TYPES.other]]).map(([k, t]) => `<div class="form-check"><input class="form-check-input" type="checkbox" name="fileTypes" value="${k}" id="sft-${k}" ${!(sc.fileTypes || []).length || sc.fileTypes.includes(k) ? 'checked' : ''}><label class="form-check-label" for="sft-${k}">${UI.fileIcon(k)} ${esc(t.label)}</label></div>`).join('')}</div>
          <div class="fs-8 text-muted-2 mt-1 mb-3">Unticked types are not synced at all (not even their names) and are removed from the index at the next sync. The files on the server are not touched.</div>
          <div class="fw-semibold mb-1">Which files are opened to search inside them?</div>
          ${['important', 'all', 'none'].map(m => `<label class="df-scope-opt d-block border rounded p-2 mb-2"><input class="form-check-input me-1" type="radio" name="content" value="${m}" ${sc.content === m ? 'checked' : ''}> <b>${MODE_INFO[m][0]}</b><div class="fs-8 text-muted-2 ms-4">${MODE_INFO[m][1]}</div></label>`).join('')}
          <div class="fw-semibold mt-3 mb-1">File types whose text may be read</div>
          <div class="d-flex flex-wrap gap-3 fs-7">${READABLE_TYPES().map(([k, t]) => `<div class="form-check"><input class="form-check-input" type="checkbox" name="contentTypes" value="${k}" id="sct-${k}" ${(sc.contentTypes || []).includes(k) ? 'checked' : ''}><label class="form-check-label" for="sct-${k}">${esc(t.label)} <span class="text-muted-2">(${t.exts.filter(e => DF.extractors.EXTRACTABLE.has(e)).map(e => '.' + e).join(' ')})</span></label></div>`).join('')}</div>
          <div class="fs-8 text-muted-2 mt-1">Images, DWG and old .xls/.doc files are never opened — they are always found by name, folder and date.</div>
          <label class="form-label fw-semibold mt-3 mb-1">Folders not indexed at all <span class="fw-normal fs-8 text-muted-2">(one per line · a folder name anywhere, or a path from the top of the source · * = anything)</span></label>
          <textarea class="form-control font-monospace fs-7" rows="4" name="skipFolders" placeholder="Backup&#10;*Old*&#10;Photos&#10;2015/Archive">${esc((sc.skipFolders || []).join('\n'))}</textarea>
          <label class="form-label fw-semibold mt-3 mb-1">File types not indexed at all <span class="fw-normal fs-8 text-muted-2">(extensions, comma separated)</span></label>
          <input class="form-control fs-7" name="skipExtensions" placeholder="bak, zip" value="${esc((sc.skipExtensions || []).join(', '))}">
          </fieldset>
        </form></div>
        <div class="col-lg-7"><div class="d-flex align-items-center mb-2"><h6 class="mb-0"><i class="bi bi-bar-chart"></i> Source analysis</h6>
          <button class="btn btn-sm btn-outline-primary ms-auto" data-analyze ${s.status.state === 'online' ? '' : 'disabled title="Connect the source first"'}><i class="bi bi-search"></i> ${s.analysis ? 'Analyze again' : 'Analyze this source'}</button></div>
          <div data-progress class="d-none alert alert-light border fs-7"></div>
          <div data-analysis>${analysisHtml(s.analysis)}</div>
          ${s.status.state !== 'online' ? `<div class="fs-8 text-muted-2">Connect the source to analyse it (${esc(s.status.message)}).</div>` : ''}
        </div></div>`,
      footer: `<span class="fs-8 text-muted-2 me-auto">Applies from the next sync. Files that move to another level are re-processed; files in skipped folders are removed from the index (not from the server).</span><button class="btn btn-light" data-bs-dismiss="modal">Cancel</button><button class="btn btn-primary" data-save>Save scope</button>`
    });
    const f = d.el.querySelector('[data-scope]');
    const read = () => ({
      fileTypes: (() => { const all = f.querySelectorAll('[name=fileTypes]'); const on = Array.from(all).filter(i => i.checked).map(i => i.value); return on.length === all.length ? [] : on; })(),
      content: (f.querySelector('[name=content]:checked') || {}).value || 'all',
      contentTypes: Array.from(f.querySelectorAll('[name=contentTypes]:checked')).map(i => i.value),
      skipFolders: f.skipFolders.value.split('\n').map(x => x.trim()).filter(Boolean),
      skipExtensions: f.skipExtensions.value.split(/[,;\s]+/).map(x => x.trim()).filter(Boolean)
    });
    const syncInherit = () => { f.querySelector('[data-fields]').disabled = f.inherit.checked; };
    // at least one file type must stay ticked (an empty list would mean "every type")
    f.querySelectorAll('[name=fileTypes]').forEach(i => i.addEventListener('change', () => { if (!f.querySelector('[name=fileTypes]:checked')) { i.checked = true; UI.toast('Keep at least one file type to sync', 'warning'); } }));
    let haveItems = false;
    const estimate = U.debounce(async () => {
      const box = d.el.querySelector('[data-plan-box]'); if (!box) return;
      const scope = f.inherit.checked ? DF.settings.get().indexing.scope : read();
      const r = await DF.api.request('POST', `/admin/sources/${s.id}/scope/estimate`, { scope });
      if (r.ok && r.data) { haveItems = true; box.innerHTML = planTiles(r.data, 'Updates as you change the scope.'); }
      else if (!haveItems) box.innerHTML = planTiles(s.analysis && s.analysis.plan, 'Showing the saved scope. Analyze again to preview changes live.');
    }, 250);
    f.addEventListener('input', estimate); f.addEventListener('change', () => { syncInherit(); estimate(); });
    syncInherit(); estimate();
    const bindSkip = () => d.el.querySelectorAll('[data-skipdir]').forEach(b => b.onclick = () => {
      f.inherit.checked = false; syncInherit();
      const lines = f.skipFolders.value.split('\n').map(x => x.trim()).filter(Boolean);
      if (!lines.includes(b.dataset.skipdir)) lines.push(b.dataset.skipdir);
      f.skipFolders.value = lines.join('\n'); estimate();
    });
    bindSkip();
    d.el.querySelector('[data-analyze]').onclick = async (ev) => {
      const btn = ev.currentTarget; btn.disabled = true;
      const pr = d.el.querySelector('[data-progress]'); pr.classList.remove('d-none');
      pr.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Listing files…';
      const off = DF.events.on('scope:analyze', (p) => { if (p.source_id === s.id) pr.innerHTML = `<div class="d-flex align-items-center gap-2"><span class="spinner-border spinner-border-sm"></span> <b>${p.files.toLocaleString()}</b> files · ${gb(p.bytes)} <button class="btn btn-sm btn-outline-secondary ms-auto py-0" data-stop>Stop</button></div><div class="fs-8 text-muted-2 text-truncate">${esc(p.current)}</div>`; const st = pr.querySelector('[data-stop]'); if (st) st.onclick = () => DF.api.request('POST', '/admin/scope/analyze/cancel'); });
      const a = await UI.call('POST', `/admin/sources/${s.id}/analyze`);
      off(); pr.classList.add('d-none'); btn.disabled = false;
      if (!a) return;
      s.analysis = a; d.el.querySelector('[data-analysis]').innerHTML = analysisHtml(a); haveItems = false; bindSkip(); estimate();
    };
    d.el.querySelector('[data-save]').onclick = async () => {
      const body = f.inherit.checked ? { inherit: true } : { scope: read() };
      if (await UI.call('PUT', `/admin/sources/${s.id}/scope`, body)) { d.close(); UI.toast('Index scope saved — applied at the next sync', 'success'); DF.shell.reload(); }
    };
  }

  function addModal(connectors) {
    const d = UI.modal({
      title: 'Add document source', size: 'lg',
      body: `<form data-add class="row g-3">
        <div class="col-md-6"><label class="form-label">Source type</label><select class="form-select" name="type">${connectors.map(c => `<option value="${c.type}">${esc(c.label)}</option>`).join('')}</select></div>
        <div class="col-md-6"><label class="form-label">Display name</label><input class="form-control" name="name" required maxlength="100" placeholder="e.g. Engineering Server"></div>
        <div class="col-12" data-desc></div>
        <div class="col-12" data-loc><label class="form-label">Location (for reference)</label><input class="form-control" name="location" maxlength="500" placeholder="\\\\fileserver\\Projects  or  P:\\Projects">
          <div class="form-text">After saving you will pick this folder in the browser dialog. For a UNC path, type it into the dialog's address bar.</div></div>
        <div class="col-md-8 d-none" data-sp><label class="form-label">SharePoint site URL</label><input class="form-control" name="site_url" placeholder="https://contoso.sharepoint.com/sites/Engineering"></div>
        <div class="col-md-4 d-none" data-sp><label class="form-label">Library</label><input class="form-control" name="library" value="Documents"></div>
        <div class="col-12"><label class="form-label">Description</label><input class="form-control" name="description" maxlength="500"></div>
      </form>`,
      footer: '<button class="btn btn-light" data-bs-dismiss="modal">Cancel</button><button class="btn btn-primary" data-ok>Save & connect</button>'
    });
    const f = d.el.querySelector('[data-add]');
    const upd = () => {
      const c = connectors.find(x => x.type === f.type.value);
      d.el.querySelector('[data-desc]').innerHTML = `<div class="alert alert-light border mb-0 fs-7"><i class="bi ${c.icon}"></i> ${esc(c.description)}<div class="mt-1"><b>Requires:</b><ul class="mb-0">${c.requires.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>${['sharepoint', 'onedrive'].includes(c.type) && DF.graph.configError() ? `<div class="text-danger mt-1"><i class="bi bi-exclamation-triangle"></i> ${esc(DF.graph.configError())}</div>` : ''}${['local', 'network'].includes(c.type) && !DF.localFolder.fsSupported ? '<div class="text-danger mt-1">This browser cannot keep folder access — use “Folder Snapshot” or open in Edge/Chrome.</div>' : ''}</div>`;
      d.el.querySelectorAll('[data-sp]').forEach(x => x.classList.toggle('d-none', c.type !== 'sharepoint'));
      d.el.querySelector('[data-loc]').classList.toggle('d-none', !['local', 'network', 'upload'].includes(c.type));
    };
    f.type.onchange = upd; upd();
    d.el.querySelector('[data-ok]').onclick = async () => {
      const v = Object.fromEntries(new FormData(f));
      if (!v.name.trim()) { UI.toast('Please enter a name', 'warning'); return; }
      const s = await UI.call('POST', '/admin/sources', { name: v.name.trim(), type: v.type, location: v.location, description: v.description, graph: { site_url: v.site_url, library: v.library } });
      if (!s) return;
      d.close();
      if (['local', 'network'].includes(s.type)) { const r = await UI.call('POST', `/admin/sources/${s.id}/connect`, { pick: true }); if (r) { UI.toast(`Connected to folder "${r.connected}". Indexing started.`, 'success'); await UI.call('POST', `/admin/sources/${s.id}/sync`); } }
      DF.shell.reload();
    };
  }

  DF.pages.sources = {
    title: 'Source Management', perm: 'sources.view',
    async render(el) {
      const [sources, connectors] = await Promise.all([UI.call('GET', '/admin/sources'), UI.call('GET', '/admin/connectors')]);
      if (!sources) return;
      const isAdmin = DF.authz.can('sources.manage'), reader = DF.shared.isReader(), canRun = DF.authz.can('indexing.run') && !reader, canConnect = canRun || (reader && DF.authz.can('preview'));
      el.innerHTML = `
        <div class="d-flex align-items-center mb-3 flex-wrap gap-2"><h1 class="df-page-title">Source Management</h1>
          ${isAdmin ? '<button class="btn btn-primary ms-auto" data-add><i class="bi bi-plus-lg"></i> Add source</button>' : ''}</div>
        ${reader ? `<div class="alert alert-info py-2 fs-7"><i class="bi bi-hdd-network"></i> This PC uses the <b>shared index</b> from the NAS. Sources are indexed on the indexing PC${DF.shared.status().lock && DF.shared.status().lock.user ? ' (' + esc(DF.shared.status().lock.user) + ')' : ''}. Use <b>Connect</b> only to let this PC open the files.</div>` : ''}
        ${!DF.localFolder.fsSupported ? '<div class="alert alert-warning">This browser does not support persistent folder access. Use Microsoft Edge or Google Chrome, or the “Folder Snapshot” source type.</div>' : ''}
        <div class="row g-3">${sources.length ? sources.map(s => `
          <div class="col-xl-6"><div class="df-card h-100"><div class="df-card-header"><i class="bi ${UI.sourceIcon(s.type)} fs-4 text-primary"></i><div class="min-w-0"><h6 class="text-truncate">${esc(s.name)}</h6><div class="fs-8 text-muted-2">${esc((connectors.find(c => c.type === s.type) || {}).label || s.type)}${s.location ? ' · ' + esc(s.location) : ''}</div></div>
            <span class="ms-auto fs-7 text-nowrap">${UI.statusDot(s.status.state)} ${esc(UI.statusLabel(s.status.state))}</span></div>
            <div class="df-card-body fs-7">
              <div class="row g-2 mb-2"><div class="col-6"><span class="text-muted-2">Folder:</span> ${esc(s.folder_name || (s.graph && (s.graph.site_url || s.graph.kind)) || '-')}</div><div class="col-6"><span class="text-muted-2">Documents:</span> ${(s.document_count || 0).toLocaleString()}</div>
                <div class="col-6"><span class="text-muted-2">Last sync:</span> ${s.last_sync_at ? U.timeAgo(s.last_sync_at) : 'never'}</div><div class="col-6"><span class="text-muted-2">Access:</span> ${(s.allowed_roles || []).length || (s.allowed_users || []).length ? esc([...(s.allowed_roles || []), ...(s.allowed_users || []).map(() => 'user')].join(', ')) : 'All users'}</div></div>
              <div class="mb-1"><span class="text-muted-2">Index scope:</span> ${esc(scopeSummary(s))}${s.analysis ? ` <span class="text-muted-2">· analysed: ${s.analysis.files.toLocaleString()} files, ${gb(s.analysis.bytes)}</span>` : ''}</div>
              <div class="text-muted-2">${esc(s.status.message)}</div>
              ${s.root_name && ['local', 'network'].includes(s.type) ? `<div class="fs-8 text-muted-2 mt-1"><i class="bi bi-folder2"></i> Folder indexed: <b>${esc(s.root_name)}</b>${s.folder_name && s.folder_name !== s.root_name ? ` · chosen on this PC: <b>${esc(s.folder_name)}</b>` : ''}</div>` : ''}
              ${s.status.code === 'needs_login' ? `<button class="btn btn-sm btn-outline-warning mt-2" data-login-help="${esc(s.id)}"><i class="bi bi-key"></i> Server sign-in help</button>` : ''}
              ${s.last_error ? `<div class="text-danger mt-1"><i class="bi bi-exclamation-triangle"></i> ${esc(s.last_error)}</div>` : ''}
              <div class="d-flex flex-wrap gap-2 mt-3">
                ${canRun && s.type === 'upload' ? `<label class="btn btn-sm btn-outline-primary mb-0"><i class="bi bi-folder2-open"></i> Select folder<input type="file" webkitdirectory multiple hidden data-snap="${esc(s.id)}"></label>` : ''}
                ${canConnect && s.type !== 'upload' && s.status.state !== 'online' && s.status.state !== 'disabled' ? `<button class="btn btn-sm btn-primary" data-connect="${esc(s.id)}"><i class="bi bi-plug"></i> Connect</button>` : ''}
                ${canConnect && ['local', 'network'].includes(s.type) ? `<button class="btn btn-sm btn-outline-secondary" data-pick="${esc(s.id)}"><i class="bi bi-folder2-open"></i> Change folder</button>` : ''}
                ${canRun ? `<button class="btn btn-sm btn-outline-primary" data-sync="${esc(s.id)}" ${s.status.state === 'online' ? '' : 'disabled'}><i class="bi bi-arrow-repeat"></i> Sync now</button>` : ''}
                ${isAdmin ? `<button class="btn btn-sm btn-outline-secondary" data-scope="${esc(s.id)}"><i class="bi bi-funnel"></i> Scope &amp; analysis</button>
                <button class="btn btn-sm btn-outline-secondary" data-access="${esc(s.id)}"><i class="bi bi-shield-lock"></i> Access</button>
                <button class="btn btn-sm btn-outline-secondary" data-toggle="${esc(s.id)}" data-en="${s.enabled ? 0 : 1}">${s.enabled ? 'Disable' : 'Enable'}</button>
                <button class="btn btn-sm btn-outline-danger ms-auto" data-del="${esc(s.id)}"><i class="bi bi-trash"></i></button>` : ''}
              </div>
            </div></div></div>`).join('') : `<div class="col-12"><div class="df-card">${UI.empty('bi-hdd-stack', 'No sources configured yet.', isAdmin ? '<div class="mt-2"><button class="btn btn-primary" data-add2>Add your first source</button></div>' : '')}</div></div>`}</div>
        <div class="df-card mt-3"><div class="df-card-header"><h6>Available connectors</h6></div><div class="table-responsive"><table class="table table-sm mb-0"><thead><tr><th>Connector</th><th>Description</th><th>Requires</th></tr></thead><tbody>
          ${connectors.map(c => `<tr><td class="text-nowrap"><i class="bi ${c.icon}"></i> ${esc(c.label)}</td><td class="fs-7">${esc(c.description)}</td><td class="fs-7">${c.requires.map(esc).join('<br>')}</td></tr>`).join('')}
          <tr><td class="text-nowrap"><i class="bi bi-globe"></i> External sources</td><td class="fs-7">Future connectors via approved APIs only (allowlist in Admin → Settings → External).</td><td class="fs-7">Approval by IT/security before indexing</td></tr>
        </tbody></table></div></div>`;

      const users = DF.authz.can('users.manage') ? (await UI.call('GET', '/admin/users')) || [] : [];
      const find = (id) => sources.find(s => s.id === id);
      el.querySelectorAll('[data-add],[data-add2]').forEach(b => b.onclick = () => addModal(connectors));
      el.querySelectorAll('[data-connect]').forEach(b => b.onclick = async () => { const r = await UI.call('POST', `/admin/sources/${b.dataset.connect}/connect`, {}, { onAccessFixed: () => DF.shell.reload() }); if (r) { UI.toast('Connected: ' + r.connected, 'success'); DF.shell.reload(); } });
      el.querySelectorAll('[data-login-help]').forEach(b => b.onclick = () => { const s = find(b.dataset.loginHelp); UI.accessModal({ code: 'needs_login', message: s.status.message, source: { id: s.id, name: s.name, location: s.location || '', root_name: s.root_name || '' } }, () => DF.shell.reload()); });
      el.querySelectorAll('[data-pick]').forEach(b => b.onclick = async () => { const r = await UI.call('POST', `/admin/sources/${b.dataset.pick}/connect`, { pick: true }, { onAccessFixed: () => DF.shell.reload() }); if (r) { UI.toast('Folder set: ' + r.connected, 'success'); DF.shell.reload(); } });
      el.querySelectorAll('[data-sync]').forEach(b => b.onclick = async () => { if (await UI.call('POST', `/admin/sources/${b.dataset.sync}/sync`)) { UI.toast('Indexing queued — see Indexing Monitor', 'success'); } });
      el.querySelectorAll('[data-snap]').forEach(i => i.onchange = async () => { const r = await UI.call('POST', `/admin/sources/${i.dataset.snap}/snapshot`, { files: Array.from(i.files) }); if (r) { UI.toast(`${r.files} files loaded — indexing…`, 'success'); await UI.call('POST', `/admin/sources/${i.dataset.snap}/sync`); DF.shell.reload(); } });
      el.querySelectorAll('[data-access]').forEach(b => b.onclick = () => accessModal(find(b.dataset.access), users));
      el.querySelectorAll('[data-scope]').forEach(b => b.onclick = () => scopeModal(find(b.dataset.scope)));
      el.querySelectorAll('[data-toggle]').forEach(b => b.onclick = async () => { await UI.call('PUT', `/admin/sources/${b.dataset.toggle}`, { enabled: b.dataset.en === '1' }); DF.shell.reload(); });
      el.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
        const s = find(b.dataset.del);
        if (!(await UI.confirm(`Remove source "${s.name}" and its ${s.document_count || 0} indexed documents from DocFinder? Source files are NOT touched.`, { title: 'Remove source', ok: 'Remove', kind: 'danger' }))) return;
        const r = await UI.call('DELETE', `/admin/sources/${s.id}`); if (r) { UI.toast(`Removed (${r.removed} documents un-indexed)`, 'success'); DF.shell.reload(); }
      });
      DF.shell.listen('indexing:done', U.debounce(() => DF.shell.reload(), 500));
    }
  };
})();
