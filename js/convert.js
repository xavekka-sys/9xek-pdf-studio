/* 9XEK PDF Studio - export (images, text, Word, Excel), OCR, compare, compress */
(function () {
'use strict';
const PS = window.PS, D = PS.doc, docs = PS.docs, V = PS.view;
const C = PS.convert = {};

/* Builds the document as it stands and opens it with pdf.js for the callback. */
C.withBuilt = async function (opts, fn) {
  const pdfjs = await PS.lib.pdfjs();
  const bytes = await PS.save.build(Object.assign({ noSecurity: true }, opts));
  const task = pdfjs.getDocument(Object.assign({ data: bytes.slice() }, PS.pdfjsOpts));
  const pdf = await task.promise;
  try { return await fn(pdf, bytes); }
  finally { try { await task.destroy(); } catch (_) {} }
};
const xml = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');

/* ---------- text structure ---------- */
/* Lines of a pdf.js page in reading order: [{ text, x, y, size, cells:[{x, w, text}] , bold, italic }] (points, y down) */
C.pageLines = async function (page) {
  const vp = page.getViewport({ scale: 1 });
  const tc = await page.getTextContent();
  const items = [];
  for (const it of tc.items) {
    if (typeof it.str !== 'string' || !it.str.trim()) continue;
    const t = it.transform, p = vp.convertToViewportPoint(t[4], t[5]);
    const size = it.height || Math.hypot(t[2], t[3]) || 10;
    const w = it.width * (vp.width / (page.view[2] - page.view[0]) || 1);
    let font = '';
    try { const fo = page.commonObjs.has(it.fontName) ? page.commonObjs.get(it.fontName) : null; font = (fo && fo.name) || ''; } catch (_) {}
    items.push({ str: it.str, x: p[0], y: p[1], w: Math.abs(w), size, bold: /bold|black|heavy|semibold/i.test(font), italic: /italic|oblique/i.test(font) });
  }
  items.sort((a, b) => a.y - b.y || a.x - b.x);
  const lines = [];
  for (const it of items) {
    const L = lines[lines.length - 1];
    if (L && Math.abs(it.y - L.y) < Math.max(2, Math.min(L.size, it.size) * 0.45)) { L.items.push(it); L.size = Math.max(L.size, it.size); }
    else lines.push({ y: it.y, size: it.size, items: [it] });
  }
  for (const L of lines) {
    L.items.sort((a, b) => a.x - b.x);
    L.x = L.items[0].x;
    L.cells = [];
    let cur = null, text = '';
    for (const it of L.items) {
      const gap = cur ? it.x - (cur.x + cur.w) : 0;
      if (cur && gap > Math.max(L.size * 1.1, 9)) { cur = null; text += '\t'; }
      else if (cur && gap > L.size * 0.18 && !/\s$/.test(cur.text) && !/^\s/.test(it.str)) { cur.text += ' '; text += ' '; }
      if (!cur) { cur = { x: it.x, w: 0, text: '' }; L.cells.push(cur); }
      cur.text += it.str; cur.w = it.x + it.w - cur.x; text += it.str;
    }
    L.text = text.replace(/\s+$/, '');
    L.right = L.items[L.items.length - 1].x + L.items[L.items.length - 1].w;
    L.bold = L.items.every(i => i.bold); L.italic = L.items.every(i => i.italic);
  }
  return { lines, width: vp.width, height: vp.height };
};

/* ---------- export dialog ---------- */
C.exportDialog = async function (preset) {
  const n = D.pages.length;
  const v = await PS.formDialog('Export', [
    { key: 'fmt', label: 'Format', type: 'select', value: preset || 'png', options: [['png', 'Images (PNG)'], ['jpg', 'Images (JPEG)'], ['txt', 'Plain text (.txt)'], ['docx', 'Word document (.docx)'], ['xlsx', 'Excel workbook (.xlsx)'], ['html', 'Web page (.html)']] },
    { key: 'range', label: 'Pages', value: '1-' + n },
    { key: 'dpi', label: 'Resolution', type: 'select', value: '150', options: [['96', '96 dpi (screen)'], ['150', '150 dpi'], ['200', '200 dpi'], ['300', '300 dpi (print)'], ['600', '600 dpi']], showIf: x => x.fmt === 'png' || x.fmt === 'jpg' },
    { key: 'layout', label: 'Word layout', type: 'select', options: [['text', 'Editable text (reflowed)'], ['image', 'Exact pages as pictures']], showIf: x => x.fmt === 'docx' },
    { type: 'note', key: 'n1', label: 'Word and Excel export rebuilds the text from its position on the page. Simple documents and tables convert well; complex layouts, columns and scans need tidying afterwards.' },
  ], { ok: 'Export', width: 520 });
  if (!v) return;
  const idx = PS.parseRanges(v.range, n);
  if (!idx.length) return;
  const base = PS.baseName(D.name);
  await PS.busy('Exporting…', async () => {
    await C.withBuilt({}, async (pdf) => {
      if (v.fmt === 'png' || v.fmt === 'jpg') {
        const files = await C.renderImages(pdf, idx, +v.dpi, v.fmt);
        if (files.length === 1) { const r = await PS.saveFile(files[0].bytes, base + '-p' + (idx[0] + 1) + '.' + v.fmt, { mime: v.fmt === 'png' ? 'image/png' : 'image/jpeg', desc: 'Image', saveAs: true }); if (r) PS.toast('Saved ' + r.name); return; }
        const JSZip = await PS.lib.jszip(), zip = new JSZip();
        for (const f of files) zip.file(f.name, f.bytes);
        const r = await PS.saveFile(await zip.generateAsync({ type: 'uint8array', compression: 'STORE' }), base + '-images.zip', { mime: 'application/zip', desc: 'ZIP archive', saveAs: true });
        if (r) PS.toast(files.length + ' images saved in ' + r.name);
      } else if (v.fmt === 'txt') {
        let out = '';
        for (let k = 0; k < idx.length; k++) {
          await PS.tick(k / idx.length, 'Reading page ' + (idx[k] + 1) + '…');
          const pl = await C.pageLines(await pdf.getPage(idx[k] + 1));
          out += pl.lines.map(l => l.text).join('\r\n') + (k < idx.length - 1 ? '\r\n\f\r\n' : '\r\n');
        }
        const r = await PS.saveFile(new TextEncoder().encode(out), base + '.txt', { mime: 'text/plain', desc: 'Text file', saveAs: true });
        if (r) PS.toast('Saved ' + r.name);
      } else if (v.fmt === 'docx') {
        const r = await PS.saveFile(await C.toDocx(pdf, idx, v.layout), base + '.docx', { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', desc: 'Word document', saveAs: true });
        if (r) PS.toast('Saved ' + r.name);
      } else if (v.fmt === 'xlsx') {
        const r = await PS.saveFile(await C.toXlsx(pdf, idx), base + '.xlsx', { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', desc: 'Excel workbook', saveAs: true });
        if (r) PS.toast('Saved ' + r.name);
      } else if (v.fmt === 'html') {
        const r = await PS.saveFile(await C.toHtml(pdf, idx), base + '.html', { mime: 'text/html', desc: 'Web page', saveAs: true });
        if (r) PS.toast('Saved ' + r.name);
      }
    });
  });
  PS.save.showWarnings();
};
C.renderPage = async function (page, dpi, background) {
  let scale = dpi / 72;
  const base = page.getViewport({ scale: 1 });
  const maxPx = 60e6;
  if (base.width * scale * base.height * scale > maxPx) scale = Math.sqrt(maxPx / (base.width * base.height));
  const vp = page.getViewport({ scale });
  const c = document.createElement('canvas'); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
  await page.render({ canvas: c, viewport: vp, background: background || '#ffffff', intent: 'print' }).promise;
  return c;
};
C.renderImages = async function (pdf, idx, dpi, fmt) {
  const out = [], pad = String(pdf.numPages).length;
  for (let k = 0; k < idx.length; k++) {
    await PS.tick(k / idx.length, 'Rendering page ' + (idx[k] + 1) + '…');
    const c = await C.renderPage(await pdf.getPage(idx[k] + 1), dpi);
    out.push({ name: 'page-' + String(idx[k] + 1).padStart(pad, '0') + '.' + fmt, bytes: await PS.canvasToBytes(c, fmt === 'png' ? 'image/png' : 'image/jpeg', 0.9), w: c.width, h: c.height });
    c.width = c.height = 0;
  }
  return out;
};

/* ---------- Word ---------- */
C.toDocx = async function (pdf, idx, layout) {
  const JSZip = await PS.lib.jszip(), zip = new JSZip();
  let body = '', rels = '', media = 0, secW = 11906, secH = 16838;
  for (let k = 0; k < idx.length; k++) {
    await PS.tick(k / idx.length, 'Converting page ' + (idx[k] + 1) + '…');
    const page = await pdf.getPage(idx[k] + 1);
    const vp = page.getViewport({ scale: 1 });
    if (k === 0) { secW = Math.round(vp.width * 20); secH = Math.round(vp.height * 20); }
    if (layout === 'image') {
      const c = await C.renderPage(page, 150);
      media++;
      zip.file('word/media/p' + media + '.jpg', await PS.canvasToBytes(c, 'image/jpeg', 0.88));
      rels += '<Relationship Id="rImg' + media + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/p' + media + '.jpg"/>';
      const cx = Math.round(vp.width * 12700), cy = Math.round(vp.height * 12700);
      body += '<w:p><w:pPr><w:spacing w:before="0" w:after="0"/></w:pPr><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="' + cx + '" cy="' + cy + '"/><wp:docPr id="' + media + '" name="Page ' + (idx[k] + 1) + '"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="' + media + '" name="p' + media + '.jpg"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rImg' + media + '"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="' + cx + '" cy="' + cy + '"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>';
      c.width = c.height = 0;
      continue;
    }
    const pl = await C.pageLines(page);
    const sizes = pl.lines.map(l => l.size).sort((a, b) => a - b);
    const bodySize = sizes.length ? sizes[Math.floor(sizes.length / 2)] : 11;
    // join lines into paragraphs
    const paras = [];
    let cur = null, prev = null;
    for (const L of pl.lines) {
      const gap = prev ? L.y - prev.y : 0;
      const sameBlock = cur && Math.abs(L.size - prev.size) < 0.6 && gap < prev.size * 1.75 && gap > 0 && L.cells.length === 1 && prev.cells.length === 1 && Math.abs(L.x - cur.x) < L.size * 3 && L.bold === prev.bold && prev.right > pl.width * 0.55;
      if (sameBlock) cur.text += (/-$/.test(cur.text) ? '' : ' ') + L.text;
      else { cur = { text: L.text, size: L.size, bold: L.bold, italic: L.italic, x: L.x, center: Math.abs((L.x + L.right) / 2 - pl.width / 2) < 12 && L.x > pl.width * 0.2, gap }; paras.push(cur); }
      prev = L;
    }
    paras.forEach((p, i) => {
      const hp = Math.max(12, Math.round(p.size * 2));
      const runs = p.text.split('\t').map((seg, j) => (j ? '<w:r><w:tab/></w:r>' : '') + '<w:r><w:rPr>' + (p.bold || p.size > bodySize * 1.25 ? '<w:b/>' : '') + (p.italic ? '<w:i/>' : '') + '<w:sz w:val="' + hp + '"/><w:szCs w:val="' + hp + '"/></w:rPr><w:t xml:space="preserve">' + xml(seg) + '</w:t></w:r>').join('');
      body += '<w:p><w:pPr>' + (p.center ? '<w:jc w:val="center"/>' : '') + '<w:spacing w:before="' + (i && p.gap > p.size * 2 ? 160 : 0) + '" w:after="80"/>' + (k > 0 && i === 0 ? '<w:pageBreakBefore/>' : '') + '</w:pPr>' + runs + '</w:p>';
    });
    if (!paras.length) body += '<w:p>' + (k > 0 ? '<w:pPr><w:pageBreakBefore/></w:pPr>' : '') + '</w:p>';
  }
  const margin = layout === 'image' ? 0 : 1134;
  const doc = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><w:body>' + body +
    '<w:sectPr><w:pgSz w:w="' + secW + '" w:h="' + secH + '"' + (secW > secH ? ' w:orient="landscape"' : '') + '/><w:pgMar w:top="' + margin + '" w:right="' + margin + '" w:bottom="' + margin + '" w:left="' + margin + '" w:header="0" w:footer="0" w:gutter="0"/></w:sectPr></w:body></w:document>';
  zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpg" ContentType="image/jpeg"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>');
  zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  zip.file('word/_rels/document.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' + rels + '</Relationships>');
  zip.file('word/styles.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="80" w:line="259" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style></w:styles>');
  zip.file('word/document.xml', doc);
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
};

/* ---------- Excel ---------- */
function colName(i) { let s = ''; i++; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; }
C.tableOf = function (pl) {
  // column positions = clustered left edges of all cells
  const xs = [];
  for (const L of pl.lines) for (const c of L.cells) xs.push(c.x);
  xs.sort((a, b) => a - b);
  const cols = [];
  for (const x of xs) { const last = cols[cols.length - 1]; if (last && x - last.max < 9) { last.max = x; last.n++; } else cols.push({ min: x, max: x, n: 1 }); }
  const starts = cols.map(c => c.min);
  return pl.lines.map(L => {
    const row = [];
    for (const c of L.cells) {
      let k = 0; for (let i = 0; i < starts.length; i++) if (c.x >= starts[i] - 4) k = i;
      while (row[k] != null) k++;
      row[k] = c.text.trim();
    }
    return row;
  });
};
C.toXlsx = async function (pdf, idx) {
  const JSZip = await PS.lib.jszip(), zip = new JSZip();
  let sheets = '', rels = '', types = '';
  for (let k = 0; k < idx.length; k++) {
    await PS.tick(k / idx.length, 'Converting page ' + (idx[k] + 1) + '…');
    const rows = C.tableOf(await C.pageLines(await pdf.getPage(idx[k] + 1)));
    let data = '';
    rows.forEach((row, r) => {
      let cells = '';
      for (let c = 0; c < row.length; c++) {
        const val = row[c]; if (val == null || val === '') continue;
        const ref = colName(c) + (r + 1);
        const num = /^-?(\d{1,3}(,\d{3})+|\d+)(\.\d+)?$/.test(val) && val.replace(/[,]/g, '').length < 16 && !/^0\d/.test(val);
        cells += num ? '<c r="' + ref + '"><v>' + val.replace(/,/g, '') + '</v></c>' : '<c r="' + ref + '" t="inlineStr"><is><t xml:space="preserve">' + xml(val) + '</t></is></c>';
      }
      data += '<row r="' + (r + 1) + '">' + cells + '</row>';
    });
    zip.file('xl/worksheets/sheet' + (k + 1) + '.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' + data + '</sheetData></worksheet>');
    sheets += '<sheet name="Page ' + (idx[k] + 1) + '" sheetId="' + (k + 1) + '" r:id="rId' + (k + 1) + '"/>';
    rels += '<Relationship Id="rId' + (k + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (k + 1) + '.xml"/>';
    types += '<Override PartName="/xl/worksheets/sheet' + (k + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>';
  }
  zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' + types + '</Types>');
  zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>');
  zip.file('xl/workbook.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' + sheets + '</sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + rels + '</Relationships>');
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
};

/* ---------- HTML ---------- */
C.toHtml = async function (pdf, idx) {
  let out = '<!DOCTYPE html><html><head><meta charset="utf-8"><title>' + xml(PS.baseName(D.name)) + '</title><style>body{font-family:Arial,Helvetica,sans-serif;max-width:820px;margin:24px auto;padding:0 16px;line-height:1.45;color:#111}section{border-bottom:1px solid #ccc;padding:12px 0 20px}p{margin:.35em 0;white-space:pre-wrap}.pn{color:#888;font-size:12px}</style></head><body>';
  for (let k = 0; k < idx.length; k++) {
    await PS.tick(k / idx.length, 'Converting page ' + (idx[k] + 1) + '…');
    const pl = await C.pageLines(await pdf.getPage(idx[k] + 1));
    out += '<section><div class="pn">Page ' + (idx[k] + 1) + '</div>';
    for (const L of pl.lines) out += '<p style="font-size:' + Math.max(9, Math.round(L.size * 1.15)) + 'px' + (L.bold ? ';font-weight:bold' : '') + (L.italic ? ';font-style:italic' : '') + '">' + xml(L.text.replace(/\t/g, '    ')) + '</p>';
    out += '</section>';
  }
  return new TextEncoder().encode(out + '</body></html>');
};

/* ---------- text file -> pages ---------- */
C.textToPages = function (text) {
  const W = 595.28, H = 841.89, m = 56;
  const style = { type: 'text', font: 'Courier', size: 10, color: '#000000', align: 'left', pad: 0, lh: 1.3 };
  const L = PS.text.layout(Object.assign({ text: text.replace(/\r\n?/g, '\n').replace(/\t/g, '    '), w: W - 2 * m }, style));
  const per = Math.max(1, Math.floor((H - 2 * m) / L.lh));
  const pages = [];
  for (let i = 0; i < Math.max(1, L.lines.length); i += per) {
    const pg = docs.blankPage(W, H);
    pg.objs.push(Object.assign({ id: PS.uid('o'), x: m, y: m, w: W - 2 * m, text: L.lines.slice(i, i + per).join('\n') }, style));
    pages.push(pg);
  }
  return pages;
};

/* ---------- OCR ---------- */
/* only languages written in Western (Latin-1) letters: the hidden text layer uses a built-in PDF font */
const LANGS = [['eng', 'English (included)'], ['deu', 'German'], ['fra', 'French'], ['spa', 'Spanish'], ['ita', 'Italian'], ['por', 'Portuguese'], ['nld', 'Dutch'], ['swe', 'Swedish'], ['dan', 'Danish'], ['nor', 'Norwegian'], ['fin', 'Finnish'], ['ind', 'Indonesian']];
let ocrBlob = null;
C.makeOcrWorker = async function (lang, onProgress) {
  const T = await PS.lib.tesseract();
  const opts = { cacheMethod: 'none', logger: (m) => { if (onProgress && m && m.status) onProgress(m); } };
  if (PS.inlined) {
    // Single-file edition: a worker started from a page on disk cannot load further scripts,
    // so the OCR engine and the worker code are handed over together as one script.
    if (!ocrBlob) ocrBlob = URL.createObjectURL(new Blob([PS.assets.inlineBytes('vendor/tesseract/core/tesseract-core-simd-lstm.wasm.js'), '\n;\n', PS.assets.inlineBytes('vendor/tesseract/worker.min.js')], { type: 'text/javascript' }));
    opts.workerPath = ocrBlob; opts.workerBlobURL = false; opts.corePath = 'embedded.js';
  } else {
    opts.workerPath = PS.assets.url('vendor/tesseract/worker.min.js'); opts.corePath = PS.assets.abs('vendor/tesseract/core'); opts.workerBlobURL = true;
  }
  let langs = lang;
  if (lang === 'eng') langs = [{ code: 'eng', data: await PS.assets.bytes('vendor/tesseract/lang/eng.traineddata.gz') }];
  return T.createWorker(langs, 1, opts);
};
C.ocrDialog = async function () {
  const n = D.pages.length;
  const v = await PS.formDialog('Recognize text (OCR)', [
    { key: 'lang', label: 'Language of the text', type: 'select', options: LANGS, value: PS.settings.get('ocrLang', 'eng') },
    { key: 'scope', label: 'Pages', type: 'select', options: [['auto', 'Pages without text (scans)'], ['all', 'All pages'], ['cur', 'Current page'], ['range', 'Page range']] },
    { key: 'range', label: 'Range', value: '1-' + n, showIf: x => x.scope === 'range' },
    { type: 'note', key: 'n', label: 'Adds an invisible, searchable text layer over scanned pages, so you can search, select and copy the text. English is built in. The other languages are downloaded from the public Tesseract data server (cdn.jsdelivr.net) the first time they are used, so they need an internet connection. Only languages written in Western letters are offered.' },
  ], { ok: 'Recognize text', width: 520 });
  if (!v) return;
  PS.settings.set('ocrLang', v.lang);
  let idx;
  if (v.scope === 'cur') idx = [V.cur];
  else if (v.scope === 'range') idx = PS.parseRanges(v.range, n);
  else idx = D.pages.map((_, i) => i);
  await PS.busy('Preparing OCR…', async () => {
    if (v.scope === 'auto') {
      const keep = [];
      for (const i of idx) { const tc = await docs.text(D.pages[i]); if (tc.items.filter(t => t.str.trim()).length < 4) keep.push(i); }
      idx = keep;
    }
    if (!idx.length) { PS.toast('Every page already has text. Choose "All pages" to run OCR anyway.', 'warn', 6000); return; }
    const res = await C.ocr(idx, v.lang);
    PS.toast('Recognised ' + res.words + ' words on ' + res.pages + ' page(s). Average confidence ' + Math.round(res.conf) + '%.', 'info', 7000);
  });
};
C.ocr = async function (idx, lang) {
  const L = await PS.lib.pdflib();
  let stage = '';
  const worker = await C.makeOcrWorker(lang, (m) => { if (m.status !== stage && !/recognizing/.test(m.status)) { stage = m.status; PS.progress(null, 'OCR: ' + m.status + '…'); } });
  let words = 0, confSum = 0, donePages = 0;
  try {
    const out = await C.withBuilt({}, async (pdf, bytes) => {
      const doc = await PS.save.load(bytes);
      const pages = doc.getPages();
      const font = await doc.embedFont(L.StandardFonts.Helvetica);
      const charset = new Set(font.getCharacterSet());
      const clean = (s) => Array.from(s).filter(ch => charset.has(ch.codePointAt(0))).join('');
      for (let k = 0; k < idx.length; k++) {
        await PS.tick(k / idx.length, 'Recognising page ' + (idx[k] + 1) + ' (' + (k + 1) + ' of ' + idx.length + ')…');
        const page = await pdf.getPage(idx[k] + 1);
        const base = page.getViewport({ scale: 1 });
        const scale = PS.clamp(2200 / Math.max(base.width, base.height), 1.5, 4.2);
        const vp = page.getViewport({ scale });
        const c = document.createElement('canvas'); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
        await page.render({ canvas: c, viewport: vp, background: '#ffffff', intent: 'print' }).promise;
        const { data } = await worker.recognize(c, {}, { blocks: true, text: false });
        c.width = c.height = 0;
        const target = pages[idx[k]];
        const inv = PS.geom.invert(PS.geom.viewMatrix(page.view, page.rotate));
        const ops = [L.pushGraphicsState(), L.beginText(), L.setTextRenderingMode(3)];
        const fname = target.node.newFontDictionary(font.name, font.ref);
        let n = 0;
        for (const b of data.blocks || []) for (const par of b.paragraphs || []) for (const line of par.lines || []) {
          const lb = line.bbox, lh = (lb.y1 - lb.y0) / scale;
          const size = PS.clamp(lh * 0.78, 3, 200);
          const baseY = (line.baseline && isFinite(line.baseline.y1) ? Math.max(line.baseline.y0, line.baseline.y1) : lb.y1 - (lb.y1 - lb.y0) * 0.2) / scale;
          for (const w of line.words || []) {
            const txt = clean(w.text || '');
            if (!txt.trim()) continue;
            const x0 = w.bbox.x0 / scale, wv = (w.bbox.x1 - w.bbox.x0) / scale;
            const natural = font.widthOfTextAtSize(txt, size) || 1;
            const hs = PS.clamp(wv / natural, 0.2, 5);
            const u = PS.geom.apply(inv, x0, baseY), ex = PS.geom.applyVec(inv, hs, 0), up = PS.geom.applyVec(inv, 0, -1);
            ops.push(L.setFontAndSize(fname, size), L.setTextMatrix(ex[0], ex[1], up[0], up[1], u[0], u[1]), L.showText(font.encodeText(txt + ' ')));
            n++; words++; confSum += w.confidence || 0;
          }
        }
        ops.push(L.endText(), L.popGraphicsState());
        if (n) target.pushOperators(...ops);
        donePages++;
      }
      return doc.save({ useObjectStreams: true, updateFieldAppearances: false });
    });
    if (words) await docs.replaceWith(out, 'Recognize text');
  } finally { try { await worker.terminate(); } catch (_) {} }
  return { words, pages: donePages, conf: words ? confSum / words : 0 };
};

/* ---------- compress ---------- */
async function recompressJpeg(bytes, quality, maxDim) {
  const url = URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }));
  try {
    const im = await PS.loadImage(url);
    const k = Math.min(1, maxDim / Math.max(im.naturalWidth, im.naturalHeight));
    const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(im.naturalWidth * k)); c.height = Math.max(1, Math.round(im.naturalHeight * k));
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(im, 0, 0, c.width, c.height);
    return { bytes: await PS.canvasToBytes(c, 'image/jpeg', quality), w: c.width, h: c.height };
  } finally { URL.revokeObjectURL(url); }
}
async function inflate(bytes) {
  const ds = new DecompressionStream('deflate');
  const blob = await new Response(new Blob([bytes]).stream().pipeThrough(ds)).arrayBuffer();
  return new Uint8Array(blob);
}
function unpredict(data, colors, columns) {
  // PNG predictors (10-15) as used by Flate streams
  const bpp = colors, rowLen = columns * colors, rows = Math.floor(data.length / (rowLen + 1));
  const out = new Uint8Array(rows * rowLen);
  for (let r = 0; r < rows; r++) {
    const ft = data[r * (rowLen + 1)], src = r * (rowLen + 1) + 1, dst = r * rowLen;
    for (let i = 0; i < rowLen; i++) {
      const raw = data[src + i];
      const a = i >= bpp ? out[dst + i - bpp] : 0, b = r ? out[dst + i - rowLen] : 0, c = (r && i >= bpp) ? out[dst + i - rowLen - bpp] : 0;
      let v;
      switch (ft) {
        case 1: v = raw + a; break; case 2: v = raw + b; break; case 3: v = raw + ((a + b) >> 1); break;
        case 4: { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v = raw + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c); break; }
        default: v = raw;
      }
      out[dst + i] = v & 255;
    }
  }
  return out;
}
/* Rewrites the images inside a PDF at a lower quality / size. Returns { bytes, images, changed }. */
C.compressBytes = async function (bytes, level, onProgress) {
  const L = await PS.lib.pdflib();
  const doc = await PS.save.load(bytes);
  const ctx = doc.context, N = (s) => L.PDFName.of(s);
  const P = { low: { q: 0.82, max: 2600 }, medium: { q: 0.62, max: 1800 }, high: { q: 0.42, max: 1250 } }[level] || null;
  let images = 0, changed = 0;
  if (P) {
    const list = [];
    for (const [ref, obj] of ctx.enumerateIndirectObjects()) {
      if (!(obj instanceof L.PDFRawStream)) continue;
      const d = obj.dict;
      if (d.get(N('Subtype')) !== N('Image')) continue;
      list.push([ref, obj]);
    }
    let k = 0;
    for (const [ref, obj] of list) {
      if (onProgress) await onProgress(k++ / list.length);
      const d = obj.dict;
      images++;
      try {
        const filter = d.lookup(N('Filter'));
        const fname = filter instanceof L.PDFName ? filter : (filter instanceof L.PDFArray && filter.size() === 1 ? filter.lookup(0) : null);
        const w = d.lookup(N('Width'), L.PDFNumber).asNumber(), h = d.lookup(N('Height'), L.PDFNumber).asNumber();
        const cs = d.lookup(N('ColorSpace'));
        const csName = cs instanceof L.PDFName ? cs.decodeText() : null;
        if (d.get(N('ImageMask')) || d.get(N('Mask')) || d.get(N('Decode'))) continue;
        if (w * h < 4096) continue;
        let result = null, newCs = csName;
        if (fname === N('DCTDecode')) {
          if (csName !== 'DeviceRGB' && csName !== 'DeviceGray') continue;
          result = await recompressJpeg(obj.contents, P.q, P.max);
          if (csName === 'DeviceGray') newCs = 'DeviceRGB';       // the browser re-encodes as colour JPEG
        } else if (fname === N('FlateDecode')) {
          const bpc = d.lookup(N('BitsPerComponent')); if (!bpc || bpc.asNumber() !== 8) continue;
          const colors = csName === 'DeviceRGB' ? 3 : csName === 'DeviceGray' ? 1 : 0; if (!colors) continue;
          if (obj.contents.length < 30000) continue;
          let raw = await inflate(obj.contents);
          const parms = d.lookup(N('DecodeParms'));
          if (parms instanceof L.PDFDict) {
            const pred = parms.lookup(N('Predictor')); const pv = pred ? pred.asNumber() : 1;
            if (pv >= 10) raw = unpredict(raw, colors, w); else if (pv !== 1) continue;
          }
          if (raw.length < w * h * colors) continue;
          const c = document.createElement('canvas'); c.width = w; c.height = h;
          const g = c.getContext('2d'), id = g.createImageData(w, h), px = id.data;
          for (let i = 0, j = 0, n = w * h; i < n; i++, j += 4) {
            if (colors === 3) { px[j] = raw[i * 3]; px[j + 1] = raw[i * 3 + 1]; px[j + 2] = raw[i * 3 + 2]; } else { px[j] = px[j + 1] = px[j + 2] = raw[i]; }
            px[j + 3] = 255;
          }
          g.putImageData(id, 0, 0);
          const k2 = Math.min(1, P.max / Math.max(w, h));
          let out = c;
          if (k2 < 1) { out = document.createElement('canvas'); out.width = Math.round(w * k2); out.height = Math.round(h * k2); out.getContext('2d').drawImage(c, 0, 0, out.width, out.height); }
          result = { bytes: await PS.canvasToBytes(out, 'image/jpeg', P.q), w: out.width, h: out.height };
          newCs = 'DeviceRGB';
        } else continue;
        if (!result || result.bytes.length >= obj.contents.length * 0.92) continue;
        const nd = d.clone(ctx);
        nd.set(N('Filter'), N('DCTDecode')); nd.set(N('Width'), L.PDFNumber.of(result.w)); nd.set(N('Height'), L.PDFNumber.of(result.h));
        nd.set(N('ColorSpace'), N(newCs)); nd.set(N('BitsPerComponent'), L.PDFNumber.of(8));
        nd.delete(N('DecodeParms')); nd.set(N('Length'), L.PDFNumber.of(result.bytes.length));
        ctx.assign(ref, L.PDFRawStream.of(nd, result.bytes));
        changed++;
      } catch (e) { console.warn('image skipped', e); }
    }
  }
  for (const p of doc.getPages()) p.node.delete(N('Thumb'));
  PS.save.gc(doc, L);
  return { bytes: await doc.save({ useObjectStreams: true, updateFieldAppearances: false }), images, changed };
};
C.compressDialog = async function () {
  const v = await PS.formDialog('Reduce file size', [
    { key: 'level', label: 'Compression', type: 'select', value: 'medium', options: [['none', 'Lossless: tidy the file structure only'], ['low', 'Light: images stay near original quality'], ['medium', 'Balanced (recommended)'], ['high', 'Strong: smallest file, softer images']] },
    { type: 'note', key: 'n', label: 'Photos and scans inside the PDF are re-encoded as JPEG at a lower resolution. Text and vector drawings are not touched. You can undo it.' },
  ], { ok: 'Reduce size', width: 500 });
  if (!v) return;
  await PS.busy('Compressing…', async () => {
    const before = await PS.save.build({ noSecurity: true });
    PS.progress(0, 'Compressing images…');
    const res = await C.compressBytes(before, v.level, (f) => PS.tick(f, 'Compressing images…'));
    if (res.bytes.length >= before.length * 0.99) { PS.toast('This file is already compact: ' + PS.fmtBytes(before.length) + '. Nothing was changed.', 'info', 6000); return; }
    await docs.replaceWith(res.bytes, 'Reduce file size');
    PS.toast('Size: ' + PS.fmtBytes(before.length) + ' → ' + PS.fmtBytes(res.bytes.length) + ' (' + Math.round((1 - res.bytes.length / before.length) * 100) + '% smaller). ' + res.changed + ' of ' + res.images + ' images re-encoded.', 'info', 9000);
  });
};

/* ---------- compare ---------- */
function diffWords(a, b) {
  // longest common subsequence on word arrays -> flags for words only in a / only in b
  const n = a.length, m = b.length;
  const delA = new Uint8Array(n), addB = new Uint8Array(m);
  if (n * m > 6e6) {            // very long pages: compare as sets instead of sequences
    const sb = new Map(); for (const w of b) sb.set(w, (sb.get(w) || 0) + 1);
    const sa = new Map(); for (const w of a) sa.set(w, (sa.get(w) || 0) + 1);
    a.forEach((w, i) => { if (!sb.get(w)) delA[i] = 1; }); b.forEach((w, i) => { if (!sa.get(w)) addB[i] = 1; });
    return { delA, addB };
  }
  const W = m + 1, dp = new Uint16Array((n + 1) * W);
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i * W + j] = a[i] === b[j] ? dp[(i + 1) * W + j + 1] + 1 : Math.max(dp[(i + 1) * W + j], dp[i * W + j + 1]);
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { i++; j++; }
    else if (dp[(i + 1) * W + j] >= dp[i * W + j + 1]) delA[i++] = 1; else addB[j++] = 1;
  }
  while (i < n) delA[i++] = 1;
  while (j < m) addB[j++] = 1;
  return { delA, addB };
}
async function pageWords(page) {
  const vp = page.getViewport({ scale: 1 }), tc = await page.getTextContent(), out = [];
  for (const it of tc.items) {
    if (typeof it.str !== 'string' || !it.str.trim()) continue;
    const p = vp.convertToViewportPoint(it.transform[4], it.transform[5]);
    const h = it.height || 10, total = it.str.length || 1;
    const re = /\S+/g; let m;
    while ((m = re.exec(it.str))) out.push({ w: m[0], x: p[0] + it.width * (m.index / total), y: p[1] - h * 0.85, bw: it.width * (m[0].length / total), bh: h * 1.1 });
  }
  return { words: out, vp };
}
C.compareDialog = async function () {
  const f = await PS.pickFiles({ accept: '.pdf' });
  if (!f.length) return;
  const pdfjs = await PS.lib.pdfjs();
  const state = { pages: [], added: 0, removed: 0, changedPages: 0 };
  let otherTask = null;
  const wrap = PS.el('div', { class: 'cmp' });
  const summary = PS.el('div', { class: 'cmp-sum', text: 'Comparing…' });
  const list = PS.el('div', { class: 'cmp-list' });
  wrap.append(summary, list);
  const dlg = PS.dialog({ title: 'Compare: ' + D.name + '  ↔  ' + f[0].name, content: wrap, full: true, buttons: [{ label: 'Save report', onClick: () => { C.saveCompareReport(state, f[0].name); return false; } }, { label: 'Close', value: null, primary: true }] });
  dlg.then(() => { if (otherTask) otherTask.destroy(); });
  try {
    otherTask = pdfjs.getDocument(Object.assign({ data: f[0].bytes.slice() }, PS.pdfjsOpts));
    const other = await otherTask.promise;
    await C.withBuilt({}, async (mine) => {
      const n = Math.max(mine.numPages, other.numPages);
      for (let i = 1; i <= n; i++) {
        summary.textContent = 'Comparing page ' + i + ' of ' + n + '…';
        const pa = i <= mine.numPages ? await mine.getPage(i) : null, pb = i <= other.numPages ? await other.getPage(i) : null;
        const wa = pa ? await pageWords(pa) : { words: [] }, wb = pb ? await pageWords(pb) : { words: [] };
        const d = diffWords(wa.words.map(x => x.w), wb.words.map(x => x.w));
        const rem = d.delA.reduce((s, x) => s + x, 0), add = d.addB.reduce((s, x) => s + x, 0);
        const row = PS.el('div', { class: 'cmp-row' });
        let pixelDiff = 0;
        const draw = async (page, words, flags, cls) => {
          const cell = PS.el('div', { class: 'cmp-cell' });
          if (!page) { cell.appendChild(PS.el('div', { class: 'cmp-none', text: 'No page ' + i })); return { cell, canvas: null }; }
          const base = page.getViewport({ scale: 1 }), scale = Math.min(1.6, 620 / base.width);
          const vp = page.getViewport({ scale });
          const c = document.createElement('canvas'); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
          await page.render({ canvas: c, viewport: vp, background: '#ffffff' }).promise;
          const box = PS.el('div', { class: 'cmp-page' }, [c]);
          words.forEach((w, k) => { if (!flags[k]) return; const h = PS.el('div', { class: 'cmp-hit ' + cls }); h.style.left = (w.x / base.width * 100) + '%'; h.style.top = (w.y / base.height * 100) + '%'; h.style.width = (w.bw / base.width * 100) + '%'; h.style.height = (w.bh / base.height * 100) + '%'; box.appendChild(h); });
          cell.appendChild(box);
          return { cell, canvas: c };
        };
        const A = await draw(pa, wa.words, d.delA, 'del'), B = await draw(pb, wb.words, d.addB, 'add');
        if (A.canvas && B.canvas && A.canvas.width === B.canvas.width && A.canvas.height === B.canvas.height) {
          const da = A.canvas.getContext('2d').getImageData(0, 0, A.canvas.width, A.canvas.height).data, db = B.canvas.getContext('2d').getImageData(0, 0, B.canvas.width, B.canvas.height).data;
          let diff = 0; for (let k = 0; k < da.length; k += 16) if (Math.abs(da[k] - db[k]) + Math.abs(da[k + 1] - db[k + 1]) + Math.abs(da[k + 2] - db[k + 2]) > 60) diff++;
          pixelDiff = diff / (da.length / 16);
        } else if (pa && pb) pixelDiff = 1;
        const changed = rem || add || !pa || !pb || pixelDiff > 0.0008;
        if (changed) state.changedPages++;
        state.added += add; state.removed += rem;
        state.pages.push({ page: i, added: add, removed: rem, visual: pixelDiff, missing: !pa ? 'first' : !pb ? 'second' : null, addedWords: wb.words.filter((_, k) => d.addB[k]).map(x => x.w), removedWords: wa.words.filter((_, k) => d.delA[k]).map(x => x.w) });
        row.appendChild(PS.el('div', { class: 'cmp-head' + (changed ? ' changed' : '') }, ['Page ' + i + ' — ' + (changed ? (rem + ' word(s) only in this document, ' + add + ' only in the other' + (pixelDiff > 0.0008 && !rem && !add ? ' · looks different (' + (pixelDiff * 100).toFixed(1) + '% of the page)' : '')) : 'identical')]));
        row.appendChild(PS.el('div', { class: 'cmp-cols' }, [A.cell, B.cell]));
        list.appendChild(row);
        await PS.sleep(0);
      }
      summary.textContent = state.changedPages ? state.changedPages + ' of ' + n + ' page(s) differ. Red = only in "' + D.name + '" (' + state.removed + ' words). Green = only in "' + f[0].name + '" (' + state.added + ' words).' : 'No differences found in text or appearance across ' + n + ' page(s).';
    });
  } catch (e) { summary.textContent = 'Could not compare: ' + (e.message || e); console.error(e); }
};
C.saveCompareReport = function (state, otherName) {
  const lines = ['Comparison report', 'First:  ' + D.name, 'Second: ' + otherName, '', state.changedPages + ' page(s) differ · ' + state.removed + ' word(s) only in first · ' + state.added + ' word(s) only in second', ''];
  for (const p of state.pages) {
    if (!p.added && !p.removed && !p.missing && p.visual <= 0.0008) continue;
    lines.push('Page ' + p.page + (p.missing ? ' (missing in ' + p.missing + ' document)' : ''));
    if (p.removedWords.length) lines.push('  only in first:  ' + p.removedWords.join(' '));
    if (p.addedWords.length) lines.push('  only in second: ' + p.addedWords.join(' '));
    if (!p.removedWords.length && !p.addedWords.length && !p.missing) lines.push('  same words, different appearance (' + (p.visual * 100).toFixed(1) + '% of the page)');
  }
  PS.saveFile(new TextEncoder().encode(lines.join('\r\n')), 'comparison-report.txt', { mime: 'text/plain', desc: 'Text file', saveAs: true });
};
})();
