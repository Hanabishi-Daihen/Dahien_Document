/* Readers for legacy binary Office files (Office 97–2003), pure JavaScript, no dependencies:
 *   - OLE2 / Compound File Binary container ([MS-CFB])
 *   - Word 97–2003 .doc text via the piece table ([MS-DOC])
 *   - Excel 97–2003 .xls (BIFF8) cell values ([MS-XLS])
 *   - SummaryInformation property set (title, author, dates)
 * Files are only read, never written. Content is UNTRUSTED data, like every extractor output.
 * Encrypted files and pre-97 formats (Word 6/95, Excel 5/95) are reported as unsupported. */
(function () {
  'use strict';

  const ENDOFCHAIN = 0xFFFFFFFE, FREESECT = 0xFFFFFFFF, NOSTREAM = 0xFFFFFFFF;
  const MAX_SECTORS = 1 << 22; // guard against corrupt chains (≈ 2 GB at 512-byte sectors)

  /* ---------- OLE2 container ---------- */
  function cfb(buf) {
    const u8 = new Uint8Array(buf);
    const dv = new DataView(buf instanceof ArrayBuffer ? buf : u8.buffer, u8.byteOffset, u8.byteLength);
    const SIG = [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1];
    if (u8.length < 512 || SIG.some((b, i) => u8[i] !== b)) throw new Error('not an OLE2 (Office 97–2003) file');
    const secSize = 1 << dv.getUint16(0x1E, true);
    const miniSize = 1 << dv.getUint16(0x20, true);
    if (secSize !== 512 && secSize !== 4096) throw new Error('bad sector size');
    const nFat = dv.getUint32(0x2C, true);
    const dirStart = dv.getUint32(0x30, true);
    const miniCutoff = dv.getUint32(0x38, true);
    const miniFatStart = dv.getUint32(0x3C, true);
    let difatSec = dv.getUint32(0x44, true);
    const nDifat = dv.getUint32(0x48, true);
    const nSectors = Math.floor((u8.length - secSize) / secSize) + 1;
    const off = (s) => (s + 1) * secSize;
    const u32 = (o) => (o + 4 <= u8.length ? dv.getUint32(o, true) : FREESECT);

    // FAT sector list from the header DIFAT plus DIFAT sectors
    const fatSecs = [];
    for (let i = 0; i < 109 && fatSecs.length < nFat; i++) { const s = u32(0x4C + i * 4); if (s < nSectors) fatSecs.push(s); }
    for (let k = 0; k < nDifat && difatSec < nSectors && fatSecs.length < nFat; k++) {
      const per = secSize / 4 - 1;
      for (let i = 0; i < per && fatSecs.length < nFat; i++) { const s = u32(off(difatSec) + i * 4); if (s < nSectors) fatSecs.push(s); }
      difatSec = u32(off(difatSec) + per * 4);
    }
    const perSec = secSize / 4;
    const fat = new Uint32Array(fatSecs.length * perSec);
    fatSecs.forEach((s, i) => { for (let j = 0; j < perSec; j++) fat[i * perSec + j] = u32(off(s) + j * 4); });

    function chain(start, table) {
      const out = []; const seen = new Set();
      for (let s = start; s !== ENDOFCHAIN && s !== FREESECT; s = table[s]) {
        if (s >= table.length || seen.has(s) || out.length > MAX_SECTORS) throw new Error('corrupt sector chain');
        seen.add(s); out.push(s);
      }
      return out;
    }
    function readBig(start, size) {
      if (size > u8.length) throw new Error('corrupt stream size');
      const secs = chain(start, fat);
      const out = new Uint8Array(size == null ? secs.length * secSize : size);
      let p = 0;
      for (const s of secs) {
        if (p >= out.length) break;
        const o = off(s); const n = Math.min(secSize, out.length - p, Math.max(0, u8.length - o));
        out.set(u8.subarray(o, o + n), p); p += secSize;
      }
      return out;
    }

    // directory
    const dirBytes = readBig(dirStart);
    const entries = [];
    for (let o = 0; o + 128 <= dirBytes.length; o += 128) {
      const e = new DataView(dirBytes.buffer, o, 128);
      const nameLen = Math.min(64, e.getUint16(64, true));
      let name = '';
      for (let i = 0; i + 2 < nameLen; i += 2) name += String.fromCharCode(e.getUint16(i, true));
      entries.push({ name, type: dirBytes[o + 66], left: e.getUint32(68, true), right: e.getUint32(72, true),
        child: e.getUint32(76, true), start: e.getUint32(116, true), size: e.getUint32(120, true) });
    }
    const root = entries[0];
    if (!root || root.type !== 5) throw new Error('missing root entry');

    let miniStream = null, miniFat = null;
    function readStream(e) {
      if (e.size > u8.length) throw new Error('corrupt stream size');
      if (e.size >= miniCutoff) return readBig(e.start, e.size);
      if (!miniStream) {
        miniStream = readBig(root.start, root.size);
        const mf = miniFatStart === ENDOFCHAIN ? new Uint8Array(0) : readBig(miniFatStart);
        miniFat = new Uint32Array(mf.buffer, 0, mf.length >> 2);
      }
      const out = new Uint8Array(e.size); let p = 0;
      for (const s of chain(e.start, miniFat)) {
        if (p >= e.size) break;
        const o = s * miniSize; const n = Math.min(miniSize, e.size - p);
        out.set(miniStream.subarray(o, o + n), p); p += miniSize;
      }
      return out;
    }

    // top-level streams only (embedded objects live in sub-storages and are ignored)
    const top = new Map(); const seen = new Set();
    (function walk(i) {
      if (i === NOSTREAM || i >= entries.length || seen.has(i)) return;
      seen.add(i); const e = entries[i];
      walk(e.left); walk(e.right);
      if (e.type === 2) top.set(e.name, e);
    })(root.child);

    return {
      has: (n) => top.has(n),
      read: (n) => { const e = top.get(n); return e ? readStream(e) : null; },
      names: () => [...top.keys()]
    };
  }

  /* ---------- helpers ---------- */
  const decoderFor = (cp) => {
    const label = cp === 65001 ? 'utf-8' : cp === 1200 ? 'utf-16le' : cp === 874 ? 'windows-874' : cp >= 1250 && cp <= 1258 ? 'windows-' + cp : 'windows-1252';
    try { return new TextDecoder(label); } catch (e) { return new TextDecoder('windows-1252'); }
  };
  const utf16 = new TextDecoder('utf-16le');
  const latin1 = new TextDecoder('latin1');

  function filetime(dv, o) {
    const lo = dv.getUint32(o, true), hi = dv.getUint32(o + 4, true);
    const ms = (hi * 4294967296 + lo) / 10000 - 11644473600000;
    if (!(ms > 0) || ms > 4102444800000) return null; // before 1970 or after 2100: treat as unset
    return new Date(ms).toISOString();
  }

  /** \x05SummaryInformation → {title, author, lastModifiedBy, created, modified, pageCount} */
  function summaryInfo(bytes) {
    const out = {};
    if (!bytes || bytes.length < 48) return out;
    try {
      const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const sec = dv.getUint32(44, true);
      const count = dv.getUint32(sec + 4, true);
      const props = [];
      for (let i = 0; i < Math.min(count, 200); i++) props.push([dv.getUint32(sec + 8 + i * 8, true), sec + dv.getUint32(sec + 12 + i * 8, true)]);
      let dec = decoderFor(1252);
      const cpProp = props.find(p => p[0] === 1);
      if (cpProp && dv.getUint32(cpProp[1], true) === 2) dec = decoderFor(dv.getUint16(cpProp[1] + 4, true));
      const str = (o) => { const n = Math.min(dv.getUint32(o + 4, true), 4096); return dec.decode(bytes.subarray(o + 8, o + 8 + n)).replace(/\0+$/, '').trim() || null; };
      for (const [id, o] of props) {
        const vt = dv.getUint32(o, true) & 0xFFFF;
        if (vt === 0x1E && id === 2) out.title = str(o);
        else if (vt === 0x1E && id === 4) out.author = str(o);
        else if (vt === 0x1E && id === 8) out.lastModifiedBy = str(o);
        else if (vt === 0x1E && id === 9) out.revision = str(o);
        else if (vt === 0x40 && id === 12) out.created = filetime(dv, o + 4);
        else if (vt === 0x40 && id === 13) out.modified = filetime(dv, o + 4);
        else if (vt === 3 && id === 14) out.pageCount = dv.getInt32(o + 4, true) || undefined;
      }
    } catch (e) { /* metadata is optional */ }
    return out;
  }

  /* ---------- Word 97–2003 ---------- */
  function cleanWord(t) {
    // fields: \x13 instruction \x14 result \x15 → keep result only (nested fields handled by a stack)
    let out = ''; const stack = [];
    for (let i = 0; i < t.length; i++) {
      const c = t.charCodeAt(i);
      if (c === 0x13) { stack.push(true); continue; }
      if (c === 0x14) { if (stack.length) stack[stack.length - 1] = false; continue; }
      if (c === 0x15) { stack.pop(); continue; }
      if (stack.length && stack[stack.length - 1]) continue; // inside field instruction
      if (c === 0x0D || c === 0x0B || c === 0x0C || c === 0x0E) out += '\n';
      else if (c === 0x07) { if (t.charCodeAt(i + 1) === 0x07) { out += '\n'; i++; } else out += '\t'; } // cell end / row end
      else if (c === 0x09) out += '\t';
      else if (c === 0x1E) out += '-';
      else if (c === 0x1F || c < 0x20 || c === 0xFFFF) continue; // soft hyphen, object anchors, pictures
      else out += t[i];
    }
    return out.replace(/\t\n/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  function doc(buf) {
    const f = cfb(buf);
    const wd = f.read('WordDocument');
    if (!wd) throw new Error('no WordDocument stream (not a Word 97–2003 file)');
    const dv = new DataView(wd.buffer, wd.byteOffset, wd.byteLength);
    if (dv.getUint16(0, true) !== 0xA5EC) throw new Error('bad Word header');
    const nFib = dv.getUint16(2, true);
    if (nFib < 101) throw new Error('Word 6/95 format is not supported (save it as .doc 97–2003 or .docx)');
    const flags = dv.getUint16(0x0A, true);
    if (flags & 0x0100) throw new Error('document is password-protected');
    const table = f.read(flags & 0x0200 ? '1Table' : '0Table');
    if (!table) throw new Error('missing table stream');
    // FIB: base(32) csw rgW cslw rgLw cbRgFcLcb rgFcLcb
    let p = 32; const csw = dv.getUint16(p, true); p += 2 + csw * 2;
    const cslw = dv.getUint16(p, true); p += 2;
    const rgLw = p; p += cslw * 4;
    p += 2; const rgFcLcb = p;
    const ccp = (i) => dv.getInt32(rgLw + i * 4, true);
    // main text, footnotes, headers, comments, endnotes, text boxes, header text boxes
    const ccpAll = [3, 4, 5, 7, 8, 9, 10].reduce((s, i) => s + Math.max(0, ccp(i)), 0);
    const fcClx = dv.getUint32(rgFcLcb + 33 * 8, true), lcbClx = dv.getUint32(rgFcLcb + 33 * 8 + 4, true);
    if (!lcbClx || fcClx + lcbClx > table.length) throw new Error('missing piece table');
    const tv = new DataView(table.buffer, table.byteOffset, table.byteLength);
    let q = fcClx; const end = fcClx + lcbClx;
    while (q < end && table[q] === 0x01) q += 3 + tv.getUint16(q + 1, true); // skip Prc (formatting)
    if (table[q] !== 0x02) throw new Error('bad piece table');
    const lcb = tv.getUint32(q + 1, true); const plc = q + 5;
    const n = Math.floor((lcb - 4) / 12);
    const cps = []; for (let i = 0; i <= n; i++) cps.push(tv.getUint32(plc + i * 4, true));
    const cp1252 = decoderFor(1252);
    let text = '';
    for (let i = 0; i < n && text.length < ccpAll + 1; i++) {
      const pcd = plc + (n + 1) * 4 + i * 8;
      const fcRaw = tv.getUint32(pcd + 2, true);
      const len = Math.min(cps[i + 1] - cps[i], ccpAll + 1 - text.length);
      if (len <= 0) continue;
      if (fcRaw & 0x40000000) { const fc = (fcRaw & 0x3FFFFFFF) >>> 1; text += cp1252.decode(wd.subarray(fc, fc + len)); }
      else { const fc = fcRaw & 0x3FFFFFFF; text += utf16.decode(wd.subarray(fc, fc + len * 2)); }
    }
    return { text: cleanWord(text), pages: null, meta: summaryInfo(f.read('\x05SummaryInformation')), method: 'doc (Word 97–2003)' };
  }

  /* ---------- Excel 97–2003 (BIFF8) ---------- */
  function rk(v) {
    let n = (v & 2) ? (v >> 2) : (() => { const b = new DataView(new ArrayBuffer(8)); b.setUint32(0, v & 0xFFFFFFFC); b.setUint32(4, 0); return b.getFloat64(0); })();
    if (v & 1) n /= 100;
    return n;
  }
  const num = (n) => Number.isInteger(n) ? String(n) : String(parseFloat(n.toPrecision(12)));
  const ERR = { 0: '#NULL!', 7: '#DIV/0!', 15: '#VALUE!', 23: '#REF!', 29: '#NAME?', 36: '#NUM!', 42: '#N/A' };

  function xls(buf, opts = {}) {
    const f = cfb(buf);
    const wb = f.read('Workbook') || f.read('WORKBOOK');
    if (!wb) { if (f.has('Book')) throw new Error('Excel 5/95 format is not supported (save it as .xls 97–2003 or .xlsx)'); throw new Error('no Workbook stream (not an Excel 97–2003 file)'); }
    const dv = new DataView(wb.buffer, wb.byteOffset, wb.byteLength);
    const maxCells = opts.maxCells || 2000000;

    // record list
    const recs = [];
    for (let p = 0; p + 4 <= wb.length;) {
      const type = dv.getUint16(p, true), len = dv.getUint16(p + 2, true);
      recs.push({ type, pos: p, off: p + 4, len: Math.min(len, wb.length - p - 4) });
      p += 4 + len;
    }

    // reads an XLUnicodeString that may continue into CONTINUE records (fresh flags byte per continuation)
    function reader(startRec) {
      let ri = startRec, o = recs[ri].off, endO = o + recs[ri].len;
      const nextRec = () => { ri++; if (ri >= recs.length || recs[ri].type !== 0x003C) throw new Error('truncated string'); o = recs[ri].off; endO = o + recs[ri].len; };
      return {
        u8() { if (o >= endO) nextRec(); return wb[o++]; },
        u16() { const a = this.u8(), b = this.u8(); return a | (b << 8); },
        u32() { const a = this.u16(), b = this.u16(); return (a | (b << 16)) >>> 0; },
        skip(n) { while (n > 0) { if (o >= endO) nextRec(); const k = Math.min(n, endO - o); o += k; n -= k; } },
        chars(cch, high) {
          let s = '';
          while (cch > 0) {
            if (o >= endO) { nextRec(); high = wb[o++] & 1; }
            const w = high ? 2 : 1; const k = Math.min(cch, Math.floor((endO - o) / w));
            if (k <= 0) { o = endO; continue; }
            s += (high ? utf16 : latin1).decode(wb.subarray(o, o + k * w)); o += k * w; cch -= k;
          }
          return s;
        },
        str(lenBytes) {
          const cch = lenBytes === 1 ? this.u8() : this.u16(); const fl = this.u8();
          const runs = (fl & 8) ? this.u16() : 0; const ext = (fl & 4) ? this.u32() : 0;
          const s = this.chars(cch, fl & 1);
          this.skip(runs * 4 + ext);
          return s;
        }
      };
    }

    const sst = []; const sheetAt = new Map(); const sheets = []; let cur = null; let cells = 0;
    let pendingFormula = null; let biffVer = 0;
    const put = (row, col, v) => {
      if (!cur || v === '' || v == null || cells >= maxCells) return;
      (cur.rows[row] || (cur.rows[row] = []))[col] = v; cells++;
    };
    for (let i = 0; i < recs.length; i++) {
      const r = recs[i]; const o = r.off;
      switch (r.type) {
        case 0x0809: { // BOF
          if (!biffVer) { biffVer = dv.getUint16(o, true); if (biffVer !== 0x0600) throw new Error('only Excel 97–2003 (BIFF8) is supported'); }
          if (sheetAt.has(r.pos)) { cur = { name: sheetAt.get(r.pos), rows: [] }; sheets.push(cur); }
          break;
        }
        case 0x002F: throw new Error('workbook is password-protected');
        case 0x0085: { // BOUNDSHEET
          const pos = dv.getUint32(o, true); const cch = wb[o + 6]; const fl = wb[o + 7];
          const name = (fl & 1) ? utf16.decode(wb.subarray(o + 8, o + 8 + cch * 2)) : latin1.decode(wb.subarray(o + 8, o + 8 + cch));
          if (wb[o + 5] === 0) sheetAt.set(pos, name); // worksheets only (skip charts, macro sheets)
          break;
        }
        case 0x00FC: { // SST
          const rd = reader(i); rd.skip(4); const uniq = rd.u32();
          try { for (let k = 0; k < uniq; k++) sst.push(rd.str(2)); } catch (e) { /* keep what was read */ }
          break;
        }
        case 0x00FD: put(dv.getUint16(o, true), dv.getUint16(o + 2, true), sst[dv.getUint32(o + 6, true)] || ''); break; // LABELSST
        case 0x0204: { const rd = reader(i); rd.skip(6); put(dv.getUint16(o, true), dv.getUint16(o + 2, true), rd.str(2)); break; } // LABEL
        case 0x0203: put(dv.getUint16(o, true), dv.getUint16(o + 2, true), num(dv.getFloat64(o + 6, true))); break; // NUMBER
        case 0x027E: put(dv.getUint16(o, true), dv.getUint16(o + 2, true), num(rk(dv.getInt32(o + 6, true)))); break; // RK
        case 0x00BD: { // MULRK
          const row = dv.getUint16(o, true); let col = dv.getUint16(o + 2, true);
          for (let p = o + 4; p + 6 <= o + r.len - 2; p += 6) put(row, col++, num(rk(dv.getInt32(p + 2, true))));
          break;
        }
        case 0x0205: { // BOOLERR
          const v = wb[o + 6], isErr = wb[o + 7];
          put(dv.getUint16(o, true), dv.getUint16(o + 2, true), isErr ? (ERR[v] || '#ERR') : (v ? 'TRUE' : 'FALSE'));
          break;
        }
        case 0x0006: { // FORMULA (cached value)
          const row = dv.getUint16(o, true), col = dv.getUint16(o + 2, true);
          if (dv.getUint16(o + 12, true) === 0xFFFF) {
            const t = wb[o + 6];
            if (t === 0) pendingFormula = [row, col];
            else if (t === 1) put(row, col, wb[o + 8] ? 'TRUE' : 'FALSE');
            else if (t === 2) put(row, col, ERR[wb[o + 8]] || '#ERR');
          } else put(row, col, num(dv.getFloat64(o + 6, true)));
          break;
        }
        case 0x0207: { // STRING (result of the preceding string formula)
          if (pendingFormula) { try { put(pendingFormula[0], pendingFormula[1], reader(i).str(2)); } catch (e) { /* ignore */ } pendingFormula = null; }
          break;
        }
        default: break;
      }
    }

    const pages = []; const tables = [];
    sheets.forEach((s, idx) => {
      const rows = []; for (let r = 0; r < s.rows.length; r++) rows.push(Array.from(s.rows[r] || [], c => c == null ? '' : c));
      while (rows.length && !rows[rows.length - 1].length) rows.pop();
      pages.push({ page: idx + 1, label: s.name, text: rows.map(r => r.join('\t')).join('\n') });
      if (opts.tables) tables.push({ name: s.name, rows: rows.slice(0, opts.maxRows || 200) });
    });
    return { text: pages.map(p => `[${p.label}]\n${p.text}`).join('\n\n'), pages, tables,
      meta: summaryInfo(f.read('\x05SummaryInformation')), method: 'xls (Excel 97–2003)' };
  }

  DF.legacyOffice = { cfb, doc, xls, summaryInfo };
})();
