/* Authentication (internal accounts) + Authorization (RBAC, source-level,
 * path-level policies) + Audit logging.
 *
 * IMPORTANT (documented in docs/01-architecture.md §Security):
 * In the HTML-only deployment there is no server, so these checks run in the
 * browser of the user. The real security boundary for file CONTENT is the
 * Windows/SMB/SharePoint permission of the signed-in Windows/M365 user: the
 * browser can only read files that user can already open. The app-level checks
 * below enforce role/visibility rules inside DocFinder on top of that. */
(function () {
  'use strict';
  const U = DF.util;
  const SESSION_KEY = 'df.session';
  let currentUser = null;
  let lastActivity = Date.now();
  const fail = (status, msg) => Object.assign(new Error(msg), { status });

  async function pbkdf2(password, saltHex, iterations) {
    const salt = new Uint8Array(saltHex.match(/../g).map(h => parseInt(h, 16)));
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
    return U.toHex(bits);
  }
  async function hashPassword(password) {
    const salt = U.toHex(crypto.getRandomValues(new Uint8Array(16)));
    const iterations = 210000;
    return { salt, iterations, password_hash: await pbkdf2(password, salt, iterations) };
  }
  function validatePassword(pw) {
    const min = DF.settings.get().security.minPasswordLength;
    if (!pw || pw.length < min) throw fail(400, `Password must be at least ${min} characters`);
    if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) throw fail(400, 'Password must contain letters and numbers');
  }
  function validateUsername(u) {
    if (!/^[a-zA-Z0-9._-]{3,40}$/.test(u || '')) throw fail(400, 'Username: 3-40 characters (letters, digits, . _ -)');
  }
  const publicUser = (u) => u && ({ id: u.id, username: u.username, display_name: u.display_name, role: u.role, department: u.department, active: u.active, created_at: u.created_at, last_login_at: u.last_login_at });

  // ---------------- Audit ----------------
  const recentAudit = new Map();   // collapse identical view/preview events fired within a few seconds
  const Audit = {
    async log(action, detail = {}, outcome = 'success') {
      if (/^document\.(view|preview)$/.test(action) && detail.document_id) {
        const key = `${currentUser && currentUser.id}|${action}|${detail.document_id}`; const now = Date.now();
        if (now - (recentAudit.get(key) || 0) < 10000) return;
        recentAudit.set(key, now);
        if (recentAudit.size > 500) recentAudit.clear();
      }
      try {
        await DF.db.put('audit_logs', {
          id: U.uuid(), created_at: U.nowUtc(),
          user_id: currentUser ? currentUser.id : null,
          username: currentUser ? currentUser.username : (detail.username || 'anonymous'),
          action, outcome, detail
        });
      } catch (e) { DF.log.error('audit', 'Failed to write audit log', e); }
    },
    async purgeOld() {
      const days = DF.settings.get().security.auditRetentionDays;
      const cutoff = new Date(Date.now() - days * 86400000).toISOString();
      const all = await DF.db.getAll('audit_logs');
      const old = all.filter(a => a.created_at < cutoff).map(a => a.id);
      for (const id of old) await DF.db.delete('audit_logs', id);
      return old.length;
    }
  };

  // ---------------- Authentication ----------------
  const Auth = {
    async hasAnyUser() { return (await DF.db.count('users')) > 0; },
    current() { return currentUser; },
    publicUser,

    async createUser({ username, display_name, password, role = 'user', department = '' }) {
      validateUsername(username); validatePassword(password);
      if (!DF.ROLES[role]) throw fail(400, 'Unknown role');
      const existing = await DF.db.getOneByIndex('users', 'username', username.toLowerCase());
      if (existing) throw fail(409, 'Username already exists');
      const user = {
        id: U.uuid(), username: username.toLowerCase(), display_name: display_name || username, role, department,
        active: true, created_at: U.nowUtc(), last_login_at: null, failed_attempts: 0, locked_until: null,
        ...(await hashPassword(password))
      };
      await DF.db.put('users', user);
      return publicUser(user);
    },

    async login(username, password) {
      const sec = DF.settings.get().security;
      const user = await DF.db.getOneByIndex('users', 'username', String(username || '').toLowerCase());
      if (!user || !user.active) { await Audit.log('auth.login', { username }, 'failure'); throw fail(401, 'Invalid username or password'); }
      if (user.locked_until && user.locked_until > U.nowUtc()) {
        await Audit.log('auth.login', { username, reason: 'locked' }, 'failure');
        throw fail(423, 'Account temporarily locked. Try again later.');
      }
      const h = await pbkdf2(password || '', user.salt, user.iterations);
      if (h !== user.password_hash) {
        user.failed_attempts = (user.failed_attempts || 0) + 1;
        if (user.failed_attempts >= sec.maxLoginAttempts) {
          user.locked_until = new Date(Date.now() + sec.lockoutMinutes * 60000).toISOString();
          user.failed_attempts = 0;
        }
        await DF.db.put('users', user);
        await Audit.log('auth.login', { username }, 'failure');
        throw fail(401, 'Invalid username or password');
      }
      user.failed_attempts = 0; user.locked_until = null; user.last_login_at = U.nowUtc();
      await DF.db.put('users', user);
      currentUser = user;
      sessionStorage.setItem(SESSION_KEY, JSON.stringify({ id: user.id, ts: Date.now() }));
      lastActivity = Date.now();
      await Audit.log('auth.login', {});
      DF.events.emit('auth:changed', publicUser(user));
      return publicUser(user);
    },

    async restore() {
      try {
        const s = JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null');
        if (!s) return null;
        const idle = DF.settings.get().security.sessionIdleMinutes * 60000;
        if (Date.now() - s.ts > idle) { sessionStorage.removeItem(SESSION_KEY); return null; }
        const user = await DF.db.get('users', s.id);
        if (!user || !user.active) return null;
        currentUser = user; lastActivity = Date.now();
        return publicUser(user);
      } catch (e) { return null; }
    },

    touch() {
      lastActivity = Date.now();
      if (currentUser) sessionStorage.setItem(SESSION_KEY, JSON.stringify({ id: currentUser.id, ts: lastActivity }));
    },
    isIdleExpired() {
      return currentUser && (Date.now() - lastActivity > DF.settings.get().security.sessionIdleMinutes * 60000);
    },

    async logout(reason = 'user') {
      if (currentUser) await Audit.log('auth.logout', { reason });
      currentUser = null; sessionStorage.removeItem(SESSION_KEY);
      DF.events.emit('auth:changed', null);
    },

    async changePassword(oldPw, newPw) {
      const user = await DF.db.get('users', currentUser.id);
      if ((await pbkdf2(oldPw, user.salt, user.iterations)) !== user.password_hash) throw fail(400, 'Current password is incorrect');
      validatePassword(newPw);
      Object.assign(user, await hashPassword(newPw));
      await DF.db.put('users', user); currentUser = user;
    },

    async adminResetPassword(userId, newPw) {
      validatePassword(newPw);
      const user = await DF.db.get('users', userId); if (!user) throw fail(404, 'User not found');
      Object.assign(user, await hashPassword(newPw), { failed_attempts: 0, locked_until: null });
      await DF.db.put('users', user);
    },

    async updateUser(userId, patch) {
      const user = await DF.db.get('users', userId); if (!user) throw fail(404, 'User not found');
      if (patch.role !== undefined) { if (!DF.ROLES[patch.role]) throw fail(400, 'Unknown role'); user.role = patch.role; }
      if (patch.active !== undefined) user.active = !!patch.active;
      if (patch.display_name !== undefined) user.display_name = String(patch.display_name).slice(0, 100);
      if (patch.department !== undefined) user.department = String(patch.department).slice(0, 100);
      // never leave the system without an active admin
      const users = await DF.db.getAll('users');
      const admins = users.map(u => u.id === user.id ? user : u).filter(u => u.role === 'admin' && u.active);
      if (!admins.length) throw fail(409, 'At least one active administrator is required');
      await DF.db.put('users', user);
      if (currentUser && currentUser.id === user.id) currentUser = user;
      return publicUser(user);
    }
  };

  // ---------------- Authorization ----------------
  function pathUnder(path, prefix) {
    const p = String(path || '').toLowerCase(); const x = String(prefix || '').toLowerCase().replace(/\/+$/, '');
    return !x || p === x || p.startsWith(x + '/');
  }
  let policyCache = null;
  DF.events.on('policies:changed', () => { policyCache = null; });

  const Authz = {
    can(permission, user = currentUser) {
      if (!user) return false;
      const perms = (DF.ROLES[user.role] || {}).permissions || [];
      return perms.includes('*') || perms.includes(permission);
    },
    /** True if the user holds at least one of the permissions. */
    canAny(perms, user = currentUser) { return [].concat(perms).some(p => Authz.can(p, user)); },
    require(permission) {
      if (!currentUser) { const e = new Error('Authentication required'); e.status = 401; throw e; }
      if (!Authz.can(permission)) { const e = new Error('Permission denied: ' + permission); e.status = 403; throw e; }
    },
    async loadPolicies() { if (!policyCache) policyCache = await DF.db.getAll('access_policies'); return policyCache; },
    /** Source-level check: source.allowed_roles / allowed_users (empty = everyone). */
    canAccessSource(source, user = currentUser) {
      if (!user || !source) return false;
      if (user.role === 'admin') return true;
      const roles = source.allowed_roles || []; const users = source.allowed_users || [];
      if (!roles.length && !users.length) return true;
      return roles.includes(user.role) || users.includes(user.id);
    },
    /** Document-level check: source permission + path policies (inherit by folder prefix). */
    canAccessDocument(doc, sourcesById, policies, user = currentUser) {
      if (!user || !doc) return false;
      if (user.role === 'admin') return true;
      const src = sourcesById[doc.source_id];
      if (!Authz.canAccessSource(src, user)) return false;
      for (const p of policies || []) {
        if (p.source_id && p.source_id !== doc.source_id) continue;
        if (!pathUnder(doc.path, p.path_prefix)) continue;
        const matches = (p.roles || []).includes(user.role) || (p.users || []).includes(user.id);
        if (p.effect === 'deny' && matches) return false;
        if (p.effect === 'allow_only' && !matches) return false;
      }
      return true;
    }
  };

  // ---------------- Client-side rate limiting ----------------
  const calls = [];
  DF.rateLimit = {
    check() {
      const now = Date.now(); const limit = DF.settings.get().security.rateLimitPerMinute;
      while (calls.length && now - calls[0] > 60000) calls.shift();
      if (calls.length >= limit) { const e = new Error('Too many requests. Please wait a moment.'); e.status = 429; throw e; }
      calls.push(now);
    }
  };

  DF.auth = Auth; DF.authz = Authz; DF.audit = Audit;
})();
