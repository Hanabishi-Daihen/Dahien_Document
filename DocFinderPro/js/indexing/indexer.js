/* Document Indexing Service.
 * Index update strategy:
 *   1. size + modified time unchanged            -> skip (no read)
 *   2. content hash (SHA-256) unchanged          -> update timestamps only
 *   3. otherwise extract -> enrich -> chunk -> full-text index -> new version row
 * Missing files (full mode) / deleted items (delta mode) -> status 'deleted' (Recycle Bin).
 * After each run revision families are recomputed (latest revision, latest
 * approved, superseded) and change notifications are emitted.
 * Jobs run one at a time in the background of the page and yield to the UI. */
(function () {
  'use strict';
  const U = DF.util;
  let running = null;           // { job, controller }
  const queue = [];

  async function saveJob(job) { await DF.db.put('indexing_jobs', job); DF.events.emit('indexing:progress', job); }

  async function storeContent(doc, extracted) {
    const text = (extracted.text || '').slice(0, DF.settings.get().indexing.maxContentChars);
    await DF.db.put('document_content', { document_id: doc.id, text, method: extracted.method, extracted_at: U.nowUtc() });
    await DF.db.deleteByIndex('document_chunks', 'document_id', doc.id);
    const chunks = DF.metadata.chunk(Object.assign({}, extracted, { text }), doc.id);
    if (chunks.length) await DF.db.putMany('document_chunks', chunks);
    doc.content_tokens = await DF.search.setContent(doc.doc_num, text);
    doc.content_chars = text.length;
  }

  async function processItem(source, item, ctx) {
    const { byPath, job, notes, initial } = ctx;
    const cfg = DF.settings.get().indexing;
    const path = U.safeRelPath(item.path);
    const existing = byPath.get(path);
    const level = DF.scope.decide({ name: item.name, path, size: item.size }, ctx.scope);
    if (level === 'skip') {                       // outside the index scope: not indexed (and dropped if it was)
      job.stats.skipped++;
      if (existing) { await purgeDoc(existing); byPath.delete(path); ctx.purged++; }
      return;
    }
    ctx.seen.add(path);
    const sameLevel = existing && levelOf(existing) === level && !ocrPending(existing, level);
    if (existing && existing.status === 'active' && sameLevel && existing.size === item.size && existing.modified_at === item.modified_at && (existing.extraction_method !== 'error' || failedRecently(existing))) {
      job.stats.unchanged++; return;
    }
    const file = await item.getFile();
    // Only files in the "content" scope are opened. Others (DWG, images, files outside the important categories, …)
    // are fingerprinted by size+mtime unless hashing is enabled: reading 100k+ files over SMB is the slowest part of a sync.
    const read = level === 'content';
    if (!read) job.stats.meta++;
    const needBuf = (read || cfg.hashNonExtractable) && file.size <= Math.max(cfg.maxExtractBytes, cfg.maxHashBytes);
    const buf = needBuf ? await file.arrayBuffer() : null;
    const hash = buf && file.size <= cfg.maxHashBytes ? 'sha256:' + await U.sha256(buf) : `fp:${file.size}:${item.modified_at}`;
    if (buf) job.stats.bytes += file.size;

    if (existing && existing.status === 'active' && sameLevel && existing.content_hash === hash) {
      existing.modified_at = item.modified_at; existing.size = item.size; existing.indexed_at = U.nowUtc();
      await DF.db.put('documents', existing); DF.search.upsertDoc(existing);
      job.stats.unchanged++; return;
    }

    const extracted = read ? await DF.extractors.extract(file, item.name, { buffer: buf && file.size <= cfg.maxExtractBytes ? buf : null, signal: ctx.signal })
      : { text: '', pages: null, meta: {}, method: 'metadata-only' };
    if (extracted.method === 'error') { job.stats.errors++; job.errors.length < 50 && job.errors.push(`${path}: ${extracted.error}`); }
    const meta = DF.metadata.enrich(Object.assign({}, item, { path }), extracted);
    const now = U.nowUtc();
    const isNew = !existing;
    const wasDeleted = existing && existing.status === 'deleted';
    const doc = Object.assign(existing || { id: U.uuid(), doc_num: DF.search.allocateDocNum(), first_seen_at: now, tags: [], version_count: 0 }, meta, {
      source_id: source.id, source_path: source.id + '::' + path, path, size: item.size,
      external_id: item.external_id || null, web_url: item.web_url || null,
      content_hash: hash, indexed_at: now, status: 'active', deleted_at: null, index_level: level
    });
    doc.version_count = (doc.version_count || 0) + 1;
    await storeContent(doc, extracted);
    await DF.db.put('documents', doc);
    await DF.db.put('document_versions', {
      id: U.uuid(), document_id: doc.id, version_no: doc.version_count, revision: doc.revision, content_hash: hash,
      size: doc.size, modified_at: doc.modified_at, modified_by: doc.last_modified_by, indexed_at: now,
      change_type: isNew ? 'created' : wasDeleted ? 'restored' : 'modified', job_id: job.id
    });
    DF.search.upsertDoc(doc);
    byPath.set(path, doc);
    if (isNew || wasDeleted) {
      job.stats.new++;
      if (!initial) notes.push({ type: 'new_document', title: 'New document: ' + doc.name, message: doc.path, document_id: doc.id, source_id: source.id });
    } else {
      job.stats.updated++;
      notes.push({ type: 'document_updated', title: 'Document updated: ' + doc.name, message: doc.path, document_id: doc.id, source_id: source.id });
    }
  }

  /** An unchanged file whose extraction failed is retried once a day (a broken file or an OCR timeout would slow every sync). */
  const failedRecently = (d) => !!d.indexed_at && Date.now() - Date.parse(d.indexed_at) < 24 * 3600 * 1000;

  /** Read before OCR was available/enabled (scanned PDF, image): read again now that it is. */
  const ocrPending = (d, level) => level === 'content' && DF.ocr && DF.ocr.enabled() && /no text layer — OCR (off|planned)|OCR off|OCR planned/.test(d.extraction_method || '');

  /** Index level a stored document was built with (older records: derived from the extraction method). */
  const levelOf = (d) => d.index_level || (d.extraction_method === 'metadata-only' ? 'meta' : 'content');

  /** Remove one document from the index entirely (no Recycle Bin, no notification). */
  async function purgeDoc(d) {
    await DF.search.dropContent(d.doc_num);
    await DF.db.delete('document_content', d.id);
    await DF.db.deleteByIndex('document_chunks', 'document_id', d.id);
    await DF.db.deleteByIndex('document_versions', 'document_id', d.id);
    await DF.db.delete('documents', d.id);
    DF.search.removeDoc(d);
  }

  async function markDeleted(doc, source, ctx) {
    if (doc.status === 'deleted') return;
    doc.status = 'deleted'; doc.deleted_at = U.nowUtc();
    await DF.db.put('documents', doc); DF.search.upsertDoc(doc);
    await DF.db.put('document_versions', { id: U.uuid(), document_id: doc.id, version_no: (doc.version_count || 0) + 1, revision: doc.revision, content_hash: doc.content_hash, size: doc.size, modified_at: doc.modified_at, indexed_at: doc.deleted_at, change_type: 'deleted', job_id: ctx.job.id });
    ctx.job.stats.deleted++;
    ctx.notes.push({ type: 'document_deleted', title: 'Document removed from source: ' + doc.name, message: doc.path, document_id: doc.id, source_id: source.id });
  }

  /** Recompute latest revision / latest approved / superseded flags for every family. */
  async function recomputeFamilies(notes, suppress) {
    const fam = new Map();
    for (const d of DF.search.allDocs()) {
      if (d.status !== 'active') continue;
      let g = fam.get(d.family_key); if (!g) fam.set(d.family_key, (g = [])); g.push(d);
    }
    const changed = [];
    for (const g of fam.values()) {
      const withRev = g.filter(d => d.revision);
      const latestRev = withRev.length ? withRev.reduce((a, b) => DF.metadata.compareRevisions(a.revision, b.revision) >= 0 ? a : b) : null;
      const latestMod = g.reduce((a, b) => (a.modified_at || '') >= (b.modified_at || '') ? a : b);
      const appr = withRev.filter(d => d.approval_status === 'Approved');
      const latestAppr = appr.length ? appr.reduce((a, b) => DF.metadata.compareRevisions(a.revision, b.revision) >= 0 ? a : b) : null;
      for (const d of g) {
        const next = {
          is_latest_revision: latestRev ? d === latestRev : d === latestMod,
          is_latest_modified: d === latestMod,
          is_latest_approved: !!latestAppr && d === latestAppr,
          is_superseded: !!latestRev && d !== latestRev && !!d.revision && DF.metadata.compareRevisions(d.revision, latestRev.revision) < 0,
          superseded_by: null
        };
        if (next.is_superseded) next.superseded_by = latestRev.id;
        const was = { lr: d.is_latest_revision, sup: d.is_superseded };
        const diff = Object.keys(next).some(k => d[k] !== next[k]);
        if (diff) {
          Object.assign(d, next); changed.push(d);
          if (!suppress && g.length > 1) {
            if (next.is_latest_revision && !was.lr && d.revision) notes.push({ type: 'new_revision', title: `New revision ${d.revision}: ${d.name}`, message: d.path, document_id: d.id, source_id: d.source_id });
            if (next.is_superseded && !was.sup) notes.push({ type: 'document_superseded', title: `Superseded by Rev ${latestRev.revision}: ${d.name}`, message: d.path, document_id: d.id, source_id: d.source_id });
          }
        }
      }
    }
    // deleted docs lose flags
    for (const d of DF.search.allDocs()) {
      if (d.status !== 'active' && (d.is_latest_revision || d.is_latest_approved || d.is_superseded)) {
        Object.assign(d, { is_latest_revision: false, is_latest_approved: false, is_latest_modified: false, is_superseded: false }); changed.push(d);
      }
    }
    if (changed.length) { await DF.db.putMany('documents', changed); changed.forEach(d => DF.search.upsertDoc(d)); }
    return changed.length;
  }

  /** Emit "expired" notifications once per document. */
  async function checkExpiry() {
    const now = U.nowUtc(); const notes = []; const changed = [];
    for (const d of DF.search.allDocs()) {
      if (d.status === 'active' && d.expires_at && d.expires_at < now && !d.expired_notified) {
        d.expired_notified = true; changed.push(d);
        notes.push({ type: 'document_expired', title: 'Document expired: ' + d.name, message: 'Expired ' + U.formatDate(d.expires_at, false), document_id: d.id, source_id: d.source_id });
      }
    }
    if (changed.length) { await DF.db.putMany('documents', changed); changed.forEach(d => DF.search.upsertDoc(d)); }
    await DF.notify.createMany(notes);
    return notes.length;
  }

  async function runJob(source, triggeredBy) {
    const connector = DF.connectors.get(source.type);
    const controller = new AbortController();
    const job = { id: U.uuid(), source_id: source.id, source_name: source.name, status: 'running', started_at: U.nowUtc(), finished_at: null, triggered_by: triggeredBy, mode: connector ? connector.mode(source) : 'full', stats: { scanned: 0, new: 0, updated: 0, unchanged: 0, deleted: 0, errors: 0, bytes: 0, meta: 0, skipped: 0 }, errors: [], current: '' };
    running = { job, controller };
    await saveJob(job);
    const initial = !source.last_sync_at;
    const notes = [];
    try {
      if (!connector) throw new Error('Connector not available: ' + source.type);
      const existing = await DF.db.getByIndex('documents', 'source_id', source.id);
      const byPath = new Map(existing.map(d => [d.path, d]));
      const byExt = new Map(existing.filter(d => d.external_id).map(d => [d.external_id, d]));
      const ctx = { byPath, job, notes, initial, seen: new Set(), purged: 0, scope: DF.scope.of(source), signal: controller.signal, state: null, onWarning: (w) => { job.stats.errors++; job.errors.length < 50 && job.errors.push(w); } };
      let lastSave = 0;
      for await (const item of connector.list(source, ctx)) {
        if (controller.signal.aborted) throw new DOMException('Cancelled', 'AbortError');
        if (item.deleted) { const d = byExt.get(item.external_id); if (d) await markDeleted(d, source, ctx); continue; }
        job.stats.scanned++; job.current = item.path;
        try { await processItem(source, item, ctx); }
        catch (e) { if (e.name === 'AbortError') throw e; job.stats.errors++; if (job.errors.length < 50) job.errors.push(`${item.path}: ${e.message}`); }
        if (Date.now() - lastSave > 700) { lastSave = Date.now(); await saveJob(job); await U.yieldUI(); }
      }
      if (job.mode === 'full') {
        for (const d of existing) {
          if (ctx.seen.has(d.path) || !byPath.has(d.path)) continue;
          // in a folder/type now excluded by the scope -> drop silently; really missing -> Recycle Bin
          if (DF.scope.decide(d, ctx.scope) === 'skip') { await purgeDoc(d); ctx.purged++; } else await markDeleted(d, source, ctx);
        }
      }
      if (ctx.purged) job.stats.removed_by_scope = ctx.purged;
      await DF.search.flush();
      await recomputeFamilies(notes, initial);
      if (connector.commit) await connector.commit(source, ctx.state);
      job.status = 'completed';
      source.last_sync_at = U.nowUtc(); source.last_status = 'online'; source.last_error = null;
      if (initial) notes.push({ type: 'new_document', title: `Initial indexing of "${source.name}" completed`, message: `${job.stats.new} documents indexed`, source_id: source.id, priority: 'low' });
    } catch (e) {
      await DF.search.flush().catch(() => {});
      job.status = e.name === 'AbortError' ? 'cancelled' : 'failed';
      job.error = e.message;
      if (job.status === 'failed') {
        source.last_status = 'offline'; source.last_error = e.message;
        notes.push({ type: 'indexing_failed', title: `Indexing failed: ${source.name}`, message: e.message, source_id: source.id });
        DF.log.error('indexer', `Job failed for ${source.name}`, e);
      }
    } finally {
      const fresh = await DF.db.get('document_sources', source.id);
      if (fresh) { Object.assign(fresh, { last_sync_at: source.last_sync_at, last_status: source.last_status, last_error: source.last_error, graph: source.graph || fresh.graph }); fresh.document_count = (await DF.db.getByIndex('documents', 'source_id', source.id)).filter(d => d.status === 'active').length; await DF.db.put('document_sources', fresh); }
      job.finished_at = U.nowUtc(); job.current = '';
      await saveJob(job);
      await DF.notify.createMany(notes.slice(0, 500));
      if (notes.length > 500) await DF.notify.createMany([{ type: 'document_updated', title: `${notes.length - 500} more changes in ${source.name}`, source_id: source.id, priority: 'low' }]);
      await checkExpiry();
      await DF.audit.log('indexing.run', { source: source.name, status: job.status, stats: job.stats });
      running = null;
      DF.events.emit('indexing:done', job);
      DF.events.emit('sources:changed');
    }
    return job;
  }

  async function pump() {
    if (running || !queue.length) return;
    const { sourceId, triggeredBy, resolve } = queue.shift();
    const source = await DF.db.get('document_sources', sourceId);
    let job = null;
    if (source && source.enabled) job = await runJob(source, triggeredBy);
    resolve(job);
    pump();
  }

  DF.indexer = {
    enqueue(sourceId, triggeredBy = 'manual') {
      if (DF.shared && DF.shared.isReader()) return Promise.resolve(null);   // the indexing PC of the shared workspace does this
      if ((running && running.job.source_id === sourceId) || queue.some(q => q.sourceId === sourceId)) return Promise.resolve(null);
      return new Promise((resolve) => { queue.push({ sourceId, triggeredBy, resolve }); pump(); });
    },
    cancel() { if (running) { running.controller.abort(); if (DF.ocr) DF.ocr.terminate(); } queue.length = 0; },
    status() { return { running: running ? running.job : null, queued: queue.map(q => q.sourceId) }; },
    recomputeFamilies, checkExpiry,
    /** Remove every indexed document of a source (when the source is deleted). */
    async purgeSource(sourceId) {
      const docs = await DF.db.getByIndex('documents', 'source_id', sourceId);
      for (const d of docs) await purgeDoc(d);
      await DF.search.flush();
      return docs.length;
    }
  };
})();
