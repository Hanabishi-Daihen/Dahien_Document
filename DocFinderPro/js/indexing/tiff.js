/* Minimal TIFF decoder for previews (Edge / Chrome cannot display TIFF themselves).
 * Reads the first page. Supported: uncompressed, PackBits, LZW, Deflate, CCITT Group 4 (typical for scanned
 * drawings) and Group 3 1-D; bilevel / grey / palette / RGB(A), 1–16 bits per sample, strips or tiles,
 * horizontal predictor. Not supported: JPEG-compressed TIFF, separate colour planes, CCITT G3 2-D
 * (the preview then says so and the user downloads the file).
 * Very large scans are reduced while decoding (a block turns black if any pixel in it is black, so thin
 * lines of a drawing survive). */
(function () {
  'use strict';
  const MAX_PIXELS = 16e6;

  // ---------------- IFD ----------------
  function readIfd(buf) {
    const dv = new DataView(buf);
    const bo = dv.getUint16(0);
    const le = bo === 0x4949; if (!le && bo !== 0x4d4d) throw new Error('Not a TIFF file');
    if (dv.getUint16(2, le) === 43) throw new Error('BigTIFF is not supported for preview');
    const off = dv.getUint32(4, le);
    const n = dv.getUint16(off, le);
    const SZ = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 16: 8 };
    const tags = {};
    for (let i = 0; i < n; i++) {
      const e = off + 2 + i * 12;
      const tag = dv.getUint16(e, le), type = dv.getUint16(e + 2, le), count = dv.getUint32(e + 4, le);
      const size = (SZ[type] || 1) * count;
      const p = size <= 4 ? e + 8 : dv.getUint32(e + 8, le);
      const vals = [];
      for (let k = 0; k < count && k < 1 << 20; k++) {
        if (type === 3 || type === 8) vals.push(dv.getUint16(p + k * 2, le));
        else if (type === 4 || type === 9) vals.push(dv.getUint32(p + k * 4, le));
        else if (type === 5) vals.push(dv.getUint32(p + k * 8, le) / (dv.getUint32(p + k * 8 + 4, le) || 1));
        else vals.push(dv.getUint8(p + k));
      }
      tags[tag] = vals;
    }
    return { tags, le };
  }

  // ---------------- decompressors ----------------
  function packbits(src, outLen) {
    const out = new Uint8Array(outLen); let i = 0, o = 0;
    while (i < src.length && o < outLen) {
      const n = (src[i++] << 24) >> 24;
      if (n >= 0) { for (let k = 0; k <= n && o < outLen; k++) out[o++] = src[i++]; }
      else if (n !== -128) { const v = src[i++]; for (let k = 0; k < 1 - n && o < outLen; k++) out[o++] = v; }
    }
    return out;
  }

  function lzw(src, outLen) {
    const out = new Uint8Array(outLen); let o = 0;
    const dict = []; for (let i = 0; i < 256; i++) dict[i] = [i];
    let width = 9, bitPos = 0, prev = null;
    const read = () => {
      let v = 0;
      for (let k = 0; k < width; k++) { const byte = src[bitPos >> 3]; if (byte === undefined) return 257; v = (v << 1) | ((byte >> (7 - (bitPos & 7))) & 1); bitPos++; }
      return v;
    };
    let next = 258;
    for (;;) {
      const code = read();
      if (code === 257) break;
      if (code === 256) { dict.length = 258; next = 258; width = 9; prev = null; continue; }
      let entry;
      if (code < next && dict[code]) entry = dict[code];
      else if (prev) entry = prev.concat(prev[0]);
      else break;
      for (let k = 0; k < entry.length && o < outLen; k++) out[o++] = entry[k];
      if (prev) { dict[next++] = prev.concat(entry[0]); }
      prev = entry;
      if (next + 1 >= 1 << width && width < 12) width++;      // TIFF "early change"
      if (o >= outLen) break;
    }
    return out;
  }

  async function inflate(src) {
    const ds = new DecompressionStream('deflate');
    const stream = new Blob([src]).stream().pipeThrough(ds);
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  // ---------------- CCITT (Modified Huffman run lengths + Group 4 2-D modes) ----------------
  const WHITE = `0:00110101 1:000111 2:0111 3:1000 4:1011 5:1100 6:1110 7:1111 8:10011 9:10100 10:00111 11:01000 12:001000 13:000011 14:110100 15:110101 16:101010 17:101011 18:0100111 19:0001100 20:0001000 21:0010111 22:0000011 23:0000100 24:0101000 25:0101011 26:0010011 27:0100100 28:0011000 29:00000010 30:00000011 31:00011010 32:00011011 33:00010010 34:00010011 35:00010100 36:00010101 37:00010110 38:00010111 39:00101000 40:00101001 41:00101010 42:00101011 43:00101100 44:00101101 45:00000100 46:00000101 47:00001010 48:00001011 49:01010010 50:01010011 51:01010100 52:01010101 53:00100100 54:00100101 55:01011000 56:01011001 57:01011010 58:01011011 59:01001010 60:01001011 61:00110010 62:00110011 63:00110100 64:11011 128:10010 192:010111 256:0110111 320:00110110 384:00110111 448:01100100 512:01100101 576:01101000 640:01100111 704:011001100 768:011001101 832:011010010 896:011010011 960:011010100 1024:011010101 1088:011010110 1152:011010111 1216:011011000 1280:011011001 1344:011011010 1408:011011011 1472:010011000 1536:010011001 1600:010011010 1664:011000 1728:010011011`;
  const BLACK = `0:0000110111 1:010 2:11 3:10 4:011 5:0011 6:0010 7:00011 8:000101 9:000100 10:0000100 11:0000101 12:0000111 13:00000100 14:00000111 15:000011000 16:0000010111 17:0000011000 18:0000001000 19:00001100111 20:00001101000 21:00001101100 22:00000110111 23:00000101000 24:00000010111 25:00000011000 26:000011001010 27:000011001011 28:000011001100 29:000011001101 30:000001101000 31:000001101001 32:000001101010 33:000001101011 34:000011010010 35:000011010011 36:000011010100 37:000011010101 38:000011010110 39:000011010111 40:000001101100 41:000001101101 42:000011011010 43:000011011011 44:000001010100 45:000001010101 46:000001010110 47:000001010111 48:000001100100 49:000001100101 50:000001010010 51:000001010011 52:000000100100 53:000000110111 54:000000111000 55:000000100111 56:000000101000 57:000001011000 58:000001011001 59:000000101011 60:000000101100 61:000001011010 62:000001100110 63:000001100111 64:0000001111 128:000011001000 192:000011001001 256:000001011011 320:000000110011 384:000000110100 448:000000110101 512:0000001101100 576:0000001101101 640:0000001001010 704:0000001001011 768:0000001001100 832:0000001001101 896:0000001110010 960:0000001110011 1024:0000001110100 1088:0000001110101 1152:0000001110110 1216:0000001110111 1280:0000001010010 1344:0000001010011 1408:0000001010100 1472:0000001010101 1536:0000001011010 1600:0000001011011 1664:0000001100100 1728:0000001100101`;
  const EXT = `1792:00000001000 1856:00000001100 1920:00000001101 1984:000000010010 2048:000000010011 2112:000000010100 2176:000000010101 2240:000000010110 2304:000000010111 2368:000000011100 2432:000000011101 2496:000000011110 2560:000000011111`;
  const table = (s) => { const m = new Map(); for (const p of (s + ' ' + EXT).split(/\s+/)) { const [v, c] = p.split(':'); m.set((c.length << 16) | parseInt(c, 2), +v); } return m; };
  let TW = null, TB = null;

  function bitReader(src, reverse) {
    let pos = 0;
    const bit = () => { const b = src[pos >> 3]; if (b === undefined) { pos++; return -1; } const v = reverse ? (b >> (pos & 7)) & 1 : (b >> (7 - (pos & 7))) & 1; pos++; return v; };
    return { bit, get pos() { return pos; }, set pos(p) { pos = p; }, end: () => pos >= src.length * 8, align: () => { pos = (pos + 7) & ~7; } };
  }
  function runLength(br, black) {
    const t = black ? TB : TW; let total = 0;
    for (;;) {
      let code = 0, len = 0, v;
      for (;;) {
        const b = br.bit(); if (b < 0) throw new Error('CCITT data ended early');
        code = (code << 1) | b; len++;
        v = t.get((len << 16) | code);
        if (v !== undefined) break;
        if (len > 13) throw new Error('Bad CCITT run-length code');
      }
      total += v;
      if (v < 64) return total;
    }
  }
  /** Group 4 (T.6): returns each row as its list of colour-change positions. */
  function g4(src, W, H, reverse) {
    if (!TW) { TW = table(WHITE); TB = table(BLACK); }
    const br = bitReader(src, reverse);
    const rows = [];
    let ref = [W, W];
    for (let y = 0; y < H; y++) {
      const cur = []; let a0 = -1, color = 0;
      while (a0 < W) {
        // b1: first change on the reference line right of a0 with the opposite colour; b2: the next one
        let i = 0; while (i < ref.length && (ref[i] <= a0 || (i & 1) !== color)) i++;
        const b1 = i < ref.length ? ref[i] : W, b2 = i + 1 < ref.length ? ref[i + 1] : W;
        // read the mode code bit by bit
        const p = br.pos; let mode = null, d = 0;
        if (br.bit() === 1) mode = 'V', d = 0;
        else {
          br.pos = p;
          const peek = (n) => { const q = br.pos; let v = 0; for (let k = 0; k < n; k++) { const b = br.bit(); v = (v << 1) | (b < 0 ? 0 : b); } br.pos = q; return v; };
          if (peek(3) === 0b011) { br.pos += 3; mode = 'V'; d = 1; }
          else if (peek(3) === 0b010) { br.pos += 3; mode = 'V'; d = -1; }
          else if (peek(3) === 0b001) { br.pos += 3; mode = 'H'; }
          else if (peek(4) === 0b0001) { br.pos += 4; mode = 'P'; }
          else if (peek(6) === 0b000011) { br.pos += 6; mode = 'V'; d = 2; }
          else if (peek(6) === 0b000010) { br.pos += 6; mode = 'V'; d = -2; }
          else if (peek(7) === 0b0000011) { br.pos += 7; mode = 'V'; d = 3; }
          else if (peek(7) === 0b0000010) { br.pos += 7; mode = 'V'; d = -3; }
          else if (peek(12) === 1) { return fill(rows, H, W); }          // EOFB
          else throw new Error('Unsupported CCITT code (extension or corrupt data)');
        }
        if (mode === 'P') { a0 = b2; continue; }
        if (mode === 'H') {
          const start = a0 < 0 ? 0 : a0;
          const r1 = runLength(br, color === 1), r2 = runLength(br, color !== 1);
          const a1 = Math.min(W, start + r1), a2 = Math.min(W, a1 + r2);
          cur.push(a1, a2); a0 = a2; continue;
        }
        const a1 = Math.max(0, Math.min(W, b1 + d));
        cur.push(a1); a0 = a1; color ^= 1;
      }
      rows.push(cur);
      ref = cur.concat([W, W]);
    }
    return rows;
  }
  /** Group 3 one-dimensional (Modified Huffman): rows of alternating white/black runs. */
  function g3(src, W, H, reverse, byteAligned) {
    if (!TW) { TW = table(WHITE); TB = table(BLACK); }
    const br = bitReader(src, reverse); const rows = [];
    for (let y = 0; y < H && !br.end(); y++) {
      // skip EOL (000000000001) if present
      const p = br.pos; let z = 0; while (br.bit() === 0 && z < 40) z++;
      if (z >= 11) { /* EOL consumed */ } else br.pos = p;
      const cur = []; let x = 0, black = false;
      while (x < W) { x = Math.min(W, x + runLength(br, black)); cur.push(x); black = !black; }
      if (cur[cur.length - 1] === W) cur.pop();
      rows.push(cur);
      if (byteAligned) br.align();
    }
    return fill(rows, H, W);
  }
  function fill(rows, H) { while (rows.length < H) rows.push([]); return rows; }

  // ---------------- decode ----------------
  async function decode(buf, opts = {}) {
    const { tags, le } = readIfd(buf);
    const t = (k, d) => (tags[k] ? tags[k][0] : d);
    const W = t(256), H = t(257);
    if (!W || !H) throw new Error('TIFF has no image size');
    const comp = t(259, 1), photo = t(262, 1), spp = t(277, 1), bps = (tags[258] || [1])[0], planar = t(284, 1), pred = t(317, 1), fillOrder = t(266, 1);
    if (comp === 6 || comp === 7) throw new Error('JPEG-compressed TIFF cannot be previewed — download to open it');
    if (planar === 2 && spp > 1) throw new Error('TIFF with separate colour planes cannot be previewed');
    if (![1, 2, 3, 4, 5, 8, 32773, 32946].includes(comp)) throw new Error('TIFF compression ' + comp + ' cannot be previewed');
    const tiled = !!tags[322];
    const tw = tiled ? t(322) : W, th = tiled ? t(323) : t(278, H);
    const offs = tiled ? tags[324] : tags[273], cnts = tiled ? tags[325] : tags[279];
    if (!offs) throw new Error('TIFF has no image data');
    const scale = Math.max(1, Math.ceil(Math.sqrt((W * H) / (opts.maxPixels || MAX_PIXELS))));
    const OW = Math.ceil(W / scale), OH = Math.ceil(H / scale);
    const out = new Uint8ClampedArray(OW * OH * 4).fill(255);
    const bilevel = bps === 1;
    const bytesPerRow = Math.ceil((tw * spp * bps) / 8);
    const palette = tags[320];
    const g3opts = t(292, 0);
    const across = tiled ? Math.ceil(W / tw) : 1;

    const put = (x, y, r, g, b, a) => {
      if (x >= W || y >= H) return;
      const ox = (x / scale) | 0, oy = (y / scale) | 0, o = (oy * OW + ox) * 4;
      if (scale > 1 && bilevel) { if (r < out[o]) { out[o] = r; out[o + 1] = g; out[o + 2] = b; } return; }
      if (scale > 1 && (x % scale || y % scale)) return;
      out[o] = r; out[o + 1] = g; out[o + 2] = b; out[o + 3] = a;
    };
    const max = (1 << Math.min(bps, 16)) - 1;
    const sample = (row, i) => {
      if (bps === 8) return row[i];
      if (bps === 16) return row[i * 2 + (le ? 1 : 0)];      // high byte approximation
      const bit = i * bps, byte = row[bit >> 3], shift = 8 - bps - (bit & 7);
      return ((byte >> shift) & ((1 << bps) - 1)) * 255 / max;
    };
    const rawIndex = (row, i) => (bps === 8 ? row[i] : bps === 16 ? (le ? (row[i * 2] | (row[i * 2 + 1] << 8)) : ((row[i * 2] << 8) | row[i * 2 + 1])) : (row[(i * bps) >> 3] >> (8 - bps - ((i * bps) & 7))) & ((1 << bps) - 1));

    for (let s = 0; s < offs.length; s++) {
      const ox0 = tiled ? (s % across) * tw : 0, oy0 = tiled ? Math.floor(s / across) * th : s * th;
      if (oy0 >= H) break;
      const rows = tiled ? th : Math.min(th, H - oy0);
      const src = new Uint8Array(buf, offs[s], Math.min(cnts ? cnts[s] : buf.byteLength - offs[s], buf.byteLength - offs[s]));
      if (comp === 2 || comp === 3 || comp === 4) {
        let runs;
        if (comp === 4) runs = g4(src, tw, rows, fillOrder === 2);
        else if (comp === 3) { if (g3opts & 1) throw new Error('CCITT Group 3 2-D TIFF cannot be previewed'); runs = g3(src, tw, rows, fillOrder === 2, false); }
        else runs = g3(src, tw, rows, fillOrder === 2, true);
        // CCITT "white" runs are 0-bits: white on paper for WhiteIsZero (the usual case), black for BlackIsZero
        const inkOn = photo === 1 ? false : true;
        for (let y = 0; y < rows; y++) {
          const ch = runs[y]; let x = 0, black = false;
          for (let k = 0; k <= ch.length; k++) {
            const end = k < ch.length ? ch[k] : tw;
            if (black === inkOn) for (let xx = x; xx < end; xx++) put(ox0 + xx, oy0 + y, 0, 0, 0, 255);
            x = end; black = !black;
          }
        }
        if (s % 4 === 3) await new Promise(r => setTimeout(r));
        continue;
      }
      const len = bytesPerRow * rows;
      let data = comp === 1 ? src : comp === 32773 ? packbits(src, len) : comp === 5 ? lzw(src, len) : await inflate(src);
      if (fillOrder === 2) data = data.map(b => { let r = 0; for (let k = 0; k < 8; k++) r = (r << 1) | ((b >> k) & 1); return r; });
      for (let y = 0; y < rows; y++) {
        const row = data.subarray(y * bytesPerRow, (y + 1) * bytesPerRow);
        if (pred === 2 && bps === 8) for (let i = spp; i < tw * spp; i++) row[i] = (row[i] + row[i - spp]) & 255;
        for (let x = 0; x < tw; x++) {
          if (photo === 3 && palette) {
            const n = palette.length / 3, idx = rawIndex(row, x);
            put(ox0 + x, oy0 + y, palette[idx] >> 8, palette[n + idx] >> 8, palette[2 * n + idx] >> 8, 255);
          } else if (spp >= 3) {
            put(ox0 + x, oy0 + y, sample(row, x * spp), sample(row, x * spp + 1), sample(row, x * spp + 2), spp >= 4 ? sample(row, x * spp + 3) : 255);
          } else {
            let v = sample(row, x * spp); if (photo === 0) v = 255 - v;
            put(ox0 + x, oy0 + y, v, v, v, 255);
          }
        }
      }
      if (s % 8 === 7) await new Promise(r => setTimeout(r));
    }
    return { width: OW, height: OH, fullWidth: W, fullHeight: H, scale, rgba: out };
  }

  /** TIFF bytes → PNG Blob (for an <img>), plus the sizes. */
  async function toPng(buf, opts) {
    const img = await decode(buf, opts);
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
    c.getContext('2d').putImageData(new ImageData(img.rgba, img.width, img.height), 0, 0);
    const blob = await new Promise((res, rej) => c.toBlob(b => (b ? res(b) : rej(new Error('Could not draw the TIFF'))), 'image/png'));
    return { blob, width: img.fullWidth, height: img.fullHeight, scale: img.scale };
  }

  DF.tiff = { decode, toPng, readIfd };
})();
