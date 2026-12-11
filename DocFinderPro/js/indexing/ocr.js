/* OCR for scanned files (images, TIFF, PDF pages without a text layer), fully offline.
 * Engine: Tesseract (tesseract.js-core, WebAssembly) packed as JS files under assets/vendor/tesseract/
 * (see tools/vendor-tesseract.js), loaded on first use only and run in a Web Worker built from a Blob,
 * so the page stays responsive and nothing is downloaded from the internet.
 * Settings: indexing.ocr {enabled, languages, maxPdfPages, renderDpi, maxMegapixels, minConfidence, timeoutSeconds}.
 * OCR output is UNTRUSTED document text, like every extractor output. */
(function () {
  'use strict';
  const BASE = 'assets/vendor/tesseract/';

  const cfg = () => Object.assign({ enabled: false, languages: ['eng'], maxPdfPages: 30, renderDpi: 300, maxMegapixels: 16, minConfidence: 30, timeoutSeconds: 120 },
    (DF.settings.get().indexing || {}).ocr || {});
  const enabled = () => !!cfg().enabled;

  // Code inside the worker. The Tesseract core source is prepended, defining TesseractCore.
  const WORKER = `
let M = null, api = null;
async function gunzip(u8) {
  const s = new Blob([u8]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}
onmessage = async (e) => {
  const m = e.data;
  try {
    if (m.cmd === 'init') {
      M = await TesseractCore({ print() {}, printErr() {} });
      for (const code of Object.keys(m.langs)) M.FS.writeFile(code + '.traineddata', await gunzip(m.langs[code]));
      api = new M.TessBaseAPI();
      if (api.Init(null, Object.keys(m.langs).join('+'), 1) !== 0) throw new Error('language data could not be loaded');
      api.SetVariable('preserve_interword_spaces', '1');
      postMessage({ id: m.id, ok: true });
    } else if (m.cmd === 'ocr') {
      M.FS.writeFile('/input', new Uint8Array(m.png));
      if (api.SetImageFile(1, 0) === 1) throw new Error('image could not be read');
      api.Recognize(null);
      const text = api.GetUTF8Text(), conf = api.MeanTextConf();
      api.Clear(); M.FS.unlink('/input');
      postMessage({ id: m.id, ok: true, text, conf });
    }
  } catch (err) { postMessage({ id: m.id, ok: false, error: String((err && err.message) || err) }); }
};`;

  const loaded = new Set();
  function loadScript(src) {
    if (loaded.has(src)) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = () => { loaded.add(src); resolve(); };
      s.onerror = () => { s.remove(); reject(new Error('missing file ' + src)); };
      document.head.appendChild(s);
    });
  }

  function b64ToBytes(b64) {
    const bin = atob(b64); const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return u8;
  }

  let worker = null, workerLangs = '', starting = null, seq = 0, lastError = null;
  const pending = new Map();
  let queue = Promise.resolve();

  function kill(reason) {
    if (worker) worker.terminate();
    worker = null; workerLangs = ''; starting = null;
    for (const p of pending.values()) p.reject(new Error(reason));
    pending.clear();
  }

  function call(msg, transfer, timeoutMs) {
    return new Promise((resolve, reject) => {
      const id = ++seq;
      const timer = setTimeout(() => { pending.delete(id); kill('OCR timed out'); reject(new Error(`OCR timed out after ${Math.round(timeoutMs / 1000)} s`)); }, timeoutMs);
      pending.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v); }, reject: (e) => { clearTimeout(timer); reject(e); } });
      worker.postMessage(Object.assign({ id }, msg), transfer || []);
    });
  }

  async function start() {
    const c = cfg();
    const langs = (c.languages || []).filter(l => /^[a-z_]{3,12}$/.test(l));
    if (!langs.length) throw new Error('no OCR language selected');
    const key = langs.join('+');
    if (worker && workerLangs === key) return;
    if (starting && starting.key === key) return starting.p;
    kill('OCR restarted');
    const p = (async () => {
      try { await loadScript(BASE + 'core.js'); } catch (e) { throw new Error('OCR engine is not installed (assets/vendor/tesseract/core.js missing)'); }
      const data = {};
      for (const l of langs) {
        try { await loadScript(BASE + 'lang/' + l + '.js'); } catch (e) { throw new Error(`OCR language "${l}" is not installed (assets/vendor/tesseract/lang/${l}.js missing)`); }
        data[l] = b64ToBytes(self.DF_OCR_LANG[l]);
      }
      const url = URL.createObjectURL(new Blob([self.DF_OCR_CORE_SRC, '\n;\n', WORKER], { type: 'text/javascript' }));
      try { worker = new Worker(url); } catch (e) { throw new Error('the browser blocked the OCR worker (' + e.message + ')'); } finally { setTimeout(() => URL.revokeObjectURL(url), 10000); }
      worker.onmessage = (e) => { const p = pending.get(e.data.id); if (!p) return; pending.delete(e.data.id); e.data.ok ? p.resolve(e.data) : p.reject(new Error(e.data.error)); };
      worker.onerror = (e) => { e.preventDefault && e.preventDefault(); const m = 'OCR engine failed to start' + (e.message ? ': ' + e.message : ''); lastError = m; kill(m); };
      await call({ cmd: 'init', langs: data }, Object.values(data).map(u => u.buffer), 120000);
      workerLangs = key; lastError = null;
    })();
    starting = { key, p };
    try { await p; } catch (e) { lastError = e.message; kill(e.message); throw e; } finally { if (starting && starting.p === p) starting = null; }
  }

  /** Serialised: one page at a time (Tesseract is single-threaded; a queue keeps memory flat). */
  function recognizePng(png) {
    const job = queue.then(async () => {
      await start();
      const c = cfg();
      const r = await call({ cmd: 'ocr', png }, [png], Math.max(10, c.timeoutSeconds) * 1000);
      const text = (r.text || '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
      if (r.conf < c.minConfidence) return { text: '', conf: r.conf, dropped: !!text };
      return { text, conf: r.conf };
    });
    queue = job.catch(() => {});
    return job;
  }

  async function canvasPng(canvas) {
    const blob = await new Promise((res, rej) => canvas.toBlob(b => b ? res(b) : rej(new Error('canvas export failed')), 'image/png'));
    return blob.arrayBuffer();
  }

  /** OCR a canvas (e.g. a rendered PDF page). */
  async function canvas(cv) { return recognizePng(await canvasPng(cv)); }

  /** OCR an image file's bytes. TIFF goes through DF.tiff; other formats through the browser's decoder. */
  async function image(buf, ext) {
    const c = cfg();
    let png, w, h;
    if (ext === 'tif' || ext === 'tiff') {
      const t = await DF.tiff.toPng(buf, { maxPixels: c.maxMegapixels * 1e6 });
      png = await t.blob.arrayBuffer(); w = t.width; h = t.height;
    } else {
      const bmp = await createImageBitmap(new Blob([buf]));
      const s = Math.min(1, Math.sqrt(c.maxMegapixels * 1e6 / (bmp.width * bmp.height)));
      w = Math.max(1, Math.round(bmp.width * s)); h = Math.max(1, Math.round(bmp.height * s));
      const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
      const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(bmp, 0, 0, w, h);
      bmp.close && bmp.close();
      png = await canvasPng(cv);
    }
    if (w < 48 || h < 24) return { text: '', conf: 0, tooSmall: true };
    return recognizePng(png);
  }

  /** Render one pdf.js page to a canvas at the configured DPI (capped by maxMegapixels) and OCR it. */
  async function pdfPage(page) {
    const c = cfg();
    const vp1 = page.getViewport({ scale: 1 });
    let scale = c.renderDpi / 72;
    const px = vp1.width * vp1.height * scale * scale;
    if (px > c.maxMegapixels * 1e6) scale *= Math.sqrt(c.maxMegapixels * 1e6 / px);
    const vp = page.getViewport({ scale });
    const cv = document.createElement('canvas'); cv.width = Math.ceil(vp.width); cv.height = Math.ceil(vp.height);
    const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height);
    await page.render({ canvasContext: g, viewport: vp }).promise;
    const r = await canvas(cv);
    cv.width = cv.height = 0;
    return r;
  }

  function status() {
    const c = cfg();
    return { enabled: !!c.enabled, languages: c.languages, running: !!worker, loaded_languages: workerLangs ? workerLangs.split('+') : [], last_error: lastError };
  }

  /** Installed language packs = lang/<code>.js files the admin listed; checking needs a script load. */
  async function test() {
    const t0 = Date.now(); const wasRunning = !!worker && workerLangs === (cfg().languages || []).join('+');
    await start();
    return { ok: true, ms: Date.now() - t0, already_running: wasRunning, languages: workerLangs.split('+') };
  }

  DF.ocr = { enabled, image, canvas, pdfPage, status, test, terminate: () => kill('OCR stopped'), config: cfg };
})();
