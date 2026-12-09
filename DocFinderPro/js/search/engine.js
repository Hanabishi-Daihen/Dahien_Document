/* Search Engine — hybrid ranking:
 *   1. Exact match   (filename / document number / project number)
 *   2. Full-text     (BM25 over extracted content — postings persisted in IndexedDB)
 *   3. Metadata      (BM25 over name, path, ids, tags — in memory)
 *   4. Semantic      (future: vector similarity merged by the AI module; hook = DF.search.semanticHook)
 * plus freshness ranking and revision awareness (latest revision boost,
 * superseded penalty). Filtering by permission happens BEFORE ranking output. */
(function () {
  'use strict';
  const T = DF.tokenizer;
  const K1 = 1.2, B = 0.75;

  const docs = new Map();        // doc_num -> document (metadata only)
  const idToNum = new Map();     // id -> doc_num
  const meta = new Map();        // term -> Map(doc_num -> {n,i,p,t})
  const metaTerms = new Map();   // doc_num -> Set(term)
  let avg = { n: 1, i: 1, p: 1, t: 1, c: 1 };
  let nextNum = 1;

  // pending full-text changes (flushed in batches to IndexedDB)
  const pendingAdd = new Map();  // term -> Map(doc_num -> tf)
  const pendingDel = new Map();  // term -> Set(doc_num)
  let pendingCount = 0;

  function metaFields(d) {
    return {
      n: T.termFreq(d.name),
      i: T.termFreq([d.document_numbers || [], d.project_numbers || [], d.revision ? ['rev ' + d.revision] : []].flat().join(' ')),
      p: T.termFreq(d.path.split('/').slice(0, -1).join(' ') + ' ' + (d.department || '')),
      t: T.termFreq((d.tags || []).join(' ') + ' ' + (d.title || '') + ' ' + (d.doc_category && DF.classifier ? DF.classifier.label(d.doc_category) : ''))
    };
  }

  function removeMeta(num) {
    const terms = metaTerms.get(num); if (!terms) return;
    for (const t of terms) { const m = meta.get(t); if (m) { m.delete(num); if (!m.size) meta.delete(t); } }
    metaTerms.delete(num);
  }

  function addMeta(d) {
    removeMeta(d.doc_num);
    const f = metaFields(d); const terms = new Set();
    d._len = { n: 0, i: 0, p: 0, t: 0, c: d.content_tokens || 0 };
    for (const k of ['n', 'i', 'p', 't']) {
      for (const [term, tf] of f[k]) {
        terms.add(term); d._len[k] += tf;
        let m = meta.get(term); if (!m) meta.set(term, (m = new Map()));
        const e = m.get(d.doc_num) || { n: 0, i: 0, p: 0, t: 0 }; e[k] = tf; m.set(d.doc_num, e);
      }
    }
    metaTerms.set(d.doc_num, terms);
  }

  function recomputeAvg() {
    const s = { n: 0, i: 0, p: 0, t: 0, c: 0 }; let n = 0;
    for (const d of docs.values()) { if (!d._len) continue; n++; for (const k in s) s[k] += d._len[k] || 0; }
    for (const k in s) avg[k] = n ? Math.max(1, s[k] / n) : 1;
  }

  const recomputeAvgSoon = DF.util.debounce(recomputeAvg, 500);

  // ---------------- public: index maintenance ----------------
  const E = {
    async init() {
      docs.clear(); idToNum.clear(); meta.clear(); metaTerms.clear();
      const all = await DF.db.getAll('documents');
      for (const d of all) { docs.set(d.doc_num, d); idToNum.set(d.id, d.doc_num); addMeta(d); nextNum = Math.max(nextNum, d.doc_num + 1); }
      recomputeAvg();
      DF.log.info('search', `Search index loaded: ${all.length} documents, ${meta.size} metadata terms`);
    },
    allocateDocNum() { return nextNum++; },
    upsertDoc(d) { docs.set(d.doc_num, d); idToNum.set(d.id, d.doc_num); addMeta(d); recomputeAvgSoon(); },
    removeDoc(d) { removeMeta(d.doc_num); docs.delete(d.doc_num); idToNum.delete(d.id); recomputeAvgSoon(); },
    getDoc(id) { const n = idToNum.get(id); return n ? docs.get(n) : null; },
    allDocs() { return Array.from(docs.values()); },

    /** Replace full-text terms of a document. Returns token count. */
    async setContent(num, text) {
      const old = await DF.db.get('doc_terms', num);
      if (old) for (const t of old.terms) { let s = pendingDel.get(t); if (!s) pendingDel.set(t, (s = new Set())); s.add(num); }
      const tf = T.termFreq(text, DF.settings.get().indexing.maxContentChars);
      let total = 0;
      for (const [t, f] of tf) {
        let m = pendingAdd.get(t); if (!m) pendingAdd.set(t, (m = new Map())); m.set(num, f); total += f;
        const s = pendingDel.get(t); if (s) s.delete(num);
      }
      await DF.db.put('doc_terms', { doc_num: num, terms: Array.from(tf.keys()) });
      pendingCount += tf.size;
      if (pendingCount > 40000) await E.flush();
      return total;
    },
    async dropContent(num) {
      const old = await DF.db.get('doc_terms', num);
      if (old) for (const t of old.terms) { let s = pendingDel.get(t); if (!s) pendingDel.set(t, (s = new Set())); s.add(num); }
      await DF.db.delete('doc_terms', num);
      pendingCount += old ? old.terms.length : 0;
    },
    /** Merge pending postings into IndexedDB in one transaction. */
    async flush() {
      const terms = new Set([...pendingAdd.keys(), ...pendingDel.keys()]);
      if (!terms.size) return;
      const add = new Map(pendingAdd), del = new Map(pendingDel);
      pendingAdd.clear(); pendingDel.clear(); pendingCount = 0;
      DF.events.emit('postings:changed', Array.from(terms));
      await DF.db.tx(['postings'], 'readwrite', (t) => new Promise((resolve) => {
        const os = t.objectStore('postings'); let left = terms.size;
        for (const term of terms) {
          const r = os.get(term);
          r.onsuccess = () => {
            const row = r.result || { term, d: {} }; row.b = DF.util.bucketOf(term);
            const ds = del.get(term); if (ds) for (const n of ds) delete row.d[n];
            const as = add.get(term); if (as) for (const [n, f] of as) row.d[n] = f;
            if (Object.keys(row.d).length) os.put(row); else if (r.result) os.delete(term);
            if (--left === 0) resolve();
          };
        }
      }));
    },
    async clearAll() {
      await DF.db.clear('postings'); await DF.db.clear('doc_terms');
      DF.events.emit('postings:changed', null);
      pendingAdd.clear(); pendingDel.clear(); pendingCount = 0;
    }
  };

  // ---------------- query parsing ----------------
  function parseQuery(q) {
    const out = { phrases: [], exclude: [], fields: {}, text: '' };
    let s = String(q || '').slice(0, 500);
    s = s.replace(/"([^"]+)"/g, (_, p) => { out.phrases.push(p.trim()); return ' ' + p + ' '; });
    s = s.replace(/(^|\s)(project|type|ext|rev|dept|owner|docno|source|cat|category):(\S+)/gi, (_, sp, k, v) => { out.fields[k.toLowerCase()] = v; return ' '; });
    s = s.replace(/(^|\s)-(\S+)/g, (_, sp, w) => { out.exclude.push(...T.tokenize(w)); return ' '; });
    out.text = s.trim();
    out.terms = Array.from(new Set(T.tokenize(out.text)));
    out.raw = T.normalize(out.text.replace(/"/g, '')).trim();
    return out;
  }

  async function loadPostings(terms) {
    if (!terms.length) return new Map();
    return DF.db.tx(['postings'], 'readonly', (t) => new Promise((resolve) => {
      const os = t.objectStore('postings'); const res = new Map(); let left = terms.length;
      for (const term of terms) {
        const r = os.get(term);
        r.onsuccess = () => { if (r.result) res.set(term, r.result.d); if (--left === 0) resolve(res); };
        r.onerror = () => { if (--left === 0) resolve(res); };
      }
    }));
  }

  /** Expand a term with indexed terms that start with it (search-as-you-type, Thai partials). */
  async function expandPrefix(term, limit = 15) {
    if (term.length < 3) return [];
    const out = new Set();
    for (const t of meta.keys()) { if (t !== term && t.startsWith(term)) { out.add(t); if (out.size >= limit) break; } }
    const range = IDBKeyRange.bound(term, term + '￿', true, false);
    const keys = await DF.db.tx(['postings'], 'readonly', (t) => new Promise((resolve) => {
      const r = t.objectStore('postings').getAllKeys(range, limit); r.onsuccess = () => resolve(r.result || []); r.onerror = () => resolve([]);
    }));
    keys.forEach(k => out.add(k));
    return Array.from(out).slice(0, limit);
  }

  const bm25 = (tf, len, avgLen) => tf ? (tf * (K1 + 1)) / (tf + K1 * (1 - B + B * (len / avgLen))) : 0;

  function inRange(iso, r) {
    if (!r || (!r.from && !r.to)) return true;
    if (!iso) return false;
    const d = iso.slice(0, 10);
    return (!r.from || d >= r.from) && (!r.to || d <= r.to);
  }

  function passFilters(d, f, pq, skipType, skipCat) {
    if (!f.include_deleted && d.status === 'deleted') return false;
    if (f.only_deleted && d.status !== 'deleted') return false;
    if (!skipType && f.types && f.types.length && !f.types.includes(d.file_type)) return false;
    if (f.sources && f.sources.length && !f.sources.includes(d.source_id)) return false;
    if (f.departments && f.departments.length && !f.departments.includes(d.department)) return false;
    if (f.projects && f.projects.length && !(d.project_numbers || []).some(p => f.projects.includes(p))) return false;
    if (f.approval && f.approval.length && !f.approval.includes(d.approval_status)) return false;
    if (!skipCat && f.categories && f.categories.length && !f.categories.includes(d.doc_category || '_none')) return false;
    if (f.owner && !String(d.owner || '').toLowerCase().includes(String(f.owner).toLowerCase())) return false;
    if (f.revision && String(d.revision || '').toUpperCase() !== String(f.revision).toUpperCase()) return false;
    if (f.revision_status === 'latest' && !d.is_latest_revision) return false;
    if (f.revision_status === 'latest_approved' && !d.is_latest_approved) return false;
    if (f.revision_status === 'superseded' && !d.is_superseded) return false;
    if (f.expired && !(d.expires_at && d.expires_at < DF.util.nowUtc())) return false;
    if (!inRange(d.modified_at, f.date_modified)) return false;
    if (!inRange(d.created_at, f.date_created)) return false;
    if (!inRange(d.indexed_at, f.date_indexed)) return false;
    if (f.size_min != null && f.size_min !== '' && d.size < Number(f.size_min) * 1024) return false;
    if (f.size_max != null && f.size_max !== '' && d.size > Number(f.size_max) * 1024) return false;
    const fl = pq.fields;
    if (fl.project && !(d.project_numbers || []).some(p => p.toLowerCase() === fl.project.toLowerCase())) return false;
    if (fl.type && d.file_type !== fl.type.toLowerCase() && d.ext !== fl.type.toLowerCase()) return false;
    if (fl.ext && d.ext !== fl.ext.toLowerCase()) return false;
    if (fl.rev && String(d.revision || '').toLowerCase() !== fl.rev.toLowerCase()) return false;
    if (fl.dept && !String(d.department || '').toLowerCase().includes(fl.dept.toLowerCase())) return false;
    if (fl.owner && !String(d.owner || '').toLowerCase().includes(fl.owner.toLowerCase())) return false;
    if (fl.docno && !(d.document_numbers || []).some(x => x.toLowerCase().includes(fl.docno.toLowerCase()))) return false;
    if (fl.source && d.source_id !== fl.source) return false;
    const cat = fl.cat || fl.category;
    if (cat) {
      const want = cat.toLowerCase().replace(/[_\-]+/g, ' ');
      const c = d.doc_category; const lbl = c && DF.classifier ? DF.classifier.label(c).toLowerCase() : '';
      if (!c || !(c.replace(/_/g, ' ') === want || lbl === want || lbl.startsWith(want) || lbl.includes('(' + want + ')'))) return false;
    }
    return true;
  }

  function sortItems(items, sort) {
    const by = {
      modified_desc: (a, b) => (b.doc.modified_at || '').localeCompare(a.doc.modified_at || ''),
      modified_asc: (a, b) => (a.doc.modified_at || '').localeCompare(b.doc.modified_at || ''),
      created_desc: (a, b) => (b.doc.created_at || '').localeCompare(a.doc.created_at || ''),
      indexed_desc: (a, b) => (b.doc.indexed_at || '').localeCompare(a.doc.indexed_at || ''),
      name: (a, b) => a.doc.name.localeCompare(b.doc.name),
      size_desc: (a, b) => (b.doc.size || 0) - (a.doc.size || 0),
      revision_desc: (a, b) => DF.metadata.compareRevisions(b.doc.revision, a.doc.revision),
      relevance: (a, b) => b.score - a.score || (b.doc.modified_at || '').localeCompare(a.doc.modified_at || '')
    };
    items.sort(by[sort] || by.relevance);
  }

  /**
   * @param {object} p  { q, filters, sort, page, pageSize }
   * @param {function} canAccess  (doc) => boolean — permission filter (mandatory)
   */
  E.search = async function (p, canAccess) {
    const t0 = performance.now();
    const cfg = DF.settings.get().search;
    const f = p.filters || {};
    const pq = parseQuery(p.q);
    const W = cfg.fieldWeights;
    const N = Math.max(1, docs.size);
    const scores = new Map();
    let mode = 'browse';

    if (pq.terms.length || pq.raw) {
      mode = 'and';
      // term variants: exact (weight 1) + prefix expansions (weight 0.5)
      const variants = [];
      for (const t of pq.terms) {
        variants.push({ base: t, term: t, w: 1 });
        for (const x of await expandPrefix(t)) variants.push({ base: t, term: x, w: 0.5 });
      }
      const content = await loadPostings(Array.from(new Set(variants.map(v => v.term))));
      const matchedBy = new Map(); // doc_num -> Set(base term)
      for (const v of variants) {
        const mm = meta.get(v.term); const cm = content.get(v.term);
        const df = new Set([...(mm ? mm.keys() : []), ...(cm ? Object.keys(cm).map(Number) : [])]);
        if (!df.size) continue;
        const idf = Math.log(1 + (N - df.size + 0.5) / (df.size + 0.5));
        for (const num of df) {
          const d = docs.get(num); if (!d || !d._len) continue;
          const e = mm ? mm.get(num) : null; const ctf = cm ? (cm[num] || 0) : 0;
          let s = 0;
          if (e) s += W.name * bm25(e.n, d._len.n, avg.n) + W.ids * bm25(e.i, d._len.i, avg.i) + W.path * bm25(e.p, d._len.p, avg.p) + W.tags * bm25(e.t, d._len.t, avg.t);
          if (ctf) s += W.content * bm25(ctf, d._len.c || 1, avg.c);
          scores.set(num, (scores.get(num) || 0) + idf * s * v.w);
          let ms = matchedBy.get(num); if (!ms) matchedBy.set(num, (ms = new Set())); ms.add(v.base);
        }
      }
      // AND semantics first; fall back to OR if nothing matches all terms
      if (pq.terms.length > 1) {
        const all = new Set(Array.from(scores.keys()).filter(n => matchedBy.get(n).size === pq.terms.length));
        if (all.size) { for (const n of Array.from(scores.keys())) if (!all.has(n)) scores.delete(n); }
        else mode = 'or';
      }
      // exact / substring match on filename, document number, project (handles partial ids like "0984")
      if (pq.raw.length >= 2) {
        for (const d of docs.values()) {
          const nm = d.name.toLowerCase(); const base = nm.replace(/\.[^.]+$/, '');
          const ids = [...(d.document_numbers || []), ...(d.project_numbers || [])].map(x => x.toLowerCase());
          let bonus = 0;
          if (base === pq.raw || nm === pq.raw || ids.includes(pq.raw)) bonus = 30;
          else if (nm.includes(pq.raw) || ids.some(x => x.includes(pq.raw))) bonus = 8;
          else if (d.path.toLowerCase().includes(pq.raw)) bonus = 2;
          if (bonus) scores.set(d.doc_num, (scores.get(d.doc_num) || 0) + bonus);
        }
      }
      // exclusions
      if (pq.exclude.length) {
        for (const n of Array.from(scores.keys())) {
          const terms = metaTerms.get(n);
          if (pq.exclude.some(x => terms && terms.has(x))) scores.delete(n);
        }
      }
    } else {
      for (const d of docs.values()) scores.set(d.doc_num, 0);
    }

    // future semantic search hook (merged scores); must also respect permission filter
    if (typeof E.semanticHook === 'function' && pq.text) {
      try { const sem = await E.semanticHook(pq.text); for (const [num, s] of sem) scores.set(num, (scores.get(num) || 0) + s); }
      catch (e) { DF.log.warn('search', 'semantic hook failed: ' + e.message); }
    }

    // filters + PERMISSION check, then type facet before type filter
    const typeFacet = {}, catFacet = {}; let items = [];
    const now = Date.now();
    for (const [num, s] of scores) {
      const d = docs.get(num); if (!d) continue;
      if (!passFilters(d, f, pq, true, true)) continue;
      if (!canAccess(d)) continue;
      const ck = d.doc_category || '_none';
      const typeOk = !(f.types && f.types.length) || f.types.includes(d.file_type);
      const catOk = !(f.categories && f.categories.length) || f.categories.includes(ck);
      if (catOk) typeFacet[d.file_type] = (typeFacet[d.file_type] || 0) + 1;
      if (typeOk) catFacet[ck] = (catFacet[ck] || 0) + 1;
      if (!typeOk || !catOk) continue;
      let score = s;
      if (mode !== 'browse') {
        const age = d.modified_at ? (now - new Date(d.modified_at).getTime()) / 86400000 : 3650;
        score *= 1 + cfg.freshnessBoost * Math.exp(-Math.max(0, age) / cfg.freshnessHalfLifeDays);
        if (d.is_latest_revision && d.revision) score *= cfg.latestRevisionBoost;
        if (d.is_superseded) score *= cfg.supersededPenalty;
      }
      items.push({ doc: d, score });
    }

    // exact phrase verification against stored content (top candidates only)
    if (pq.phrases.length && items.length) {
      sortItems(items, 'relevance');
      const cand = items.slice(0, 500); const keep = [];
      for (const it of cand) {
        const c = await (DF.shared ? DF.shared.content(it.doc.id) : DF.db.get('document_content', it.doc.id));
        const hay = T.normalize((c ? c.text : '') + ' ' + it.doc.name);
        if (pq.phrases.every(ph => hay.includes(T.normalize(ph)))) keep.push(it);
      }
      items = keep;
    }

    sortItems(items, p.sort || (mode === 'browse' ? 'modified_desc' : 'relevance'));
    const facets = { types: typeFacet, departments: {}, projects: {}, sources: {}, approval: {}, categories: catFacet };
    for (const it of items) {
      const d = it.doc;
      facets.departments[d.department] = (facets.departments[d.department] || 0) + 1;
      facets.sources[d.source_id] = (facets.sources[d.source_id] || 0) + 1;
      facets.approval[d.approval_status] = (facets.approval[d.approval_status] || 0) + 1;
      for (const pr of d.project_numbers || []) facets.projects[pr] = (facets.projects[pr] || 0) + 1;
    }
    const pageSize = DF.util.clamp(parseInt(p.pageSize || cfg.pageSize, 10) || 10, 1, 100);
    const page = Math.max(1, parseInt(p.page || 1, 10) || 1);
    const slice = items.slice((page - 1) * pageSize, page * pageSize);
    return { total: items.length, page, pageSize, items: slice, facets, terms: pq.terms, phrases: pq.phrases, mode, took_ms: Math.round(performance.now() - t0) };
  };

  /** Snippet around the first query hit in stored content. */
  E.snippet = async function (docId, terms, len = 220) {
    const c = await (DF.shared ? DF.shared.content(docId) : DF.db.get('document_content', docId));
    const text = c ? c.text.replace(/\s+/g, ' ') : '';
    if (!text) return '';
    const low = text.toLowerCase(); let pos = -1;
    for (const t of terms || []) { const i = low.indexOf(t.toLowerCase()); if (i >= 0 && (pos < 0 || i < pos)) pos = i; }
    const start = Math.max(0, (pos < 0 ? 0 : pos) - 60);
    return (start > 0 ? '…' : '') + text.slice(start, start + len) + (start + len < text.length ? '…' : '');
  };

  E.parseQuery = parseQuery;
  E.stats = () => ({ documents: docs.size, metaTerms: meta.size, pending: pendingCount });
  DF.search = E;
})();
