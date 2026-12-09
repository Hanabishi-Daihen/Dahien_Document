/* Minimal ZIP reader for Office Open XML (docx/xlsx/pptx) using the browser's
 * native DecompressionStream('deflate-raw'). No external dependency. */
(function () {
  'use strict';

  async function inflateRaw(bytes) {
    const ds = new DecompressionStream('deflate-raw');
    const stream = new Blob([bytes]).stream().pipeThrough(ds);
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  async function open(arrayBuffer) {
    const buf = new Uint8Array(arrayBuffer);
    const dv = new DataView(arrayBuffer);
    // find End Of Central Directory (signature 0x06054b50) scanning backwards
    let eocd = -1;
    for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('Not a ZIP file');
    const count = dv.getUint16(eocd + 10, true);
    let p = dv.getUint32(eocd + 16, true);
    const entries = new Map();
    const dec = new TextDecoder();
    for (let i = 0; i < count; i++) {
      if (dv.getUint32(p, true) !== 0x02014b50) break;
      const method = dv.getUint16(p + 10, true);
      const csize = dv.getUint32(p + 20, true);
      const usize = dv.getUint32(p + 24, true);
      const nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
      const lho = dv.getUint32(p + 42, true);
      const name = dec.decode(buf.subarray(p + 46, p + 46 + nlen));
      entries.set(name, { name, method, csize, usize, lho });
      p += 46 + nlen + xlen + clen;
    }
    return {
      names: () => Array.from(entries.keys()),
      has: (n) => entries.has(n),
      async read(name) {
        const e = entries.get(name); if (!e) return null;
        if (e.usize > 300 * 1024 * 1024) throw new Error('ZIP entry too large');
        const nlen = dv.getUint16(e.lho + 26, true), xlen = dv.getUint16(e.lho + 28, true);
        const start = e.lho + 30 + nlen + xlen;
        const data = buf.subarray(start, start + e.csize);
        if (e.method === 0) return data;
        if (e.method === 8) return inflateRaw(data);
        throw new Error('Unsupported ZIP compression method ' + e.method);
      },
      async readText(name) { const b = await this.read(name); return b ? new TextDecoder('utf-8').decode(b) : null; }
    };
  }

  DF.zip = { open, supported: typeof DecompressionStream !== 'undefined' };
})();
