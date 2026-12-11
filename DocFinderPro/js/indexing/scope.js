/* Index scope: decides, per file, how much work the indexer does.
 *
 *   skip     — not indexed at all (file type not in "fileTypes", excluded folders / extensions)
 *   meta     — name, folder, size, dates only; the file is NOT opened
 *   content  — the file is read and its text extracted (full-text search)
 *
 * Policy = Settings → indexing.scope (default for all sources), overridden per
 * source (source.scope). "important" content mode reads only files whose name or
 * folder matches a document category (Schematic, BOM, Order, …), so the
 * expensive part of indexing — downloading files over SMB — is limited to the
 * documents people search inside. Everything else stays findable by name.
 *
 * Also provides analyze(): a fast listing-only pass over a source (no file is
 * opened) that reports file counts and sizes by type and folder and what the
 * current scope would read, so admins can decide before the first full sync. */
(function () {
  'use strict';
  const U = DF.util;
  const MODES = ['all', 'important', 'none'];

  function clean(p) {
    p = p || {};
    const arr = (v) => (Array.isArray(v) ? v : String(v || '').split(/[\n,;]+/)).map(s => String(s).trim()).filter(Boolean);
    // fileTypes: the only file types that are synced at all. Missing (a scope saved before this setting existed)
    // = the default from Settings, so old per-source scopes follow the new company default. Empty list = every type.
    const def = ((DF.settings.get().indexing || {}).scope || {}).fileTypes;
    const ft = p.fileTypes !== undefined ? p.fileTypes : def !== undefined ? def : [];
    return {
      fileTypes: arr(ft).filter(t => DF.FILE_TYPES[t]),
      content: MODES.includes(p.content) ? p.content : 'all',
      contentTypes: arr(p.contentTypes).filter(t => DF.FILE_TYPES[t]),
      skipFolders: arr(p.skipFolders).map(s => s.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')).filter(Boolean),
      skipExtensions: arr(p.skipExtensions).map(s => s.replace(/^\*?\./, '').toLowerCase()).filter(Boolean)
    };
  }

  /** Effective policy of a source (its own scope, or the global default). */
  function of(source) {
    const def = DF.settings.get().indexing.scope || {};
    return compile(clean(source && source.scope ? source.scope : def));
  }

  function compile(pol) {
    if (pol._c) return pol;
    const rx = (g) => U.globToRegex(g);
    Object.defineProperty(pol, '_c', { value: {
      byName: pol.skipFolders.filter(g => !g.includes('/')).map(rx),
      byPath: pol.skipFolders.filter(g => g.includes('/')).map(rx),
      ext: new Set(pol.skipExtensions),
      types: new Set(pol.contentTypes),
      files: new Set(pol.fileTypes || [])
    } });
    return pol;
  }

  /** Should the folder at relative path `dirPath` be skipped entirely? */
  function skipDir(dirPath, pol) {
    if (!pol) return false;
    const c = compile(pol)._c; if (!c.byName.length && !c.byPath.length) return false;
    const name = dirPath.split('/').pop();
    if (c.byName.some(r => r.test(name))) return true;
    return c.byPath.some(r => r.test(dirPath));
  }

  function skipPath(path, pol) {
    const parts = String(path || '').split('/'); parts.pop();
    let cur = '';
    for (const p of parts) { cur = cur ? cur + '/' + p : p; if (skipDir(cur, pol)) return true; }
    return false;
  }

  /** Name/folder-only classification (no content) → is this one of the important document categories? */
  function important(item) {
    return !!DF.classifier.classify({ name: item.name, path: item.path, file_type: U.typeOfExt(U.extOf(item.name)) }).category;
  }

  /**
   * @param {{name:string, path:string, size?:number}} item
   * @returns {'skip'|'meta'|'content'}
   */
  function decide(item, pol, imp) {
    const c = compile(pol)._c;
    const ext = U.extOf(item.name);
    if (c.files.size && !c.files.has(U.typeOfExt(ext))) return 'skip';
    if (c.ext.has(ext) || skipPath(item.path, pol)) return 'skip';
    if (!DF.extractors.EXTRACTABLE.has(ext)) return 'meta';
    if (U.typeOfExt(ext) === 'image' && !(DF.ocr && DF.ocr.enabled())) return 'meta'; // image text needs OCR
    if (pol.content === 'none') return 'meta';
    if (c.types.size && !c.types.has(U.typeOfExt(ext))) return 'meta';
    if (item.size != null && item.size > DF.settings.get().indexing.maxExtractBytes) return 'meta';
    if (pol.content === 'important' && !(imp != null ? imp : important(item))) return 'meta';
    return 'content';
  }

  // ---------------- analysis (listing only) ----------------
  const lastItems = {};          // sourceId -> [{path,name,size,imp}] kept in memory for live estimates
  let analyzing = null;          // { sourceId, controller, progress }

  function plan(items, pol) {
    const out = { skip: { files: 0, bytes: 0 }, meta: { files: 0, bytes: 0 }, content: { files: 0, bytes: 0 } };
    for (const it of items) { const d = decide(it, pol, it.imp); out[d].files++; out[d].bytes += it.size; }
    return out;
  }

  async function analyze(source, { onProgress } = {}) {
    if (analyzing) throw Object.assign(new Error('Another analysis is running'), { status: 409 });
    const connector = DF.connectors.get(source.type);
    if (!connector) throw new Error('Connector not available: ' + source.type);
    const controller = new AbortController();
    const progress = { files: 0, bytes: 0, current: '' };
    analyzing = { sourceId: source.id, controller, progress };
    const t0 = Date.now(); const items = []; const warnings = [];
    let complete = true, last = 0;
    try {
      const ctx = { signal: controller.signal, analyze: true, onWarning: (w) => { if (warnings.length < 20) warnings.push(w); } };
      for await (const it of connector.list(source, ctx)) {
        if (controller.signal.aborted) { complete = false; break; }
        if (it.deleted) continue;
        const path = U.safeRelPath(it.path);
        items.push({ path, name: it.name, size: it.size || 0, imp: important({ name: it.name, path }) });
        progress.files++; progress.bytes += it.size || 0; progress.current = path;
        if (Date.now() - last > 400) { last = Date.now(); onProgress && onProgress(progress); DF.events.emit('scope:analyze', Object.assign({ source_id: source.id }, progress)); await U.yieldUI(); }
      }
    } catch (e) {
      if (e.name === 'AbortError') complete = false; else throw e;
    } finally { analyzing = null; }
    if (controller.signal.aborted) complete = false;
    lastItems[source.id] = items;

    const types = {}, exts = {}, folders = {}, cats = {};
    for (const it of items) {
      const ext = U.extOf(it.name) || '(none)'; const type = U.typeOfExt(ext);
      const t = types[type] || (types[type] = { type, label: (DF.FILE_TYPES[type] || {}).label || type, files: 0, bytes: 0, readable: 0 });
      t.files++; t.bytes += it.size; if (DF.extractors.EXTRACTABLE.has(ext)) t.readable++;
      const e = exts[ext] || (exts[ext] = { ext, files: 0, bytes: 0 }); e.files++; e.bytes += it.size;
      const parts = it.path.split('/'); parts.pop();
      for (let depth = 1; depth <= Math.min(2, parts.length); depth++) {
        const k = parts.slice(0, depth).join('/');
        const f = folders[k] || (folders[k] = { path: k, depth, files: 0, bytes: 0 }); f.files++; f.bytes += it.size;
      }
      if (it.imp) { const c = DF.classifier.classify({ name: it.name, path: it.path, file_type: type }).category; cats[c] = (cats[c] || 0) + 1; }
    }
    const byBytes = (a, b) => b.bytes - a.bytes;
    const result = {
      at: U.nowUtc(), elapsed_ms: Date.now() - t0, complete, warnings,
      files: items.length, bytes: items.reduce((s, i) => s + i.size, 0),
      types: Object.values(types).sort(byBytes),
      exts: Object.values(exts).sort(byBytes).slice(0, 20),
      folders: Object.values(folders).sort(byBytes).slice(0, 40),
      categories: Object.entries(cats).map(([id, files]) => ({ id, label: DF.classifier.label(id), files })).sort((a, b) => b.files - a.files),
      plan: plan(items, of(source))
    };
    return result;
  }

  DF.scope = {
    MODES, clean, of, decide, skipDir, skipPath, important,
    analyze,
    cancelAnalyze() { if (analyzing) analyzing.controller.abort(); },
    analyzing: () => analyzing ? Object.assign({ source_id: analyzing.sourceId }, analyzing.progress) : null,
    /** Estimate with a different policy using the last analysis of this source (null if none in memory). */
    estimate(sourceId, policy) { const items = lastItems[sourceId]; return items ? plan(items, compile(clean(policy))) : null; }
  };
})();
