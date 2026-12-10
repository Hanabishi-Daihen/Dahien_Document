/* Engineering document category classifier (rule-based, explainable, offline).
 *
 * Categories and keywords come from Settings → classification (no hard-coding).
 * Each document is scored per category from several signals:
 *   file name x3, document title x2, folder path x2, extracted text x1
 *   (a phrase repeated in the text counts up to x2)
 *   (+ optional per-file-type bonus, e.g. Excel for BOM).
 * Keywords match whole words after normalisation (case, _ - . separators,
 * letter/digit boundaries such as "diagram2026"), so "po" never matches "power".
 * The best score >= minScore is the document's category; the matched keywords are
 * kept as the reason so users can see WHY a file was classified that way.
 * Documents are re-classified automatically when the rules change. */
(function () {
  'use strict';
  const VERSION = 2;
  const W = { name: 3, title: 2, path: 2, content: 1 };
  const FOLDER_SCORE = 100;   // a category folder rule is decisive (e.g. everything under "B_FUNDAMENTAL DESIGN SHEET")

  function norm(s) {
    return ' ' + String(s || '').toLowerCase()
      .replace(/(\p{L})(\p{N})/gu, '$1 $2').replace(/(\p{N})(\p{L})/gu, '$1 $2')
      .replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').replace(/\s+/g, ' ').trim() + ' ';
  }
  const isThai = (s) => /[฀-๿]/.test(s);

  function parseKw(k) {
    const m = /^(.*?)(?:\^([0-9.]+))?$/.exec(String(k).trim());
    return { kw: norm(m[1]).trim(), w: m[2] ? parseFloat(m[2]) || 1 : 1 };
  }

  let compiled = null, compiledFor = null;
  function rules() {
    const cfg = DF.settings.get().classification || {};
    if (compiledFor === cfg) return compiled;
    compiledFor = cfg;
    compiled = (cfg.categories || []).filter(c => c && c.id).map(c => ({
      id: String(c.id), label: c.label || c.id, icon: c.icon || 'bi-tag-fill', color: c.color || '#64748b',
      name: (c.name || []).map(parseKw).filter(k => k.kw), content: (c.content || []).map(parseKw).filter(k => k.kw),
      folders: (c.folders || []).map(f => String(f).trim()).filter(Boolean).map(f => f.includes('*') ? { label: f, rx: DF.util.globToRegex(f) } : { label: f, n: norm(f).trim() }),
      fileTypes: c.fileTypes || {}
    }));
    return compiled;
  }

  /** Whole-word presence (Thai has no spaces, so Thai keywords use substring match). */
  function has(hay, kw) { return isThai(kw) ? hay.includes(kw) : hay.includes(' ' + kw + ' '); }
  function count(hay, kw, max) {
    const needle = isThai(kw) ? kw : ' ' + kw + ' '; let n = 0, i = 0;
    while (n < max && (i = hay.indexOf(needle, i)) !== -1) { n++; i += needle.length - 1; }
    return n;
  }

  /**
   * @param {{name:string, path:string, title?:string, text?:string, file_type?:string}} d
   * @returns {{category:string|null, categories:string[], confidence:string|null, scores:object[], reason:string[]}}
   */
  function classify(d) {
    const cfg = DF.settings.get().classification || {};
    const empty = { category: null, categories: [], confidence: null, scores: [], reason: [] };
    if (cfg.enabled === false) return empty;
    const segs = String(d.path || '').split('/').slice(0, -1);
    const folders = segs.join(' ');
    const segNorm = segs.map(s => norm(s).trim());
    const f = {
      name: norm(String(d.name || '').replace(/\.[^.]+$/, '')),
      title: norm(d.title && d.title !== String(d.name || '').replace(/\.[^.]+$/, '') ? d.title : ''),
      path: norm(folders),
      content: norm(String(d.text || '').slice(0, cfg.contentChars || 8000))
    };
    const results = [];
    for (const c of rules()) {
      let score = 0; const why = [];
      for (const fr of c.folders) {
        const i = fr.rx ? segs.findIndex(s => fr.rx.test(s)) : segNorm.indexOf(fr.n);
        if (i >= 0) { score += FOLDER_SCORE; why.push(`folder: "${segs[i]}"`); break; }
      }
      for (const k of c.name) {
        for (const fld of ['name', 'title', 'path']) {
          if (has(f[fld], k.kw)) { score += W[fld] * k.w; why.push(`${fld}: "${k.kw}"`); break; }
        }
      }
      // content: a phrase repeated in the text (e.g. drawing title blocks) counts more, up to 2x
      for (const k of c.content) {
        const n = count(f.content, k.kw, 3);
        if (n) { score += W.content * k.w * (1 + 0.5 * (n - 1)); why.push(`content: "${k.kw}"${n > 1 ? ' x' + n : ''}`); }
      }
      if (score > 0 && c.fileTypes[d.file_type]) { score += Number(c.fileTypes[d.file_type]) || 0; why.push(`type: ${d.file_type}`); }
      if (score > 0) results.push({ id: c.id, score: Math.round(score * 10) / 10, why });
    }
    results.sort((a, b) => b.score - a.score);
    const min = cfg.minScore != null ? Number(cfg.minScore) : 2;
    const passing = results.filter(r => r.score >= min);
    if (!passing.length) return Object.assign(empty, { scores: results.slice(0, 3).map(({ id, score }) => ({ id, score })) });
    const top = passing[0], second = passing[1] ? passing[1].score : 0;
    const margin = top.score / (top.score + second);
    return {
      category: top.id,
      categories: passing.map(r => r.id),
      confidence: top.score >= 3 && margin >= 0.65 ? 'high' : margin >= 0.55 ? 'medium' : 'low',
      scores: results.slice(0, 3).map(({ id, score }) => ({ id, score })),
      reason: top.why.slice(0, 6)
    };
  }

  /** Fields stored on the document record. */
  function fieldsFor(d) {
    const r = classify(d);
    return { doc_category: r.category, doc_categories: r.categories, category_confidence: r.confidence, category_scores: r.scores, category_reason: r.reason, category_v: signature() };
  }

  function signature() {
    const cfg = DF.settings.get().classification || {};
    return VERSION + ':' + DF.util.hashString(JSON.stringify(cfg));
  }

  const byId = (id) => rules().find(c => c.id === id) || null;
  const label = (id) => { const c = byId(id); return c ? c.label : id; };

  /** Re-classify stored documents whose classification is out of date (rules changed / older index). */
  let running = null;
  function reclassifyAll(force = false) {
    if (running) return running;
    if (DF.shared && DF.shared.isReader()) return Promise.resolve(0);   // readers receive classified documents from the indexing PC
    running = (async () => {
      const sig = signature(); let n = 0, checked = 0;
      for (const d of DF.search.allDocs()) {
        checked++;
        if (!force && d.category_v === sig) continue;
        const c = await DF.db.get('document_content', d.id);
        const fresh = (await DF.db.get('documents', d.id)) || d;
        Object.assign(fresh, fieldsFor({ name: fresh.name, path: fresh.path, title: fresh.title, file_type: fresh.file_type, text: c ? c.text : '' }));
        await DF.db.put('documents', fresh); DF.search.upsertDoc(fresh); n++;
        if (n % 100 === 0) await DF.util.yieldUI();
      }
      if (n) DF.log.info('classifier', `Re-classified ${n} of ${checked} documents`);
      DF.events.emit('classification:done', { updated: n });
      return n;
    })().finally(() => { running = null; });
    return running;
  }

  DF.classifier = { classify, fieldsFor, signature, reclassifyAll, categories: () => rules(), byId, label, normalize: norm };
})();
