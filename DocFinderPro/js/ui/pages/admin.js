/* Admin Panel: Users, Access Policies, Settings, AI Assistant, Audit Log, Backup & Recovery */
(function () {
  'use strict';
  const UI = DF.ui, esc = UI.esc, U = DF.util;

  const SECTION_INFO = {
    indexing: 'File size limits, chunking, exclusions and automatic rescan interval.',
    metadata: 'Rules that detect project number, document number, department, approval status and expiry.',
    classification: 'Document categories (Design Sheet, Schematic Control, Enclosure, Internal/External Wiring, MDU, BOM, Order). Add keywords per category; "term^0.5" lowers a keyword\'s weight; "folders" lists folder names whose files always belong to the category (e.g. B_FUNDAMENTAL DESIGN SHEET). Saving re-classifies all documents.',
    search: 'Ranking weights, freshness boost and page size.',
    security: 'Session timeout, password policy, lockout and rate limit.',
    graph: 'Microsoft 365 (SharePoint / OneDrive) via Microsoft Graph — requires an Entra ID app registration.',
    branding: 'Company name and logo shown in the header and sign-in screen (path relative to index.html).',
    external: 'Allowlist for future external document connectors.'
  };

  /** OCR card (Settings tab): engine on/off, languages from the installed packs, limits, engine test. */
  function ocrCard(o) {
    const langs = (self.DF_OCR_LANG_LIST || []).slice();
    for (const l of o.languages || []) if (!langs.some(x => x.code === l)) langs.push({ code: l, name: l + ' (not installed)' });
    const num = (k, label, help) => `<div class="col-md-4"><label class="form-label fs-7" for="ocr-${k}">${label}</label><input type="number" class="form-control form-control-sm" id="ocr-${k}" data-o="${k}" value="${esc(o[k])}"><div class="fs-8 text-muted-2">${help}</div></div>`;
    return `<div class="df-card mb-3" data-ocr><div class="df-card-header"><div><h6>OCR — scanned files</h6><div class="fs-8 text-muted-2">Reads text from scanned images (PNG, JPG, TIFF, …) and PDF pages without a text layer, on this PC, offline. Runs during sync; files already indexed are read again on the next sync.</div></div>
      <div class="ms-auto d-flex gap-2"><button class="btn btn-sm btn-light" data-ocrtest><i class="bi bi-activity"></i> Test engine</button><button class="btn btn-sm btn-primary" data-ocrsave>Save</button></div></div>
      <div class="df-card-body"><div class="row g-2">
        <div class="col-md-4"><div class="form-check form-switch mt-1"><input class="form-check-input" type="checkbox" id="ocr-enabled" ${o.enabled ? 'checked' : ''}><label class="form-check-label" for="ocr-enabled">OCR enabled</label></div></div>
        <div class="col-md-8"><div class="fs-7 mb-1">Languages</div><div class="d-flex flex-wrap gap-3">${langs.map(l => `<div class="form-check"><input class="form-check-input" type="checkbox" name="ocrLang" value="${esc(l.code)}" id="ocr-l-${esc(l.code)}" ${(o.languages || []).includes(l.code) ? 'checked' : ''}><label class="form-check-label" for="ocr-l-${esc(l.code)}">${esc(l.name)}</label></div>`).join('') || '<span class="text-muted-2 fs-7">No language packs installed (assets/vendor/tesseract/lang)</span>'}</div><div class="fs-8 text-muted-2">More languages make OCR slower. Add packs with tools/vendor-tesseract.js.</div></div>
        ${num('maxPdfPages', 'Max PDF pages per file', 'Scanned pages read per PDF')}
        ${num('renderDpi', 'PDF render DPI', '300 suits most scans')}
        ${num('maxMegapixels', 'Max image size (MP)', 'Larger images are scaled down')}
        ${num('minConfidence', 'Min confidence (0-100)', 'Lower results are discarded')}
        ${num('timeoutSeconds', 'Timeout per page (s)', 'Stops a stuck page')}
        <div class="col-12 fs-8" data-ocrstatus></div>
      </div></div></div>`;
  }
  function bindOcr(card) {
    const read = () => {
      const v = { enabled: card.querySelector('#ocr-enabled').checked, languages: [...card.querySelectorAll('[name=ocrLang]:checked')].map(i => i.value) };
      card.querySelectorAll('[data-o]').forEach(i => { v[i.dataset.o] = Number(i.value); });
      if (v.enabled && !v.languages.length) throw new Error('Tick at least one OCR language');
      return v;
    };
    card.querySelector('[data-ocrsave]').onclick = async () => {
      let ocr; try { ocr = read(); } catch (e) { UI.toast(e.message, 'warning'); return; }
      const cur = (await UI.call('GET', '/admin/settings')); if (!cur) return;
      if (await UI.call('PUT', '/admin/settings/indexing', { value: Object.assign({}, cur.indexing, { ocr }) })) UI.toast('OCR settings saved — they apply from the next sync', 'success');
    };
    card.querySelector('[data-ocrtest]').onclick = async (e) => {
      const b = e.currentTarget, out = card.querySelector('[data-ocrstatus]');
      b.disabled = true; out.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Starting the OCR engine…';
      try {
        const r = await UI.call('POST', '/admin/ocr/test');
        out.innerHTML = r ? `<span class="text-success"><i class="bi bi-check-circle"></i> OCR engine ready (${esc(r.languages.join(', '))}) ${r.already_running ? '— already running' : `in ${(r.ms / 1000).toFixed(1)} s`}</span>` : '<span class="text-danger">OCR engine not ready (see message)</span>';
      } finally { b.disabled = false; }
    };
  }

  /** Generic settings form generated from the default config shape. */
  function settingsForm(section, value, keys) {
    const def = DF.DEFAULT_CONFIG[section];
    return (keys || Object.keys(def)).map(k => {
      const d = def[k], v = value[k];
      const id = `s-${section}-${k}`;
      const label = k.replace(/([A-Z])/g, ' $1').replace(/^./, c => c.toUpperCase());
      if (typeof d === 'boolean') return `<div class="col-md-6"><div class="form-check form-switch mt-4"><input class="form-check-input" type="checkbox" id="${id}" data-k="${k}" data-t="bool" ${v ? 'checked' : ''}><label class="form-check-label" for="${id}">${label}</label></div></div>`;
      if (typeof d === 'number') return `<div class="col-md-6"><label class="form-label fs-7" for="${id}">${label}</label><input type="number" step="any" class="form-control form-control-sm" id="${id}" data-k="${k}" data-t="num" value="${esc(v)}"></div>`;
      if (Array.isArray(d) && (!d.length || typeof d[0] === 'string')) return `<div class="col-12"><label class="form-label fs-7" for="${id}">${label} <span class="text-muted-2">(comma separated)</span></label><input class="form-control form-control-sm" id="${id}" data-k="${k}" data-t="list" value="${esc((v || []).join(', '))}"></div>`;
      if (typeof d === 'object') return `<div class="col-12"><label class="form-label fs-7" for="${id}">${label} <span class="text-muted-2">(JSON)</span></label><textarea class="form-control form-control-sm font-monospace" rows="${Math.min(10, 2 + (v || []).length)}" id="${id}" data-k="${k}" data-t="json">${esc(JSON.stringify(v, null, 1))}</textarea></div>`;
      return `<div class="col-md-6"><label class="form-label fs-7" for="${id}">${label}</label><input class="form-control form-control-sm" id="${id}" data-k="${k}" data-t="str" value="${esc(v)}"></div>`;
    }).join('');
  }
  function readForm(root) {
    const out = {};
    for (const i of root.querySelectorAll('[data-k]')) {
      const k = i.dataset.k;
      switch (i.dataset.t) {
        case 'bool': out[k] = i.checked; break;
        case 'num': out[k] = Number(i.value); break;
        case 'list': out[k] = i.value.split(',').map(x => x.trim()).filter(Boolean); break;
        case 'json': try { out[k] = JSON.parse(i.value); } catch (e) { throw new Error(`${k}: invalid JSON`); } break;
        default: out[k] = i.value.trim();
      }
    }
    return out;
  }

  const tabs = {
    async shared(pane) {
      const s = await UI.call('GET', '/shared/status'); if (!s) return;
      const canIndex = DF.authz.can('indexing.run');
      const lock = s.lock || {};
      const row = (k, v) => `<tr><th class="fw-normal text-muted-2" style="width:220px">${k}</th><td>${v}</td></tr>`;
      pane.innerHTML = `
        <div class="row g-3"><div class="col-lg-7"><div class="df-card h-100"><div class="df-card-header"><h6><i class="bi bi-hdd-network"></i> Shared Workspace (NAS)</h6></div><div class="df-card-body">
          ${s.connected ? `<table class="table table-sm mb-3"><tbody>
              ${row('Folder', `<b>${esc(s.folder || '-')}</b>${s.readOnly ? ' <span class="badge text-bg-warning">read-only</span>' : ''}`)}
              ${row('This PC', s.mode === 'publisher' ? '<span class="badge text-bg-primary">Indexing PC</span> indexes the sources and publishes for everyone' : '<span class="badge text-bg-secondary">Reader</span> downloads the published index')}
              ${row('Index generation', s.generation ? '#' + s.generation : 'not published yet')}
              ${row('Indexing PC', lock.user ? `${esc(lock.user)} · last seen ${U.timeAgo(lock.heartbeat_at)}` : '-')}
              ${row('Last update on this PC', s.mode === 'publisher' ? (s.lastPublish ? 'published ' + U.timeAgo(s.lastPublish) : '-') : (s.lastPull ? U.timeAgo(s.lastPull) : '-'))}
              ${s.busy ? row('Working', `<span class="spinner-border spinner-border-sm"></span> ${esc(s.busy)} ${s.progress ? `${esc(s.progress.what)} ${s.progress.done}/${s.progress.total}` : ''}`) : ''}
              ${s.error ? row('Last error', `<span class="text-danger">${esc(s.error)}</span>`) : ''}
              ${s.message ? row('Status', esc(s.message)) : ''}
            </tbody></table>
            <div class="d-flex flex-wrap gap-2">
              <button class="btn btn-outline-primary btn-sm" data-pull><i class="bi bi-cloud-download"></i> Check for updates now</button>
              ${s.mode === 'publisher' && canIndex ? '<button class="btn btn-primary btn-sm" data-publish><i class="bi bi-cloud-upload"></i> Publish now</button><button class="btn btn-outline-secondary btn-sm" data-full><i class="bi bi-arrow-clockwise"></i> Republish everything</button>' : ''}
              ${s.mode !== 'publisher' && canIndex ? '<button class="btn btn-outline-warning btn-sm" data-takeover><i class="bi bi-arrow-left-right"></i> Make this PC the indexing PC</button>' : ''}
              <button class="btn btn-outline-danger btn-sm ms-auto" data-disconnect><i class="bi bi-x-lg"></i> Disconnect</button>
            </div>`
          : `<p>Store the search index, users, roles and settings in one folder on the NAS so <b>every PC uses the same index</b> without indexing the file servers again.</p>
             <ol class="fs-7">
               <li>Create a folder for DocFinder data on the NAS, e.g. <code>\\\\192.168.0.16\\daihen\\daihen\\Mos\\DocFinderData</code>.</li>
               <li>Click <b>Connect folder</b> on the PC that will do the indexing (this PC, if it already has the sources). It publishes the current index.</li>
               <li>On the other PCs open DocFinder and choose <b>Join the company's shared workspace</b> on the first screen (or Connect folder here).</li>
             </ol>
             ${s.needsPermission ? `<div class="alert alert-warning py-2 fs-7">Previously connected to <b>${esc(s.folder || '')}</b> — the browser needs your OK again.</div><button class="btn btn-warning" data-reconnect><i class="bi bi-hdd-network"></i> Reconnect</button> ` : ''}
             <button class="btn btn-primary" data-connect><i class="bi bi-folder2-open"></i> Connect folder…</button>`}
        </div></div></div>
        <div class="col-lg-5"><div class="df-card h-100"><div class="df-card-header"><h6><i class="bi bi-info-circle"></i> How it works</h6></div><div class="df-card-body fs-7">
          <ul class="ps-3 mb-0">
            <li><b>One indexing PC</b> reads the file servers and writes the index to the NAS after every sync. It does not need to stay on: whenever it is open it catches up.</li>
            <li><b>Other PCs</b> download only what changed (checked every ${esc(String((DF.settings.get().shared || {}).pollSeconds || 120))} s). Search runs locally, so it stays fast.</li>
            <li>To open or download a file, each PC needs access to the source folder once (Source Management → Connect).</li>
            <li>Users, roles, settings, sources and access policies are shared; favorites and search history stay on each PC.</li>
            <li class="text-warning-emphasis">Anyone who can open the NAS folder can read the index files (they contain text extracted from documents). Give the folder the same Windows permissions as the document shares.</li>
          </ul></div></div></div></div>`;
      const act = (sel, fn) => { const b = pane.querySelector(sel); if (b) b.onclick = async () => { b.disabled = true; try { await fn(); } finally { tabs.shared(pane); } }; };
      act('[data-connect]', async () => { if (await UI.call('POST', '/shared/connect', { pick: true })) UI.toast('Shared workspace connected', 'success'); });
      act('[data-reconnect]', async () => { if (await UI.call('POST', '/shared/reconnect')) UI.toast('Reconnected', 'success'); });
      act('[data-pull]', async () => { const r = await UI.call('POST', '/shared/pull'); if (r) UI.toast(r.changed ? `Updated: ${r.files} files` : 'Already up to date', 'success'); });
      act('[data-publish]', async () => { const r = await UI.call('POST', '/shared/publish'); if (r) UI.toast(`Published generation #${r.generation}`, 'success'); });
      act('[data-full]', async () => { if (await UI.confirm('Write the whole index to the NAS again? This can take several minutes for large shares.')) { const r = await UI.call('POST', '/shared/publish', { full: true }); if (r) UI.toast(`Published generation #${r.generation}`, 'success'); } });
      act('[data-takeover]', async () => { if (await UI.confirm('Make this PC the indexing PC? It first downloads all extracted text (can take a while). The other indexing PC must be closed.', { ok: 'Take over' }) && await UI.call('POST', '/shared/takeover')) UI.toast('This PC is now the indexing PC', 'success'); });
      act('[data-disconnect]', async () => { if (await UI.confirm('Disconnect this PC from the shared workspace? Its local copy of the index stays but will no longer update.', { kind: 'danger', ok: 'Disconnect' })) await UI.call('POST', '/shared/disconnect'); });
      if (!pane._sharedListen) { pane._sharedListen = true; DF.shell.listen('shared:status', U.debounce(() => { if (pane.isConnected && !pane.querySelector('button:disabled')) tabs.shared(pane); }, 1500)); }
    },
    async roles(pane) {
      const data = await UI.call('GET', '/admin/roles'); if (!data) return;
      const roles = data.roles, perms = data.permissions;
      const state = {}; roles.forEach(r => { state[r.key] = new Set(r.permissions); });
      const dirty = new Set();
      const groups = [...new Set(perms.map(p => p.group))];
      pane.innerHTML = `
        <div class="df-card"><div class="df-card-header flex-wrap gap-2"><div><h6 class="mb-0">Roles & Permissions</h6><div class="fs-8 text-muted-2">Tick what each role may do. Changes apply immediately to every user with that role after Save. The Administrator role always has full access.</div></div>
          <div class="ms-auto d-flex gap-2"><button class="btn btn-sm btn-outline-primary" data-newrole><i class="bi bi-plus-lg"></i> New role</button><button class="btn btn-sm btn-primary" data-saveall disabled><i class="bi bi-check2"></i> Save changes</button></div></div>
        <div class="table-responsive"><table class="table table-sm align-middle mb-0 df-rbac">
          <thead><tr><th style="min-width:260px">Permission</th>${roles.map(r => `<th class="text-center" style="min-width:130px">
            <div class="fw-semibold">${esc(r.label)}</div>
            <div class="fs-8 text-muted-2">${r.users} user${r.users === 1 ? '' : 's'}${r.builtin ? '' : ' · custom'}${r.modified ? ' · modified' : ''}</div>
            ${r.locked ? '<div class="fs-8"><i class="bi bi-lock-fill"></i> locked</div>' : `<div class="btn-group btn-group-sm mt-1">
              <button class="btn btn-link p-0 px-1" title="Rename" data-rename="${esc(r.key)}"><i class="bi bi-pencil"></i></button>
              <button class="btn btn-link p-0 px-1" title="Duplicate as new role" data-dup="${esc(r.key)}"><i class="bi bi-copy"></i></button>
              ${r.builtin ? (r.modified ? `<button class="btn btn-link p-0 px-1" title="Reset to default" data-resetrole="${esc(r.key)}"><i class="bi bi-arrow-counterclockwise"></i></button>` : '') : `<button class="btn btn-link p-0 px-1 text-danger" title="Delete role" data-delrole="${esc(r.key)}"><i class="bi bi-trash"></i></button>`}
            </div>`}</th>`).join('')}</tr></thead>
          <tbody>${groups.map(g => `<tr class="table-light"><td colspan="${roles.length + 1}" class="fs-8 fw-semibold text-uppercase text-muted-2">${esc(g)}</td></tr>` + perms.filter(p => p.group === g).map(p => `<tr>
              <td><div class="fw-semibold fs-7">${esc(p.label)} <code class="fs-8">${esc(p.key)}</code></div><div class="fs-8 text-muted-2">${esc(p.desc)}</div></td>
              ${roles.map(r => `<td class="text-center"><input class="form-check-input" type="checkbox" data-r="${esc(r.key)}" data-p="${esc(p.key)}" aria-label="${esc(r.label + ': ' + p.label)}" ${r.locked || state[r.key].has(p.key) ? 'checked' : ''} ${r.locked ? 'disabled' : ''}></td>`).join('')}</tr>`).join('')).join('')}
          </tbody></table></div></div>
        <div class="alert alert-light border fs-7 mt-3 mb-0"><i class="bi bi-info-circle"></i> Notes:
          <ul class="mb-0">
            <li>Document-level access (which sources/folders a role can see) is set in <a href="#/sources">Source Management → Access</a> and <a href="#/admin?tab=policies">Access Policies</a>. Permissions here decide what a role can <i>do</i>.</li>
            <li>A role without <b>Search</b> can only see Home, Notifications and pages allowed below.</li>
            <li>Users with <b>Manage users</b> (but not full access) can only assign roles whose rights do not exceed their own.</li>
          </ul></div>`;
      const saveBtn = pane.querySelector('[data-saveall]');
      pane.querySelectorAll('input[data-r]').forEach(i => i.onchange = () => {
        const set = state[i.dataset.r]; i.checked ? set.add(i.dataset.p) : set.delete(i.dataset.p);
        dirty.add(i.dataset.r); saveBtn.disabled = false; saveBtn.classList.add('btn-warning'); saveBtn.classList.remove('btn-primary');
      });
      DF.shell.onLeave(() => { if (dirty.size) UI.toast('Unsaved role changes were discarded', 'warning'); });
      saveBtn.onclick = async () => {
        for (const key of dirty) {
          const r = roles.find(x => x.key === key);
          const res = await UI.call('PUT', `/admin/roles/${key}`, { label: r.label, description: r.description, permissions: [...state[key]] });
          if (!res) return;
        }
        dirty.clear(); UI.toast('Role permissions saved', 'success'); tabs.roles(pane);
      };
      const ask = (title, value) => UI.prompt('Role name', { title, value });
      pane.querySelector('[data-newrole]').onclick = async () => {
        const label = await ask('New role', ''); if (!label || !label.trim()) return;
        if (await UI.call('POST', '/admin/roles', { label: label.trim(), permissions: ['search'] })) { UI.toast('Role created — tick its permissions, then Save', 'success'); tabs.roles(pane); }
      };
      pane.querySelectorAll('[data-dup]').forEach(b => b.onclick = async () => {
        const src = roles.find(x => x.key === b.dataset.dup);
        const label = await ask('Duplicate role', src.label + ' (copy)'); if (!label || !label.trim()) return;
        if (await UI.call('POST', '/admin/roles', { label: label.trim(), permissions: [...state[src.key]] })) { UI.toast('Role created', 'success'); tabs.roles(pane); }
      });
      pane.querySelectorAll('[data-rename]').forEach(b => b.onclick = async () => {
        const r = roles.find(x => x.key === b.dataset.rename);
        const label = await ask('Rename role', r.label); if (!label || !label.trim()) return;
        if (await UI.call('PUT', `/admin/roles/${r.key}`, { label: label.trim(), description: r.description, permissions: [...state[r.key]] })) { dirty.delete(r.key); tabs.roles(pane); }
      });
      pane.querySelectorAll('[data-resetrole]').forEach(b => b.onclick = async () => {
        if (await UI.confirm('Reset this role to its default name and permissions?') && await UI.call('POST', `/admin/roles/${b.dataset.resetrole}/reset`)) { dirty.delete(b.dataset.resetrole); tabs.roles(pane); }
      });
      pane.querySelectorAll('[data-delrole]').forEach(b => b.onclick = async () => {
        const r = roles.find(x => x.key === b.dataset.delrole);
        if (await UI.confirm(`Delete role "${r.label}"?`, { kind: 'danger', ok: 'Delete' }) && await UI.call('DELETE', `/admin/roles/${r.key}`)) { dirty.delete(r.key); UI.toast('Role deleted', 'success'); tabs.roles(pane); }
      });
    },
    async users(pane) {
      const users = await UI.call('GET', '/admin/users'); if (!users) return;
      pane.innerHTML = `<div class="df-card"><div class="df-card-header"><h6>Users</h6><button class="btn btn-sm btn-primary ms-auto" data-new><i class="bi bi-person-plus"></i> New user</button></div>
        <div class="table-responsive"><table class="table table-hover mb-0 align-middle"><thead><tr><th>User</th><th>Role</th><th>Department</th><th>Status</th><th>Last sign-in</th><th></th></tr></thead><tbody>
        ${users.map(u => `<tr><td><b>${esc(u.display_name)}</b><div class="fs-8 text-muted-2">@${esc(u.username)}</div></td>
          <td><select class="form-select form-select-sm" data-role="${esc(u.id)}" style="width:auto">${Object.entries(DF.ROLES).filter(([k]) => k === u.role || DF.roles.within(k, DF.auth.current())).map(([k, r]) => `<option value="${k}" ${u.role === k ? 'selected' : ''}>${esc(r.label)}</option>`).join('')}</select></td>
          <td class="fs-7">${esc(u.department || '-')}</td>
          <td>${u.active ? '<span class="badge text-bg-success">Active</span>' : '<span class="badge text-bg-secondary">Disabled</span>'} ${u.locked ? '<span class="badge text-bg-warning">Locked</span>' : ''}</td>
          <td class="fs-7">${U.formatDate(u.last_login_at)}</td>
          <td class="text-end text-nowrap"><button class="btn btn-sm btn-outline-secondary" data-reset="${esc(u.id)}">Reset password</button> <button class="btn btn-sm btn-outline-${u.active ? 'danger' : 'success'}" data-active="${esc(u.id)}" data-v="${u.active ? 0 : 1}">${u.active ? 'Disable' : 'Enable'}</button></td></tr>`).join('')}
        </tbody></table></div></div>
        <div class="df-card mt-3"><div class="df-card-header"><h6>Role permissions (RBAC)</h6>${DF.authz.can('*') ? '<a class="btn btn-sm btn-outline-primary ms-auto" href="#/admin?tab=roles"><i class="bi bi-pencil-square"></i> Edit roles & permissions</a>' : ''}</div><table class="table table-sm mb-0">${Object.values(DF.ROLES).map(r => `<tr><td class="fw-semibold">${esc(r.label)}</td><td class="fs-7">${r.permissions.map(p => `<span class="badge text-bg-light border me-1">${esc(p === '*' ? 'everything' : p)}</span>`).join('') || '<span class="text-muted-2">no permissions</span>'}</td></tr>`).join('')}</table></div>`;
      pane.querySelector('[data-new]').onclick = () => {
        const d = UI.modal({ title: 'New user', size: 'md', body: `<form class="row g-2" data-f>
            <div class="col-6"><label class="form-label">Username</label><input class="form-control" name="username" required></div>
            <div class="col-6"><label class="form-label">Display name</label><input class="form-control" name="display_name"></div>
            <div class="col-6"><label class="form-label">Role</label><select class="form-select" name="role">${Object.entries(DF.ROLES).filter(([k]) => DF.roles.within(k, DF.auth.current())).map(([k, r]) => `<option value="${k}" ${k === 'user' ? 'selected' : ''}>${esc(r.label)}</option>`).join('')}</select></div>
            <div class="col-6"><label class="form-label">Department</label><input class="form-control" name="department"></div>
            <div class="col-12"><label class="form-label">Initial password</label><input class="form-control" type="password" name="password" required autocomplete="new-password"><div class="form-text">At least 8 characters with letters and numbers.</div></div></form>`,
        footer: '<button class="btn btn-light" data-bs-dismiss="modal">Cancel</button><button class="btn btn-primary" data-ok>Create</button>' });
        d.el.querySelector('[data-ok]').onclick = async () => { if (await UI.call('POST', '/admin/users', Object.fromEntries(new FormData(d.el.querySelector('[data-f]'))))) { d.close(); UI.toast('User created', 'success'); tabs.users(pane); } };
      };
      pane.querySelectorAll('[data-role]').forEach(s => s.onchange = async () => { if (await UI.call('PUT', `/admin/users/${s.dataset.role}`, { role: s.value })) UI.toast('Role updated', 'success'); else tabs.users(pane); });
      pane.querySelectorAll('[data-active]').forEach(b => b.onclick = async () => { if (await UI.call('PUT', `/admin/users/${b.dataset.active}`, { active: b.dataset.v === '1' })) tabs.users(pane); });
      pane.querySelectorAll('[data-reset]').forEach(b => b.onclick = async () => { const pw = await UI.prompt('New password', { title: 'Reset password', type: 'password' }); if (pw && await UI.call('POST', `/admin/users/${b.dataset.reset}/reset-password`, { password: pw })) UI.toast('Password reset', 'success'); });
    },

    async policies(pane) {
      const [pol, sources, users] = await Promise.all([UI.call('GET', '/admin/policies'), UI.call('GET', '/admin/sources'), UI.call('GET', '/admin/users')]);
      if (!pol) return;
      const sname = (id) => id ? ((sources.find(s => s.id === id) || {}).name || 'unknown') : 'All sources';
      pane.innerHTML = `<div class="alert alert-light border fs-7"><b>Document-level permissions.</b> Policies apply to every document under a folder path (inherited by sub-folders). <b>deny</b> hides the folder from the selected roles/users; <b>allow_only</b> hides it from everyone except them. Administrators always see everything. Source-level access is set in Source Management → Access. Windows / Microsoft 365 permissions always apply in addition.</div>
        <div class="df-card"><div class="df-card-header"><h6>Access policies</h6></div><div class="table-responsive"><table class="table table-sm mb-0 align-middle"><thead><tr><th>Source</th><th>Folder path</th><th>Effect</th><th>Roles</th><th>Users</th><th>Note</th><th></th></tr></thead><tbody>
          ${pol.map(p => `<tr><td>${esc(sname(p.source_id))}</td><td><code>${esc(p.path_prefix)}</code></td><td><span class="badge text-bg-${p.effect === 'deny' ? 'danger' : 'warning'}">${esc(p.effect)}</span></td><td class="fs-7">${esc((p.roles || []).join(', '))}</td><td class="fs-7">${esc((p.users || []).map(id => (users.find(u => u.id === id) || {}).username || id).join(', '))}</td><td class="fs-7">${esc(p.note || '')}</td><td><button class="btn btn-sm btn-outline-danger" data-del="${esc(p.id)}" aria-label="Delete"><i class="bi bi-trash"></i></button></td></tr>`).join('') || `<tr><td colspan="7" class="text-muted-2 fs-7 p-3">No policies — all users can see all documents of the sources they can access.</td></tr>`}
        </tbody></table></div>
        <form class="row g-2 p-3 border-top" data-f>
          <div class="col-md-3"><select class="form-select form-select-sm" name="source_id"><option value="">All sources</option>${sources.map(s => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join('')}</select></div>
          <div class="col-md-3"><input class="form-control form-control-sm" name="path_prefix" placeholder="Folder path, e.g. HR/Salary" required></div>
          <div class="col-md-2"><select class="form-select form-select-sm" name="effect"><option value="deny">deny</option><option value="allow_only">allow_only</option></select></div>
          <div class="col-md-2"><select class="form-select form-select-sm" name="roles" multiple size="2">${Object.entries(DF.ROLES).filter(([k]) => k !== 'admin').map(([k, r]) => `<option value="${k}">${esc(r.label)}</option>`).join('')}</select></div>
          <div class="col-md-2"><select class="form-select form-select-sm" name="users" multiple size="2">${users.filter(u => u.role !== 'admin').map(u => `<option value="${esc(u.id)}">${esc(u.username)}</option>`).join('')}</select></div>
          <div class="col-md-10"><input class="form-control form-control-sm" name="note" placeholder="Note (optional)"></div>
          <div class="col-md-2"><button class="btn btn-sm btn-primary w-100">Add policy</button></div>
        </form></div>`;
      pane.querySelector('[data-f]').onsubmit = async (e) => {
        e.preventDefault(); const f = e.target;
        const body = { source_id: f.source_id.value, path_prefix: f.path_prefix.value, effect: f.effect.value, note: f.note.value, roles: Array.from(f.roles.selectedOptions).map(o => o.value), users: Array.from(f.users.selectedOptions).map(o => o.value) };
        if (await UI.call('POST', '/admin/policies', body)) { UI.toast('Policy added', 'success'); tabs.policies(pane); }
      };
      pane.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => { if (await UI.call('DELETE', `/admin/policies/${b.dataset.del}`)) tabs.policies(pane); });
    },

    async settings(pane) {
      const s = await UI.call('GET', '/admin/settings'); if (!s) return;
      pane.innerHTML = Object.keys(SECTION_INFO).map(sec => `<div class="df-card mb-3" data-sec="${sec}"><div class="df-card-header"><div><h6 class="text-capitalize">${sec === 'graph' ? 'Microsoft 365' : sec}</h6><div class="fs-8 text-muted-2">${esc(SECTION_INFO[sec])}</div></div>
        <div class="ms-auto d-flex gap-2"><button class="btn btn-sm btn-light" data-reset>Defaults</button><button class="btn btn-sm btn-primary" data-save>Save</button></div></div>
        <div class="df-card-body"><div class="row g-2">${settingsForm(sec, s[sec], sec === 'indexing' ? Object.keys(DF.DEFAULT_CONFIG.indexing).filter(k => k !== 'ocr') : undefined)}</div></div></div>`).join('');
      pane.querySelector('[data-sec="indexing"]').insertAdjacentHTML('afterend', ocrCard(s.indexing.ocr));
      bindOcr(pane.querySelector('[data-ocr]'));
      pane.querySelectorAll('[data-sec]').forEach(card => {
        const sec = card.dataset.sec;
        card.querySelector('[data-save]').onclick = async () => {
          let v; try { v = readForm(card); } catch (e) { UI.toast(e.message, 'warning'); return; }
          if (sec === 'indexing') v.ocr = DF.settings.get().indexing.ocr;   // edited in its own card; a save replaces the section
          if (await UI.call('PUT', `/admin/settings/${sec}`, { value: v })) UI.toast('Settings saved', 'success');
        };
        card.querySelector('[data-reset]').onclick = async () => { if (await UI.confirm(`Reset ${sec} settings to defaults?`) && await UI.call('DELETE', `/admin/settings/${sec}`)) tabs.settings(pane); };
      });
    },

    async ai(pane) {
      const s = await UI.call('GET', '/admin/settings'); if (!s) return;
      const srcs = (await DF.api.get('/admin/sources')).data || [];
      const a = s.ai, st = DF.ai.state();
      const P = DF.AI_PROVIDERS, prov = (id) => P.find(x => x.id === id) || P[0];
      const locked = DF.AI_CLOUD_LOCKED || [];
      const cats = (s.classification.categories || []);
      const ADV = ['timeoutSeconds', 'maxTokens', 'maxQueue', 'maxConcurrent', 'healthCheckSeconds', 'maxContextChunks', 'temperature'];
      pane.innerHTML = `<div class="row g-3"><div class="col-lg-7"><div class="df-card" data-sec="ai"><div class="df-card-header"><h6>AI Assistant — LLM / Agent</h6><div class="ms-auto d-flex gap-2"><button class="btn btn-sm btn-outline-secondary" data-test>Test connection</button><button class="btn btn-sm btn-primary" data-save>Save</button></div></div>
          <div class="df-card-body">
            <div class="mb-3">${UI.statusDot(st.status)} <b>${esc(UI.statusLabel(st.status))}</b> <span class="fs-7 text-muted-2">${esc(st.message)}</span>${st.models.length ? `<div class="fs-8 text-muted-2 text-truncate" title="${esc(st.models.join(', '))}">Models for this ${DF.aiRuntime.isCloud(a.runtime) ? 'key' : 'runtime'}: ${st.models.slice(0, 12).map(esc).join(', ')}${st.models.length > 12 ? ` … (+${st.models.length - 12})` : ''}</div>` : ''}</div>
            <div class="row g-2">
              <div class="col-md-6"><div class="form-check form-switch mt-1"><input class="form-check-input" type="checkbox" id="ai-en" name="enabled" ${a.enabled ? 'checked' : ''}><label class="form-check-label" for="ai-en">Enable AI</label></div></div>
              <div class="col-12"><label class="form-label fs-7" for="ai-prov">Provider</label><select class="form-select form-select-sm" id="ai-prov" name="runtime">
                <optgroup label="Local — data stays on the company network">${P.filter(x => !x.cloud).map(x => `<option value="${x.id}" ${x.id === a.runtime ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}</optgroup>
                <optgroup label="Cloud — needs an API key, data leaves the network">${P.filter(x => x.cloud).map(x => `<option value="${x.id}" ${x.id === a.runtime ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}</optgroup></select></div>
              <div class="col-md-7"><label class="form-label fs-7" for="ai-url">Base URL</label><input class="form-control form-control-sm" id="ai-url" name="baseUrl" value="${esc(a.baseUrl)}"></div>
              <div class="col-md-5"><label class="form-label fs-7" for="ai-model">Model</label><input class="form-control form-control-sm" id="ai-model" name="chatModel" list="ai-models" value="${esc(a.chatModel)}"><datalist id="ai-models">${st.models.map(m => `<option value="${esc(m)}">`).join('')}</datalist></div>
              <div class="col-12" data-keyrow><label class="form-label fs-7" for="ai-key">API key <span class="text-muted-2" data-keyhint></span></label>
                <div class="input-group input-group-sm"><input type="password" class="form-control" id="ai-key" name="apiKey" autocomplete="new-password" placeholder="${a.apiKeySet ? `Saved (${esc(a.apiKeyHint)}) — leave blank to keep it` : 'Paste the API key'}"><button type="button" class="btn btn-outline-secondary" data-showkey title="Show / hide"><i class="bi bi-eye"></i></button></div>
                ${a.apiKeySet ? '<div class="form-check mt-1"><input class="form-check-input" type="checkbox" id="ai-keyclr" name="apiKeyClear"><label class="form-check-label fs-7" for="ai-keyclr">Remove the saved key</label></div>' : ''}
                <div class="fs-8 text-muted-2 mt-1"><i class="bi bi-hdd-network"></i> Stored centrally with the other settings (Shared Workspace <code>config.json</code>), so every PC uses the same key. It is never shown again here and is left out of backups.</div></div>
              <div class="col-12"><hr class="my-2"><div class="fw-semibold fs-7 mb-1">Modes</div></div>
              <div class="col-md-6"><label class="form-label fs-7" for="ai-mode">Default mode</label><select class="form-select form-select-sm" id="ai-mode" name="defaultMode"><option value="llm" ${a.defaultMode === 'llm' ? 'selected' : ''}>AI LLM — answer from the best matching passages (1 call)</option><option value="agent" ${a.defaultMode === 'agent' ? 'selected' : ''}>AI Agent — AI searches & reads with tools (several calls)</option></select></div>
              <div class="col-md-3"><div class="form-check form-switch mt-4"><input class="form-check-input" type="checkbox" id="ai-allow" name="allowAgent" ${a.allowAgent ? 'checked' : ''}><label class="form-check-label fs-7" for="ai-allow">Users may choose Agent</label></div></div>
              <div class="col-md-3"><label class="form-label fs-7" for="ai-steps">Agent max rounds</label><input type="number" min="1" max="12" class="form-control form-control-sm" id="ai-steps" name="agentMaxSteps" value="${esc(a.agentMaxSteps)}"></div>
              <div class="col-12"><hr class="my-2"><div class="fw-semibold fs-7 mb-1"><i class="bi bi-shield-lock text-danger"></i> Cloud data policy — never sent to a cloud provider</div><div class="fs-8 text-muted-2 mb-1">Applies only when a cloud provider is selected. Neither the text nor the file names of these documents reach the provider. Local providers are not restricted.</div>
                <div class="d-flex flex-wrap gap-3" data-blockcats>${cats.map(c => `<div class="form-check"><input class="form-check-input" type="checkbox" id="ai-bc-${esc(c.id)}" value="${esc(c.id)}" ${locked.includes(c.id) || (a.cloudBlockedCategories || []).includes(c.id) ? 'checked' : ''} ${locked.includes(c.id) ? 'disabled' : ''}><label class="form-check-label fs-7" for="ai-bc-${esc(c.id)}">${esc(c.label)}${locked.includes(c.id) ? ' <i class="bi bi-lock-fill" title="Locked by company policy"></i>' : ''}</label></div>`).join('')}</div>
                ${srcs.length ? `<div class="fs-8 text-muted-2 mt-2 mb-1">Whole sources:</div><div class="d-flex flex-wrap gap-3" data-blocksrc>${srcs.map(x => `<div class="form-check"><input class="form-check-input" type="checkbox" id="ai-bs-${esc(x.id)}" value="${esc(x.id)}" ${(a.cloudBlockedSources || []).includes(x.id) ? 'checked' : ''}><label class="form-check-label fs-7" for="ai-bs-${esc(x.id)}">${esc(x.name)}</label></div>`).join('')}</div>` : ''}</div>
              <div class="col-12"><hr class="my-2"><a class="fs-7" data-bs-toggle="collapse" href="#ai-adv" role="button">Advanced <i class="bi bi-chevron-down"></i></a></div>
              <div class="col-12 collapse" id="ai-adv"><div class="row g-2" data-adv>${settingsForm('ai', a, ADV)}</div></div>
            </div></div></div></div>
        <div class="col-lg-5"><div class="df-card mb-3"><div class="df-card-header"><h6>LLM or Agent?</h6></div><div class="df-card-body fs-7">
            <p class="mb-2"><b>AI LLM</b> — DocFinder searches first, sends the best passages, the AI writes one answer. Fast, cheap, predictable. Works with every model.</p>
            <p class="mb-0"><b>AI Agent</b> — the AI decides what to search and which documents to read (read-only tools), over several rounds, then answers. Better for "compare / find the latest / check across projects" questions; slower and uses more tokens. The model must support tool calling.</p></div></div>
          <div class="df-card" data-help></div></div></div>`;
      const card = pane.querySelector('[data-sec]');
      const f = (n) => card.querySelector(`[name="${n}"]`);
      const help = pane.querySelector('[data-help]');
      const refresh = () => {
        const p = prov(f('runtime').value);
        card.querySelector('[data-keyrow]').classList.toggle('d-none', p.id === 'ollama');
        card.querySelector('[data-keyhint]').textContent = p.cloud ? `(required${p.keyUrl ? ' — get one at ' + p.keyUrl : ''})` : '(optional, only if your local server asks for one)';
        f('baseUrl').readOnly = p.cloud && !p.custom;
        help.innerHTML = p.cloud ? `<div class="df-card-header"><h6><i class="bi bi-cloud-arrow-up text-warning"></i> Before using a cloud provider</h6></div><div class="df-card-body fs-7"><ol class="ps-3 mb-2">
            <li>Get IT / management approval: questions and the matching document passages are sent to <b>${esc(p.label)}</b> over the internet.</li>
            <li>Free tiers may use the data to improve the provider's models — read its terms; prefer a paid plan with no-training for company data.</li>
            <li>Set a <b>spending limit</b> on the key at the provider. This app runs in the browser, so anyone who can open the shared settings (NAS folder or browser tools) could read the key — treat it as shared and rotate it if a PC is lost.</li>
            <li>The browser calls the provider directly: the company proxy/firewall must allow <code>${esc((() => { try { return new URL(f('baseUrl').value || p.baseUrl).host; } catch (e) { return p.baseUrl; } })())}</code>.</li>
            ${p.custom ? '<li><b>Other cloud</b>: also add the host to <code>connect-src</code> in the Content-Security-Policy line of <code>index.html</code> (the page blocks unknown hosts on purpose).</li>' : ''}
            <li><b>Design Sheet</b> is locked and is never sent, whatever is ticked here.</li></ol></div>`
          : `<div class="df-card-header"><h6>Before enabling local AI</h6></div><div class="df-card-body fs-7"><ol class="ps-3 mb-2"><li>Install Ollama (or llama.cpp server) on the Master PC — needs IT approval.</li>
            <li>Allow the browser origin: set the Windows environment variable <code>OLLAMA_ORIGINS</code> (System Properties → Environment Variables) — e.g. <code>*</code> for file://, or the intranet URL.</li>
            <li>Pull & benchmark candidate models (7B–8B quantized first, then 14B) — see docs/08-ai-readiness.md. For Agent mode pick a model with tool calling (e.g. Qwen 2.5).</li>
            <li>Set the model and enable.</li></ol><div class="alert alert-success py-2 mb-0">Local: data never leaves the company network, so the cloud data policy does not apply.</div></div>`;
      };
      f('runtime').onchange = () => {
        const p = prov(f('runtime').value);
        // another provider: start from its own URL and suggested model (both can still be edited before saving)
        f('baseUrl').value = p.baseUrl; f('chatModel').value = p.model;
        card.querySelector('#ai-models').innerHTML = '';
        refresh();
      };
      card.querySelector('[data-showkey]').onclick = () => { const i = f('apiKey'); i.type = i.type === 'password' ? 'text' : 'password'; };
      refresh();
      const read = () => {
        const v = readForm(card.querySelector('[data-adv]'));
        Object.assign(v, {
          enabled: f('enabled').checked, runtime: f('runtime').value, baseUrl: f('baseUrl').value.trim(), chatModel: f('chatModel').value.trim(),
          apiKey: f('apiKey').value.trim(), defaultMode: f('defaultMode').value, allowAgent: f('allowAgent').checked, agentMaxSteps: Number(f('agentMaxSteps').value),
          cloudBlockedCategories: Array.from(card.querySelectorAll('[data-blockcats] input:checked')).map(i => i.value),
          cloudBlockedSources: Array.from(card.querySelectorAll('[data-blocksrc] input:checked')).map(i => i.value)
        });
        if (f('apiKeyClear') && f('apiKeyClear').checked) v.apiKeyClear = true;
        return v;
      };
      card.querySelector('[data-save]').onclick = async () => { let v; try { v = read(); } catch (e) { UI.toast(e.message, 'warning'); return; } if (await UI.call('PUT', '/admin/settings/ai', { value: v })) { UI.toast('AI settings saved', 'success'); setTimeout(() => tabs.ai(pane), 1500); } };
      card.querySelector('[data-test]').onclick = async () => { const r = await UI.call('POST', '/ai/health-check'); if (r) UI.toast(`${UI.statusLabel(r.status)}: ${r.message}`, r.status === 'online' ? 'success' : 'warning'); tabs.ai(pane); };
    },

    async audit(pane, p) {
      const r = await UI.call('GET', '/admin/audit', { action: p.action, user: p.user, from: p.from, to: p.to }); if (!r) return;
      pane.innerHTML = `<div class="df-card"><div class="df-card-header flex-wrap gap-2"><h6>Audit log</h6>
          <form class="ms-auto d-flex gap-2 flex-wrap" data-f><input class="form-control form-control-sm" style="width:140px" name="action" placeholder="action prefix" value="${esc(p.action || '')}"><input class="form-control form-control-sm" style="width:120px" name="user" placeholder="username" value="${esc(p.user || '')}"><input type="date" class="form-control form-control-sm" name="from" value="${esc(p.from || '')}"><input type="date" class="form-control form-control-sm" name="to" value="${esc(p.to || '')}"><button class="btn btn-sm btn-primary">Filter</button><button type="button" class="btn btn-sm btn-outline-secondary" data-csv><i class="bi bi-filetype-csv"></i> Export</button></form></div>
        <div class="table-responsive" style="max-height:65vh"><table class="table table-sm table-hover mb-0"><thead class="sticky-top bg-white"><tr><th>Time (local)</th><th>User</th><th>Action</th><th>Result</th><th>Detail</th></tr></thead><tbody>
        ${r.map(a => `<tr><td class="fs-8 text-nowrap">${U.formatDate(a.created_at)}</td><td class="fs-7">${esc(a.username)}</td><td class="fs-7"><code>${esc(a.action)}</code></td><td><span class="badge text-bg-${a.outcome === 'success' ? 'success' : 'danger'}">${esc(a.outcome)}</span></td><td class="fs-8 text-break">${esc(JSON.stringify(a.detail)).slice(0, 220)}</td></tr>`).join('')}
        </tbody></table></div></div>`;
      pane.querySelector('[data-f]').onsubmit = (e) => { e.preventDefault(); DF.shell.go('admin', Object.assign({ tab: 'audit' }, Object.fromEntries(new FormData(e.target)))); };
      pane.querySelector('[data-csv]').onclick = () => {
        const q = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
        U.download(`docfinder-audit-${new Date().toISOString().slice(0, 10)}.csv`, '﻿' + ['created_at_utc,username,action,outcome,detail', ...r.map(a => [a.created_at, a.username, a.action, a.outcome, JSON.stringify(a.detail)].map(q).join(','))].join('\n'), 'text/csv');
      };
    },

    async backup(pane) {
      pane.innerHTML = `<div class="row g-3"><div class="col-lg-6"><div class="df-card h-100"><div class="df-card-header"><h6><i class="bi bi-cloud-download"></i> Backup</h6></div><div class="df-card-body fs-7">
          <p>Exports users (password hashes only), sources, document metadata, extracted text, versions, notifications, favorites, saved searches, audit log and settings to a JSON file. Store it on a protected internal share — it contains document content.</p>
          <p class="text-muted-2">Folder access grants are not exported; reconnect sources after a restore.</p>
          <button class="btn btn-primary" data-export><i class="bi bi-download"></i> Download backup</button></div></div></div>
        <div class="col-lg-6"><div class="df-card h-100"><div class="df-card-header"><h6><i class="bi bi-cloud-upload"></i> Restore</h6></div><div class="df-card-body fs-7">
          <p class="text-danger">Restoring REPLACES all DocFinder data in this browser profile. The full-text index is rebuilt afterwards.</p>
          <input type="file" class="form-control mb-2" accept=".json,application/json" data-file><button class="btn btn-outline-danger" data-restore disabled>Restore from backup</button></div></div></div></div>`;
      pane.querySelector('[data-export]').onclick = async () => { const b = await UI.call('GET', '/admin/backup'); if (b) U.download(`docfinder-backup-${b.created_at.slice(0, 19).replace(/[:T]/g, '-')}.json`, JSON.stringify(b)); };
      if (!DF.authz.can('*')) { const f = pane.querySelector('[data-file]'); f.closest('.df-card-body').innerHTML = '<p class="text-muted-2 mb-0"><i class="bi bi-lock"></i> Only an Administrator can restore a backup.</p>'; return; }
      const file = pane.querySelector('[data-file]'), btn = pane.querySelector('[data-restore]');
      file.onchange = () => { btn.disabled = !file.files.length; };
      btn.onclick = async () => {
        if (!(await UI.confirm('Replace ALL current DocFinder data with the backup?', { title: 'Restore backup', ok: 'Restore', kind: 'danger' }))) return;
        let backup; try { backup = JSON.parse(await file.files[0].text()); } catch (e) { UI.toast('Invalid backup file', 'danger'); return; }
        btn.disabled = true; btn.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Restoring…';
        const r = await UI.call('POST', '/admin/restore', { backup });
        if (r) { UI.toast(`Restored. ${r.documents} documents re-indexed. Please sign in again.`, 'success', 6000); await DF.auth.logout('restore'); DF.shell.start(); }
        else { btn.disabled = false; btn.textContent = 'Restore from backup'; }
      };
    }
  };

  DF.pages.admin = {
    title: 'Admin Panel', perm: ['*'].concat(DF.ADMIN_PERMISSIONS),
    async render(el, p) {
      const all = [['users', 'Users & Roles', 'bi-people', 'users.manage'], ['roles', 'Roles & Permissions', 'bi-person-lock', '*'], ['policies', 'Access Policies', 'bi-shield-lock', 'policies.manage'], ['settings', 'Settings', 'bi-sliders', 'settings.manage'], ['ai', 'AI Assistant', 'bi-cpu', 'settings.manage'], ['audit', 'Audit Log', 'bi-journal-text', 'audit.view'], ['backup', 'Backup & Recovery', 'bi-safe', 'backup.manage'], ['shared', 'Shared Workspace', 'bi-hdd-network', 'settings.manage']];
      const allowed = all.filter(t => DF.authz.can(t[3]));
      if (!allowed.length) { el.innerHTML = UI.empty('bi-shield-lock', 'You do not have permission to view this page.'); return; }
      const tab = allowed.some(t => t[0] === p.tab) ? p.tab : allowed[0][0];
      el.innerHTML = `<h1 class="df-page-title mb-3">Admin Panel</h1>
        <ul class="nav nav-pills mb-3 gap-1 flex-wrap">${allowed.map(([k, l, i]) => `<li class="nav-item"><a class="nav-link ${tab === k ? 'active' : ''}" href="#/admin?tab=${k}"><i class="bi ${i}"></i> ${l}</a></li>`).join('')}</ul>
        <div data-pane></div>`;
      await tabs[tab](el.querySelector('[data-pane]'), p);
    }
  };
})();
