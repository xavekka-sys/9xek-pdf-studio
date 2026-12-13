// Builds dist/9XEK-PDF-Studio.html: the whole app in ONE file that works by double-click
// (no server, no internet). Libraries, fonts and OCR data are embedded as base64.
// Run with: npm run single
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p));
const text = (p) => read(p).toString('utf8');

let html = text('index.html');

// stylesheet
html = html.replace(/<!--build:css-->[\s\S]*?<!--endbuild-->/, () => '<style>\n' + text('css/app.css') + '\n</style>');

// which library files go in
const assets = [];
const add = (p) => assets.push(p);
const addDir = (dir, filter) => { for (const n of fs.readdirSync(path.join(root, dir)).sort()) if (!filter || filter(n)) add(dir + '/' + n); };
add('vendor/pdfjs/pdf.min.mjs');
add('vendor/pdfjs/pdf.worker.classic.js');
addDir('vendor/pdfjs/cmaps', n => n.endsWith('.bcmap'));
addDir('vendor/pdfjs/standard_fonts', n => !/LICENSE/i.test(n));
addDir('vendor/pdfjs/wasm', n => n.endsWith('.wasm') && !n.startsWith('quickjs'));
add('vendor/pdf-lib/pdf-lib.min.js');
add('vendor/fontkit/fontkit.umd.min.js');
add('vendor/jszip/jszip.min.js');
add('vendor/forge/forge.min.js');
add('vendor/qpdf/qpdf.js');
add('vendor/qpdf/qpdf.wasm');
add('vendor/tesseract/tesseract.min.js');
add('vendor/tesseract/worker.min.js');
add('vendor/tesseract/core/tesseract-core-simd-lstm.wasm.js');
add('vendor/tesseract/lang/eng.traineddata.gz');

// pdf.js ships its worker as an ES module. Pages opened from disk cannot start module workers,
// so the same code is embedded as a classic script: drop the export, replace import.meta.
function classicWorker() {
  let s = text('vendor/pdfjs/pdf.worker.min.mjs');
  const exp = 'export{WorkerMessageHandler};';
  if (s.split(exp).length !== 2) throw new Error('pdf.js worker: expected exactly one export statement');
  s = s.replace(exp, '');
  const metas = s.split('import.meta').length - 1;
  if (metas < 1 || metas > 4) throw new Error('pdf.js worker: unexpected number of import.meta uses (' + metas + ')');
  s = s.split('import.meta').join('({url:self.location.href})');
  if (/(^|[;}])\s*(import|export)[\s{*"']/.test(s)) throw new Error('pdf.js worker: module syntax left over');
  return Buffer.from(s, 'utf8');
}

let assetTags = '';
let total = 0;
for (const p of assets) {
  const b = p.endsWith('pdf.worker.classic.js') ? classicWorker() : read(p);
  total += b.length;
  assetTags += '<script type="application/x-ps-asset" data-path="' + p + '">' + b.toString('base64') + '</script>\n';
}

// the app's own scripts, in the order index.html lists them
const block = /<!--build:js-->([\s\S]*?)<!--endbuild-->/.exec(html)[1];
const scripts = Array.from(block.matchAll(/<script src="([^"]+)"><\/script>/g)).map(m => m[1].split('?')[0]);
let code = '';
for (const s of scripts) code += '<script>\n' + text(s).replace(/<\/script/gi, '<\\/script') + '\n</script>\n';

const licences = [
  'PDF.js (c) Mozilla Foundation, Apache License 2.0',
  'pdf-lib (c) Andrew Dillon and contributors (Cantoo fork), MIT License',
  'fontkit (c) Devon Govett, MIT License',
  'Tesseract.js (c) Tesseract.js contributors, Apache License 2.0; Tesseract OCR engine and English data, Apache License 2.0',
  'JSZip (c) Stuart Knightley and contributors, MIT License',
  'node-forge (c) Digital Bazaar, BSD 3-Clause License',
  'qpdf (c) Jay Berkenbilt, Apache License 2.0 (WebAssembly build by neslinesli93)',
  'Adobe CMap resources, BSD 3-Clause; Foxit and Liberation fonts as shipped with PDF.js',
];
const banner = '<!--\n  9XEK PDF Studio - single-file edition. Everything runs on this computer.\n  Embedded open-source software:\n' + licences.map(l => '    ' + l).join('\n') + '\n  Full licence texts: see the vendor folder of the project.\n-->\n';

html = html.replace(/<!--build:js-->[\s\S]*?<!--endbuild-->/, () => '<script>window.__PS_INLINE__ = true;</script>\n' + assetTags + code);
html = html.replace('<!DOCTYPE html>', '<!DOCTYPE html>\n' + banner);

const outDir = path.join(root, 'dist');
fs.mkdirSync(outDir, { recursive: true });
const out = path.join(outDir, '9XEK-PDF-Studio.html');
fs.writeFileSync(out, html);
console.log('single file:', out);
console.log('  ' + assets.length + ' embedded library files (' + (total / 1048576).toFixed(1) + ' MB), ' + scripts.length + ' app scripts');
console.log('  size: ' + (fs.statSync(out).size / 1048576).toFixed(1) + ' MB');
