/* Internal "Backend API" — REST-style router under /api/v1.
 * The UI talks ONLY to DF.api (never to IndexedDB, connectors or the LLM).
 * Every route goes through: rate limit -> authentication -> authorization ->
 * request validation -> handler -> error handling -> logging/audit.
 * Because routes use REST paths, this layer can later be replaced by fetch()
 * calls to a real server (see docs/04-api-specification.md) without UI changes. */
(function () {
  'use strict';
  const routes = [];

  /** Validate a value against a tiny schema: {type, required, max, enum, pattern} */
  function validate(obj, schema) {
    const out = {};
    for (const [k, rule] of Object.entries(schema || {})) {
      let v = obj ? obj[k] : undefined;
      if (v === undefined || v === null || v === '') {
        if (rule.required) throw Object.assign(new Error(`"${k}" is required`), { status: 400 });
        if (rule.default !== undefined) out[k] = rule.default;
        continue;
      }
      switch (rule.type) {
        case 'string': v = String(v); if (rule.max && v.length > rule.max) throw Object.assign(new Error(`"${k}" is too long`), { status: 400 }); break;
        case 'int': v = parseInt(v, 10); if (isNaN(v)) throw Object.assign(new Error(`"${k}" must be a number`), { status: 400 }); if (rule.min != null) v = Math.max(rule.min, v); if (rule.maxv != null) v = Math.min(rule.maxv, v); break;
        case 'bool': v = v === true || v === 'true' || v === 1; break;
        case 'object': if (typeof v !== 'object') throw Object.assign(new Error(`"${k}" must be an object`), { status: 400 }); break;
        case 'array': if (!Array.isArray(v)) throw Object.assign(new Error(`"${k}" must be a list`), { status: 400 }); break;
        case 'uuid': v = String(v); if (!/^[0-9a-f-]{36}$/i.test(v)) throw Object.assign(new Error(`"${k}" is not a valid id`), { status: 400 }); break;
        default: break;
      }
      if (rule.enum && !rule.enum.includes(v)) throw Object.assign(new Error(`"${k}" has an invalid value`), { status: 400 });
      if (rule.pattern && !rule.pattern.test(v)) throw Object.assign(new Error(`"${k}" has an invalid format`), { status: 400 });
      out[k] = v;
    }
    return out;
  }

  function route(method, pattern, opts, handler) {
    const keys = [];
    const re = new RegExp('^' + pattern.replace(/\{(\w+)\}/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
    routes.push({ method, pattern, re, keys, opts, handler });
  }

  /** Access context: permission-aware document filter for the current user. */
  async function accessContext() {
    const user = DF.auth.current();
    const sources = await DF.db.getAll('document_sources');
    const sourcesById = Object.fromEntries(sources.map(s => [s.id, s]));
    const policies = await DF.authz.loadPolicies();
    return { user, sources, sourcesById, canAccess: (d) => DF.authz.canAccessDocument(d, sourcesById, policies, user) };
  }

  async function request(method, path, body) {
    const t0 = performance.now();
    const [p, qs] = path.split('?');
    const query = Object.fromEntries(new URLSearchParams(qs || ''));
    const r = routes.find(x => x.method === method && x.re.test(p));
    if (!r) return { ok: false, status: 404, error: 'Not found: ' + method + ' ' + p };
    const m = r.re.exec(p); const params = {};
    r.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); });
    try {
      DF.rateLimit.check();
      if (!r.opts.public) {
        if (DF.auth.isIdleExpired()) { await DF.auth.logout('idle'); throw Object.assign(new Error('Session expired. Please sign in again.'), { status: 401 }); }
        if (!DF.auth.current()) throw Object.assign(new Error('Authentication required'), { status: 401 });
        DF.auth.touch();
      }
      if (r.opts.perm) DF.authz.require(r.opts.perm);
      const input = validate(Object.assign({}, query, params, body || {}), r.opts.schema);
      const ctx = { params, query, body: body || {}, input, user: DF.auth.current() };
      if (r.opts.access) Object.assign(ctx, await accessContext());
      const data = await r.handler(ctx);
      if (method !== 'GET') DF.events.emit('api:write', { method, path: p, input });
      const ms = Math.round(performance.now() - t0);
      if (ms > 3000) DF.log.warn('api', `${method} ${p} slow: ${ms}ms`);
      return { ok: true, status: 200, data, ms };
    } catch (e) {
      const status = e.status || 500;
      if (status === 500) DF.log.error('api', `${method} ${p} failed: ${e.message}`, e);
      else if (status > 500) DF.log.warn('api', `${method} ${p} unavailable: ${e.message}`);
      if (status === 403) DF.audit.log('access.denied', { method, path: p, reason: e.message }, 'failure');
      if (status === 401 && !r.opts.public) DF.events.emit('auth:required');
      return Object.assign({ ok: false, status, error: e.message || 'Unexpected error' }, e.access ? { access: e.access } : {});
    }
  }

  const err = (status, msg) => Object.assign(new Error(msg), { status });

  DF.api = {
    route, validate, accessContext, err,
    request,
    get: (path, query) => request('GET', path + (query ? '?' + new URLSearchParams(Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => [k, typeof v === 'object' ? JSON.stringify(v) : v])).toString() : '')),
    post: (path, body) => request('POST', path, body),
    put: (path, body) => request('PUT', path, body),
    del: (path, body) => request('DELETE', path, body),
    routes: () => routes.map(r => ({ method: r.method, path: '/api/' + DF.APP.apiVersion + r.pattern, perm: r.opts.perm || (r.opts.public ? 'public' : 'authenticated') }))
  };
})();
