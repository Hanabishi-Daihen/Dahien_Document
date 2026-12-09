/* Role management (RBAC editable by administrators).
 *
 * DF.ROLES is the live role map used by DF.authz. Built-in roles come from
 * DF.DEFAULT_ROLES; administrators may change their permissions and labels,
 * create custom roles and delete custom roles. Changes are persisted in the
 * IndexedDB "settings" store under key "roles" and apply immediately.
 *
 * Guardrails:
 *  - The Administrator role is locked to '*' (prevents locking everyone out).
 *  - '*' can never be granted to another role.
 *  - A role still assigned to users cannot be deleted.
 *  - Only known permission keys (DF.PERMISSIONS) are accepted. */
(function () {
  'use strict';
  const KEY = 'roles';
  const known = () => new Set(DF.PERMISSIONS.map(p => p.key));

  function fail(status, msg) { const e = new Error(msg); e.status = status; return e; }

  function apply(stored) {
    const next = JSON.parse(JSON.stringify(DF.DEFAULT_ROLES));
    for (const [k, r] of Object.entries((stored && stored.roles) || {})) {
      if (k === 'admin') continue;                               // locked
      if (r === null) { if (next[k] && !next[k].builtin) delete next[k]; continue; }
      next[k] = Object.assign({}, next[k] || { builtin: false }, {
        label: r.label || (next[k] && next[k].label) || k,
        description: r.description || '',
        permissions: (r.permissions || []).filter(p => known().has(p))
      });
    }
    // mutate in place so every module holding DF.ROLES sees the change
    for (const k of Object.keys(DF.ROLES)) delete DF.ROLES[k];
    Object.assign(DF.ROLES, next);
  }

  async function stored() { const row = await DF.db.get('settings', KEY); return (row && row.value) || { roles: {} }; }
  async function persist(v) { await DF.db.put('settings', { key: KEY, value: v }); apply(v); DF.events.emit('roles:changed'); }

  function validate(input) {
    const label = String(input.label || '').trim();
    if (!label || label.length > 60) throw fail(400, 'Role name is required (max 60 characters)');
    const perms = Array.from(new Set(input.permissions || []));
    if (perms.includes('*')) throw fail(400, 'Full access (*) is reserved for the Administrator role');
    const bad = perms.filter(p => !known().has(p));
    if (bad.length) throw fail(400, 'Unknown permission: ' + bad.join(', '));
    return { label, description: String(input.description || '').slice(0, 200), permissions: perms };
  }

  DF.roles = {
    async load() { apply(await stored()); return DF.ROLES; },

    list() {
      return Object.entries(DF.ROLES).map(([key, r]) => ({ key, label: r.label, description: r.description || '', permissions: r.permissions.slice(), builtin: !!r.builtin, locked: !!r.locked,
        modified: !!r.builtin && !r.locked && JSON.stringify(r.permissions.slice().sort()) !== JSON.stringify(DF.DEFAULT_ROLES[key].permissions.slice().sort()) || (r.builtin && r.label !== DF.DEFAULT_ROLES[key].label) }));
    },

    async update(key, input) {
      if (!DF.ROLES[key]) throw fail(404, 'Role not found');
      if (DF.ROLES[key].locked) throw fail(400, 'The Administrator role always has full access and cannot be changed');
      const v = await stored(); v.roles[key] = validate(input); await persist(v); return DF.ROLES[key];
    },

    async create(input) {
      const r = validate(input);
      let key = r.label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 30) || 'role';
      if (DF.ROLES[key] || key === 'admin') { let i = 2; while (DF.ROLES[key + '_' + i]) i++; key = key + '_' + i; }
      const v = await stored(); v.roles[key] = r; await persist(v); return Object.assign({ key }, DF.ROLES[key]);
    },

    async remove(key) {
      const role = DF.ROLES[key];
      if (!role) throw fail(404, 'Role not found');
      if (role.builtin) throw fail(400, 'Built-in roles cannot be deleted (you can change their permissions or reset them)');
      const users = (await DF.db.getAll('users')).filter(u => u.role === key);
      if (users.length) throw fail(409, `Role is assigned to ${users.length} user(s): ${users.map(u => u.username).join(', ')}. Change their role first.`);
      const v = await stored(); delete v.roles[key]; await persist(v);
      // clean up source restrictions that reference the role
      for (const s of await DF.db.getAll('document_sources')) {
        if ((s.allowed_roles || []).includes(key)) { s.allowed_roles = s.allowed_roles.filter(x => x !== key); await DF.db.put('document_sources', s); }
      }
      return true;
    },

    async reset(key) {
      if (!DF.DEFAULT_ROLES[key]) throw fail(400, 'Only built-in roles can be reset');
      const v = await stored(); delete v.roles[key]; await persist(v); return DF.ROLES[key];
    },

    /** True if every permission of role `key` is also held by `user` (no privilege escalation). */
    within(key, user) {
      const r = DF.ROLES[key]; if (!r) return false;
      if (DF.authz.can('*', user)) return true;
      if (r.permissions.includes('*')) return false;
      return r.permissions.every(p => DF.authz.can(p, user));
    }
  };
})();
