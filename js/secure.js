/* 9XEK PDF Studio - protect: passwords, redaction, remove hidden information, flatten, fast web view */
(function () {
'use strict';
const PS = window.PS, D = PS.doc, docs = PS.docs, V = PS.view;
const SC = PS.secure = {};

/* ---------- password protection ---------- */
SC.protectDialog = async function () {
  const s = D.security || {}, p = s.perms || {};
  const v = await PS.formDialog('Protect with password', [
    { type: 'heading', label: 'Password to open the document' },
    { key: 'user', label: 'Open password', type: 'password', value: s.userPassword || '' },
    { key: 'user2', label: 'Repeat it', type: 'password', value: s.userPassword || '' },
    { type: 'heading', label: 'Restrict what readers may do (optional)' },
    { key: 'owner', label: 'Permissions password', type: 'password', value: s.ownerPassword && s.ownerPassword !== s.userPassword ? s.ownerPassword : '', hint: 'Needed later to change these settings. Use a different password from the open password.' },
    { key: 'printing', label: 'Allow printing', type: 'checkbox', value: p.printing !== false },
    { key: 'copying', label: 'Allow copying text and pictures', type: 'checkbox', value: p.copying !== false },
    { key: 'modifying', label: 'Allow changing the document', type: 'checkbox', value: p.modifying !== false },
    { key: 'annotating', label: 'Allow comments', type: 'checkbox', value: p.annotating !== false },
    { key: 'fillingForms', label: 'Allow filling in form fields', type: 'checkbox', value: p.fillingForms !== false },
    { type: 'note', key: 'n', label: 'The file is encrypted with AES-256 when you save. Without the open password nobody can read it, so keep it safe: it cannot be recovered. The restrictions rely on the reader\'s PDF software respecting them.' },
  ], {
    ok: 'Apply', width: 520,
    extra: D.security ? PS.el('div', { class: 'form-extra' }, [PS.el('button', { class: 'btn small danger', text: 'Remove password protection', onclick: () => {
      docs.change('Remove protection', () => { D.security = null; }, 'meta');
      PS.closeAllDialogs(); PS.toast('Protection removed. Save the document to write an unprotected copy.');
    } })]) : null,
    validate: x => {
      if (!x.user && !x.owner) return 'Enter an open password, a permissions password, or both';
      if (x.user !== x.user2) return 'The two open passwords are not the same';
      if (x.user && x.user.length < 4) return 'Use at least 4 characters';
      if (x.owner && x.owner === x.user) return 'Use a different permissions password, or leave it empty';
      return null;
    },
  });
  if (!v) return;
  docs.change('Protect document', () => {
    D.security = { userPassword: v.user, ownerPassword: v.owner || v.user, perms: { printing: v.printing, copying: v.copying, modifying: v.modifying, annotating: v.annotating, fillingForms: v.fillingForms } };
  }, 'meta');
  PS.toast('Protection set. It is applied when you save the document.', 'info', 6000);
};

/* ---------- redaction ---------- */
SC.applyRedactions = async function () {
  const count = PS.save.pendingRedactions();
  if (!count) { PS.toast('There are no redaction marks. Use "Mark for redaction" first.', 'warn'); return false; }
  const affected = D.pages.filter(p => p.objs.some(o => o.type === 'redact'));
  const v = await PS.formDialog('Apply redactions', [
    { key: 'color', label: 'Fill colour', type: 'select', options: [['#000000', 'Black'], ['#ffffff', 'White'], ['#808080', 'Grey']] },
    { key: 'dpi', label: 'Page quality', type: 'select', value: '200', options: [['150', '150 dpi'], ['200', '200 dpi (recommended)'], ['300', '300 dpi (larger file)']] },
    { type: 'note', key: 'n', label: count + ' mark(s) on ' + affected.length + ' page(s). Each of these pages is rebuilt as a picture with the marked areas filled in, so the text and images underneath are gone from the file, not just covered. On those pages text can no longer be selected (run Recognize text afterwards to make it searchable again) and their links, comments and form fields are removed. Other pages are not changed.' },
  ], { ok: 'Apply ' + count + ' redaction(s)', danger: true, width: 520 });
  if (!v) return false;
  await PS.busy('Applying redactions…', async () => {
    const L = await PS.lib.pdflib();
    const ids = affected.map(p => p.id);
    const marks = new Map(affected.map(p => [p.id, p.objs.filter(o => o.type === 'redact').map(o => ({ x: o.x, y: o.y, w: o.w, h: o.h }))]));
    const sizes = new Map(affected.map(p => [p.id, docs.size(p)]));
    const out = await PS.convert.withBuilt({}, async (pdf, bytes) => {
      const doc = await PS.save.load(bytes), ctx = doc.context, N = (s) => L.PDFName.of(s);
      const pages = doc.getPages();
      let k = 0;
      for (const id of ids) {
        const i = docs.indexOf(id);
        await PS.tick(k++ / ids.length, 'Redacting page ' + (i + 1) + '…');
        const page = await pdf.getPage(i + 1);
        const canvas = await PS.convert.renderPage(page, +v.dpi);
        const size = sizes.get(id), sx = canvas.width / size.w, sy = canvas.height / size.h;
        const g = canvas.getContext('2d');
        g.fillStyle = v.color;
        for (const m of marks.get(id)) g.fillRect(Math.floor(m.x * sx) - 1, Math.floor(m.y * sy) - 1, Math.ceil(m.w * sx) + 2, Math.ceil(m.h * sy) + 2);
        const img = await doc.embedJpg(await PS.canvasToBytes(canvas, 'image/jpeg', 0.9));
        canvas.width = canvas.height = 0;
        const node = pages[i].node;
        for (const key of ['Contents', 'Resources', 'Annots', 'CropBox', 'Rotate', 'Thumb', 'BleedBox', 'TrimBox', 'ArtBox', 'Group', 'StructParents', 'B', 'AA', 'PieceInfo', 'Metadata']) node.delete(N(key));
        node.set(N('MediaBox'), ctx.obj([0, 0, size.w, size.h]));
        node.set(N('Resources'), ctx.obj({ XObject: { Im0: img.ref } }));
        const cs = L.PDFContentStream.of(ctx.obj({}), [L.pushGraphicsState(), L.concatTransformationMatrix(size.w, 0, 0, size.h, 0, 0), L.drawObject(N('Im0')), L.popGraphicsState()]);
        node.set(N('Contents'), ctx.register(cs));
      }
      // form fields that lived on the rebuilt pages are detached from the form
      try { pruneFields(doc, L); } catch (e) { console.warn(e); }
      await doc.flush();
      PS.save.gc(doc, L);
      return doc.save({ useObjectStreams: true, updateFieldAppearances: false });
    });
    await docs.replaceWith(out, 'Apply redactions');
  });
  PS.toast('Redactions applied to ' + affected.length + ' page(s). Save the document to keep the redacted version.', 'info', 8000);
  return true;
};
/* drops form fields whose widgets are no longer on any page */
function pruneFields(doc, L) {
  const N = (s) => L.PDFName.of(s), ctx = doc.context;
  const acro = doc.catalog.get(N('AcroForm')); if (!acro) return;
  const live = new Set();
  for (const p of doc.getPages()) { const a = p.node.Annots(); if (a) for (let i = 0; i < a.size(); i++) live.add(a.get(i)); }
  const keep = (ref) => {
    const d = ctx.lookup(ref);
    if (!(d instanceof L.PDFDict)) return false;
    const kids = d.lookup(N('Kids'));
    if (kids instanceof L.PDFArray) {
      for (let i = kids.size() - 1; i >= 0; i--) if (!keep(kids.get(i))) kids.remove(i);
      return kids.size() > 0;
    }
    return live.has(ref);
  };
  const form = ctx.lookup(acro);
  const fields = form instanceof L.PDFDict ? form.lookup(N('Fields')) : null;
  if (fields instanceof L.PDFArray) for (let i = fields.size() - 1; i >= 0; i--) if (!keep(fields.get(i))) fields.remove(i);
}

const PATTERNS = {
  email: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,
  phone: /(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{2,5}\)?[\s.-]?)?\d{3,5}[\s.-]?\d{3,5}\b/g,
  card: /\b(?:\d[ -]?){13,19}\b/g,
  date: /\b(?:\d{1,2}[\/.-]\d{1,2}[\/.-]\d{2,4}|\d{4}-\d{2}-\d{2})\b/g,
  number: /\b\d{5,}\b/g,
};
SC.findAndRedact = async function () {
  const v = await PS.formDialog('Find text to redact', [
    { key: 'kind', label: 'Find', type: 'select', options: [['text', 'A word or phrase'], ['email', 'E-mail addresses'], ['phone', 'Phone numbers'], ['card', 'Card-like numbers (13–19 digits)'], ['date', 'Dates'], ['number', 'Numbers with 5 or more digits'], ['regex', 'Regular expression']] },
    { key: 'text', label: 'Text or expression', value: String(window.getSelection()).trim().slice(0, 80), showIf: x => x.kind === 'text' || x.kind === 'regex' },
    { key: 'cs', label: 'Match upper/lower case', type: 'checkbox', showIf: x => x.kind === 'text' },
    { type: 'note', key: 'n', label: 'Every match gets a redaction mark you can review, move or delete. Nothing is removed until you choose "Apply redactions". Text inside pictures or scans is not found; mark those areas by hand.' },
  ], { ok: 'Mark matches', validate: x => (x.kind === 'text' || x.kind === 'regex') && !x.text ? 'Type what to look for' : null });
  if (!v) return;
  let re;
  try {
    if (v.kind === 'text') re = new RegExp(v.text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), v.cs ? 'g' : 'gi');
    else if (v.kind === 'regex') re = new RegExp(v.text, 'g');
    else re = new RegExp(PATTERNS[v.kind].source, 'g');
  } catch (e) { PS.toast('That expression is not valid: ' + e.message, 'error'); return; }
  let total = 0;
  await PS.busy('Searching…', async () => {
    const add = [];
    for (let i = 0; i < D.pages.length; i++) {
      const pg = D.pages[i];
      if (!pg.src) continue;
      if (i % 5 === 0) await PS.tick(i / D.pages.length, 'Searching page ' + (i + 1) + '…');
      const pt = await PS.search.pageText(pg);
      const matches = [];
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(pt.text))) {
        if (!m[0].length) { re.lastIndex++; continue; }
        if (!m[0].trim()) continue;
        matches.push({ page: pg.id, start: pt.map[m.index], end: pt.map[m.index + m[0].length - 1] });
      }
      if (!matches.length) continue;
      const rects = await PS.search.measure(pg, matches);
      const size = docs.size(pg);
      for (const r of rects) add.push([pg, { id: PS.uid('o'), type: 'redact', x: r[0] * size.w - 1, y: r[1] * size.h - 1, w: r[2] * size.w + 2, h: r[3] * size.h + 2 }]);
      total += matches.length;
    }
    if (add.length) docs.change('Mark for redaction', () => { for (const [pg, o] of add) pg.objs.push(o); });
  });
  if (total) PS.toast(total + ' match(es) marked. Review them, then choose "Apply redactions".', 'info', 7000);
  else PS.toast('No matches found', 'warn');
};

/* ---------- remove hidden information ---------- */
SC.sanitizeDialog = async function () {
  const v = await PS.formDialog('Remove hidden information', [
    { key: 'meta', label: 'Document properties (title, author, dates, software names)', type: 'checkbox', value: true },
    { key: 'js', label: 'Scripts and automatic actions', type: 'checkbox', value: true },
    { key: 'files', label: 'Attached files', type: 'checkbox', value: true },
    { key: 'comments', label: 'Comments and markup', type: 'checkbox', value: false },
    { key: 'links', label: 'Links', type: 'checkbox', value: false },
    { key: 'outline', label: 'Bookmarks', type: 'checkbox', value: false },
    { key: 'misc', label: 'Page thumbnails and private application data', type: 'checkbox', value: true },
    { type: 'note', key: 'n', label: 'This cleans the working copy; save the document afterwards. It does not look inside the visible page content: use Redact for text and pictures on the pages.' },
  ], { ok: 'Remove', width: 520 });
  if (!v) return;
  let report = [];
  await PS.busy('Cleaning…', async () => {
    const L = await PS.lib.pdflib();
    const bytes = await PS.save.build({ noSecurity: true });
    const doc = await PS.save.load(bytes), ctx = doc.context, N = (s) => L.PDFName.of(s), cat = doc.catalog;
    const names = cat.lookup(N('Names'));
    if (v.meta) {
      cat.delete(N('Metadata'));
      const info = ctx.obj({}); ctx.trailerInfo.Info = ctx.register(info);
      for (const [, o] of ctx.enumerateIndirectObjects()) { const d = o instanceof L.PDFStream ? o.dict : o; if (d instanceof L.PDFDict && d !== cat) d.delete(N('Metadata')); }
      report.push('properties');
    }
    if (v.js) {
      let n = 0;
      const isJs = (x) => { const d = ctx.lookup(x); return d instanceof L.PDFDict && d.lookup(N('S')) === N('JavaScript'); };
      if (cat.get(N('OpenAction')) && isJs(cat.get(N('OpenAction')))) { cat.delete(N('OpenAction')); n++; }
      if (names instanceof L.PDFDict && names.get(N('JavaScript'))) { names.delete(N('JavaScript')); n++; }
      for (const [, o] of ctx.enumerateIndirectObjects()) {
        const d = o instanceof L.PDFStream ? null : o;
        if (!(d instanceof L.PDFDict)) continue;
        if (d.get(N('AA'))) { d.delete(N('AA')); n++; }
        const a = d.get(N('A'));
        if (a && isJs(a)) { d.delete(N('A')); n++; }
      }
      report.push(n + ' script/action entr' + (n === 1 ? 'y' : 'ies'));
    }
    if (v.files) {
      if (names instanceof L.PDFDict) names.delete(N('EmbeddedFiles'));
      cat.delete(N('AF'));
      report.push('attachments');
    }
    let removedAnn = 0;
    for (const page of doc.getPages()) {
      const annots = page.node.Annots();
      if (annots) for (let i = annots.size() - 1; i >= 0; i--) {
        const d = ctx.lookup(annots.get(i));
        const st = d instanceof L.PDFDict ? d.get(N('Subtype')) : null;
        const isLink = st === N('Link'), isWidget = st === N('Widget'), isFile = st === N('FileAttachment');
        if ((v.comments && !isLink && !isWidget) || (v.links && isLink) || (v.files && isFile)) { annots.remove(i); removedAnn++; }
      }
      if (v.misc) { page.node.delete(N('Thumb')); page.node.delete(N('PieceInfo')); }
    }
    if (removedAnn) report.push(removedAnn + ' comment/link item(s)');
    if (v.outline) { cat.delete(N('Outlines')); report.push('bookmarks'); }
    if (v.misc) { cat.delete(N('PieceInfo')); report.push('thumbnails and private data'); }
    PS.save.gc(doc, L);
    const out = await doc.save({ useObjectStreams: true, updateFieldAppearances: false });
    D.attach = v.files ? [] : D.attach;
    await docs.replaceWith(out, 'Remove hidden information');
  });
  PS.toast('Removed: ' + report.join(', ') + '. Save the document to keep the cleaned copy.', 'info', 8000);
};

/* ---------- flatten ---------- */
/* draws the appearance of every remaining annotation into its page and removes the annotation */
function flattenAnnots(doc, L, keepLinks, keepWidgets) {
  const ctx = doc.context, N = (s) => L.PDFName.of(s);
  const nums = (arr) => { const o = []; for (let i = 0; i < arr.size(); i++) { const v = arr.lookup(i); o.push(v instanceof L.PDFNumber ? v.asNumber() : 0); } return o; };
  let count = 0;
  for (const page of doc.getPages()) {
    const annots = page.node.Annots();
    if (!annots) continue;
    for (let i = annots.size() - 1; i >= 0; i--) {
      const d = ctx.lookup(annots.get(i));
      if (!(d instanceof L.PDFDict)) { annots.remove(i); continue; }
      const st = d.get(N('Subtype'));
      if (st === N('Link') && keepLinks) continue;
      if (st === N('Widget') && keepWidgets) continue;
      annots.remove(i);
      if (st === N('Popup') || st === N('Link')) continue;
      const flags = d.lookup(N('F')); const f = flags instanceof L.PDFNumber ? flags.asNumber() : 0;
      if (f & 2 || f & 32) continue;                                   // hidden / no-view
      const ap = d.lookup(N('AP'));
      if (!(ap instanceof L.PDFDict)) continue;
      let nRef = ap.get(N('N')), n = ctx.lookup(nRef);
      if (n instanceof L.PDFDict && !(n instanceof L.PDFStream)) { const as = d.get(N('AS')); if (!as) continue; nRef = n.get(as); n = ctx.lookup(nRef); }
      if (!(n instanceof L.PDFStream) || !(nRef instanceof L.PDFRef)) continue;
      const rectArr = d.lookup(N('Rect')), bboxArr = n.dict.lookup(N('BBox'));
      if (!(rectArr instanceof L.PDFArray) || !(bboxArr instanceof L.PDFArray)) continue;
      const r = nums(rectArr), b = nums(bboxArr);
      const mArr = n.dict.lookup(N('Matrix')), m = mArr instanceof L.PDFArray ? nums(mArr) : [1, 0, 0, 1, 0, 0];
      const pts = [[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]].map(p => PS.geom.apply(m, p[0], p[1]));
      const tx0 = Math.min(...pts.map(p => p[0])), tx1 = Math.max(...pts.map(p => p[0])), ty0 = Math.min(...pts.map(p => p[1])), ty1 = Math.max(...pts.map(p => p[1]));
      const rx0 = Math.min(r[0], r[2]), rx1 = Math.max(r[0], r[2]), ry0 = Math.min(r[1], r[3]), ry1 = Math.max(r[1], r[3]);
      if (tx1 - tx0 < 1e-6 || ty1 - ty0 < 1e-6) continue;
      const sx = (rx1 - rx0) / (tx1 - tx0), sy = (ry1 - ry0) / (ty1 - ty0);
      const name = page.node.newXObject('FlatAnn', nRef);
      page.pushOperators(L.pushGraphicsState(), L.concatTransformationMatrix(sx, 0, 0, sy, rx0 - tx0 * sx, ry0 - ty0 * sy), L.drawObject(name), L.popGraphicsState());
      count++;
    }
  }
  return count;
}
SC.flattenDialog = async function () {
  const v = await PS.formDialog('Flatten', [
    { key: 'forms', label: 'Form fields (answers become plain text on the page)', type: 'checkbox', value: true },
    { key: 'comments', label: 'Comments, markup, stamps and drawings', type: 'checkbox', value: true },
    { type: 'note', key: 'n', label: 'Flattened items become part of the page: they can no longer be edited, removed or filled in by the next reader. Links keep working.' },
  ], { ok: 'Flatten', width: 500, validate: x => x.forms || x.comments ? null : 'Choose what to flatten' });
  if (!v) return;
  await PS.busy('Flattening…', async () => {
    const L = await PS.lib.pdflib();
    const bytes = await PS.save.build({ noSecurity: true, flatten: v.comments, flattenForm: v.forms });
    let out = bytes;
    if (v.comments) {
      const doc = await PS.save.load(bytes);
      if (v.forms) { try { doc.getForm().flatten(); } catch (_) {} }
      flattenAnnots(doc, L, true, !v.forms);
      out = await doc.save({ useObjectStreams: true, updateFieldAppearances: false });
    }
    await docs.replaceWith(out, 'Flatten');
  });
  PS.save.showWarnings();
  PS.toast('Flattened. Save the document to keep the result.');
};
SC.flattenAnnots = flattenAnnots;

/* ---------- fast web view (linearize with qpdf) ---------- */
SC.linearize = async function (bytes) {
  const make = await PS.lib.qpdf();
  const q = await make();
  q.FS.writeFile('/in.pdf', bytes);
  const code = q.callMain(['/in.pdf', '--linearize', '--object-streams=generate', '/out.pdf']);
  let out = null;
  try { out = q.FS.readFile('/out.pdf'); } catch (_) {}
  if (!out || !out.length) throw new Error('The file could not be optimised (qpdf exit code ' + code + ')');
  return out;
};
})();
