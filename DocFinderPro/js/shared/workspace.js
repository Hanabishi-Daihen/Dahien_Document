/* Shared Workspace — one search index for every PC, stored as files in a NAS folder.
 *
 * No server process is needed: the NAS only stores files.
 *   PUBLISHER  one PC (an administrator's) indexes the sources and publishes the
 *              index to the folder. It holds a lease (lock.json) while open.
 *   READERS    every other PC downloads the published index into its own browser
 *              (first time: everything except extracted text; afterwards only the
 *              files that changed) and searches locally. Extracted text (previews,
 *              snippets) is fetched on demand.
 *
 * Folder layout (inside the chosen folder, e.g. \\192.168.0.16\daihen\daihen\Mos\DocFinderData):
 *   manifest.json                 written by the publisher only (last, after the data)
 *   lock.json                     publisher lease + heartbeat
 *   config.json                   users, roles, settings, sources, policies (any admin PC)
 *   data/docs/d-00000.json        documents + versions, 2000 doc numbers per file
 *   data/content/c-00000.json     extracted text, 100 doc numbers per file (fetched on demand)
 *   data/postings/p-0000.json     full-text index, 1024 files by term bucket
 *   data/notifications.json       latest notifications (publisher)
 *   audit/<client>.json           each PC's own audit entries
 *
 * Every file is plain JSON. Writes go through createWritable(), which writes a
 * temporary file and swaps it in on close, so readers never see half a file. */
(function () {
  'use strict';
  const U = DF.util;
  const FORMAT = 'docfinder-shared', VERSION = 1, DOC_SHARD = 2000, CONTENT_SHARD = 100;
  const B = () => DF.APP.sharedBuckets;
  const docShard = (n) => Math.floor(n / DOC_SHARD), contentShard = (n) => Math.floor(n / CONTENT_SHARD);
  const pad = (n, w) => String(n).padStart(w, '0');
  const P = {
    manifest: 'manifest.json', lock: 'lock.json', config: 'config.json', notifications: 'data/notifications.json',
    docs: (k) => `data/docs/d-${pad(k, 5)}.json`, content: (k) => `data/content/c-${pad(k, 5)}.json`, postings: (b) => `data/postings/p-${pad(b, 4)}.json`,
    audit: (c) => `audit/${c}.json`
  };
  /** config.json parts -> where they live locally */
  const PARTS = {
    users: { store: 'users' }, sources: { store: 'document_sources' }, policies: { store: 'access_policies' }, departments: { store: 'departments' },
    settings: { setting: 'config' }, roles: { setting: 'roles' }
  };
  const LOCAL_USER_FIELDS = ['failed_attempts', 'locked_until', 'last_login_at'];

  let adapter = null;           // { name, read(path)->{text,modified}|null, write(path,text), list(dir)->[names] }
  let st = null;                // persisted state (settings key 'shared_state')
  let status = { mode: 'off', connected: false, message: 'Not connected', busy: null, progress: null, lock: null, generation: 0, lastPull: null, lastPublish: null, error: null };
  let suppress = 0;             // >0 while applying remote data locally (no dirty tracking)
  let pollTimer = null, heartbeatTimer = null, chain = Promise.resolve();

  const fail = (status, msg) => Object.assign(new Error(msg), { status });
  const serial = (fn) => { const p = chain.then(fn, fn); chain = p.catch(() => {}); return p; };
  const cfg = () => DF.settings.get().shared || { pollSeconds: 120, lockTimeoutMinutes: 10, autoPublish: true };

  // ---------------- folder adapter (File System Access API) ----------------
  function handleAdapter(root) {
    async function at(path, create) {
      const parts = path.split('/'); const name = parts.pop(); let d = root;
      for (const p of parts) d = await d.getDirectoryHandle(p, { create });
      return [d, name];
    }
    const missing = (e) => e && (e.name === 'NotFoundError' || e.name === 'TypeMismatchError');
    return {
      name: root.name, handle: root,
      async read(path) {
        try { const [d, n] = await at(path, false); const f = await (await d.getFileHandle(n)).getFile(); return { text: await f.text(), modified: f.lastModified }; }
        catch (e) { if (missing(e)) return null; throw e; }
      },
      async write(path, text) {
        const [d, n] = await at(path, true); const fh = await d.getFileHandle(n, { create: true });
        const w = await fh.createWritable(); await w.write(text); await w.close();
      },
      async list(dir) {
        try { const [d, n] = await at(dir + '/x', false); void n; const out = []; for await (const [name, h] of d.entries()) if (h.kind === 'file') out.push(name); return out; }
        catch (e) { if (missing(e)) return []; throw e; }
      }
    };
  }
  const readJSON = async (path) => { const r = await adapter.read(path); if (!r) return null; try { return JSON.parse(r.text); } catch (e) { throw fail(500, `Shared file ${path} is damaged: ${e.message}`); } };
  const writeJSON = (path, obj) => adapter.write(path, JSON.stringify(obj));

  // ---------------- persisted state ----------------
  const blank = () => ({ clientId: U.uuid().slice(0, 12), role: null, applied: { docs: {}, postings: {}, content: {}, notifications: 0, parts: {} }, dirty: { docs: [], content: [], postings: [], full: false }, auditSent: null });
  async function loadState() { const row = await DF.db.get('settings', 'shared_state'); st = Object.assign(blank(), row ? row.value : {}); }
  async function saveState() { await DF.db.put('settings', { key: 'shared_state', value: st }); }
  const saveStateSoon = U.debounce(() => saveState().catch(() => {}), 800);

  // ---------------- dirty tracking (publisher) ----------------
  function markDoc(num) { if (num == null || !st) return; const a = st.dirty; const d = docShard(num), c = contentShard(num); if (!a.docs.includes(d)) a.docs.push(d); if (!a.content.includes(c)) a.content.push(c); saveStateSoon(); }
  const numOfId = (id) => { const d = DF.search.getDoc(id); return d ? d.doc_num : null; };
  function track(store, valueOrKey, isKey) {
    if (suppress || !st || st.role !== 'publisher') return;
    if (store === 'documents') markDoc(isKey ? numOfId(valueOrKey) : valueOrKey.doc_num);
    else if (store === 'document_content') markDoc(numOfId(isKey ? valueOrKey : valueOrKey.document_id));
    else if (store === 'document_versions' && !isKey) markDoc(numOfId(valueOrKey.document_id));
  }
  (function hookDb() {
    const db = DF.db; const o = { put: db.put, putMany: db.putMany, delete: db.delete, deleteByIndex: db.deleteByIndex, clear: db.clear };
    db.put = async (store, v) => { track(store, v, false); return o.put(store, v); };
    db.putMany = async (store, vs) => { vs.forEach(v => track(store, v, false)); return o.putMany(store, vs); };
    db.delete = async (store, k) => { track(store, k, true); return o.delete(store, k); };
    db.deleteByIndex = async (store, idx, v) => { if (idx === 'document_id') track('document_content', v, true); return o.deleteByIndex(store, idx, v); };
    db.clear = async (store) => { if (!suppress && st && st.role === 'publisher' && ['documents', 'document_content', 'postings'].includes(store)) { st.dirty.full = true; saveStateSoon(); } return o.clear(store); };
  })();
  DF.events.on('postings:changed', (terms) => {
    if (suppress || !st || st.role !== 'publisher') return;
    if (!terms) { st.dirty.full = true; } else { const s = new Set(st.dirty.postings); for (const t of terms) s.add(U.bucketOf(t)); st.dirty.postings = Array.from(s); }
    saveStateSoon();
  });

  // ---------------- lock / lease ----------------
  async function readLock() { return readJSON(P.lock); }
  const lockFresh = (l) => l && (Date.now() - new Date(l.heartbeat_at).getTime()) < cfg().lockTimeoutMinutes * 60000;
  async function heartbeat() {
    if (!adapter || st.role !== 'publisher') return;
    const l = await readLock();
    if (l && l.client !== st.clientId && lockFresh(l)) { // someone took over
      st.role = 'reader'; await saveState(); setStatus({ mode: 'reader', lock: l, message: `Indexing moved to ${l.user || 'another PC'}` });
      DF.events.emit('shared:role', 'reader'); return;
    }
    const me = DF.auth.current();
    const lock = { client: st.clientId, user: me ? me.username : (l && l.user) || '', heartbeat_at: U.nowUtc(), since: (l && l.client === st.clientId && l.since) || U.nowUtc() };
    await writeJSON(P.lock, lock); status.lock = lock;
  }

  function setStatus(patch) { Object.assign(status, patch); DF.events.emit('shared:status', status); }

  // ---------------- config (users, roles, settings, sources, policies) ----------------
  async function localPart(key) {
    const p = PARTS[key];
    if (p.store) return DF.db.getAll(p.store);
    const row = await DF.db.get('settings', p.setting); return row ? row.value : null;
  }
  async function applyPart(key, rows) {
    const p = PARTS[key];
    if (p.store) {
      const local = await DF.db.getAll(p.store); const keep = new Map(local.map(r => [r.id, r]));
      const next = (rows || []).map(r => {
        if (key !== 'users' || !keep.has(r.id)) return r;
        const l = keep.get(r.id); const m = Object.assign({}, r); LOCAL_USER_FIELDS.forEach(f => { m[f] = l[f]; }); return m;
      });
      await DF.db.clear(p.store); if (next.length) await DF.db.putMany(p.store, next);
    } else if (rows == null) await DF.db.delete('settings', p.setting);
    else await DF.db.put('settings', { key: p.setting, value: rows });
  }
  async function pullConfig() {
    const c = await readJSON(P.config); if (!c || !c.parts) return false;
    let changed = [];
    suppress++;
    try {
      for (const [key, part] of Object.entries(c.parts)) {
        if (!PARTS[key] || (st.applied.parts[key] || 0) >= part.gen) continue;
        await applyPart(key, part.rows); st.applied.parts[key] = part.gen; changed.push(key);
      }
    } finally { suppress--; }
    if (changed.length) {
      if (changed.includes('settings')) { await DF.settings.load(); Object.keys(DF.DEFAULT_CONFIG).forEach(sec => DF.events.emit('settings:changed', sec)); }
      if (changed.includes('roles')) await DF.roles.load();
      if (changed.includes('policies')) DF.events.emit('policies:changed');
      if (changed.includes('sources')) DF.events.emit('sources:changed');
      await saveState();
    }
    return changed.length > 0;
  }
  /** Read-modify-write config.json for the given parts (last writer wins per part). */
  async function pushConfig(keys) {
    if (!adapter || status.readOnly) return;
    const c = (await readJSON(P.config)) || { format: FORMAT, parts: {} };
    const me = DF.auth.current();
    for (const key of keys) {
      const gen = Math.max((c.parts[key] && c.parts[key].gen) || 0, st.applied.parts[key] || 0) + 1;
      c.parts[key] = { gen, rows: await localPart(key), updated_at: U.nowUtc(), by: me ? me.username : null, client: st.clientId };
      st.applied.parts[key] = gen;
    }
    await writeJSON(P.config, c); await saveState();
  }
  const pendingParts = new Set();
  const pushSoon = U.debounce(() => { const keys = Array.from(pendingParts); pendingParts.clear(); serial(() => pushConfig(keys)).catch(e => DF.log.warn('shared', 'Could not save settings to the shared folder: ' + e.message)); }, 600);
  function partsForWrite(path) {
    if (/^\/admin\/users/.test(path) || path === '/auth/password') return ['users'];
    if (/^\/admin\/roles/.test(path)) return ['roles'];
    if (/^\/admin\/settings/.test(path)) return ['settings'];
    if (/^\/admin\/policies/.test(path)) return ['policies'];
    if (/^\/admin\/sources(\/[^/]+)?(\/scope)?$/.test(path)) return ['sources'];
    return [];
  }
  DF.events.on('api:write', ({ path }) => {
    if (!adapter || suppress) return;
    const parts = partsForWrite(path); if (!parts.length) return;
    parts.forEach(p => pendingParts.add(p)); pushSoon();
  });

  // ---------------- publish (publisher) ----------------
  const stripDoc = (d) => { const o = {}; for (const k of Object.keys(d)) if (k[0] !== '_') o[k] = d[k]; return o; };

  async function publish({ full = false } = {}) {
    if (!adapter) throw fail(409, 'Shared workspace is not connected');
    if (st.role !== 'publisher') throw fail(409, 'This PC is not the indexing PC of the shared workspace');
    if (status.readOnly) throw fail(403, 'No write permission on the shared folder');
    await DF.search.flush();
    await heartbeat();
    if (st.role !== 'publisher') throw fail(409, 'Another PC has taken over indexing');
    const m = (await readJSON(P.manifest)) || { format: FORMAT, version: VERSION, generation: 0, docShard: DOC_SHARD, contentShard: CONTENT_SHARD, buckets: B(), docs: {}, content: {}, postings: {}, notifications: 0 };
    const gen = m.generation + 1;
    const all = DF.search.allDocs();
    full = full || st.dirty.full || !m.generation;
    const byDoc = new Map(), byContent = new Map();
    for (const d of all) {
      const a = docShard(d.doc_num), c = contentShard(d.doc_num);
      if (!byDoc.has(a)) byDoc.set(a, []); byDoc.get(a).push(d);
      if (!byContent.has(c)) byContent.set(c, []); byContent.get(c).push(d);
    }
    const docKeys = full ? new Set([...byDoc.keys(), ...Object.keys(m.docs).map(Number)]) : new Set(st.dirty.docs);
    const contentKeys = full ? new Set([...byContent.keys(), ...Object.keys(m.content).map(Number)]) : new Set(st.dirty.content);
    const bucketKeys = full ? Array.from({ length: B() }, (_, i) => i) : st.dirty.postings.slice();
    const total = docKeys.size + contentKeys.size + bucketKeys.length + 2; let done = 0;
    const tick = (what) => { done++; if (done % 10 === 0 || done === total) setStatus({ progress: { what, done, total } }); };
    setStatus({ busy: 'publishing', progress: { what: 'starting', done: 0, total } });
    try {
      const versionsByDoc = new Map();
      if (full) for (const v of await DF.db.getAll('document_versions')) { if (!versionsByDoc.has(v.document_id)) versionsByDoc.set(v.document_id, []); versionsByDoc.get(v.document_id).push(v); }
      for (const k of docKeys) {
        const docs = byDoc.get(k) || []; const versions = [];
        for (const d of docs) versions.push(...(full ? (versionsByDoc.get(d.id) || []) : await DF.db.getByIndex('document_versions', 'document_id', d.id)));
        await writeJSON(P.docs(k), { docs: docs.map(stripDoc), versions }); m.docs[k] = gen; tick('documents');
        if (!docs.length) delete m.docs[k];
      }
      for (const k of contentKeys) {
        const docs = byContent.get(k) || []; const out = {};
        for (const d of docs) { const c = await DF.db.get('document_content', d.id); if (c) out[d.id] = c; }
        await writeJSON(P.content(k), { content: out }); m.content[k] = gen; tick('text');
        if (!docs.length) delete m.content[k];
        if (done % 25 === 0) await U.yieldUI();
      }
      for (const b of bucketKeys) {
        const rows = await DF.db.getByIndex('postings', 'b', b); const terms = {};
        for (const r of rows) terms[r.term] = r.d;
        await writeJSON(P.postings(b), { terms }); m.postings[b] = gen; tick('full-text index');
      }
      const notes = (await DF.db.getAll('notifications')).sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 1000);
      await writeJSON(P.notifications, { notifications: notes }); m.notifications = gen; tick('notifications');
      await pushConfig(['sources']); tick('config');
      Object.assign(m, { generation: gen, updated_at: U.nowUtc(), documents: all.length, publisher: { client: st.clientId, user: (DF.auth.current() || {}).username || null } });
      await writeJSON(P.manifest, m);                              // last: readers only see complete data
      st.dirty = { docs: [], content: [], postings: [], full: false };
      Object.assign(st.applied, { docs: Object.assign({}, m.docs), content: Object.assign({}, m.content), postings: Object.assign({}, m.postings), notifications: m.notifications });
      await saveState();
      setStatus({ generation: gen, lastPublish: U.nowUtc(), error: null });
      DF.log.info('shared', `Published generation ${gen}: ${docKeys.size} document files, ${contentKeys.size} text files, ${bucketKeys.length} index files`);
      return { generation: gen, documents: all.length, files: done };
    } finally { setStatus({ busy: null, progress: null }); }
  }
  const publishSoon = U.debounce(() => { if (st && st.role === 'publisher' && cfg().autoPublish) serial(() => publish()).catch(e => setStatus({ error: e.message })); }, 3000);
  DF.events.on('indexing:done', () => publishSoon());

  // ---------------- pull (readers) ----------------
  async function pull({ force = false } = {}) {
    if (!adapter) throw fail(409, 'Shared workspace is not connected');
    const m = await readJSON(P.manifest);
    await pullConfig();
    if (!m) { setStatus({ message: 'Shared folder has no published index yet' }); return { changed: false }; }
    if (m.format !== FORMAT || m.version > VERSION) throw fail(400, 'Shared folder was created by a newer DocFinder version — update this copy of the app');
    status.generation = m.generation; status.publisher = m.publisher;
    if (st.role === 'publisher') { await pullAudit(); return { changed: false }; }
    const a = st.applied;
    const docJobs = Object.keys(m.docs).filter(k => force || (a.docs[k] || 0) < m.docs[k]);
    const goneDocs = Object.keys(a.docs).filter(k => !(k in m.docs));
    const bucketJobs = Object.keys(m.postings).filter(b => force || (a.postings[b] || 0) < m.postings[b]);
    const contentJobs = Object.keys(m.content).filter(k => (a.content[k] || 0) < m.content[k]);
    const total = docJobs.length + goneDocs.length + bucketJobs.length; let done = 0;
    const tick = (what) => { done++; if (done % 5 === 0 || done === total) setStatus({ progress: { what, done, total } }); };
    if (total) setStatus({ busy: 'downloading', progress: { what: 'starting', done: 0, total } });
    suppress++;
    try {
      const byShard = new Map(), byContent = new Map();
      for (const d of DF.search.allDocs()) {
        const x = docShard(d.doc_num), y = contentShard(d.doc_num);
        if (!byShard.has(x)) byShard.set(x, []); byShard.get(x).push(d);
        if (!byContent.has(y)) byContent.set(y, []); byContent.get(y).push(d);
      }
      const inShard = (k) => byShard.get(Number(k)) || [];
      for (const k of [...docJobs, ...goneDocs]) {
        const data = (k in m.docs) ? ((await readJSON(P.docs(k))) || { docs: [], versions: [] }) : { docs: [], versions: [] };
        const keep = new Set(data.docs.map(d => d.id));
        for (const d of inShard(k)) {
          await DF.db.deleteByIndex('document_versions', 'document_id', d.id);
          if (!keep.has(d.id)) { await DF.db.delete('documents', d.id); await DF.db.delete('document_content', d.id); DF.search.removeDoc(d); }
        }
        if (data.docs.length) await DF.db.putMany('documents', data.docs);
        if (data.versions.length) await DF.db.putMany('document_versions', data.versions);
        for (const d of data.docs) DF.search.upsertDoc(d);
        if (k in m.docs) a.docs[k] = m.docs[k]; else delete a.docs[k];
        tick('documents'); if (done % 10 === 0) { await saveState(); await U.yieldUI(); }
      }
      for (const b of bucketJobs) {
        const data = (await readJSON(P.postings(b))) || { terms: {} };
        const rows = Object.entries(data.terms).map(([term, d]) => ({ term, d, b: Number(b) }));
        await DF.db.deleteByIndex('postings', 'b', Number(b));
        if (rows.length) await DF.db.putMany('postings', rows);
        a.postings[b] = m.postings[b]; tick('full-text index');
        if (done % 20 === 0) { await saveState(); await U.yieldUI(); }
      }
      // extracted text is fetched on demand; drop cached text of files that changed
      for (const k of contentJobs) {
        for (const d of byContent.get(Number(k)) || []) await DF.db.delete('document_content', d.id);
        a.content[k] = m.content[k];
      }
      if ((a.notifications || 0) < (m.notifications || 0)) {
        const data = (await readJSON(P.notifications)) || { notifications: [] };
        for (const n of data.notifications) { const l = await DF.db.get('notifications', n.id); if (l) { n.read_by = Array.from(new Set([...(n.read_by || []), ...(l.read_by || [])])); n.cleared_by = Array.from(new Set([...(n.cleared_by || []), ...(l.cleared_by || [])])); } }
        if (data.notifications.length) await DF.db.putMany('notifications', data.notifications);
        a.notifications = m.notifications; DF.events.emit('notifications:changed');
      }
    } finally { suppress--; await saveState(); setStatus({ busy: null, progress: null }); }
    if (total) { await DF.search.init(); DF.events.emit('shared:updated', { generation: m.generation }); }
    await pullAudit();
    setStatus({ lastPull: U.nowUtc(), error: null, message: `Index generation ${m.generation}` });
    return { changed: total > 0, generation: m.generation, files: total };
  }

  /** Extracted text for a document: local copy, or fetched from the shared folder on demand. */
  async function content(docId) {
    const local = await DF.db.get('document_content', docId);
    if (local || !adapter || !st || st.role === 'publisher') return local || null;
    const d = DF.search.getDoc(docId); if (!d) return null;
    const k = contentShard(d.doc_num);
    const data = await readJSON(P.content(k)); if (!data) return null;
    const rows = Object.values(data.content || {});
    suppress++; try { if (rows.length) await DF.db.putMany('document_content', rows); } finally { suppress--; }
    return (data.content || {})[docId] || null;
  }

  // ---------------- audit (each PC writes its own file; viewers merge) ----------------
  async function pushAudit() {
    if (!adapter || status.readOnly) return;
    const mine = (await DF.db.getAll('audit_logs')).filter(r => !r.remote_client).sort((x, y) => x.created_at.localeCompare(y.created_at)).slice(-3000);
    const last = mine.length ? mine[mine.length - 1].id : null;
    if (last === st.auditSent) return;
    await writeJSON(P.audit(st.clientId), { client: st.clientId, entries: mine }); st.auditSent = last; saveStateSoon();
  }
  async function pullAudit() {
    await pushAudit().catch(e => DF.log.warn('shared', 'audit upload failed: ' + e.message));
    if (!DF.authz.can('audit.view')) return;
    const files = (await adapter.list('audit')).filter(n => n.endsWith('.json') && n !== st.clientId + '.json');
    suppress++;
    try {
      for (const f of files) {
        const data = await readJSON('audit/' + f); if (!data || !data.entries) continue;
        const rows = data.entries.map(e => Object.assign({}, e, { remote_client: data.client }));
        if (rows.length) await DF.db.putMany('audit_logs', rows);
      }
    } finally { suppress--; }
  }

  // ---------------- connect / roles ----------------
  async function attach(a, { readOnly = false } = {}) {
    adapter = a; status.readOnly = readOnly;
    if (!st) await loadState();
    const m = await readJSON(P.manifest);
    const l = await readLock();
    if (!m) {
      if (!DF.authz.can('indexing.run') || readOnly) {
        st.role = 'reader';
        setStatus({ mode: 'reader', connected: true, message: 'The shared folder is empty. An administrator must publish the index first (Admin Panel → Shared Workspace).' });
      } else {
        st.role = 'publisher';
        setStatus({ mode: 'publisher', connected: true, message: 'This PC indexes and publishes for everyone' });
        await heartbeat(); await pushConfig(Object.keys(PARTS));
        st.dirty.full = true; await saveState();
        serial(() => publish({ full: true })).catch(e => setStatus({ error: e.message }));
      }
    } else {
      const mine = l && l.client === st.clientId;
      st.role = mine ? 'publisher' : 'reader';
      setStatus({ mode: st.role, connected: true, lock: l, message: st.role === 'publisher' ? 'This PC indexes and publishes for everyone' : 'Using the shared index' });
    }
    await saveState();
    startTimers();
    serial(() => pull()).catch(e => setStatus({ error: e.message }));
    DF.events.emit('shared:role', st.role);
    return status;
  }

  function startTimers() {
    clearInterval(pollTimer); clearInterval(heartbeatTimer);
    pollTimer = setInterval(() => { if (adapter && !status.busy) serial(() => pull()).catch(e => setStatus({ error: e.message })); }, Math.max(30, cfg().pollSeconds) * 1000);
    heartbeatTimer = setInterval(() => { if (adapter && st.role === 'publisher') heartbeat().catch(e => setStatus({ error: e.message })); }, 60000);
  }

  async function storedHandle() { const row = await DF.db.get('settings', 'shared_handle'); return row ? row.value : null; }

  DF.shared = {
    status: () => Object.assign({}, status, { role: st ? st.role : null, clientId: st ? st.clientId : null, folder: adapter ? adapter.name : null }),
    isReader: () => !!adapter && st && st.role === 'reader',
    isPublisher: () => !!adapter && st && st.role === 'publisher',
    active: () => !!adapter,
    content,

    /** Boot: re-attach the remembered folder if the browser still grants access (no prompt possible without a click). */
    async init() {
      await loadState();
      const h = await storedHandle();
      if (!h) return status;
      status.configured = true; status.folder = h.name;
      try {
        const p = await h.queryPermission({ mode: 'readwrite' });
        if (p === 'granted') return attach(handleAdapter(h));
        const pr = await h.queryPermission({ mode: 'read' });
        setStatus({ connected: false, needsPermission: true, message: `Click "Reconnect" to use the shared index in ${h.name}` });
        void pr;
      } catch (e) { setStatus({ connected: false, error: e.message }); }
      return status;
    },
    /** Must run from a click. pick=true opens the folder picker. */
    async connect({ pick = false } = {}) {
      if (!window.showDirectoryPicker) throw fail(400, 'This browser cannot open folders. Use Microsoft Edge or Google Chrome.');
      let h = pick ? null : await storedHandle();
      if (!h) h = await window.showDirectoryPicker({ id: 'df-shared', mode: 'readwrite' });
      let p = await h.requestPermission({ mode: 'readwrite' }); let readOnly = false;
      if (p !== 'granted') { p = await h.requestPermission({ mode: 'read' }); readOnly = true; }
      if (p !== 'granted') throw fail(403, 'Access to the shared folder was not granted');
      await DF.db.put('settings', { key: 'shared_handle', value: h });
      setStatus({ configured: true, needsPermission: false });
      return attach(handleAdapter(h), { readOnly });
    },
    /** Tests / alternative storage: attach any object with read/write/list. */
    attachAdapter: (a, opts) => attach(a, opts),
    async disconnect() {
      clearInterval(pollTimer); clearInterval(heartbeatTimer);
      if (adapter && st.role === 'publisher') { const l = await readLock().catch(() => null); if (l && l.client === st.clientId) await writeJSON(P.lock, Object.assign(l, { heartbeat_at: new Date(0).toISOString(), released: true })).catch(() => {}); }
      adapter = null; await DF.db.delete('settings', 'shared_handle');
      st.role = null; await saveState();
      setStatus({ mode: 'off', connected: false, configured: false, message: 'Not connected', lock: null });
      DF.events.emit('shared:role', null);
    },
    pull: (opts) => serial(() => pull(opts)),
    publish: (opts) => serial(() => publish(opts)),
    /** Become the indexing PC. Downloads all extracted text first so indexing can continue from the published state. */
    async takeOver() {
      if (!adapter) throw fail(409, 'Shared workspace is not connected');
      if (status.readOnly) throw fail(403, 'No write permission on the shared folder');
      if (!DF.authz.can('indexing.run')) throw fail(403, 'Permission denied: indexing.run');
      const l = await readLock();
      if (l && l.client !== st.clientId && lockFresh(l)) throw fail(409, `${l.user || 'Another PC'} is indexing right now (last seen ${U.timeAgo(l.heartbeat_at)}). Close DocFinder there first, or wait ${cfg().lockTimeoutMinutes} minutes.`);
      return serial(async () => {
        await pull({ force: false });
        const m = await readJSON(P.manifest);
        setStatus({ busy: 'downloading', progress: { what: 'extracted text', done: 0, total: Object.keys((m && m.content) || {}).length } });
        let i = 0;
        suppress++;
        try {
          for (const k of Object.keys((m && m.content) || {})) {
            const data = await readJSON(P.content(k)); const rows = Object.values((data && data.content) || {});
            if (rows.length) await DF.db.putMany('document_content', rows);
            if (++i % 10 === 0) setStatus({ progress: { what: 'extracted text', done: i, total: Object.keys(m.content).length } });
          }
          // rebuild doc_terms (needed to update the index incrementally)
          const byDoc = new Map();
          for (const row of await DF.db.getAll('postings')) for (const n of Object.keys(row.d)) { if (!byDoc.has(n)) byDoc.set(n, []); byDoc.get(n).push(row.term); }
          await DF.db.clear('doc_terms');
          const out = Array.from(byDoc, ([n, terms]) => ({ doc_num: Number(n), terms }));
          for (let j = 0; j < out.length; j += 2000) await DF.db.putMany('doc_terms', out.slice(j, j + 2000));
        } finally { suppress--; setStatus({ busy: null, progress: null }); }
        st.role = 'publisher'; await saveState(); await heartbeat();
        setStatus({ mode: 'publisher', message: 'This PC indexes and publishes for everyone' });
        DF.events.emit('shared:role', 'publisher');
        return true;
      });
    }
  };
})();
