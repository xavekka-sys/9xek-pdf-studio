// Copies the third-party libraries the app needs from node_modules into /vendor.
// Run with: npm run vendor
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const nm = path.join(root, 'node_modules');
const out = path.join(root, 'vendor');

function copy(from, to) {
  const src = path.join(nm, from);
  const dst = path.join(out, to);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
}
function copyDir(from, to, filter) {
  const src = path.join(nm, from);
  for (const name of fs.readdirSync(src)) {
    const p = path.join(src, name);
    if (fs.statSync(p).isDirectory()) continue;
    if (filter && !filter(name)) continue;
    copy(path.join(from, name), path.join(to, name));
  }
}

fs.rmSync(out, { recursive: true, force: true });

// pdf.js (rendering, text extraction)
copy('pdfjs-dist/build/pdf.min.mjs', 'pdfjs/pdf.min.mjs');
copy('pdfjs-dist/build/pdf.worker.min.mjs', 'pdfjs/pdf.worker.min.mjs');
copy('pdfjs-dist/LICENSE', 'pdfjs/LICENSE');
copyDir('pdfjs-dist/cmaps', 'pdfjs/cmaps');
copyDir('pdfjs-dist/standard_fonts', 'pdfjs/standard_fonts');
copyDir('pdfjs-dist/wasm', 'pdfjs/wasm');
copyDir('pdfjs-dist/iccs', 'pdfjs/iccs');

// pdf-lib (writing / editing), fontkit (custom fonts)
copy('@cantoo/pdf-lib/dist/pdf-lib.min.js', 'pdf-lib/pdf-lib.min.js');
copy('@cantoo/pdf-lib/LICENSE.md', 'pdf-lib/LICENSE.md');
copy('@pdf-lib/fontkit/dist/fontkit.umd.min.js', 'fontkit/fontkit.umd.min.js');

// Tesseract (OCR)
copy('tesseract.js/dist/tesseract.min.js', 'tesseract/tesseract.min.js');
copy('tesseract.js/dist/worker.min.js', 'tesseract/worker.min.js');
{
  // Fix for tesseract.js: when language data is handed over directly ({ code, data }), the worker
  // passes the data instead of the language code to the engine. One exact replacement, checked.
  const wp = path.join(out, 'tesseract/worker.min.js');
  const src = fs.readFileSync(wp, 'utf8');
  const bad = '"string"==typeof t?t:t.data})).join("+")';
  if (src.split(bad).length !== 2) throw new Error('tesseract worker: expected exactly one place to patch');
  fs.writeFileSync(wp, src.replace(bad, '"string"==typeof t?t:t.code})).join("+")'));
}
copy('tesseract.js/LICENSE.md', 'tesseract/LICENSE.md');
copyDir('tesseract.js-core', 'tesseract/core', n => /-lstm\.wasm\.js$/.test(n));
copy('@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz', 'tesseract/lang/eng.traineddata.gz');

// Zip (image export, docx/xlsx), forge (certificates), qpdf (linearize)
copy('jszip/dist/jszip.min.js', 'jszip/jszip.min.js');
copy('node-forge/dist/forge.min.js', 'forge/forge.min.js');
copy('@neslinesli93/qpdf-wasm/dist/qpdf.js', 'qpdf/qpdf.js');
copy('@neslinesli93/qpdf-wasm/dist/qpdf.wasm', 'qpdf/qpdf.wasm');
copy('@neslinesli93/qpdf-wasm/LICENSE', 'qpdf/LICENSE');

let total = 0, count = 0;
(function walk(d) {
  for (const n of fs.readdirSync(d)) {
    const p = path.join(d, n);
    const s = fs.statSync(p);
    if (s.isDirectory()) walk(p); else { total += s.size; count++; }
  }
})(out);
console.log(`vendor: ${count} files, ${(total / 1048576).toFixed(1)} MB`);
