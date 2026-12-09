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
              <div class="text-muted-2">${esc(s.status.message)}</div>
              ${s.last_error ? `<div class="text-danger mt-1"><i class="bi bi-exclamation-triangle"></i> ${esc(s.last_error)}</div>` : ''}
              <div class="d-flex flex-wrap gap-2 mt-3">
                ${canRun && s.type === 'upload' ? `<label class="btn btn-sm btn-outline-primary mb-0"><i class="bi bi-folder2-open"></i> Select folder<input type="file" webkitdirectory multiple hidden data-snap="${esc(s.id)}"></label>` : ''}
                ${canConnect && s.type !== 'upload' && s.status.state !== 'online' && s.status.state !== 'disabled' ? `<button class="btn btn-sm btn-primary" data-connect="${esc(s.id)}"><i class="bi bi-plug"></i> Connect</button>` : ''}
                ${canRun && ['local', 'network'].includes(s.type) ? `<button class="btn btn-sm btn-outline-secondary" data-pick="${esc(s.id)}"><i class="bi bi-folder2-open"></i> Change folder</button>` : ''}
                ${canRun ? `<button class="btn btn-sm btn-outline-primary" data-sync="${esc(s.id)}" ${s.status.state === 'online' ? '' : 'disabled'}><i class="bi bi-arrow-repeat"></i> Sync now</button>` : ''}
                ${isAdmin ? `<button class="btn btn-sm btn-outline-secondary" data-access="${esc(s.id)}"><i class="bi bi-shield-lock"></i> Access</button>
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
      el.querySelectorAll('[data-connect]').forEach(b => b.onclick = async () => { const r = await UI.call('POST', `/admin/sources/${b.dataset.connect}/connect`, {}); if (r) { UI.toast('Connected: ' + r.connected, 'success'); DF.shell.reload(); } });
      el.querySelectorAll('[data-pick]').forEach(b => b.onclick = async () => { const r = await UI.call('POST', `/admin/sources/${b.dataset.pick}/connect`, { pick: true }); if (r) { UI.toast('Folder set: ' + r.connected, 'success'); DF.shell.reload(); } });
      el.querySelectorAll('[data-sync]').forEach(b => b.onclick = async () => { if (await UI.call('POST', `/admin/sources/${b.dataset.sync}/sync`)) { UI.toast('Indexing queued — see Indexing Monitor', 'success'); } });
      el.querySelectorAll('[data-snap]').forEach(i => i.onchange = async () => { const r = await UI.call('POST', `/admin/sources/${i.dataset.snap}/snapshot`, { files: Array.from(i.files) }); if (r) { UI.toast(`${r.files} files loaded — indexing…`, 'success'); await UI.call('POST', `/admin/sources/${i.dataset.snap}/sync`); DF.shell.reload(); } });
      el.querySelectorAll('[data-access]').forEach(b => b.onclick = () => accessModal(find(b.dataset.access), users));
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
