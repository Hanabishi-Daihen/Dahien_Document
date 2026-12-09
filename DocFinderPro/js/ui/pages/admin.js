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
    async users(pane) {
      const users = await UI.call('GET', '/admin/users'); if (!users) return;
      pane.innerHTML = `<div class="df-card"><div class="df-card-header"><h6>Users</h6><button class="btn btn-sm btn-primary ms-auto" data-new><i class="bi bi-person-plus"></i> New user</button></div>
        <div class="table-responsive"><table class="table table-hover mb-0 align-middle"><thead><tr><th>User</th><th>Role</th><th>Department</th><th>Status</th><th>Last sign-in</th><th></th></tr></thead><tbody>
        ${users.map(u => `<tr><td><b>${esc(u.display_name)}</b><div class="fs-8 text-muted-2">@${esc(u.username)}</div></td>
          <td><select class="form-select form-select-sm" data-role="${esc(u.id)}" style="width:auto">${Object.entries(DF.ROLES).map(([k, r]) => `<option value="${k}" ${u.role === k ? 'selected' : ''}>${esc(r.label)}</option>`).join('')}</select></td>
          <td class="fs-7">${esc(u.department || '-')}</td>
          <td>${u.active ? '<span class="badge text-bg-success">Active</span>' : '<span class="badge text-bg-secondary">Disabled</span>'} ${u.locked ? '<span class="badge text-bg-warning">Locked</span>' : ''}</td>
          <td class="fs-7">${U.formatDate(u.last_login_at)}</td>
          <td class="text-end text-nowrap"><button class="btn btn-sm btn-outline-secondary" data-reset="${esc(u.id)}">Reset password</button> <button class="btn btn-sm btn-outline-${u.active ? 'danger' : 'success'}" data-active="${esc(u.id)}" data-v="${u.active ? 0 : 1}">${u.active ? 'Disable' : 'Enable'}</button></td></tr>`).join('')}
        </tbody></table></div></div>
        <div class="df-card mt-3"><div class="df-card-header"><h6>Role permissions (RBAC)</h6></div><table class="table table-sm mb-0">${Object.values(DF.ROLES).map(r => `<tr><td class="fw-semibold">${esc(r.label)}</td><td class="fs-7">${r.permissions.map(p => `<span class="badge text-bg-light border me-1">${esc(p === '*' ? 'everything' : p)}</span>`).join('')}</td></tr>`).join('')}</table></div>`;
      pane.querySelector('[data-new]').onclick = () => {
        const d = UI.modal({ title: 'New user', size: 'md', body: `<form class="row g-2" data-f>
            <div class="col-6"><label class="form-label">Username</label><input class="form-control" name="username" required></div>
            <div class="col-6"><label class="form-label">Display name</label><input class="form-control" name="display_name"></div>
            <div class="col-6"><label class="form-label">Role</label><select class="form-select" name="role">${Object.entries(DF.ROLES).map(([k, r]) => `<option value="${k}" ${k === 'user' ? 'selected' : ''}>${esc(r.label)}</option>`).join('')}</select></div>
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
    title: 'Admin Panel', perm: '*',
    async render(el, p) {
      const tab = tabs[p.tab] ? p.tab : 'users';
      el.innerHTML = `<h1 class="df-page-title mb-3">Admin Panel</h1>
        <ul class="nav nav-pills mb-3 gap-1 flex-wrap">${[['users', 'Users & Roles', 'bi-people'], ['policies', 'Access Policies', 'bi-shield-lock'], ['settings', 'Settings', 'bi-sliders'], ['ai', 'Local AI', 'bi-cpu'], ['audit', 'Audit Log', 'bi-journal-text'], ['backup', 'Backup & Recovery', 'bi-safe']].map(([k, l, i]) => `<li class="nav-item"><a class="nav-link ${tab === k ? 'active' : ''}" href="#/admin?tab=${k}"><i class="bi ${i}"></i> ${l}</a></li>`).join('')}</ul>
        <div data-pane></div>`;
      await tabs[tab](el.querySelector('[data-pane]'), p);
    }
  };
})();
