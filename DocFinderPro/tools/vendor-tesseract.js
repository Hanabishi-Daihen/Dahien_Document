#!/usr/bin/env node
/* Packs the Tesseract OCR engine and language data as classic JS files under assets/vendor/tesseract/,
 * so DocFinder Pro can load them with <script> from file:// (browsers block fetch() of local files).
 *
 *   npm pack tesseract.js-core@6.1.2 @tesseract.js-data/eng@1.0.0 @tesseract.js-data/tha@1.0.0
 *   (extract each .tgz) then:
 *   node tools/vendor-tesseract.js <tesseract.js-core/package dir> <lang data package dir>...
 *
 * Output:
 *   core.js          self.DF_OCR_CORE_SRC = "<source of tesseract-core-simd-lstm.wasm.js>"  (WASM embedded)
 *   lang/index.js    self.DF_OCR_LANG_LIST = [{code, name}]  (installed packs)
 *   lang/<code>.js   (self.DF_OCR_LANG = self.DF_OCR_LANG || {})['<code>'] = "<base64 of <code>.traineddata.gz>"
 * Uses the 4.0.0_best_int models (LSTM, integer-quantised: smaller and faster). */
'use strict';
const fs = require('fs'), path = require('path');
const [coreDir, ...langDirs] = process.argv.slice(2);
if (!coreDir || !langDirs.length) { console.error('usage: node tools/vendor-tesseract.js <coreDir> <langDir>...'); process.exit(1); }
const out = path.join(__dirname, '..', 'assets', 'vendor', 'tesseract');
fs.mkdirSync(path.join(out, 'lang'), { recursive: true });
const src = fs.readFileSync(path.join(coreDir, 'tesseract-core-simd-lstm.wasm.js'), 'utf8');
fs.writeFileSync(path.join(out, 'core.js'), '/* tesseract.js-core (Apache-2.0), see LICENSE */\nself.DF_OCR_CORE_SRC = ' + JSON.stringify(src) + ';\n');
fs.copyFileSync(path.join(coreDir, 'LICENSE'), path.join(out, 'LICENSE'));
for (const dir of langDirs) {
  const base = path.join(dir, '4.0.0_best_int');
  for (const f of fs.readdirSync(base).filter(f => f.endsWith('.traineddata.gz'))) {
    const code = f.replace('.traineddata.gz', '');
    if (!/^[a-z_]{3,12}$/.test(code)) throw new Error('unexpected language code ' + code);
    const b64 = fs.readFileSync(path.join(base, f)).toString('base64');
    fs.writeFileSync(path.join(out, 'lang', code + '.js'), `(self.DF_OCR_LANG = self.DF_OCR_LANG || {})[${JSON.stringify(code)}] = "${b64}";\n`);
    console.log('lang', code, (b64.length / 1e6).toFixed(1) + ' MB');
  }
}
// manifest of installed language packs (read by the OCR settings page)
const NAMES = { eng: 'English', tha: 'Thai', jpn: 'Japanese', chi_sim: 'Chinese (Simplified)', chi_tra: 'Chinese (Traditional)', kor: 'Korean', vie: 'Vietnamese', deu: 'German', fra: 'French', lao: 'Lao', mya: 'Burmese', khm: 'Khmer' };
const installed = fs.readdirSync(path.join(out, 'lang')).filter(f => /^[a-z_]{3,12}\.js$/.test(f) && f !== 'index.js').map(f => f.slice(0, -3)).sort();
fs.writeFileSync(path.join(out, 'lang', 'index.js'), 'self.DF_OCR_LANG_LIST = ' + JSON.stringify(installed.map(code => ({ code, name: NAMES[code] || code }))) + ';\n');
console.log('core', (src.length / 1e6).toFixed(1) + ' MB →', out);
