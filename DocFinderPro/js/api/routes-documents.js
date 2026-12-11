/* API routes: auth, dashboard, search, documents, favorites, notifications, activity. */
(function () {
  'use strict';
  const { route, err } = DF.api;
  const U = DF.util;

  async function docOr404(ctx, id) {
    const d = DF.search.getDoc(id) || await DF.db.get('documents', id);
    if (!d) throw err(404, 'Document not found');
    if (!ctx.canAccess(d)) throw err(403, 'You do not have access to this document');
    return d;
  }
  const publicDoc = (d, sourcesById) => {
    const { _len, ...rest } = d;
    const s = sourcesById && sourcesById[d.source_id];
    return Object.assign(rest, { source_name: s ? s.name : 'Unknown', source_type: s ? s.type : null });
  };

  // ---------- setup & auth ----------
  route('GET', '/setup/status', { public: true }, async () => ({ needsSetup: !(await DF.auth.hasAnyUser()) }));
  route('POST', '/setup/admin', { public: true, schema: { username: { type: 'string', required: true, max: 40 }, password: { type: 'string', required: true, max: 200 }, display_name: { type: 'string', max: 100 } } }, async ({ input }) => {
    if (await DF.auth.hasAnyUser()) throw err(409, 'Setup already completed');
    const u = await DF.auth.createUser(Object.assign({}, input, { role: 'admin' }));
    await DF.audit.log('setup.admin_created', { username: u.username });
    return u;
  });
  route('POST', '/auth/login', { public: true, schema: { username: { type: 'string', required: true, max: 40 }, password: { type: 'string', required: true, max: 200 } } },
    async ({ input }) => DF.auth.login(input.username, input.password));
  route('POST', '/auth/logout', {}, async () => { await DF.auth.logout(); return true; });
  route('GET', '/auth/me', {}, async ({ user }) => Object.assign(DF.auth.publicUser(user), { permissions: (DF.ROLES[user.role] || { permissions: [] }).permissions, role_label: (DF.ROLES[user.role] || { label: user.role }).label }));
  route('POST', '/auth/password', { schema: { old_password: { type: 'string', required: true }, new_password: { type: 'string', required: true } } }, async ({ input }) => {
    await DF.auth.changePassword(input.old_password, input.new_password); await DF.audit.log('auth.password_changed', {}); return true;
  });

  // ---------- dashboard ----------
  route('GET', '/dashboard', { perm: 'search', access: true }, async (ctx) => {
    const docs = DF.search.allDocs().filter(d => ctx.canAccess(d));
    const active = docs.filter(d => d.status === 'active');
    const weekAgo = new Date(Date.now() - 7 * 86400000).toISOString();
    const now = U.nowUtc();
    const byType = {}; active.forEach(d => { byType[d.file_type] = (byType[d.file_type] || 0) + 1; });
    const sources = [];
    for (const s of ctx.sources) if (DF.authz.canAccessSource(s, ctx.user)) sources.push(Object.assign({}, s, { status: await DF.connectors.statusOf(s) }));
    const jobs = (await DF.db.getAll('indexing_jobs')).sort((a, b) => b.started_at.localeCompare(a.started_at)).slice(0, 5);
    const recent = active.slice().sort((a, b) => (b.modified_at || '').localeCompare(a.modified_at || '')).slice(0, 8).map(d => publicDoc(d, ctx.sourcesById));
    return {
      totals: {
        documents: active.length,
        new_documents: active.filter(d => d.first_seen_at > weekAgo).length,
        recently_modified: active.filter(d => (d.modified_at || '') > weekAgo).length,
        latest_revisions: active.filter(d => d.is_latest_revision && d.revision).length,
        pending_review: active.filter(d => d.approval_status === 'Pending Review').length,
        expired: active.filter(d => d.expires_at && d.expires_at < now).length,
        deleted: docs.filter(d => d.status === 'deleted').length
      },
      byType, sources, jobs, recent, indexing: DF.indexer.status()
    };
  });

  // ---------- search ----------
  const searchSchema = { q: { type: 'string', max: 500, default: '' }, filters: { type: 'string', max: 4000 }, sort: { type: 'string', enum: ['relevance', 'modified_desc', 'modified_asc', 'created_desc', 'indexed_desc', 'name', 'size_desc', 'revision_desc'] }, page: { type: 'int', min: 1, default: 1 }, pageSize: { type: 'int', min: 1, maxv: 100 }, record: { type: 'bool', default: true } };
  route('GET', '/search', { perm: 'search', access: true, schema: searchSchema }, async (ctx) => {
    const { input } = ctx;
    let filters = {};
    if (input.filters) { try { filters = JSON.parse(input.filters); } catch (e) { throw err(400, 'Invalid filters'); } }
    const res = await DF.search.search({ q: input.q, filters, sort: input.sort, page: input.page, pageSize: input.pageSize }, ctx.canAccess);
    const snippetTerms = res.terms.concat(res.phrases);
    const items = [];
    for (const it of res.items) items.push(Object.assign(publicDoc(it.doc, ctx.sourcesById), { score: Math.round(it.score * 100) / 100, snippet: await DF.search.snippet(it.doc.id, snippetTerms) }));
    if (input.record && (input.q || Object.keys(filters).length) && input.page === 1) {
      await DF.db.put('search_history', { id: U.uuid(), user_id: ctx.user.id, q: input.q, filters, results: res.total, created_at: U.nowUtc() });
      const hist = (await DF.db.getByIndex('search_history', 'user_id', ctx.user.id)).sort((a, b) => b.created_at.localeCompare(a.created_at));
      for (const h of hist.slice(DF.settings.get().search.historyLimit)) await DF.db.delete('search_history', h.id);
      DF.audit.log('search', { q: input.q, results: res.total });
    }
    return Object.assign({}, res, { items, source_names: Object.fromEntries(ctx.sources.map(x => [x.id, x.name])) });
  });

  route('GET', '/search/suggest', { perm: 'search', access: true, schema: { q: { type: 'string', max: 200, default: '' } } }, async (ctx) => {
    const q = ctx.input.q.toLowerCase().trim(); if (q.length < 2) return [];
    const out = [];
    for (const d of DF.search.allDocs()) {
      if (d.status !== 'active' || !ctx.canAccess(d)) continue;
      if (d.name.toLowerCase().includes(q) || (d.project_numbers || []).some(p => p.toLowerCase().includes(q)) || (d.document_numbers || []).some(p => p.toLowerCase().includes(q))) {
        out.push({ id: d.id, name: d.name, path: d.path, file_type: d.file_type, revision: d.revision });
        if (out.length >= 8) break;
      }
    }
    return out;
  });

  route('GET', '/search/history', { perm: 'search' }, async ({ user }) => (await DF.db.getByIndex('search_history', 'user_id', user.id)).sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 50));
  route('DELETE', '/search/history', { perm: 'search' }, async ({ user }) => DF.db.deleteByIndex('search_history', 'user_id', user.id));

  route('GET', '/saved-searches', { perm: 'search' }, async ({ user }) => (await DF.db.getByIndex('saved_searches', 'user_id', user.id)).sort((a, b) => b.created_at.localeCompare(a.created_at)));
  route('POST', '/saved-searches', { perm: 'search', schema: { name: { type: 'string', required: true, max: 100 }, q: { type: 'string', max: 500, default: '' }, filters: { type: 'object' }, sort: { type: 'string', max: 30 } } }, async ({ input, user }) => {
    const row = { id: U.uuid(), user_id: user.id, name: input.name, q: input.q, filters: input.filters || {}, sort: input.sort || 'relevance', created_at: U.nowUtc() };
    await DF.db.put('saved_searches', row); return row;
  });
  route('DELETE', '/saved-searches/{id}', { perm: 'search', schema: { id: { type: 'uuid', required: true } } }, async ({ input, user }) => {
    const row = await DF.db.get('saved_searches', input.id);
    if (!row || row.user_id !== user.id) throw err(404, 'Saved search not found');
    await DF.db.delete('saved_searches', input.id); return true;
  });

  // ---------- documents ----------
  route('GET', '/documents/{id}', { perm: 'search', access: true, schema: { id: { type: 'uuid', required: true } } }, async (ctx) => {
    const d = await docOr404(ctx, ctx.input.id);
    const fav = (await DF.db.getByIndex('favorites', 'user_id', ctx.user.id)).find(f => f.document_id === d.id) || null;
    const content = await DF.shared.content(d.id);
    DF.audit.log('document.view', { document_id: d.id, name: d.name });
    return Object.assign(publicDoc(d, ctx.sourcesById), { favorite: fav, content_preview: content ? content.text.slice(0, 3000) : '', content_method: content ? content.method : null, can_preview: DF.authz.can('preview'), can_download: DF.authz.can('download') });
  });

  route('GET', '/documents/{id}/versions', { perm: 'search', access: true, schema: { id: { type: 'uuid', required: true } } }, async (ctx) => {
    const d = await docOr404(ctx, ctx.input.id);
    const versions = (await DF.db.getByIndex('document_versions', 'document_id', d.id)).sort((a, b) => b.version_no - a.version_no);
    const family = DF.search.allDocs().filter(x => x.family_key === d.family_key && ctx.canAccess(x))
      .sort((a, b) => DF.metadata.compareRevisions(b.revision, a.revision) || (b.modified_at || '').localeCompare(a.modified_at || ''))
      .map(x => publicDoc(x, ctx.sourcesById));
    return { versions, family };
  });

  async function fileOf(ctx, d) {
    const src = ctx.sourcesById[d.source_id];
    const c = src && DF.connectors.get(src.type);
    if (!c) throw err(503, 'Source connector unavailable');
    return c.getFile(src, d);
  }

  const IMAGE_MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp' };
  /** Images: shown as they are; TIFF (not displayable by Edge/Chrome) is decoded to PNG in the page. */
  async function imagePreview(d, file) {
    if (IMAGE_MIME[d.ext]) {
      // files from some connectors carry no MIME type: give the browser one so it always renders
      const blob = file.type && file.type.startsWith('image/') ? file : new Blob([file], { type: IMAGE_MIME[d.ext] });
      return { kind: 'image', url: URL.createObjectURL(blob), name: d.name };
    }
    if (d.ext === 'tif' || d.ext === 'tiff') {
      try {
        const t = await DF.tiff.toPng(await file.arrayBuffer());
        return { kind: 'image', url: URL.createObjectURL(t.blob), name: d.name, width: t.width, height: t.height, scale: t.scale,
          note: t.scale > 1 ? `Large scan (${t.width.toLocaleString()} × ${t.height.toLocaleString()} px) shown at 1/${t.scale} size. Download for full resolution.` : null };
      } catch (e) {
        return { kind: 'none', note: `This TIFF cannot be previewed here (${e.message}). Use Download to open it.` };
      }
    }
    return { kind: 'none', note: 'Preview is not available for this image format. Use Download to open it.' };
  }

  route('GET', '/documents/{id}/preview', { perm: 'preview', access: true, schema: { id: { type: 'uuid', required: true } } }, async (ctx) => {
    const d = await docOr404(ctx, ctx.input.id);
    DF.audit.log('document.preview', { document_id: d.id, name: d.name });
    const stored = await DF.shared.content(d.id);
    let file;
    try { file = await fileOf(ctx, d); }
    catch (e) {
      const src = ctx.sourcesById[d.source_id];
      const access = e.access || { code: 'error', message: e.message, source: src ? { id: src.id, name: src.name, location: src.location || '' } : null };
      const text = stored ? stored.text : '';
      return { kind: 'text', text, access, warning: access.message + (text ? ' Showing the text saved in the index instead.' : ' No saved text is available for this file (only its name and details were indexed).') };
    }
    if (d.file_type === 'pdf') return { kind: 'pdf', url: URL.createObjectURL(new Blob([file], { type: 'application/pdf' })) };
    if (d.file_type === 'image') return imagePreview(d, file);
    if (d.ext === 'xls') { const x = DF.legacyOffice.xls(await file.arrayBuffer(), { tables: true, maxRows: 300 }); return { kind: 'table', tables: x.tables }; }
    if (['xlsx', 'xlsm'].includes(d.ext)) { const x = await DF.extractors.xlsx(await file.arrayBuffer(), { tables: true, maxRows: 300 }); return { kind: 'table', tables: x.tables }; }
    if (d.ext === 'csv') {
      const t = DF.extractors.decodeText(new Uint8Array(await file.slice(0, 500000).arrayBuffer()));
      const rows = t.split(/\r?\n/).slice(0, 300).map(l => l.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map(c => c.replace(/^"|"$/g, '')));
      return { kind: 'table', tables: [{ name: d.name, rows }] };
    }
    if (d.file_type === 'text') return { kind: 'text', text: DF.extractors.decodeText(new Uint8Array(await file.slice(0, 500000).arrayBuffer())) };
    if (stored && stored.text) return { kind: 'text', text: stored.text, note: 'Text extracted from ' + d.ext.toUpperCase() + ' (formatting not shown). Download to open the original.' };
    return { kind: 'none', note: 'Preview is not available for this file type. Use Download to open it.' };
  });

  route('GET', '/documents/{id}/download', { perm: 'download', access: true, schema: { id: { type: 'uuid', required: true } } }, async (ctx) => {
    const d = await docOr404(ctx, ctx.input.id);
    if (d.status === 'deleted') throw err(410, 'Document no longer exists at the source');
    let file;
    try { file = await fileOf(ctx, d); }
    catch (e) { if (e.access) throw Object.assign(err(409, e.message), { access: e.access }); throw e; }
    await DF.audit.log('document.download', { document_id: d.id, name: d.name });
    return { name: d.name, blob: file };
  });

  /** Line-level diff (LCS) between two documents' extracted text. */
  function diffLines(a, b) {
    const A = a.split('\n').slice(0, 3000), Bl = b.split('\n').slice(0, 3000);
    const n = A.length, m = Bl.length;
    if (n * m > 4e6) { const sa = new Set(A), sb = new Set(Bl); return [...A.filter(x => !sb.has(x)).map(t => ({ op: '-', t })), ...Bl.filter(x => !sa.has(x)).map(t => ({ op: '+', t }))]; }
    const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = A[i] === Bl[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    const out = []; let i = 0, j = 0;
    while (i < n && j < m) { if (A[i] === Bl[j]) { out.push({ op: '=', t: A[i] }); i++; j++; } else if (dp[i + 1][j] >= dp[i][j + 1]) out.push({ op: '-', t: A[i++] }); else out.push({ op: '+', t: Bl[j++] }); }
    while (i < n) out.push({ op: '-', t: A[i++] }); while (j < m) out.push({ op: '+', t: Bl[j++] });
    return out;
  }
  route('POST', '/documents/compare', { perm: 'preview', access: true, schema: { a: { type: 'uuid', required: true }, b: { type: 'uuid', required: true } } }, async (ctx) => {
    const da = await docOr404(ctx, ctx.input.a), db = await docOr404(ctx, ctx.input.b);
    const ca = await DF.shared.content(da.id), cb = await DF.shared.content(db.id);
    const norm = (t) => (t || '').replace(/[ \t]+/g, ' ').split(/\n+/).map(x => x.trim()).filter(Boolean).join('\n');
    const diff = diffLines(norm(ca && ca.text), norm(cb && cb.text));
    const fields = ['name', 'revision', 'size', 'modified_at', 'approval_status', 'content_hash', 'page_count', 'owner'];
    DF.audit.log('document.compare', { a: da.id, b: db.id });
    return {
      a: publicDoc(da, ctx.sourcesById), b: publicDoc(db, ctx.sourcesById),
      metadata: fields.map(f => ({ field: f, a: da[f], b: db[f], changed: da[f] !== db[f] })),
      diff: diff.filter(x => x.op !== '=').slice(0, 2000),
      stats: { added: diff.filter(x => x.op === '+').length, removed: diff.filter(x => x.op === '-').length, same: diff.filter(x => x.op === '=').length }
    };
  });

  route('PUT', '/documents/{id}/tags', { perm: 'search', access: true, schema: { id: { type: 'uuid', required: true }, tags: { type: 'array', required: true } } }, async (ctx) => {
    if (!DF.authz.can('indexing.run')) throw err(403, 'Only document controllers can edit tags');
    const d = await docOr404(ctx, ctx.input.id);
    d.tags = ctx.input.tags.map(t => String(t).trim().slice(0, 40)).filter(Boolean).slice(0, 20);
    await DF.db.put('documents', d); DF.search.upsertDoc(d);
    DF.audit.log('document.tags', { document_id: d.id, tags: d.tags });
    return d.tags;
  });

  // ---------- favorites / watchlist ----------
  route('GET', '/favorites', { perm: 'search', access: true }, async (ctx) => {
    const favs = await DF.db.getByIndex('favorites', 'user_id', ctx.user.id);
    return favs.map(f => { const d = DF.search.getDoc(f.document_id); return d && ctx.canAccess(d) ? Object.assign({}, f, { document: publicDoc(d, ctx.sourcesById) }) : null; }).filter(Boolean)
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
  });
  route('POST', '/favorites', { perm: 'search', access: true, schema: { document_id: { type: 'uuid', required: true }, watch: { type: 'bool', default: false } } }, async (ctx) => {
    await docOr404(ctx, ctx.input.document_id);
    const existing = (await DF.db.getByIndex('favorites', 'user_id', ctx.user.id)).find(f => f.document_id === ctx.input.document_id);
    const row = Object.assign(existing || { id: U.uuid(), user_id: ctx.user.id, document_id: ctx.input.document_id, created_at: U.nowUtc() }, { watch: ctx.input.watch });
    await DF.db.put('favorites', row); return row;
  });
  route('DELETE', '/favorites/{id}', { perm: 'search', schema: { id: { type: 'uuid', required: true } } }, async ({ input, user }) => {
    const f = await DF.db.get('favorites', input.id); if (!f || f.user_id !== user.id) throw err(404, 'Not found');
    await DF.db.delete('favorites', input.id); return true;
  });

  // ---------- notifications ----------
  async function visibleNotifications(ctx) {
    const all = await DF.db.getAll('notifications');
    const admin = DF.authz.can('health.view');
    const watched = new Set((await DF.db.getByIndex('favorites', 'user_id', ctx.user.id)).filter(f => f.watch).map(f => f.document_id));
    return all.filter(n => {
      if (n.user_id && n.user_id !== ctx.user.id) return false;
      if ((n.cleared_by || []).includes(ctx.user.id)) return false;     // removed from this user's list
      if (n.document_id) { const d = DF.search.getDoc(n.document_id); if (d && !ctx.canAccess(d)) return false; }
      if (n.source_id && !n.document_id) { const s = ctx.sourcesById[n.source_id]; if (s && !DF.authz.canAccessSource(s, ctx.user)) return false; }
      if (['indexing_failed', 'server_offline', 'source_connection_failed', 'ai_service_offline', 'permission_changed'].includes(n.type) && !admin) return false;
      return true;
    }).map(n => Object.assign({}, n, { read: n.read_by.includes(ctx.user.id), watched: !!(n.document_id && watched.has(n.document_id)) }));
  }
  const notifFilters = { type: { type: 'string', max: 40 }, from: { type: 'string', max: 10 }, to: { type: 'string', max: 10 }, unread: { type: 'bool', default: false }, priority: { type: 'string', max: 10 } };
  function filterNotifications(list, input) {
    if (input.type) list = list.filter(n => n.type === input.type);
    if (input.priority) list = list.filter(n => n.priority === input.priority);
    if (input.unread) list = list.filter(n => !n.read);
    if (input.from) list = list.filter(n => n.created_at.slice(0, 10) >= input.from);
    if (input.to) list = list.filter(n => n.created_at.slice(0, 10) <= input.to);
    return list;
  }
  route('GET', '/notifications', { perm: 'search', access: true, schema: Object.assign({ limit: { type: 'int', min: 1, maxv: 1000, default: 200 } }, notifFilters) }, async (ctx) => {
    const { input } = ctx;
    const all = await visibleNotifications(ctx);
    const list = filterNotifications(all, input).sort((a, b) => b.created_at.localeCompare(a.created_at));
    return { unread: all.filter(n => !n.read).length, total: list.length, items: list.slice(0, input.limit) };
  });
  /** Remove notifications from the current user's list only (other users keep theirs). Same filters as GET. */
  async function clearFor(user, rows) {
    for (const row of rows) { row.cleared_by = Array.from(new Set([...(row.cleared_by || []), user.id])); if (!row.read_by.includes(user.id)) row.read_by.push(user.id); }
    if (rows.length) await DF.db.putMany('notifications', rows);
    DF.events.emit('notifications:changed'); return rows.length;
  }
  route('POST', '/notifications/clear', { perm: 'search', access: true, schema: notifFilters }, async (ctx) => {
    const list = filterNotifications(await visibleNotifications(ctx), ctx.input);
    const rows = []; for (const n of list) { const row = await DF.db.get('notifications', n.id); if (row) rows.push(row); }
    return { cleared: await clearFor(ctx.user, rows) };
  });
  route('POST', '/notifications/{id}/clear', { perm: 'search', schema: { id: { type: 'uuid', required: true } } }, async ({ input, user }) => {
    const n = await DF.db.get('notifications', input.id); if (!n) throw err(404, 'Not found');
    return { cleared: await clearFor(user, [n]) };
  });
  route('POST', '/notifications/{id}/read', { perm: 'search', schema: { id: { type: 'uuid', required: true }, read: { type: 'bool', default: true } } }, async ({ input, user }) => {
    const n = await DF.db.get('notifications', input.id); if (!n) throw err(404, 'Not found');
    n.read_by = n.read_by.filter(x => x !== user.id); if (input.read) n.read_by.push(user.id);
    await DF.db.put('notifications', n); DF.events.emit('notifications:changed'); return true;
  });
  route('POST', '/notifications/read-all', { perm: 'search', access: true }, async (ctx) => {
    const list = (await visibleNotifications(ctx)).filter(n => !n.read);
    const rows = [];
    for (const n of list) { const row = await DF.db.get('notifications', n.id); row.read_by.push(ctx.user.id); rows.push(row); }
    await DF.db.putMany('notifications', rows); DF.events.emit('notifications:changed'); return rows.length;
  });

  // ---------- activity ----------
  route('GET', '/activity', { perm: 'search' }, async ({ user }) => (await DF.db.getByIndex('audit_logs', 'user_id', user.id)).sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 200));
})();
