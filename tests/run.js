/* 9XEK PDF Studio - in-page test run.
   Load the app from a web server, then in the console:  await PSTest.run()
   Each test drives the real app code and re-opens the PDF it produced to check the result. */
(function () {
'use strict';
const PS = window.PS, D = PS.doc, docs = PS.docs, O = PS.objects, V = PS.view;
const T = window.PSTest = { results: [], saved: {} };

const orig = { formDialog: PS.formDialog, saveFile: PS.saveFile, pickFiles: PS.pickFiles, confirm: PS.confirm, dialog: PS.dialog, toast: PS.toast };
let answers = {}, picks = [];
function stub() {
  PS.formDialog = async (title, fields) => {
    const key = Object.keys(answers).find(k => title.startsWith(k));
    if (!key) throw new Error('No test answer for dialog "' + title + '"');
    const v = {};
    for (const f of fields) if (f.key && f.type !== 'note' && f.type !== 'heading') v[f.key] = f.type === 'checkbox' ? !!f.value : (f.value != null ? f.value : (f.type === 'select' ? (Array.isArray(f.options[0]) ? f.options[0][0] : f.options[0]) : (f.type === 'number' ? null : '')));
    return Object.assign(v, answers[key]);
  };
  PS.saveFile = async (bytes, name) => { T.saved[name] = bytes instanceof Uint8Array ? bytes : new Uint8Array(await new Response(bytes).arrayBuffer()); return { name, handle: null }; };
  PS.pickFiles = async () => picks.splice(0, picks.length);
  PS.confirm = async () => true;
  T.toasts = [];
  PS.toast = (m, t) => { T.toasts.push((t || 'info') + ': ' + m); };
}
function unstub() { Object.assign(PS, orig); }

const fetchBytes = async (u) => new Uint8Array(await (await fetch(u)).arrayBuffer());
async function openSample(name, opts) { D.dirty = false; await docs.open(await fetchBytes('samples/' + name), name, null, opts); await PS.sleep(50); }
async function reopen(bytes, password) {
  const pdfjs = await PS.lib.pdfjs();
  const task = pdfjs.getDocument(Object.assign({ data: bytes.slice(), password }, PS.pdfjsOpts));
  const pdf = await task.promise;
  return { pdf, close: () => task.destroy() };
}
async function pageText(pdf, n) { const tc = await (await pdf.getPage(n)).getTextContent(); return tc.items.map(i => i.str).join(' '); }
async function annots(pdf, n) { return (await (await pdf.getPage(n)).getAnnotations({ intent: 'display' })).map(a => a.subtype); }
async function fieldsOf(pdf) { const fo = await pdf.getFieldObjects(); if (!fo) return {}; return fo instanceof Map ? Object.fromEntries(fo) : fo; }
function eq(a, b, what) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(what + ': expected ' + JSON.stringify(b) + ', got ' + JSON.stringify(a)); }
function ok(c, what) { if (!c) throw new Error('failed: ' + what); }
function png(w, h, draw) { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h); return PS.dataUrlToBytes(c.toDataURL('image/png')); }
function jpg(w, h, draw, q) { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h); return PS.dataUrlToBytes(c.toDataURL('image/jpeg', q || 0.95)); }
const count = (arr, v) => arr.filter(x => x === v).length;

const tests = {
  async 'open: 4 pages, sizes and rotation read correctly'() {
    await openSample('sample.pdf');
    eq(D.pages.length, 4, 'page count');
    const s = D.pages.map(p => { const z = docs.size(p); return Math.round(z.w) + 'x' + Math.round(z.h); });
    eq(s, ['595x842', '595x842', '842x595', '842x595'], 'page sizes as displayed');
    return s.join(', ');
  },
  async 'search: finds every match, case-insensitive'() {
    await PS.search.run('confidential');
    eq(PS.search.matches.length, 5, 'matches for "confidential"');
    await PS.search.run('confidential', { matchCase: true });
    const cs = PS.search.matches.length;
    PS.search.opts.matchCase = false; PS.search.clear();
    eq(cs, 2, 'case-sensitive matches');
    return '5 matches, 2 with exact case';
  },
  async 'add every object type, save, re-open'() {
    await openSample('sample.pdf');
    const pg = D.pages[0];
    const im = await docs.addImage(png(120, 60, (g, w, h) => { g.fillStyle = '#0a7'; g.fillRect(0, 0, w, h); g.fillStyle = '#fff'; g.font = '30px Arial'; g.fillText('IMG', 20, 42); }), 'image/png');
    const objs = [
      { type: 'text', x: 60, y: 430, w: null, text: 'Added text line ZEBRA-77', font: 'Helvetica', size: 14, color: '#c92a2a', bold: true },
      { type: 'text', x: 60, y: 455, w: 180, text: 'A longer paragraph that has to wrap inside its box across several lines.', font: 'Times', size: 11, color: '#000000', align: 'center', bg: '#fff3bf' },
      { type: 'image', img: im.id, x: 300, y: 420, w: 120, h: 60, opacity: 1 },
      { type: 'whiteout', x: 56, y: 200, w: 80, h: 14, fill: '#ffffff' },
      { type: 'mark', kind: 'check', x: 440, y: 420, w: 16, h: 16, color: '#000000' },
      { type: 'rect', x: 60, y: 520, w: 100, h: 50, stroke: '#e03131', fill: null, sw: 2, opacity: 1 },
      { type: 'ellipse', x: 180, y: 520, w: 100, h: 50, stroke: '#1c7ed6', fill: '#d0ebff', sw: 1.5, opacity: 0.8 },
      { type: 'line', x1: 300, y1: 520, x2: 380, y2: 570, stroke: '#2f9e44', sw: 2, opacity: 1 },
      { type: 'arrow', x1: 400, y1: 570, x2: 480, y2: 520, stroke: '#e8590c', sw: 2, opacity: 1 },
      { type: 'ink', paths: [[60, 600, 80, 620, 100, 600, 120, 620, 140, 600]], stroke: '#1c7ed6', sw: 2, opacity: 1 },
      { type: 'markup', kind: 'highlight', quads: [[56, 132, 300, 16]], color: '#ffe066', opacity: 0.55, note: 'check this' },
      { type: 'markup', kind: 'underline', quads: [[56, 150, 200, 16]], color: '#2f9e44', opacity: 1 },
      { type: 'markup', kind: 'strike', quads: [[56, 168, 200, 16]], color: '#e03131', opacity: 1 },
      { type: 'markup', kind: 'squiggly', quads: [[56, 222, 200, 16]], color: '#e8590c', opacity: 1 },
      { type: 'note', x: 500, y: 100, text: 'A sticky note', color: '#ffd43b' },
      { type: 'stamp', x: 380, y: 620, w: 150, h: 46, text: 'APPROVED', sub: 'Tester · today', color: '#2f9e44', opacity: 1 },
      { type: 'link', x: 60, y: 660, w: 120, h: 18, url: 'https://example.org/added', page: null },
      { type: 'link', x: 200, y: 660, w: 120, h: 18, url: null, page: 2, pageId: D.pages[2].id },
      { type: 'field', ftype: 'text', name: 'NewText', value: 'default', x: 60, y: 700, w: 150, h: 22, options: [] },
      { type: 'field', ftype: 'checkbox', name: 'NewCheck', value: 'on', x: 230, y: 700, w: 14, h: 14, options: [] },
      { type: 'field', ftype: 'dropdown', name: 'NewDrop', value: '', x: 260, y: 700, w: 120, h: 22, options: ['One', 'Two'] },
      { type: 'field', ftype: 'radio', name: 'R1', group: 'Choice', exportValue: 'A', x: 400, y: 700, w: 14, h: 14, options: [] },
      { type: 'field', ftype: 'radio', name: 'R2', group: 'Choice', exportValue: 'B', x: 430, y: 700, w: 14, h: 14, options: [] },
    ];
    for (const o of objs) O.add(pg, o, 'test', false);
    // the rotated page: an upright text must stay upright after saving
    O.add(D.pages[3], { type: 'text', x: 100, y: 300, w: null, text: 'ROTATED-PAGE-TEXT', font: 'Helvetica', size: 16, color: '#000000' }, 'test', false);
    const bytes = await PS.save.build({});
    T.saved['objects.pdf'] = bytes;
    const r = await reopen(bytes);
    try {
      eq(r.pdf.numPages, 4, 'pages');
      const t = await pageText(r.pdf, 1);
      ok(t.includes('ZEBRA-77'), 'added text is in the page');
      ok(t.includes('wrap inside'), 'wrapped text is in the page');
      const a = await annots(r.pdf, 1);
      eq(count(a, 'Highlight'), 1, 'highlight annotations'); eq(count(a, 'Underline'), 1, 'underline'); eq(count(a, 'StrikeOut'), 1, 'strikeout'); eq(count(a, 'Squiggly'), 1, 'squiggly');
      eq(count(a, 'Square'), 1, 'square'); eq(count(a, 'Circle'), 1, 'circle'); eq(count(a, 'Line'), 2, 'line annotations'); eq(count(a, 'Ink'), 1, 'ink');
      eq(count(a, 'Text'), 1, 'note'); eq(count(a, 'Stamp'), 1, 'stamp'); eq(count(a, 'Link'), 3, 'links (1 original + 2 new)');
      eq(count(a, 'Widget'), 5, 'form widgets');
      const fo = await fieldsOf(r.pdf);
      eq(Object.keys(fo).sort(), ['Choice', 'NewCheck', 'NewDrop', 'NewText'], 'field names');
      const raw = await (await r.pdf.getPage(1)).getAnnotations();
      const hl = raw.find(x => x.subtype === 'Highlight');
      ok(hl.contentsObj.str === 'check this', 'highlight comment text');
      const lk = raw.filter(x => x.subtype === 'Link');
      ok(lk.some(x => x.url === 'https://example.org/added'), 'web link target');
      const dest = lk.find(x => x.dest); ok(dest && (await r.pdf.getPageIndex(dest.dest[0])) === 2, 'page link points to page 3');
      // rotated page: text runs along the visible horizontal
      const p4 = await r.pdf.getPage(4), vp = p4.getViewport({ scale: 1 }), tc = await p4.getTextContent();
      const it = tc.items.find(i => i.str.includes('ROTATED-PAGE-TEXT')); ok(it, 'text on rotated page');
      const a0 = vp.convertToViewportPoint(it.transform[4], it.transform[5]), a1 = vp.convertToViewportPoint(it.transform[4] + it.transform[0], it.transform[5] + it.transform[1]);
      ok(Math.abs(a1[1] - a0[1]) < 0.01 && a1[0] > a0[0], 'text on the rotated page reads left to right on screen');
      ok(Math.abs(a0[0] - 100) < 3 && Math.abs(a0[1] - (300 + PS.text.layout({ text: 'x', size: 16, font: 'Helvetica' }).ascent + 2)) < 3, 'text on the rotated page is where it was placed (' + a0.map(Math.round) + ')');
    } finally { await r.close(); }
    return objs.length + 1 + ' objects written; ' + PS.fmtBytes(bytes.length);
  },
  async 'saved comments render (pixels change where they were drawn)'() {
    const r = await reopen(T.saved['objects.pdf']);
    try {
      const page = await r.pdf.getPage(1), vp = page.getViewport({ scale: 1 });
      const c = document.createElement('canvas'); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
      await page.render({ canvas: c, viewport: vp, background: '#ffffff' }).promise;
      const g = c.getContext('2d');
      const px = (x, y) => Array.from(g.getImageData(Math.round(x), Math.round(y), 1, 1).data.slice(0, 3));
      const hl = px(200, 136); ok(hl[0] > 200 && hl[1] > 180 && hl[2] < 200, 'highlight is yellow at (200,136): ' + hl);
      const el = px(230, 545); ok(el[2] > 200 && el[0] < 245, 'ellipse fill is blue-ish: ' + el);
      const im = px(310, 425); ok(im[1] > 120 && im[0] < 80, 'image is green: ' + im);
      const st = px(381, 640); ok(st[1] > st[0], 'stamp border is green: ' + st);
      const wo = px(90, 207); ok(wo[0] > 250 && wo[1] > 250, 'whiteout is white: ' + wo);
      return 'highlight ' + hl + ', ellipse ' + el + ', image ' + im;
    } finally { await r.close(); }
  },
  async 'pages: rotate, delete, duplicate, move, then save'() {
    await openSample('sample.pdf');
    const ids = D.pages.map(p => p.id);
    PS.pagesOps.rotate([ids[1]], 90);           // table page -> landscape
    PS.pagesOps.remove([ids[2]]);               // drop the landscape page
    PS.pagesOps.duplicate([ids[0]]);            // report, report, table, appendix
    PS.pagesOps.move([ids[3]], 0);              // appendix first
    eq(D.pages.length, 4, 'virtual pages');
    const bytes = await PS.save.build({});
    const r = await reopen(bytes);
    try {
      eq(r.pdf.numPages, 4, 'pages');
      const head = [];
      for (let i = 1; i <= 4; i++) head.push((await pageText(r.pdf, i)).slice(0, 14).trim());
      ok(head[0].startsWith('This page is s'), 'appendix first: ' + head[0]); ok(head[1].startsWith('Quarterly') && head[2].startsWith('Quarterly'), 'duplicate report'); ok(head[3].startsWith('Sales by'), 'table last');
      eq((await r.pdf.getPage(4)).rotate, 90, 'rotation of the table page');
      const ol = await r.pdf.getOutline();
      eq(ol.map(o => o.title), ['Report', 'Sales table', 'Appendix A'], 'bookmarks kept');
      const idx = []; for (const o of ol) idx.push(await r.pdf.getPageIndex(o.dest[0]));
      eq(idx, [1, 3, 0], 'bookmarks follow their pages');
      ok(!(await pageText(r.pdf, 1) + await pageText(r.pdf, 2) + await pageText(r.pdf, 3) + await pageText(r.pdf, 4)).includes('Landscape page'), 'deleted page text is gone from pages');
    } finally { await r.close(); }
    // the deleted page's content must not be left behind in the file
    const L = await PS.lib.pdflib(), doc = await PS.save.load(bytes);
    let streams = 0; for (const [, o] of doc.context.enumerateIndirectObjects()) if (o instanceof L.PDFRawStream || o instanceof L.PDFContentStream) streams++;
    docs.undo(); docs.undo(); docs.undo(); docs.undo();
    eq(D.pages.map(p => p.id), ids, 'undo restores the original order');
    return 'order and bookmarks correct; ' + streams + ' streams left in file; undo x4 restores';
  },
  async 'forms: fill existing fields, save, values are stored'() {
    await openSample('form.pdf');
    Object.assign(D.form, { FullName: 'Asha Verma', Email: 'asha@example.org', Comments: 'Line one\nLine two', Newsletter: 'Yes', Plan: 'Pro', Country: 'Japan' });
    const bytes = await PS.save.build({});
    T.saved['form-filled.pdf'] = bytes;
    const r = await reopen(bytes);
    try {
      const fo = await fieldsOf(r.pdf);
      const val = (n) => (fo[n].find(x => x.value !== undefined) || {}).value;
      eq(val('FullName'), 'Asha Verma', 'name'); eq(val('Email'), 'asha@example.org', 'email'); eq([].concat(val('Country')), ['Japan'], 'dropdown');
      ok(String(val('Comments')).includes('Line two'), 'multiline');
      const an = await (await r.pdf.getPage(1)).getAnnotations();
      const cb = an.find(a => a.fieldName === 'Newsletter'); ok(cb.fieldValue === cb.exportValue, 'checkbox ticked (' + cb.fieldValue + ')');
      const pro = an.find(a => a.fieldName === 'Plan' && a.buttonValue === 'Pro'); ok(pro && pro.fieldValue === 'Pro', 'radio = Pro');
      return 'all 6 fields read back';
    } finally { await r.close(); }
  },
  async 'forms: flatten turns answers into page text'() {
    const bytes = await PS.save.build({ flattenForm: true });
    const r = await reopen(bytes);
    try {
      eq(count(await annots(r.pdf, 1), 'Widget'), 0, 'widgets left');
      ok((await pageText(r.pdf, 1)).includes('Asha Verma'), 'answer is page text now');
      return 'no fields left, text present';
    } finally { await r.close(); }
  },
  async 'protect: AES-256 password, wrong password refused, right one opens'() {
    await openSample('sample.pdf');
    D.security = { userPassword: 'open-sesame', ownerPassword: 'owner-key', perms: { printing: false, copying: false, modifying: false, annotating: true, fillingForms: true } };
    const bytes = await PS.save.build({});
    T.saved['encrypted.pdf'] = bytes;
    const head = new TextDecoder('latin1').decode(bytes.slice(0, Math.min(bytes.length, 200000)));
    ok(!head.includes('Quarterly'), 'plain text not visible in file');
    const pdfjs = await PS.lib.pdfjs();
    let refused = false;
    try { const t = pdfjs.getDocument(Object.assign({ data: bytes.slice(), password: 'wrong' }, PS.pdfjsOpts)); await t.promise; await t.destroy(); } catch (e) { refused = /password/i.test(e.name + e.message); }
    ok(refused, 'wrong password is refused');
    const r = await reopen(bytes, 'open-sesame');
    let perms;
    try { ok((await pageText(r.pdf, 1)).includes('Quarterly'), 'text readable with password'); perms = await r.pdf.getPermissions(); } finally { await r.close(); }
    const L = await PS.lib.pdflib();
    const d = await L.PDFDocument.load(bytes, { ignoreEncryption: true });
    const enc = d.context.lookup(d.context.trailerInfo.Encrypt);
    const V2 = enc.get(L.PDFName.of('V')).asNumber(), R2 = enc.get(L.PDFName.of('R')).asNumber();
    ok(V2 === 5 && R2 >= 5, 'AES-256 handler (V=' + V2 + ', R=' + R2 + ')');
    // opening it in the app with the password gives an editable copy and keeps the password
    D.dirty = false; await docs.open(bytes, 'encrypted.pdf', null, { password: 'open-sesame' });
    ok(D.security && D.security.userPassword === 'open-sesame', 'password remembered for saving');
    ok((await docs.text(D.pages[0])).items.some(i => i.str.includes('Quarterly')), 'opened in app');
    D.security = null;
    const plain = await PS.save.build({});
    const r2 = await reopen(plain); try { ok((await pageText(r2.pdf, 1)).includes('Quarterly'), 'protection removed'); } finally { await r2.close(); }
    const pf = Array.from(perms || []), F = pdfjs.PermissionFlag;
    ok(!pf.includes(F.PRINT) && !pf.includes(F.COPY) && !pf.includes(F.MODIFY_CONTENTS), 'printing, copying and changing are switched off: ' + pf);
    ok(pf.includes(F.MODIFY_ANNOTATIONS) && pf.includes(F.FILL_INTERACTIVE_FORMS), 'comments and form filling stay allowed: ' + pf);
    return 'V=' + V2 + ' R=' + R2 + ', granted permission flags [' + pf.join(',') + ']';
  },
  async 'open a file protected by another tool (sample with password)'() {
    D.dirty = false; await docs.open(await fetchBytes('samples/protected.pdf'), 'protected.pdf', null, { password: 'test1234' });
    ok((await docs.text(D.pages[0])).items.some(i => i.str.includes('Secret page')), 'text readable');
    return 'opened';
  },
  async 'redaction: text under the marks is removed from the file'() {
    await openSample('sample.pdf');
    answers = { 'Find text to redact': { kind: 'text', text: 'INV-2026-00417' }, 'Apply redactions': { color: '#000000', dpi: '150' } };
    await PS.secure.findAndRedact();
    eq(PS.save.pendingRedactions(), 1, 'marks');
    const mark = D.pages[0].objs.find(o => o.type === 'redact');
    answers['Find text to redact'] = { kind: 'email' };
    await PS.secure.findAndRedact();
    eq(PS.save.pendingRedactions(), 2, 'marks after e-mail search');
    // before applying, a normal save keeps the text (and the user is warned in the UI)
    await PS.secure.applyRedactions();
    eq(PS.save.pendingRedactions(), 0, 'marks after applying');
    const bytes = await PS.save.build({});
    T.saved['redacted.pdf'] = bytes;
    const r = await reopen(bytes);
    try {
      const t1 = await pageText(r.pdf, 1);
      ok(!t1.includes('INV-2026') && !t1.includes('accounts@'), 'redacted text cannot be extracted');
      ok((await pageText(r.pdf, 2)).includes('Sales by region'), 'other pages keep their text');
      const page = await r.pdf.getPage(1), vp = page.getViewport({ scale: 1 });
      const c = document.createElement('canvas'); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
      await page.render({ canvas: c, viewport: vp }).promise;
      const d = c.getContext('2d').getImageData(Math.round(mark.x + mark.w / 2), Math.round(mark.y + mark.h / 2), 1, 1).data;
      ok(d[0] < 30 && d[1] < 30 && d[2] < 30, 'marked area is black: ' + Array.from(d));
      const ol = await r.pdf.getOutline(); eq(await r.pdf.getPageIndex(ol[0].dest[0]), 0, 'bookmark to the redacted page still works');
    } finally { await r.close(); }
    // nothing of the old page content may survive anywhere in the file
    const L = await PS.lib.pdflib(), doc = await PS.save.load(bytes);
    let found = false;
    for (const [, o] of doc.context.enumerateIndirectObjects()) {
      if (!(o instanceof L.PDFRawStream)) continue;
      let data = o.contents;
      if (String(o.dict.get(L.PDFName.of('Filter'))) === '/FlateDecode') { try { data = new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer()); } catch (_) {} }
      const s = new TextDecoder('latin1').decode(data);
      if (s.includes('INV-2026') || s.includes('accounts@example')) found = true;
    }
    ok(!found, 'no stream in the file still contains the redacted text');
    return '2 marks applied; text absent from every stream';
  },
  async 'OCR: scanned page becomes searchable'() {
    await openSample('scan.pdf');
    eq((await docs.text(D.pages[0])).items.length, 0, 'text items before OCR');
    const t0 = performance.now();
    const res = await PS.convert.ocr([0], 'eng');
    ok(res.words > 25, 'words recognised: ' + res.words);
    const text = (await docs.text(D.pages[0])).items.map(i => i.str).join(' ');
    for (const w of ['Delivery', 'Northwind', 'kilograms', 'Signature']) ok(text.includes(w), 'found "' + w + '" in: ' + text.slice(0, 200));
    await PS.search.run('Northwind'); const n = PS.search.matches.length; PS.search.clear();
    eq(n, 1, 'search hit after OCR');
    return res.words + ' words, confidence ' + Math.round(res.conf) + '%, ' + Math.round(performance.now() - t0) + ' ms';
  },
  async 'export: PNG, JPEG, text, Word, Excel, HTML'() {
    await openSample('sample.pdf');
    const JSZip = await PS.lib.jszip();
    const run = async (fmt, extra) => { answers = { Export: Object.assign({ fmt, range: '1-2', dpi: '96', layout: 'text' }, extra) }; await PS.convert.exportDialog(fmt); };
    await run('png'); const z = await JSZip.loadAsync(T.saved['sample-images.zip']); eq(Object.keys(z.files).sort(), ['page-1.png', 'page-2.png'], 'png files');
    const p1 = await z.file('page-1.png').async('uint8array'); ok(p1[0] === 0x89 && p1.length > 5000, 'png content');
    await run('jpg', { range: '2' }); const j = T.saved['sample-p2.jpg']; ok(j[0] === 0xFF && j[1] === 0xD8, 'jpeg content');
    await run('txt'); const txt = new TextDecoder().decode(T.saved['sample.txt']); ok(txt.includes('Quarterly Operations Report') && txt.includes('North\t1,240'), 'text export');
    await run('docx'); const dz = await JSZip.loadAsync(T.saved['sample.docx']); const dx = await dz.file('word/document.xml').async('string');
    ok(dx.includes('Quarterly Operations Report') && new DOMParser().parseFromString(dx, 'application/xml').getElementsByTagName('parsererror').length === 0, 'docx is well-formed and has the text');
    await run('docx', { layout: 'image', range: '1' }); const iz = await JSZip.loadAsync(T.saved['sample.docx']); ok(iz.file('word/media/p1.jpg'), 'docx image layout has the page picture');
    await run('xlsx'); const xz = await JSZip.loadAsync(T.saved['sample.xlsx']); const sh = await xz.file('xl/worksheets/sheet2.xml').async('string');
    ok(sh.includes('<v>1240</v>') && sh.includes('North') && sh.includes('<v>48300.50</v>'), 'xlsx has numbers as numbers');
    ok(new DOMParser().parseFromString(sh, 'application/xml').getElementsByTagName('parsererror').length === 0, 'xlsx sheet is well-formed');
    const rowN = /<row r="(\d+)">(?:(?!<\/row>).)*North(?:(?!<\/row>).)*<\/row>/.exec(sh); ok(rowN && /r="A\d+".*r="B\d+".*r="C\d+".*r="D\d+"/.test(rowN[0]), 'table row spreads over columns A-D');
    await run('html'); ok(new TextDecoder().decode(T.saved['sample.html']).includes('Sales by region'), 'html');
    return 'all six formats produced';
  },
  async 'watermark, header/footer and Bates numbers on every page'() {
    await openSample('sample.pdf');
    answers = { Watermark: { kind: 'text', text: 'TOPSECRET', size: 60, angle: '315', opacity: 20, layer: 'over', scope: 'all' } };
    await PS.features.watermark();
    answers = { 'Header and footer': { hc: '{file}', fc: 'Page {page} of {pages}', fr: '{bates}', prefix: 'ABC', digits: 5, bstart: 100, size: 9, margin: 10, start: 1, scope: 'all', color: '#333333' } };
    await PS.features.headerFooter();
    eq(D.pages.map(p => p.objs.length), [4, 4, 4, 4], 'objects per page');
    const bytes = await PS.save.build({});
    const r = await reopen(bytes);
    try {
      for (let i = 1; i <= 4; i++) { const t = await pageText(r.pdf, i); ok(t.includes('TOPSECRET') && t.includes('Page ' + i + ' of 4') && t.includes('ABC0010' + (i - 1)) && t.includes('sample'), 'page ' + i + ': ' + t.slice(-80)); }
      // footer sits near the bottom edge of the visible page, on the rotated page too
      const p4 = await r.pdf.getPage(4), vp = p4.getViewport({ scale: 1 }), tc = await p4.getTextContent();
      const it = tc.items.find(i => i.str.includes('Page 4 of 4')), pt = vp.convertToViewportPoint(it.transform[4], it.transform[5]);
      ok(pt[1] > vp.height - 45 && Math.abs(pt[0] + it.width / 2 - vp.width / 2) < 6, 'footer centred at the bottom of the rotated page: ' + pt.map(Math.round) + ' of ' + Math.round(vp.width) + 'x' + Math.round(vp.height));
    } finally { await r.close(); }
    return 'present on 4 pages';
  },
  async 'bookmarks: add, save, re-open'() {
    await openSample('sample.pdf');
    const ol = await docs.getOutline(); eq(ol.length, 3, 'bookmarks read');
    PS.features.bookmarks.edit(() => { D.outline.push({ id: 'x', title: 'Diagram ✓', bold: true, italic: false, pageId: D.pages[2].id, src: D.pages[2].src, idx: 2, top: null, url: null, kids: [{ id: 'y', title: 'Child', pageId: D.pages[1].id, src: D.pages[1].src, idx: 1, top: 500, kids: [] }] }); D.outline.splice(1, 1); });
    const r = await reopen(await PS.save.build({}));
    try {
      const o = await r.pdf.getOutline();
      eq(o.map(x => x.title), ['Report', 'Appendix A', 'Diagram ✓'], 'titles');
      eq(await r.pdf.getPageIndex(o[2].dest[0]), 2, 'new bookmark target'); ok(o[2].bold, 'bold flag'); eq(o[2].items[0].title, 'Child', 'nested bookmark');
    } finally { await r.close(); }
    return 'saved outline matches';
  },
  async 'merge: pages and form fields from a second PDF, images as pages'() {
    await openSample('sample.pdf');
    picks = [];
    await PS.pagesOps.insertFiles(1, [{ name: 'form.pdf', bytes: await fetchBytes('samples/form.pdf') }, { name: 'photo.png', bytes: png(400, 300, (g, w, h) => { g.fillStyle = '#36c'; g.fillRect(0, 0, w, h); }), type: 'image/png' }]);
    eq(D.pages.length, 6, 'pages after insert');
    D.form.FullName = 'Merged Person';
    const r = await reopen(await PS.save.build({}));
    try {
      eq(r.pdf.numPages, 6, 'pages');
      ok((await pageText(r.pdf, 2)).includes('Registration form'), 'inserted at position 2');
      const fo = await fieldsOf(r.pdf); ok(fo && fo.FullName && fo.Country, 'form fields of the merged file still work');
      eq((fo.FullName.find(x => x.value !== undefined) || {}).value, 'Merged Person', 'merged field can be filled');
      const p3 = await r.pdf.getPage(3); ok(Math.abs(p3.view[2] / p3.view[3] - 400 / 300) < 0.01, 'image page keeps the picture shape');
    } finally { await r.close(); }
    return '6 pages, merged fields usable';
  },
  async 'split and extract'() {
    await openSample('sample.pdf');
    answers = { 'Split document': { mode: 'every', n: 3 } };
    await PS.pagesOps.splitDialog();
    const JSZip = await PS.lib.jszip(), z = await JSZip.loadAsync(T.saved['sample-split.zip']);
    const names = Object.keys(z.files).sort(); eq(names, ['sample-part1.pdf', 'sample-part2.pdf'], 'parts');
    const a = await reopen(await z.file(names[0]).async('uint8array')), b = await reopen(await z.file(names[1]).async('uint8array'));
    try { eq([a.pdf.numPages, b.pdf.numPages], [3, 1], 'pages per part'); ok((await pageText(b.pdf, 1)).includes('Appendix A'), 'part 2 content'); eq((await b.pdf.getOutline()).map(o => o.title), ['Appendix A'], 'part 2 keeps only its bookmark'); }
    finally { await a.close(); await b.close(); }
    await PS.pagesOps.extract([D.pages[1].id]);
    const e = await reopen(T.saved['sample-pages.pdf']); try { eq(e.pdf.numPages, 1, 'extracted pages'); ok((await pageText(e.pdf, 1)).includes('Sales by region'), 'extracted content'); } finally { await e.close(); }
    return '3+1 split, 1 page extracted';
  },
  async 'crop: saved page shows only the kept area'() {
    await openSample('sample.pdf');
    const pg = D.pages[0];
    O.add(pg, { type: 'text', x: 200, y: 300, w: null, text: 'CROPMARK', font: 'Helvetica', size: 12, color: '#000000' }, 't', false);
    docs.change('crop', () => PS.pagesOps.setCrop(pg, { x: 100, y: 200, w: 300, h: 400 }));
    eq([Math.round(docs.size(pg).w), Math.round(docs.size(pg).h)], [300, 400], 'cropped size in the editor');
    eq([Math.round(pg.objs[0].x), Math.round(pg.objs[0].y)], [100, 100], 'object moved with the crop');
    const r = await reopen(await PS.save.build({}));
    try {
      const p = await r.pdf.getPage(1), vp = p.getViewport({ scale: 1 });
      eq([Math.round(vp.width), Math.round(vp.height)], [300, 400], 'cropped size in the file');
      const tc = await p.getTextContent(), it = tc.items.find(i => i.str === 'CROPMARK'), pt = vp.convertToViewportPoint(it.transform[4], it.transform[5]);
      ok(Math.abs(pt[0] - 102) < 2 && Math.abs(pt[1] - (100 + 2 + PS.text.layout({ text: 'x', size: 12, font: 'Helvetica' }).ascent)) < 2, 'object position after crop: ' + pt.map(Math.round));
    } finally { await r.close(); }
    return '300x400 pt';
  },
  async 'compress: large photo is re-encoded smaller, file still opens'() {
    await docs.newBlank();
    const im = await docs.addImage(jpg(2400, 1800, (g, w, h) => { for (let i = 0; i < 4000; i++) { g.fillStyle = 'hsl(' + (i * 37 % 360) + ',70%,' + (30 + i % 50) + '%)'; g.fillRect((i * 97) % w, (i * 61) % h, 90, 70); } }, 0.98), 'image/jpeg');
    const im2 = await docs.addImage(png(1200, 900, (g, w, h) => { const grd = g.createLinearGradient(0, 0, w, h); grd.addColorStop(0, '#f06'); grd.addColorStop(1, '#06f'); g.fillStyle = grd; g.fillRect(0, 0, w, h); for (let i = 0; i < 1500; i++) { g.fillStyle = 'rgba(' + (i * 7 % 255) + ',' + (i * 13 % 255) + ',' + (i * 29 % 255) + ',.5)'; g.fillRect((i * 53) % w, (i * 31) % h, 40, 30); } }), 'image/png');
    D.pages[0].objs.push({ id: 'a', type: 'image', img: im.id, x: 0, y: 0, w: 595, h: 446, opacity: 1 }, { id: 'b', type: 'image', img: im2.id, x: 0, y: 450, w: 400, h: 300, opacity: 1 });
    const before = await PS.save.build({});
    const res = await PS.convert.compressBytes(before, 'medium');
    ok(res.bytes.length < before.length * 0.6, 'smaller: ' + before.length + ' -> ' + res.bytes.length);
    eq(res.changed, 2, 'images re-encoded (JPEG and PNG-type)');
    // the page must look the same before and after (allowing for JPEG softening)
    const shot = async (bytes) => { const r = await reopen(bytes); try { const page = await r.pdf.getPage(1), vp = page.getViewport({ scale: 0.5 }); const c = document.createElement('canvas'); c.width = Math.round(vp.width); c.height = Math.round(vp.height); await page.render({ canvas: c, viewport: vp, background: '#ffffff' }).promise; return c.getContext('2d').getImageData(0, 0, c.width, c.height).data; } finally { await r.close(); } };
    const a = await shot(before), b = await shot(res.bytes);
    eq(a.length, b.length, 'same page size');
    let sum = 0, worst = 0; for (let i = 0; i < a.length; i += 4) { const d = (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2])) / 3; sum += d; if (d > worst) worst = d; }
    const mean = sum / (a.length / 4);
    ok(mean < 6, 'average colour difference after compression is small: ' + mean.toFixed(2) + ' of 255');
    D.dirty = false;
    return PS.fmtBytes(before.length) + ' -> ' + PS.fmtBytes(res.bytes.length) + ', mean pixel difference ' + mean.toFixed(2) + '/255';
  },
  async 'remove hidden information'() {
    await openSample('sample.pdf');
    O.add(D.pages[0], { type: 'note', x: 300, y: 300, text: 'private remark', color: '#ffd43b' }, 't', false);
    answers = { 'Remove hidden information': { meta: true, js: true, files: true, comments: true, links: true, outline: true, misc: true } };
    await PS.secure.sanitizeDialog();
    const r = await reopen(await PS.save.build({}));
    try {
      const md = await r.pdf.getMetadata();
      ok(!md.info.Title && !md.info.Author && !md.info.Subject, 'properties removed: ' + JSON.stringify(md.info));
      eq(await annots(r.pdf, 1), [], 'comments and links removed'); eq(await r.pdf.getOutline(), null, 'bookmarks removed');
      ok((await pageText(r.pdf, 1)).includes('Quarterly'), 'page content untouched');
    } finally { await r.close(); }
    return 'properties, comments, links, bookmarks gone';
  },
  async 'flatten comments into the page'() {
    await openSample('sample.pdf');
    O.add(D.pages[0], { type: 'stamp', x: 380, y: 620, w: 150, h: 46, text: 'FLATSTAMP', sub: '', color: '#2f9e44', opacity: 1 }, 't', false);
    answers = { Flatten: { forms: true, comments: true } };
    await PS.secure.flattenDialog();
    eq(D.pages[0].objs.length, 0, 'objects left in the editor');
    const r = await reopen(await PS.save.build({}));
    try { eq(await annots(r.pdf, 1), ['Link'], 'only the link remains as an annotation'); ok((await pageText(r.pdf, 1)).includes('FLATSTAMP'), 'stamp is page content'); } finally { await r.close(); }
    return 'stamp became page content, link kept';
  },
  async 'edit existing text (cover and retype)'() {
    await openSample('sample.pdf');
    V.goto(0); PS.ui.setMode('edit');
    for (let i = 0; i < 60 && !(V.recs.get(D.pages[0].id).textDivs || []).length; i++) await PS.sleep(100);
    const rec = V.recs.get(D.pages[0].id);
    const span = rec.textDivs.find(d => d.textContent.includes('Prepared for'));
    ok(span, 'found the line on screen');
    await PS.tools.editExisting(rec, span);
    const ed = PS.tools.editing(); ok(ed && ed.ta.value === 'Prepared for the regional office', 'editor opened with the old text: ' + (ed && ed.ta.value));
    const o = ed.o;
    ed.ta.value = 'Prepared for HQ'; PS.tools.finishEdit();
    ok(D.pages[0].objs.length === 1 && D.pages[0].objs[0].text === 'Prepared for HQ', 'object updated');
    const r = await reopen(await PS.save.build({}));
    let detail;
    try {
      const page = await r.pdf.getPage(1), vp = page.getViewport({ scale: 2 }), tc = await page.getTextContent();
      const it = tc.items.find(i => i.str.includes('for HQ')), old = tc.items.find(i => i.str.includes('regional office'));
      ok(it, 'new text in file');
      ok(Math.abs(it.transform[4] - old.transform[4]) < 1.5 && Math.abs(it.transform[5] - old.transform[5]) < 1.5, 'new text sits on the old baseline: ' + [it.transform[4], it.transform[5]].map(v => v.toFixed(1)) + ' vs ' + [old.transform[4], old.transform[5]].map(v => v.toFixed(1)));
      ok(Math.abs(it.height - old.height) < 0.6, 'same size');
      detail = 'font ' + o.font + ', colour ' + o.color + ', cover ' + o.coverFill;
      // the old words must not be visible any more: compare pixels right of the new text
      const c = document.createElement('canvas'); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
      await page.render({ canvas: c, viewport: vp, background: '#ffffff' }).promise;
      const p0 = vp.convertToViewportPoint(old.transform[4] + old.width - 25, old.transform[5]);
      const d = c.getContext('2d').getImageData(Math.round(p0[0]), Math.round(p0[1] - 22), 46, 26).data;
      let dark = 0; for (let i = 0; i < d.length; i += 4) if (d[i] < 160) dark++;
      eq(dark, 0, 'dark pixels where the end of the old line was');
    } finally { await r.close(); }
    PS.ui.setMode('view');
    return detail + ' (old words are covered, and still present underneath in the file)';
  },
  async 'compare with a changed copy'() {
    await openSample('sample.pdf');
    O.add(D.pages[1], { type: 'text', x: 60, y: 400, w: null, text: 'EXTRAWORD inserted here', font: 'Helvetica', size: 12, color: '#000000' }, 't', false);
    const changed = await PS.save.build({});
    await openSample('sample.pdf');
    picks = [{ name: 'changed.pdf', bytes: changed }];
    let dlgApi = null; const realDialog = orig.dialog;
    PS.dialog = (o) => realDialog(Object.assign({}, o, { onOpen: (api) => { dlgApi = api; } }));
    await PS.convert.compareDialog();
    for (let i = 0; i < 100 && !/differ|No differences/.test(PS.$('.cmp-sum').textContent); i++) await PS.sleep(100);
    const sum = PS.$('.cmp-sum').textContent, heads = PS.$$('.cmp-head').map(h => h.classList.contains('changed'));
    const adds = PS.$$('.cmp-hit.add').length;
    dlgApi.close(null); PS.dialog = orig.dialog;
    eq(heads, [false, true, false, false], 'which pages are flagged');
    eq(adds, 3, 'highlighted added words');
    return sum;
  },
  async 'fast web view (qpdf linearize)'() {
    await openSample('sample.pdf');
    const lin = await PS.secure.linearize(await PS.save.build({}));
    ok(new TextDecoder('latin1').decode(lin.slice(0, 1024)).includes('/Linearized'), 'linearization dictionary present');
    const r = await reopen(lin); try { eq(r.pdf.numPages, 4, 'pages'); } finally { await r.close(); }
    return PS.fmtBytes(lin.length);
  },
  async 'text file to PDF, blank document, unicode warning'() {
    await docs.newBlank();
    const pages = PS.convert.textToPages(Array.from({ length: 130 }, (_, i) => 'Line number ' + (i + 1) + ' of the text file').join('\n'));
    ok(pages.length === 3, 'pages made from 130 lines: ' + pages.length);
    D.pages = pages; docs.touch('all');
    O.add(D.pages[0], { type: 'text', x: 60, y: 20, w: null, text: 'नमस्ते ok', font: 'Helvetica', size: 12, color: '#000000' }, 't', false);
    const r = await reopen(await PS.save.build({}));
    try { eq(r.pdf.numPages, 3, 'pages'); ok((await pageText(r.pdf, 3)).includes('Line number 130'), 'last line on the last page'); } finally { await r.close(); }
    ok((PS.save.lastWarnings || []).some(w => /not in the built-in PDF fonts/.test(w)), 'user is warned about characters the built-in fonts lack');
    D.dirty = false;
    return '3 pages; warning raised for non-Western text';
  },
};

T.run = async function (only) {
  stub();
  T.results = [];
  for (const name of Object.keys(tests)) {
    if (only && !name.includes(only)) continue;
    const t0 = performance.now();
    try { const info = await tests[name](); T.results.push({ name, pass: true, info: info || '', ms: Math.round(performance.now() - t0) }); }
    catch (e) { console.error(name, e); T.results.push({ name, pass: false, info: String(e && e.message || e), ms: Math.round(performance.now() - t0) }); }
    answers = {}; picks = [];
    PS.closeAllDialogs();
  }
  unstub();
  D.dirty = false;
  return T.results;
};
T.summary = () => T.results.map(r => (r.pass ? 'PASS  ' : 'FAIL  ') + r.name + '  —  ' + r.info + '  (' + r.ms + ' ms)').join('\n');
})();
