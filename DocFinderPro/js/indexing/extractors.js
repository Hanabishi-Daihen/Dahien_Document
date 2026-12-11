/* Document text/metadata extraction. Every extractor returns:
 *   { text, pages: [{page, text}] | null, meta: {title, author, created, modified, pageCount}, method }
 * Content extracted from documents is UNTRUSTED data: it is only ever rendered
 * escaped and is wrapped as data (never instructions) when sent to the LLM. */
(function () {
  'use strict';
  const U = DF.util;

  const decodeEntities = (s) => s
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&amp;/g, '&');
  const stripTags = (s) => decodeEntities(s.replace(/<[^>]+>/g, ''));

  function decodeText(bytes) {
    try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch (e) { /* not utf-8 */ }
    try { return new TextDecoder('windows-874').decode(bytes); } catch (e) { /* unsupported */ }
    return new TextDecoder('latin1').decode(bytes);
  }

  async function officeCoreProps(zip) {
    const xml = await zip.readText('docProps/core.xml');
    if (!xml) return {};
    const tag = (t) => { const m = new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`).exec(xml); return m ? stripTags(m[1]).trim() : null; };
    return { title: tag('dc:title'), author: tag('dc:creator'), lastModifiedBy: tag('cp:lastModifiedBy'), created: tag('dcterms:created'), modified: tag('dcterms:modified'), revision: tag('cp:revision') };
  }

  async function docx(buf) {
    const zip = await DF.zip.open(buf);
    const xml = await zip.readText('word/document.xml') || '';
    const body = xml.replace(/<w:tab\/>/g, '\t').replace(/<w:br[^>]*\/>/g, '\n').replace(/<\/w:p>/g, '\n').replace(/<\/w:tc>/g, '\t');
    let text = stripTags(body);
    // headers/footers often hold document number & revision
    for (const n of zip.names().filter(n => /^word\/(header|footer)\d*\.xml$/.test(n))) {
      text += '\n' + stripTags((await zip.readText(n)).replace(/<\/w:p>/g, '\n'));
    }
    return { text, pages: null, meta: await officeCoreProps(zip), method: 'docx' };
  }

  async function xlsx(buf, opts = {}) {
    const zip = await DF.zip.open(buf);
    const ssXml = await zip.readText('xl/sharedStrings.xml') || '';
    const shared = [];
    ssXml.replace(/<si>([\s\S]*?)<\/si>/g, (_, si) => { shared.push(stripTags(si.replace(/<rPh[\s\S]*?<\/rPh>/g, ''))); return ''; });
    const wb = await zip.readText('xl/workbook.xml') || '';
    const sheetNames = []; wb.replace(/<sheet [^>]*name="([^"]*)"/g, (_, n) => { sheetNames.push(decodeEntities(n)); return ''; });
    const sheetFiles = zip.names().filter(n => /^xl\/worksheets\/sheet\d+\.xml$/.test(n))
      .sort((a, b) => parseInt(a.match(/(\d+)\.xml$/)[1]) - parseInt(b.match(/(\d+)\.xml$/)[1]));
    const pages = []; const tables = [];
    for (let i = 0; i < sheetFiles.length; i++) {
      const xml = await zip.readText(sheetFiles[i]);
      const rows = [];
      xml.replace(/<row[^>]*>([\s\S]*?)<\/row>/g, (_, r) => {
        const cells = [];
        r.replace(/<c ([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g, (__, attrs, inner) => {
          const ref = /r="([A-Z]+)\d+"/.exec(attrs); const t = /t="(\w+)"/.exec(attrs);
          let v = '';
          if (inner) {
            if (t && t[1] === 's') { const m = /<v>(\d+)<\/v>/.exec(inner); v = m ? (shared[+m[1]] || '') : ''; }
            else if (t && t[1] === 'inlineStr') v = stripTags(inner);
            else { const m = /<v>([\s\S]*?)<\/v>/.exec(inner); v = m ? decodeEntities(m[1]) : ''; }
          }
          if (ref) { let col = 0; for (const ch of ref[1]) col = col * 26 + (ch.charCodeAt(0) - 64); cells[col - 1] = v; } else cells.push(v);
          return '';
        });
        rows.push(Array.from(cells, c => c == null ? '' : c));
        return '';
      });
      const name = sheetNames[i] || ('Sheet' + (i + 1));
      pages.push({ page: i + 1, label: name, text: rows.map(r => r.join('\t')).join('\n') });
      if (opts.tables) tables.push({ name, rows: rows.slice(0, opts.maxRows || 200) });
    }
    return { text: pages.map(p => `[${p.label}]\n${p.text}`).join('\n\n'), pages, tables, meta: await officeCoreProps(zip), method: 'xlsx' };
  }

  async function pptx(buf) {
    const zip = await DF.zip.open(buf);
    const slides = zip.names().filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n))
      .sort((a, b) => parseInt(a.match(/(\d+)\.xml$/)[1]) - parseInt(b.match(/(\d+)\.xml$/)[1]));
    const pages = [];
    for (let i = 0; i < slides.length; i++) {
      const xml = await zip.readText(slides[i]);
      const parts = []; xml.replace(/<a:t>([\s\S]*?)<\/a:t>/g, (_, t) => { parts.push(decodeEntities(t)); return ''; });
      pages.push({ page: i + 1, label: 'Slide ' + (i + 1), text: parts.join(' ') });
    }
    return { text: pages.map(p => p.text).join('\n'), pages, meta: await officeCoreProps(zip), method: 'pptx' };
  }

  function pdfDate(s) {
    const m = /D:(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?([Zz+\-])?(\d{2})?'?(\d{2})?/.exec(s || '');
    if (!m) return null;
    let ms = Date.UTC(+m[1], (+m[2] || 1) - 1, +m[3] || 1, +m[4] || 0, +m[5] || 0, +m[6] || 0);
    if (m[7] === '+' || m[7] === '-') ms -= (m[7] === '+' ? 1 : -1) * ((+m[8] || 0) * 60 + (+m[9] || 0)) * 60000;
    else if (!m[7]) ms += new Date(ms).getTimezoneOffset() * 60000; // no zone given: treat as local time
    const d = new Date(ms);
    return isNaN(d) ? null : d.toISOString();
  }

  async function pdf(buf, opts = {}) {
    if (!window.pdfjsLib) throw new Error('PDF library not loaded');
    const maxPages = DF.settings.get().indexing.maxPdfPages;
    const doc = await pdfjsLib.getDocument({ data: new Uint8Array(buf), isEvalSupported: false, disableFontFace: true, useSystemFonts: false }).promise;
    let ocrOn = !!(DF.ocr && DF.ocr.enabled());
    const ocrMax = ocrOn ? DF.ocr.config().maxPdfPages : 0;
    const ocr = { pages: 0, withText: 0, skipped: 0, error: null };
    try {
      const pages = [];
      const n = Math.min(doc.numPages, maxPages);
      for (let i = 1; i <= n; i++) {
        if (opts.signal && opts.signal.aborted) throw new DOMException('Cancelled', 'AbortError');   // scanned PDFs can take minutes
        const page = await doc.getPage(i);
        const tc = await page.getTextContent();
        let t = '';
        for (const it of tc.items) t += it.str + (it.hasEOL ? '\n' : ' ');
        t = t.replace(/[ \t]+/g, ' ').trim();
        // scanned page (no text layer): OCR it
        if (t.replace(/\s/g, '').length < 20 && ocrOn) {
          if (ocr.pages < ocrMax) {
            try { const r = await DF.ocr.pdfPage(page); ocr.pages++; if (r.text) { t = r.text; ocr.withText++; } }
            catch (e) { ocr.error = e.message; if (/not installed|blocked|failed to start/.test(e.message)) ocrOn = false; }
          } else ocr.skipped++;
        }
        pages.push({ page: i, label: 'Page ' + i, text: t });
        page.cleanup();
        if (i % 5 === 0) await U.yieldUI();
      }
      let meta = {};
      try {
        const md = await doc.getMetadata(); const info = md.info || {};
        meta = { title: info.Title || null, author: info.Author || null, created: pdfDate(info.CreationDate), modified: pdfDate(info.ModDate) };
      } catch (e) { /* metadata optional */ }
      meta.pageCount = doc.numPages;
      const text = pages.map(p => p.text).join('\n');
      let method = 'pdf';
      if (ocr.pages) method = `pdf + OCR (${ocr.pages} page${ocr.pages > 1 ? 's' : ''}${ocr.skipped ? `, ${ocr.skipped} more not OCR'd: limit` : ''})`;
      else if (!text.trim()) method = ocr.error ? `pdf (no text layer — OCR failed: ${ocr.error})` : 'pdf (no text layer — OCR off)';
      return { text, pages, meta, method };
    } finally { doc.destroy(); }
  }

  function dxf(buf) {
    const lines = decodeText(new Uint8Array(buf)).split(/\r?\n/);
    const out = [];
    for (let i = 0; i < lines.length - 1; i++) {
      const code = lines[i].trim();
      if (code === '1' || code === '3') {
        const v = lines[i + 1].replace(/\\P/g, ' ').replace(/\\[A-Za-z][^;]*;/g, '').replace(/[{}]/g, '').trim();
        if (v) out.push(v);
        i++;
      }
    }
    return { text: out.join('\n'), pages: null, meta: {}, method: 'dxf text entities' };
  }

  /** File extensions whose text this module can extract. Others are indexed by metadata only, WITHOUT reading the file. */
  const EXTRACTABLE = new Set(['pdf', 'doc', 'docx', 'docm', 'xls', 'xlsx', 'xlsm', 'pptx', 'dxf', 'txt', 'csv', 'md', 'log', 'json', 'xml', 'ini', 'cfg', 'tsv', 'html', 'htm',
    'png', 'jpg', 'jpeg', 'gif', 'bmp', 'tif', 'tiff', 'webp']); // images: OCR (when enabled)

  /** Extract from a File/Blob. Never throws: failures return method 'error'. */
  async function extract(file, name, opts = {}) {
    const ext = U.extOf(name);
    const cfg = DF.settings.get().indexing;
    if (!EXTRACTABLE.has(ext)) return { text: '', pages: null, meta: {}, method: 'metadata-only' };
    if (file.size > cfg.maxExtractBytes) return { text: '', pages: null, meta: {}, method: 'metadata-only (file too large)' };
    try {
      const buf = opts.buffer || await file.arrayBuffer();
      switch (ext) {
        case 'pdf': return await pdf(buf, opts);
        case 'docx': case 'docm': return await docx(buf);
        case 'doc': return DF.legacyOffice.doc(buf);
        case 'xls': return DF.legacyOffice.xls(buf, opts);
        case 'png': case 'jpg': case 'jpeg': case 'gif': case 'bmp': case 'tif': case 'tiff': case 'webp': {
          if (!(DF.ocr && DF.ocr.enabled())) return { text: '', pages: null, meta: {}, method: 'metadata-only (OCR off)' };
          const r = await DF.ocr.image(buf, ext);
          const method = r.tooSmall ? 'image (too small for OCR)' : r.dropped ? `OCR (low confidence ${r.conf}%, text discarded)` : r.text ? `OCR (confidence ${r.conf}%)` : 'OCR (no text found)';
          return { text: r.text, pages: null, meta: {}, method };
        }
        case 'xlsx': case 'xlsm': return await xlsx(buf, opts);
        case 'pptx': return await pptx(buf);
        case 'dxf': return dxf(buf);
        case 'txt': case 'csv': case 'md': case 'log': case 'json': case 'xml': case 'ini': case 'cfg': case 'tsv':
          return { text: decodeText(new Uint8Array(buf)), pages: null, meta: {}, method: 'text' };
        case 'html': case 'htm':
          return { text: stripTags(decodeText(new Uint8Array(buf)).replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')), pages: null, meta: {}, method: 'html' };
        default: {
          const t = DF.util.typeOfExt(ext);
          const why = t === 'cad' ? 'metadata-only (CAD metadata planned)' : 'metadata-only (unsupported format)';
          return { text: '', pages: null, meta: {}, method: why };
        }
      }
    } catch (e) {
      if (e.name === 'AbortError' || (opts.signal && opts.signal.aborted)) throw new DOMException('Cancelled', 'AbortError');
      DF.log.warn('extract', `Extraction failed for ${name}: ${e.message}`);
      return { text: '', pages: null, meta: {}, method: 'error', error: e.message };
    }
  }

  DF.extractors = { EXTRACTABLE, extract, xlsx, decodeText, stripTags, pdfDate };
})();
