/* API routes: admin (sources, indexing, users, policies, settings, audit, health, backup) + AI. */
(function () {
  'use strict';
  const { route, err } = DF.api;
  const U = DF.util;

  // ---------- sources ----------
  const sourceSchema = {
    name: { type: 'string', required: true, max: 100 },
    type: { type: 'string', required: true, enum: ['local', 'network', 'upload', 'sharepoint', 'onedrive'] },
    location: { type: 'string', max: 500, default: '' },
    description: { type: 'string', max: 500, default: '' },
    enabled: { type: 'bool', default: true },
    allowed_roles: { type: 'array' }, allowed_users: { type: 'array' },
    graph: { type: 'object' }
  };
  route('GET', '/admin/sources', { perm: 'sources.view' }, async () => {
    const list = await DF.db.getAll('document_sources'); const out = [];
    for (const s of list) {
      const h = await DF.db.get('source_handles', s.id);
      out.push(Object.assign({}, s, { status: await DF.connectors.statusOf(s), folder_name: h ? h.folder_name : null, scope_effective: DF.scope.clean(s.scope || DF.settings.get().indexing.scope), scope_inherited: !s.scope }));
    }
    return out.sort((a, b) => a.created_at.localeCompare(b.created_at));
  });
  route('GET', '/admin/connectors', { perm: 'sources.view' }, async () => DF.connectors.all().map(c => ({ type: c.type, label: c.label, icon: c.icon, description: c.description, requires: c.requires })));
  route('POST', '/admin/sources', { perm: 'sources.manage', schema: sourceSchema }, async ({ input }) => {
    const s = Object.assign({ id: U.uuid(), created_at: U.nowUtc(), last_sync_at: null, last_status: null, document_count: 0, allowed_roles: [], allowed_users: [] }, input);
    if (['sharepoint', 'onedrive'].includes(s.type)) {
      s.graph = { kind: s.type, site_url: (input.graph && input.graph.site_url) || '', library: (input.graph && input.graph.library) || 'Documents' };
      if (s.type === 'sharepoint' && !/^https:\/\/[^/]+\.sharepoint\.com\//i.test(s.graph.site_url)) throw err(400, 'SharePoint site URL must look like https://<tenant>.sharepoint.com/sites/<site>');
    }
    await DF.db.put('document_sources', s);
    await DF.audit.log('source.create', { id: s.id, name: s.name, type: s.type });
    DF.events.emit('sources:changed'); return s;
  });
  route('PUT', '/admin/sources/{id}', { perm: 'sources.manage', schema: { id: { type: 'uuid', required: true }, name: { type: 'string', max: 100 }, location: { type: 'string', max: 500 }, description: { type: 'string', max: 500 }, enabled: { type: 'bool' }, allowed_roles: { type: 'array' }, allowed_users: { type: 'array' } } }, async ({ input }) => {
    const s = await DF.db.get('document_sources', input.id); if (!s) throw err(404, 'Source not found');
    const before = JSON.stringify([s.allowed_roles, s.allowed_users]);
    for (const k of ['name', 'location', 'description', 'enabled', 'allowed_roles', 'allowed_users']) if (input[k] !== undefined) s[k] = input[k];
    await DF.db.put('document_sources', s);
    if (before !== JSON.stringify([s.allowed_roles, s.allowed_users])) {
      await DF.notify.create({ type: 'permission_changed', title: `Access changed for source "${s.name}"`, message: `Roles: ${(s.allowed_roles || []).join(', ') || 'all'}`, source_id: s.id });
    }
    await DF.audit.log('source.update', { id: s.id, name: s.name });
    DF.events.emit('sources:changed'); return s;
  });
  route('DELETE', '/admin/sources/{id}', { perm: 'sources.manage', schema: { id: { type: 'uuid', required: true } } }, async ({ input }) => {
    const s = await DF.db.get('document_sources', input.id); if (!s) throw err(404, 'Source not found');
    const n = await DF.indexer.purgeSource(s.id);
    await DF.db.delete('source_handles', s.id); await DF.db.delete('document_sources', s.id);
    await DF.audit.log('source.delete', { id: s.id, name: s.name, documents_removed: n });
    DF.events.emit('sources:changed'); return { removed: n };
  });
  // must be invoked from a click handler (browser requires a user gesture for folder access / sign-in popups)
  route('POST', '/admin/sources/{id}/connect', { perm: 'preview', schema: { id: { type: 'uuid', required: true }, pick: { type: 'bool', default: false } } }, async ({ input }) => {
    const s = await DF.db.get('document_sources', input.id); if (!s) throw err(404, 'Source not found');
    const c = DF.connectors.get(s.type); if (!c.requestAccess) throw err(400, 'This source does not need connecting');
    // Connecting only lets THIS PC open the files (preview/download). Choosing a different folder changes what is indexed.
    // On reader PCs anyone who may preview can (re)choose the folder: it is checked against the index and only affects this PC.
    if (!DF.authz.can('indexing.run') && !DF.shared.isReader()) throw err(403, 'Permission denied: indexing.run');
    // PCs that only open files must pick a folder that really holds this source's files (checked + aligned);
    // the indexing PC defines the folder, and its name is shared so other PCs know what to pick.
    const indexingPc = DF.authz.can('indexing.run') && !DF.shared.isReader();
    let label;
    try { label = await c.requestAccess(s, { pick: input.pick, verify: !indexingPc }); }
    catch (e) { if (e.access) throw Object.assign(err(409, e.message), { access: e.access }); throw e; }
    if (indexingPc) {
      const row = await DF.db.get('source_handles', s.id);
      const fresh = await DF.db.get('document_sources', s.id);
      if (row && fresh && fresh.root_name !== row.folder_name) { fresh.root_name = row.folder_name; await DF.db.put('document_sources', fresh); }
    }
    await DF.audit.log('source.connect', { id: s.id, name: s.name, folder: label });
    DF.events.emit('sources:changed'); return { connected: label };
  });
  route('POST', '/admin/sources/{id}/snapshot', { perm: 'indexing.run', schema: { id: { type: 'uuid', required: true } } }, async ({ input, body }) => {
    const s = await DF.db.get('document_sources', input.id); if (!s || s.type !== 'upload') throw err(400, 'Not a snapshot source');
    const n = DF.connectors.get('upload').setFiles(s.id, body.files || []);
    DF.events.emit('sources:changed'); return { files: n };
  });
  route('POST', '/admin/sources/{id}/sync', { perm: 'indexing.run', schema: { id: { type: 'uuid', required: true } } }, async ({ input }) => {
    const s = await DF.db.get('document_sources', input.id); if (!s) throw err(404, 'Source not found');
    if (DF.shared.isReader()) { const ss = DF.shared.status(); throw err(409, `This PC uses the shared index. Indexing runs on the indexing PC${ss.lock && ss.lock.user ? ' (' + ss.lock.user + ')' : ''}.`); }
    const st = await DF.connectors.statusOf(s);
    if (st.state !== 'online') throw err(409, st.message);
    DF.indexer.enqueue(s.id, DF.auth.current().username);
    return { queued: true };
  });

  // ---------- index scope & source analysis ----------
  function validScope(sc) {
    if (sc.content !== undefined && !DF.scope.MODES.includes(sc.content)) throw err(400, `content must be one of: ${DF.scope.MODES.join(', ')}`);
    for (const k of ['fileTypes', 'contentTypes', 'skipFolders', 'skipExtensions']) if (sc[k] !== undefined && !(Array.isArray(sc[k]) && sc[k].every(x => typeof x === 'string' && x.length <= 200) && sc[k].length <= 500)) throw err(400, `${k} must be a list of text values`);
    const bad = [...(sc.contentTypes || []), ...(sc.fileTypes || [])].filter(t => !DF.FILE_TYPES[t]); if (bad.length) throw err(400, `Unknown file type: ${bad.join(', ')}`);
  }
  route('PUT', '/admin/sources/{id}/scope', { perm: 'sources.manage', schema: { id: { type: 'uuid', required: true }, scope: { type: 'object' }, inherit: { type: 'bool', default: false } } }, async ({ input }) => {
    const s = await DF.db.get('document_sources', input.id); if (!s) throw err(404, 'Source not found');
    if (input.inherit) delete s.scope;
    else { if (!input.scope) throw err(400, 'scope is required'); validScope(input.scope); s.scope = DF.scope.clean(input.scope); }
    if (s.analysis) s.analysis.plan = DF.scope.estimate(s.id, DF.scope.of(s)) || s.analysis.plan;
    await DF.db.put('document_sources', s);
    await DF.audit.log('source.scope', { id: s.id, name: s.name, scope: s.scope || 'default' });
    DF.events.emit('sources:changed');
    return Object.assign({}, s, { scope_effective: DF.scope.of(s) });
  });
  route('POST', '/admin/sources/{id}/scope/estimate', { perm: 'sources.manage', schema: { id: { type: 'uuid', required: true }, scope: { type: 'object', required: true } } }, async ({ input }) => {
    validScope(input.scope);
    return DF.scope.estimate(input.id, input.scope);     // null when this source has not been analysed in this session
  });
  route('POST', '/admin/sources/{id}/analyze', { perm: 'sources.manage', schema: { id: { type: 'uuid', required: true } } }, async ({ input }) => {
    const s = await DF.db.get('document_sources', input.id); if (!s) throw err(404, 'Source not found');
    const st = await DF.connectors.statusOf(s);
    if (st.state !== 'online') throw err(409, st.message);
    const result = await DF.scope.analyze(s);
    const fresh = await DF.db.get('document_sources', s.id);
    if (fresh) { fresh.analysis = result; await DF.db.put('document_sources', fresh); }
    await DF.audit.log('source.analyze', { id: s.id, name: s.name, files: result.files, bytes: result.bytes, complete: result.complete });
    return result;
  });
  route('POST', '/admin/scope/analyze/cancel', { perm: 'sources.manage' }, async () => { DF.scope.cancelAnalyze(); return true; });
  route('GET', '/admin/scope/analyze/status', { perm: 'sources.view' }, async () => DF.scope.analyzing());

  // ---------- indexing ----------
  route('GET', '/admin/indexing/status', { perm: 'sources.view' }, async () => {
    const jobs = (await DF.db.getAll('indexing_jobs')).sort((a, b) => b.started_at.localeCompare(a.started_at));
    return { current: DF.indexer.status(), jobs: jobs.slice(0, 100), stats: DF.search.stats() };
  });
  route('POST', '/admin/indexing/cancel', { perm: 'indexing.run' }, async () => { DF.indexer.cancel(); await DF.audit.log('indexing.cancel', {}); return true; });
  route('POST', '/admin/indexing/rebuild', { perm: 'indexing.rebuild' }, async () => {
    await DF.search.clearAll();
    const docs = await DF.db.getAll('documents'); let n = 0;
    for (const d of docs) {
      const c = await DF.db.get('document_content', d.id);
      d.content_tokens = await DF.search.setContent(d.doc_num, c ? c.text : '');
      await DF.db.put('documents', d); DF.search.upsertDoc(d); n++;
      if (n % 50 === 0) await U.yieldUI();
    }
    await DF.search.flush(); await DF.search.init();
    await DF.indexer.recomputeFamilies([], true);
    await DF.classifier.reclassifyAll(true);
    await DF.audit.log('indexing.rebuild', { documents: n });
    return { documents: n };
  });

  // ---------- users ----------
  /** A user manager without full access may only act on users whose role is within their own rights. */
  async function guardTarget(id, user) {
    if (DF.authz.can('*', user)) return;
    const t = await DF.db.get('users', id); if (!t) throw err(404, 'User not found');
    if (t.id === user.id) throw err(403, 'Ask an administrator to change your own account');
    if (!DF.roles.within(t.role, user)) throw err(403, 'You cannot manage a user whose role has more rights than your own');
  }

  // ---------- roles & permissions (RBAC) ----------
  const roleSchema = { label: { type: 'string', required: true, max: 60 }, description: { type: 'string', max: 200, default: '' }, permissions: { type: 'array', required: true } };
  route('GET', '/admin/roles', { perm: 'users.manage' }, async () => {
    const users = await DF.db.getAll('users');
    return { roles: DF.roles.list().map(r => Object.assign(r, { users: users.filter(u => u.role === r.key).length })), permissions: DF.PERMISSIONS };
  });
  route('POST', '/admin/roles', { perm: '*', schema: roleSchema }, async ({ input }) => {
    const r = await DF.roles.create(input); await DF.audit.log('role.create', { role: r.key, permissions: r.permissions }); return r;
  });
  route('PUT', '/admin/roles/{key}', { perm: '*', schema: Object.assign({ key: { type: 'string', required: true, max: 40 } }, roleSchema) }, async ({ input }) => {
    const before = (DF.ROLES[input.key] || {}).permissions || [];
    const r = await DF.roles.update(input.key, input);
    await DF.audit.log('role.update', { role: input.key, added: r.permissions.filter(p => !before.includes(p)), removed: before.filter(p => !r.permissions.includes(p)) });
    return r;
  });
  route('POST', '/admin/roles/{key}/reset', { perm: '*', schema: { key: { type: 'string', required: true, max: 40 } } }, async ({ input }) => {
    const r = await DF.roles.reset(input.key); await DF.audit.log('role.reset', { role: input.key }); return r;
  });
  route('DELETE', '/admin/roles/{key}', { perm: '*', schema: { key: { type: 'string', required: true, max: 40 } } }, async ({ input }) => {
    await DF.roles.remove(input.key); await DF.audit.log('role.delete', { role: input.key }); return true;
  });

  route('GET', '/admin/users', { perm: 'users.manage' }, async () => (await DF.db.getAll('users')).map(u => Object.assign(DF.auth.publicUser(u), { locked: !!(u.locked_until && u.locked_until > U.nowUtc()) })));
  route('POST', '/admin/users', { perm: 'users.manage', schema: { username: { type: 'string', required: true, max: 40 }, password: { type: 'string', required: true, max: 200 }, display_name: { type: 'string', max: 100 }, role: { type: 'string', required: true, max: 40 }, department: { type: 'string', max: 100, default: '' } } }, async ({ input, user }) => {
    if (!DF.ROLES[input.role]) throw err(400, 'Unknown role');
    if (!DF.roles.within(input.role, user)) throw err(403, 'You cannot assign a role with more rights than your own');
    const u = await DF.auth.createUser(input); await DF.audit.log('user.create', { username: u.username, role: u.role }); return u;
  });
  route('PUT', '/admin/users/{id}', { perm: 'users.manage', schema: { id: { type: 'uuid', required: true }, role: { type: 'string', max: 40 }, active: { type: 'bool' }, display_name: { type: 'string', max: 100 }, department: { type: 'string', max: 100 } } }, async ({ input, user }) => {
    await guardTarget(input.id, user);
    if (input.role !== undefined && !DF.roles.within(input.role, user)) throw err(403, 'You cannot assign a role with more rights than your own');
    const u = await DF.auth.updateUser(input.id, input);
    await DF.audit.log('user.update', { username: u.username, role: u.role, active: u.active });
    if (input.role) await DF.notify.create({ type: 'permission_changed', title: `Role of ${u.username} changed to ${DF.ROLES[u.role].label}`, user_id: u.id });
    return u;
  });
  route('POST', '/admin/users/{id}/reset-password', { perm: 'users.manage', schema: { id: { type: 'uuid', required: true }, password: { type: 'string', required: true, max: 200 } } }, async ({ input, user }) => {
    await guardTarget(input.id, user);
    await DF.auth.adminResetPassword(input.id, input.password); await DF.audit.log('user.reset_password', { id: input.id }); return true;
  });

  // ---------- access policies (document-level, inherited by folder prefix) ----------
  route('GET', '/admin/policies', { perm: 'policies.manage' }, async () => DF.db.getAll('access_policies'));
  route('POST', '/admin/policies', { perm: 'policies.manage', schema: { source_id: { type: 'string', max: 36 }, path_prefix: { type: 'string', required: true, max: 500 }, effect: { type: 'string', required: true, enum: ['deny', 'allow_only'] }, roles: { type: 'array', default: [] }, users: { type: 'array', default: [] }, note: { type: 'string', max: 200, default: '' } } }, async ({ input }) => {
    const p = Object.assign({ id: U.uuid(), created_at: U.nowUtc() }, input, { path_prefix: U.safeRelPath(input.path_prefix) });
    await DF.db.put('access_policies', p); DF.events.emit('policies:changed');
    await DF.audit.log('policy.create', p);
    await DF.notify.create({ type: 'permission_changed', title: `Access policy added: ${p.effect} ${p.path_prefix}`, message: `Roles: ${p.roles.join(', ')}` });
    return p;
  });
  route('DELETE', '/admin/policies/{id}', { perm: 'policies.manage', schema: { id: { type: 'uuid', required: true } } }, async ({ input }) => {
    await DF.db.delete('access_policies', input.id); DF.events.emit('policies:changed');
    await DF.audit.log('policy.delete', { id: input.id }); return true;
  });

  // ---------- shared workspace (NAS folder) ----------
  route('GET', '/shared/status', {}, async () => DF.shared.status());
  route('POST', '/shared/connect', { perm: 'settings.manage', schema: { pick: { type: 'bool', default: false } } }, async ({ input }) => {
    const r = await DF.shared.connect({ pick: input.pick }); await DF.audit.log('shared.connect', { folder: DF.shared.status().folder, role: r.mode }); return DF.shared.status();
  });
  route('POST', '/shared/reconnect', {}, async () => DF.shared.connect({ pick: false }).then(() => DF.shared.status()));
  route('POST', '/shared/pull', {}, async () => DF.shared.pull());
  route('POST', '/shared/publish', { perm: 'indexing.run', schema: { full: { type: 'bool', default: false } } }, async ({ input }) => {
    const r = await DF.shared.publish({ full: input.full }); await DF.audit.log('shared.publish', r); return r;
  });
  route('POST', '/shared/takeover', { perm: 'indexing.run' }, async () => { await DF.shared.takeOver(); await DF.audit.log('shared.takeover', {}); return DF.shared.status(); });
  route('POST', '/shared/disconnect', { perm: 'settings.manage' }, async () => { await DF.shared.disconnect(); await DF.audit.log('shared.disconnect', {}); return true; });

  // ---------- settings ----------
  const SECTIONS = ['indexing', 'metadata', 'classification', 'search', 'security', 'graph', 'ai', 'branding', 'shared', 'external'];
  /** The AI API key is write-only through the API: responses carry only whether it is set and its last 4 characters. */
  const maskKey = (ai) => { const k = (ai && ai.apiKey) || ''; return Object.assign({}, ai, { apiKey: '', apiKeySet: !!k, apiKeyHint: k ? '…' + k.slice(-4) : '' }); };
  route('GET', '/admin/settings', { perm: 'settings.manage' }, async () => Object.assign({}, DF.settings.get(), { ai: maskKey(DF.settings.get().ai) }));
  route('PUT', '/admin/settings/{section}', { perm: 'settings.manage', schema: { section: { type: 'string', required: true, enum: SECTIONS }, value: { type: 'object', required: true } } }, async ({ input }) => {
    const def = DF.DEFAULT_CONFIG[input.section];
    let keyChange = null;
    if (input.section === 'ai') {
      const v = input.value; const cur = DF.settings.get().ai;
      delete v.apiKeySet; delete v.apiKeyHint;
      if (v.apiKeyClear) keyChange = 'cleared'; delete v.apiKeyClear;
      if (typeof v.apiKey === 'string' && v.apiKey.trim()) { v.apiKey = v.apiKey.trim(); keyChange = 'set'; }
      else v.apiKey = keyChange === 'cleared' ? '' : cur.apiKey;        // blank field = keep the stored key
      if (v.apiKey && (/\s/.test(v.apiKey) || v.apiKey.length > 400)) throw err(400, 'API key looks malformed');
      validAi(Object.assign({}, DF.DEFAULT_CONFIG.ai, v), v);    // a save replaces the whole section
    }
    for (const k of Object.keys(input.value)) if (!(k in def)) throw err(400, `Unknown setting ${input.section}.${k}`);
    if (input.section === 'metadata') for (const k of ['projectPattern', 'documentNumberPattern']) { try { new RegExp(input.value[k] || ''); } catch (e) { throw err(400, `${k} is not a valid regular expression`); } }
    if (input.section === 'classification') {
      const cats = input.value.categories;
      if (cats !== undefined) {
        if (!Array.isArray(cats)) throw err(400, 'categories must be a list');
        const ids = new Set();
        for (const c of cats) {
          if (!c || typeof c.id !== 'string' || !/^[a-z0-9_]{1,40}$/.test(c.id)) throw err(400, 'Each category needs an id of lowercase letters, digits or _');
          if (ids.has(c.id)) throw err(400, `Duplicate category id ${c.id}`); ids.add(c.id);
          for (const k of ['name', 'content', 'folders']) if (c[k] !== undefined && !(Array.isArray(c[k]) && c[k].every(x => typeof x === 'string'))) throw err(400, `${c.id}.${k} must be a list of keywords`);
          if (c.color !== undefined && !/^#[0-9a-f]{3,8}$/i.test(c.color)) throw err(400, `${c.id}.color must be a hex colour`);
          if (c.icon !== undefined && !/^bi-[a-z0-9-]+$/.test(c.icon)) throw err(400, `${c.id}.icon must be a Bootstrap Icons class (bi-…)`);
        }
      }
    }
    if (input.section === 'indexing' && input.value.scope !== undefined) {
      if (!input.value.scope || typeof input.value.scope !== 'object') throw err(400, 'indexing.scope must be an object');
      validScope(input.value.scope); input.value.scope = DF.scope.clean(input.value.scope);
    }
    if (input.section === 'indexing' && input.value.ocr !== undefined) validOcr(input.value.ocr);
    if (input.section === 'branding' && input.value.logoUrl && !/^(data:image\/(png|jpeg|webp|gif|svg\+xml);base64,|(?![a-z]+:)[\w./ -]+\.(png|jpe?g|webp|gif|svg)$)/i.test(input.value.logoUrl)) throw err(400, 'logoUrl must be an image path inside the app folder (e.g. assets/img/logo.png) or a data:image URL');
    if (input.section === 'classification') input.value.knownDefaults = DF.DEFAULT_CONFIG.classification.categories.map(c => c.id);
    await DF.settings.save(input.section, input.value);
    await DF.audit.log('settings.update', Object.assign({ section: input.section }, keyChange ? { api_key: keyChange } : {}, input.section === 'ai' ? { provider: DF.settings.get().ai.runtime } : {}));
    return input.section === 'ai' ? maskKey(DF.settings.get().ai) : DF.settings.get()[input.section];
  });
  /** OCR settings: known keys, language codes, sane limits (OCR is CPU-heavy on the indexing PC). */
  function validOcr(o) {
    if (!o || typeof o !== 'object' || Array.isArray(o)) throw err(400, 'indexing.ocr must be an object');
    const def = DF.DEFAULT_CONFIG.indexing.ocr;
    for (const k of Object.keys(o)) if (!(k in def)) throw err(400, `Unknown setting indexing.ocr.${k}`);
    if (o.enabled !== undefined && typeof o.enabled !== 'boolean') throw err(400, 'ocr.enabled must be true or false');
    if (o.languages !== undefined && !(Array.isArray(o.languages) && o.languages.length >= 1 && o.languages.length <= 5 && o.languages.every(l => typeof l === 'string' && /^[a-z_]{3,12}$/.test(l)))) throw err(400, 'ocr.languages must list 1-5 language codes (e.g. eng, tha)');
    const range = { maxPdfPages: [1, 500], renderDpi: [72, 600], maxMegapixels: [1, 60], minConfidence: [0, 100], timeoutSeconds: [10, 900] };
    for (const [k, [lo, hi]] of Object.entries(range)) if (o[k] !== undefined && !(Number.isFinite(o[k]) && o[k] >= lo && o[k] <= hi)) throw err(400, `ocr.${k} must be ${lo}-${hi}`);
  }
  route('POST', '/admin/ocr/test', { perm: 'settings.manage' }, async () => {
    if (!DF.ocr.enabled()) throw err(409, 'OCR is turned off (Admin → Settings → OCR)');
    try { return await DF.ocr.test(); } catch (e) { throw err(503, 'OCR engine could not start: ' + e.message); }
  });
  const INTERNAL_URL = /^https?:\/\/(localhost|127\.0\.0\.1|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|[\w-]+(:\d+)?(\/|$))/i;
  /** Validate AI settings: provider, endpoint per provider, mode, and the locked cloud data policy. */
  function validAi(a, changed) {
    const p = DF.aiRuntime.provider(a.runtime);
    if (!p) throw err(400, `Unknown AI provider "${a.runtime}"`);
    if (a.baseUrl) {
      if (!p.cloud && !INTERNAL_URL.test(a.baseUrl)) throw err(400, 'A local AI runtime must be on the internal network');
      if (p.cloud) {
        let u; try { u = new URL(a.baseUrl); } catch (e) { throw err(400, 'Base URL is not a valid URL'); }
        if (u.protocol !== 'https:') throw err(400, 'Cloud AI providers must use https://');
        if (!p.custom && u.host !== new URL(p.baseUrl).host) throw err(400, `${p.label} must use ${new URL(p.baseUrl).host}`);
      }
    } else if (p.cloud && a.enabled) throw err(400, 'Base URL is required');
    if (!['llm', 'agent'].includes(a.defaultMode)) throw err(400, 'defaultMode must be llm or agent');
    for (const k of ['cloudBlockedCategories', 'cloudBlockedSources']) if (!Array.isArray(a[k]) || !a[k].every(x => typeof x === 'string')) throw err(400, `${k} must be a list`);
    const missing = (DF.AI_CLOUD_LOCKED || []).filter(c => !a.cloudBlockedCategories.includes(c));
    if (missing.length) throw err(400, `${missing.join(', ')} is locked: it can never be sent to a cloud AI provider and cannot be removed from cloudBlockedCategories`);
    if (changed.agentMaxSteps !== undefined && !(changed.agentMaxSteps >= 1 && changed.agentMaxSteps <= 12)) throw err(400, 'agentMaxSteps must be 1-12');
  }
  route('DELETE', '/admin/settings/{section}', { perm: 'settings.manage', schema: { section: { type: 'string', required: true, enum: SECTIONS } } }, async ({ input }) => {
    await DF.settings.reset(input.section); await DF.audit.log('settings.reset', { section: input.section }); return DF.settings.get()[input.section];
  });

  // ---------- audit ----------
  route('GET', '/admin/audit', { perm: 'audit.view', schema: { action: { type: 'string', max: 60 }, user: { type: 'string', max: 60 }, from: { type: 'string', max: 10 }, to: { type: 'string', max: 10 }, limit: { type: 'int', min: 1, maxv: 5000, default: 500 } } }, async ({ input }) => {
    let list = await DF.db.getAll('audit_logs');
    if (input.action) list = list.filter(a => a.action.startsWith(input.action));
    if (input.user) list = list.filter(a => (a.username || '').includes(input.user.toLowerCase()));
    if (input.from) list = list.filter(a => a.created_at.slice(0, 10) >= input.from);
    if (input.to) list = list.filter(a => a.created_at.slice(0, 10) <= input.to);
    return list.sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, input.limit);
  });

  // ---------- health ----------
  route('GET', '/admin/health', { perm: 'health.view' }, async () => {
    const counts = {};
    for (const s of ['documents', 'document_versions', 'document_chunks', 'postings', 'notifications', 'audit_logs', 'users', 'indexing_jobs']) counts[s] = await DF.db.count(s);
    let storage = null; try { storage = await navigator.storage.estimate(); storage.persisted = navigator.storage.persisted ? await navigator.storage.persisted() : null; } catch (e) { /* unsupported */ }
    const sources = [];
    for (const s of await DF.db.getAll('document_sources')) sources.push({ id: s.id, name: s.name, type: s.type, status: await DF.connectors.statusOf(s), last_sync_at: s.last_sync_at, last_error: s.last_error });
    const t0 = performance.now(); await DF.search.search({ q: 'test', pageSize: 1 }, () => true); const searchMs = Math.round(performance.now() - t0);
    return {
      app: DF.APP, browser: navigator.userAgent, protocol: location.protocol, online: navigator.onLine,
      features: {
        fileSystemAccess: DF.localFolder.fsSupported, decompressionStream: DF.zip.supported, thaiSegmenter: DF.tokenizer.thaiSupported,
        webCrypto: !!(crypto && crypto.subtle), indexedDB: 'indexedDB' in window, pdfjs: !!window.pdfjsLib, msal: !!window.msal, wasm: typeof WebAssembly === 'object', worker: typeof Worker === 'function'
      },
      counts, storage, sources, ai: DF.ai.state(), ocr: DF.ocr.status(), indexing: DF.indexer.status(), search: Object.assign(DF.search.stats(), { probe_ms: searchMs }),
      memory: performance.memory ? { usedMB: Math.round(performance.memory.usedJSHeapSize / 1048576), limitMB: Math.round(performance.memory.jsHeapSizeLimit / 1048576) } : null,
      errors: DF.log.recent().filter(l => l.level !== 'info').slice(0, 30)
    };
  });
  route('POST', '/admin/storage/persist', { perm: 'settings.manage' }, async () => (navigator.storage && navigator.storage.persist ? navigator.storage.persist() : false));

  // ---------- backup & recovery ----------
  const BACKUP_STORES = ['users', 'departments', 'document_sources', 'documents', 'document_versions', 'document_content', 'document_chunks', 'search_history', 'saved_searches', 'favorites', 'notifications', 'indexing_jobs', 'audit_logs', 'access_policies', 'conversations', 'messages', 'settings'];
  route('GET', '/admin/backup', { perm: 'backup.manage' }, async () => {
    const data = {};
    for (const s of BACKUP_STORES) data[s] = await DF.db.getAll(s);
    // never write the AI API key into a backup file
    data.settings = data.settings.map(r => r.key === 'config' && r.value && r.value.ai && r.value.ai.apiKey ? Object.assign({}, r, { value: Object.assign({}, r.value, { ai: Object.assign({}, r.value.ai, { apiKey: '' }) }) }) : r);
    await DF.audit.log('backup.export', { documents: data.documents.length });
    return { format: 'docfinder-backup', version: DF.APP.version, created_at: U.nowUtc(), data };
  });
  route('POST', '/admin/restore', { perm: '*', schema: { backup: { type: 'object', required: true } } }, async ({ input }) => {
    const b = input.backup;
    if (b.format !== 'docfinder-backup' || !b.data) throw err(400, 'Not a DocFinder backup file');
    if (!b.data.users || !b.data.users.some(u => u.role === 'admin')) throw err(400, 'Backup has no administrator account');
    const keptKey = DF.settings.get().ai.apiKey;        // backups never contain the key: keep the one in use
    for (const s of BACKUP_STORES) { await DF.db.clear(s); if (Array.isArray(b.data[s]) && b.data[s].length) await DF.db.putMany(s, b.data[s]); }
    if (keptKey) { const row = await DF.db.get('settings', 'config'); if (row && row.value && row.value.ai && !row.value.ai.apiKey) { row.value.ai.apiKey = keptKey; await DF.db.put('settings', row); } }
    await DF.db.clear('source_handles');
    await DF.settings.load(); await DF.roles.load(); await DF.search.init();
    const r = await DF.api.post('/admin/indexing/rebuild');
    await DF.audit.log('backup.restore', { created_at: b.created_at });
    return { restored: true, documents: r.ok ? r.data.documents : 0 };
  });

  // ---------- AI (future-ready, optional) ----------
  route('GET', '/ai/status', {}, async () => {
    const a = DF.settings.get().ai; const p = DF.aiRuntime.provider(a.runtime);
    return Object.assign(DF.ai.state(), {
      enabled: a.enabled, model: a.chatModel, runtime: a.runtime, provider: p ? p.label : a.runtime, cloud: !!(p && p.cloud),
      default_mode: a.defaultMode, allow_agent: a.allowAgent, cloud_blocked_categories: DF.aiPolicy.blockedCategories()
    });
  });
  route('POST', '/ai/health-check', { perm: 'health.view' }, async () => DF.ai.healthCheck());

  async function conversationOf(user, id, title) {
    if (id) { const c = await DF.db.get('conversations', id); if (!c || c.user_id !== user.id) throw err(404, 'Conversation not found'); return c; }
    const c = { id: U.uuid(), user_id: user.id, title: String(title).slice(0, 80), created_at: U.nowUtc(), updated_at: U.nowUtc() };
    await DF.db.put('conversations', c); return c;
  }
  route('POST', '/ai/chat', { perm: 'ai.use', access: true, schema: { message: { type: 'string', required: true, max: 2000 }, conversation_id: { type: 'string', max: 36 }, document_ids: { type: 'array' }, mode: { type: 'string', enum: ['llm', 'agent'] } } }, async (ctx) => {
    const a = DF.settings.get().ai;
    // no mode sent → the admin default, but never Agent while Agent is switched off
    const mode = ctx.input.mode || (a.allowAgent ? a.defaultMode : 'llm') || 'llm';
    const docIds = ctx.input.document_ids || null;
    if (docIds && (docIds.length > 50 || !docIds.every(x => typeof x === 'string' && x.length <= 40))) throw err(400, 'document_ids must be at most 50 document ids');
    if (mode === 'agent' && !a.allowAgent) throw err(403, 'AI Agent mode is turned off by the administrator');
    const conv = await conversationOf(ctx.user, ctx.input.conversation_id, ctx.input.message);
    const cloudNow = DF.aiPolicy.isCloud();
    // Earlier answers written by a LOCAL model may quote documents the cloud policy blocks (e.g. Design Sheet).
    // When the provider is now a cloud one, such answers are not replayed to it as conversation history.
    const history = (await DF.db.getByIndex('messages', 'conversation_id', conv.id)).sort((a, b) => a.created_at.localeCompare(b.created_at))
      .filter(m => !cloudNow || m.role !== 'assistant' || m.cloud === true)
      .map(m => ({ role: m.role, content: m.content }));
    await DF.db.put('messages', { id: U.uuid(), conversation_id: conv.id, role: 'user', content: ctx.input.message, created_at: U.nowUtc() });
    const opts = { canAccess: ctx.canAccess, documentIds: docIds, history };
    const r = mode === 'agent' ? await DF.agent.run(ctx.input.message, opts) : await DF.rag.ask(ctx.input.message, opts);
    const msg = { id: U.uuid(), conversation_id: conv.id, role: 'assistant', content: r.answer, citations: r.citations.map(({ text, ...c }) => c), verified: r.verified, mode, steps: r.steps || undefined, blocked: r.blocked || 0, cloud: cloudNow, provider: a.runtime, created_at: U.nowUtc() };
    await DF.db.put('messages', msg);
    conv.updated_at = msg.created_at; await DF.db.put('conversations', conv);
    await DF.audit.log('ai.chat', { conversation_id: conv.id, mode, provider: a.runtime, cloud: DF.aiPolicy.isCloud(), tools: (r.steps || []).length, withheld_by_policy: r.blocked || 0, citations: msg.citations.length, verified: r.verified, suspicious: !!r.suspicious });
    return { conversation_id: conv.id, message: msg, suspicious: !!r.suspicious };
  });
  route('POST', '/ai/summarize', { perm: 'ai.use', access: true, schema: { document_id: { type: 'uuid', required: true } } }, async (ctx) => {
    const d = DF.search.getDoc(ctx.input.document_id); if (!d) throw err(404, 'Document not found');
    if (!ctx.canAccess(d)) throw err(403, 'You do not have access to this document');
    const r = await DF.rag.summarize(d.id, { canAccess: ctx.canAccess });
    await DF.audit.log('ai.summarize', { document_id: d.id });
    return { answer: r.answer, citations: r.citations.map(({ text, ...c }) => c), verified: r.verified };
  });
  route('GET', '/ai/conversations', { perm: 'ai.use' }, async ({ user }) => (await DF.db.getByIndex('conversations', 'user_id', user.id)).sort((a, b) => b.updated_at.localeCompare(a.updated_at)));
  route('GET', '/ai/conversations/{id}', { perm: 'ai.use', schema: { id: { type: 'uuid', required: true } } }, async ({ input, user }) => {
    const c = await conversationOf(user, input.id);
    return { conversation: c, messages: (await DF.db.getByIndex('messages', 'conversation_id', c.id)).sort((a, b) => a.created_at.localeCompare(b.created_at)) };
  });
})();
