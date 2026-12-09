/* Admin Panel: Users, Access Policies, Settings, Local AI, Audit Log, Backup & Recovery */
(function () {
  'use strict';
  const UI = DF.ui, esc = UI.esc, U = DF.util;

  const SECTION_INFO = {
    indexing: 'File size limits, chunking, exclusions and automatic rescan interval.',
    metadata: 'Rules that detect project number, document number, department, approval status and expiry.',
    classification: 'Document categories (Schematic Control, Enclosure, Internal/External Wiring, MDU, BOM, Order). Add keywords per category; "term^0.5" lowers a keyword\'s weight. Saving re-classifies all documents.',
    search: 'Ranking weights, freshness boost and page size.',
    security: 'Session timeout, password policy, lockout and rate limit.',
    graph: 'Microsoft 365 (SharePoint / OneDrive) via Microsoft Graph — requires an Entra ID app registration.',
    branding: 'Company name and logo shown in the header and sign-in screen (path relative to index.html).',
    external: 'Allowlist for future external document connectors.'
  };

  /** Generic settings form generated from the default config shape. */
  function settingsForm(section, value) {
    const def = DF.DEFAULT_CONFIG[section];
    return Object.keys(def).map(k => {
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
        <div class="df-card-body"><div class="row g-2">${settingsForm(sec, s[sec])}</div></div></div>`).join('');
      pane.querySelectorAll('[data-sec]').forEach(card => {
        const sec = card.dataset.sec;
        card.querySelector('[data-save]').onclick = async () => { let v; try { v = readForm(card); } catch (e) { UI.toast(e.message, 'warning'); return; } if (await UI.call('PUT', `/admin/settings/${sec}`, { value: v })) UI.toast('Settings saved', 'success'); };
        card.querySelector('[data-reset]').onclick = async () => { if (await UI.confirm(`Reset ${sec} settings to defaults?`) && await UI.call('DELETE', `/admin/settings/${sec}`)) tabs.settings(pane); };
      });
    },

    async ai(pane) {
      const s = await UI.call('GET', '/admin/settings'); if (!s) return;
      const st = DF.ai.state();
      pane.innerHTML = `<div class="row g-3"><div class="col-lg-7"><div class="df-card" data-sec="ai"><div class="df-card-header"><h6>Local AI (Phase 3 — optional)</h6><div class="ms-auto d-flex gap-2"><button class="btn btn-sm btn-outline-secondary" data-test>Test connection</button><button class="btn btn-sm btn-primary" data-save>Save</button></div></div>
          <div class="df-card-body"><div class="mb-2">${UI.statusDot(st.status)} <b>${esc(UI.statusLabel(st.status))}</b> <span class="fs-7 text-muted-2">${esc(st.message)}</span>${st.models.length ? `<div class="fs-8 text-muted-2">Models in runtime: ${st.models.map(esc).join(', ')}</div>` : ''}</div>
          <div class="row g-2">${settingsForm('ai', s.ai)}</div></div></div></div>
        <div class="col-lg-5"><div class="df-card"><div class="df-card-header"><h6>Before enabling</h6></div><div class="df-card-body fs-7">
          <ol class="ps-3 mb-2"><li>Install Ollama (or llama.cpp server) on the Master PC — needs IT approval.</li>
            <li>Allow the browser origin: set the Windows environment variable <code>OLLAMA_ORIGINS</code> (System Properties → Environment Variables) — e.g. <code>*</code> for file://, or the intranet URL.</li>
            <li>Pull & benchmark candidate models (7B–8B quantized first, then 14B) — see docs/08-ai-readiness.md.</li>
            <li>Check license, model card, Thai quality, context length and tool calling.</li>
            <li>Set <b>chatModel</b> to the chosen model and enable.</li></ol>
          <div class="alert alert-warning py-2 mb-0">AI is read-only: it only receives text from documents the user may access, must cite sources, and can never modify files. Search keeps working if AI is offline.</div>
        </div></div></div></div>`;
      const card = pane.querySelector('[data-sec]');
      card.querySelector('[data-save]').onclick = async () => { let v; try { v = readForm(card); } catch (e) { UI.toast(e.message, 'warning'); return; } if (await UI.call('PUT', '/admin/settings/ai', { value: v })) { UI.toast('AI settings saved', 'success'); setTimeout(() => tabs.ai(pane), 1500); } };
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
      const all = [['users', 'Users & Roles', 'bi-people', 'users.manage'], ['roles', 'Roles & Permissions', 'bi-person-lock', '*'], ['policies', 'Access Policies', 'bi-shield-lock', 'policies.manage'], ['settings', 'Settings', 'bi-sliders', 'settings.manage'], ['ai', 'Local AI', 'bi-cpu', 'settings.manage'], ['audit', 'Audit Log', 'bi-journal-text', 'audit.view'], ['backup', 'Backup & Recovery', 'bi-safe', 'backup.manage']];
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
