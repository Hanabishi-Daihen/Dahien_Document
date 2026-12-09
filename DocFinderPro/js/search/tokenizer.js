/* Tokenizer for Thai + English.
 * Thai has no spaces between words, so Thai text is segmented with the
 * browser's ICU word segmenter (Intl.Segmenter 'th'). Latin text is split on
 * non-alphanumerics; separators such as _ - . / are treated as spaces so
 * "Control_Wiring_Diagram_v2.1" -> control, wiring, diagram, v2, 1. */
(function () {
  'use strict';
  const THAI = /[฀-๿]/;
  const STOP = new Set(['the', 'a', 'an', 'of', 'and', 'or', 'to', 'in', 'on', 'for', 'is', 'are', 'be', 'by', 'with', 'at', 'as', 'it', 'this', 'that', 'from']);
  let seg = null;
  try { seg = new Intl.Segmenter('th', { granularity: 'word' }); } catch (e) { seg = null; }

  function normalize(s) { return String(s || '').normalize('NFKC').toLowerCase(); }

  function keep(t) {
    if (!t) return false;
    if (t.length === 1 && !/[\d฀-๿]/.test(t)) return false;
    return !STOP.has(t);
  }

  /** Returns array of tokens (with duplicates, in order). */
  function tokenize(text, { keepStop = false } = {}) {
    const s = normalize(text).replace(/[_\-./\\:;,()[\]{}"'`|+=*&^%$#@!?<>~]/g, ' ');
    const out = [];
    if (seg && THAI.test(s)) {
      for (const p of seg.segment(s)) {
        if (!p.isWordLike) continue;
        const t = p.segment.trim();
        if (keepStop ? t : keep(t)) out.push(t);
      }
    } else {
      const m = s.match(/[\p{L}\p{N}]+/gu) || [];
      for (const t of m) if (keepStop ? t : keep(t)) out.push(t);
    }
    return out;
  }

  /** term -> frequency map */
  function termFreq(text, maxChars) {
    const tf = new Map();
    const src = maxChars ? String(text || '').slice(0, maxChars) : text;
    for (const t of tokenize(src)) tf.set(t, (tf.get(t) || 0) + 1);
    return tf;
  }

  DF.tokenizer = { tokenize, termFreq, normalize, thaiSupported: !!seg };
})();
