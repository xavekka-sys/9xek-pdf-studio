/* 9XEK PDF Studio - document model: sources, virtual pages, undo, open */
(function () {
'use strict';
const PS = window.PS;

/*
  A document is a list of "virtual pages". Each one points at a page of a loaded
  source PDF (or is blank) and carries its own extra rotation, crop and the objects
  drawn on top of it. Nothing is written into a PDF until Save / Export, so page
  moves, deletes and edits are instant and can be undone.
  Object coordinates are in "view space": points, origin at the top-left of the
  visible page as it is displayed, y pointing down.
*/
const D = PS.doc = {
  open: false, name: '', handle: null, dirty: false,
  sources: new Map(), images: new Map(), pages: [],
  primary: null, form: {}, outline: null, outlineDirty: false,
  meta: null, metaDirty: false, security: null, restricted: false,
  undo: [], redo: [],
};
const docs = PS.docs = {};
const MAX_UNDO = 60;

/* ---------- page geometry ---------- */
docs.rot = (pg) => (((pg.baseRot + pg.rot) % 360) + 360) % 360;
docs.box = (pg) => pg.crop || pg.box;
docs.size = function (pg) {
  const b = docs.box(pg), r = docs.rot(pg);
  const w = b[2] - b[0], h = b[3] - b[1];
  return (r === 90 || r === 270) ? { w: h, h: w } : { w, h };
};
docs.matrix = (pg) => PS.geom.viewMatrix(docs.box(pg), docs.rot(pg));
docs.inverse = (pg) => PS.geom.invert(docs.matrix(pg));
docs.pageById = (id) => D.pages.find(p => p.id === id);
docs.indexOf = (id) => D.pages.findIndex(p => p.id === id);
docs.findPage = (src, idx) => D.pages.findIndex(p => p.src === src && p.idx === idx);

/* ---------- sources ---------- */
async function askPassword(name, wrong) {
  const r = await PS.formDialog('Password required', [
    { key: 'pw', label: 'Password', type: 'password' },
  ], { intro: (wrong ? 'That password did not work. ' : '') + '"' + name + '" is protected. Enter its password to open it.', ok: 'Open' });
  return r ? r.pw : null;
}
async function openWithPdfjs(bytes, name, opts) {
  const pdfjs = await PS.lib.pdfjs();
  const params = Object.assign({ data: bytes.slice() }, PS.pdfjsOpts);
  if (opts.password != null) params.password = opts.password;
  const task = pdfjs.getDocument(params);
  let used = opts.password != null ? opts.password : null, cancelled = false;
  task.onPassword = (update, reason) => {
    if (opts.noPrompt) { cancelled = true; task.destroy(); return; }
    askPassword(name, reason === 2).then(pw => { if (pw == null) { cancelled = true; task.destroy(); } else { used = pw; update(pw); } });
  };
  try { return { pdf: await task.promise, used }; }
  catch (e) {
    if (cancelled) { if (opts.noPrompt) throw new Error('"' + name + '" needs a password'); throw PS.cancelled(); }
    throw new Error('Could not open "' + name + '": ' + (e && e.message ? e.message : e));
  }
}

/* Loads PDF bytes as a source. Encrypted files are decrypted into a working copy. */
docs.loadSource = async function (bytes, name, opts) {
  opts = opts || {};
  let security = null, restricted = false;
  const orig = bytes;                      // the file exactly as it was read (digital signatures refer to these bytes)
  let { pdf, used } = await openWithPdfjs(bytes, name, opts);
  let perms = null;
  try { perms = await pdf.getPermissions(); } catch (_) {}
  if (perms !== null || used) {
    // encrypted: make a decrypted working copy so the file can be edited
    const L = await PS.lib.pdflib();
    let plain = null;
    for (const pw of Array.from(new Set([used || '', '']))) {
      try {
        const d = await L.PDFDocument.load(bytes, { password: pw, updateMetadata: false });
        PS.save.tidy(d, L); PS.save.gc(d, L);
        plain = await d.save({ useObjectStreams: true, updateFieldAppearances: false });
        break;
      } catch (e) { console.warn('decrypt attempt failed', e); }
    }
    try { await pdf.loadingTask.destroy(); } catch (_) {}
    if (!plain) throw new Error('"' + name + '" uses a kind of protection this app cannot unlock for editing');
    if (used) security = { userPassword: used, ownerPassword: used, perms: null }; else restricted = true;
    bytes = plain;
    pdf = (await openWithPdfjs(bytes, name, { noPrompt: true })).pdf;
  }
  const src = { id: PS.uid('s'), name: name || 'document.pdf', bytes, orig, encrypted: orig !== bytes, pdf, n: pdf.numPages, text: new Map(), security, restricted };
  D.sources.set(src.id, src);
  return src;
};

/* Builds page records for every page of a source. */
docs.pagesOf = async function (src, onProgress) {
  const out = [];
  for (let i = 0; i < src.n; i++) {
    const p = await src.pdf.getPage(i + 1);
    out.push({ id: PS.uid('p'), src: src.id, idx: i, rot: 0, baseRot: p.rotate || 0, box: p.view.slice(), crop: null, objs: [], delAnn: [] });
    if (onProgress && i % 50 === 49) await onProgress(i / src.n);
  }
  return out;
};
docs.blankPage = (w, h) => ({ id: PS.uid('p'), src: null, idx: -1, rot: 0, baseRot: 0, box: [0, 0, w || 595.28, h || 841.89], crop: null, objs: [], delAnn: [] });

docs.pdfPage = async function (pg) {
  if (!pg.src) return null;
  const s = D.sources.get(pg.src);
  return s.pdf.getPage(pg.idx + 1);
};
/* text content of a page (cached per source page) */
docs.text = function (pg) {
  if (!pg.src) return Promise.resolve({ items: [], styles: {} });
  const s = D.sources.get(pg.src);
  if (!s.text.has(pg.idx)) {
    s.text.set(pg.idx, s.pdf.getPage(pg.idx + 1).then(p => p.getTextContent()).then(tc => {
      tc.items = tc.items.filter(it => typeof it.str === 'string');
      return tc;
    }));
  }
  return s.text.get(pg.idx);
};

/* ---------- images used by objects ---------- */
docs.addImage = async function (bytes, mime) {
  let type = mime || '';
  const isPng = bytes[0] === 0x89 && bytes[1] === 0x50, isJpg = bytes[0] === 0xFF && bytes[1] === 0xD8;
  let url = URL.createObjectURL(new Blob([bytes], { type: isPng ? 'image/png' : isJpg ? 'image/jpeg' : (type || 'image/png') }));
  let im = await PS.loadImage(url);
  if (!isPng && !isJpg) {
    // convert anything else the browser can read (webp, gif, bmp, svg...) to PNG
    const c = document.createElement('canvas');
    c.width = im.naturalWidth || 600; c.height = im.naturalHeight || 400;
    c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
    bytes = await PS.canvasToBytes(c, 'image/png');
    URL.revokeObjectURL(url);
    url = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }));
    im = await PS.loadImage(url);
    type = 'image/png';
  } else type = isPng ? 'image/png' : 'image/jpeg';
  const rec = { id: PS.uid('i'), bytes, mime: type, url, w: im.naturalWidth, h: im.naturalHeight };
  D.images.set(rec.id, rec);
  return rec;
};

/* ---------- undo / redo ---------- */
function snapshot(label) {
  return {
    label,
    pages: D.pages.map(p => Object.assign({}, p, { box: p.box.slice(), crop: p.crop ? p.crop.slice() : null, objs: PS.clone(p.objs), delAnn: p.delAnn.slice() })),
    form: Object.assign({}, D.form), outline: PS.clone(D.outline), outlineDirty: D.outlineDirty,
    meta: PS.clone(D.meta), metaDirty: D.metaDirty, security: PS.clone(D.security), primary: D.primary,
  };
}
function restore(s) {
  D.pages = s.pages; D.form = s.form; D.outline = s.outline; D.outlineDirty = s.outlineDirty;
  D.meta = s.meta; D.metaDirty = s.metaDirty; D.security = s.security; D.primary = s.primary;
}
docs.pushUndo = function (label) {
  D.undo.push(snapshot(label));
  if (D.undo.length > MAX_UNDO) D.undo.shift();
  D.redo.length = 0;
  PS.emit('undo:changed');
};
docs.undo = function () {
  if (!D.undo.length) return;
  const s = D.undo.pop();
  D.redo.push(snapshot(s.label));
  restore(s);
  docs.touch('all');
  PS.status('Undid: ' + s.label);
};
docs.redo = function () {
  if (!D.redo.length) return;
  const s = D.redo.pop();
  D.undo.push(snapshot(s.label));
  restore(s);
  docs.touch('all');
  PS.status('Redid: ' + s.label);
};
/* Marks the document as changed and tells the views what to refresh:
   kind = 'all' (page list changed), 'page' (one page's objects, id given), 'meta' */
docs.touch = function (kind, id) {
  D.dirty = true;
  PS.emit('doc:changed', { kind: kind || 'all', id });
  PS.emit('undo:changed');
};
/* Runs a change with an undo point. */
docs.change = function (label, fn, kind, id) {
  docs.pushUndo(label);
  const r = fn();
  docs.touch(kind || 'all', id);
  return r;
};

/* ---------- open / new / close ---------- */
function reset() {
  for (const s of D.sources.values()) { try { s.pdf.loadingTask.destroy(); } catch (_) {} }
  for (const im of D.images.values()) URL.revokeObjectURL(im.url);
  D.sources.clear(); D.images.clear();
  D.pages = []; D.primary = null; D.form = {}; D.outline = null; D.outlineDirty = false;
  D.meta = null; D.metaDirty = false; D.security = null; D.restricted = false; D.attach = [];
  D.undo = []; D.redo = []; D.dirty = false; D.open = false; D.name = ''; D.handle = null;
}
docs.confirmDiscard = async function () {
  if (!D.open || !D.dirty) return true;
  return PS.confirm('Discard changes?', '"' + D.name + '" has changes that are not saved. Continue and lose them?', 'Discard changes', true);
};
docs.open = async function (bytes, name, handle, opts) {
  if (!(await docs.confirmDiscard())) return false;
  await PS.busy('Opening ' + name + '…', async () => {
    // load first: if it fails (bad file, cancelled password) the current document stays as it is
    const src = await docs.loadSource(bytes, name, opts);
    D.sources.delete(src.id);
    reset();
    D.sources.set(src.id, src);
    D.pages = await docs.pagesOf(src, (f) => PS.tick(f, 'Reading pages…'));
    D.primary = src.id; D.security = src.security; D.restricted = src.restricted;
    D.name = name; D.handle = handle || null; D.open = true;
  });
  PS.emit('doc:opened');
  if (D.restricted) PS.toast('This PDF has permission restrictions set by its author. Edit it only if you have the right to.', 'warn', 8000);
  else if (D.security) PS.toast('Password accepted. The same password will be kept when you save.', 'info', 6000);
  return true;
};
docs.newBlank = async function (w, h, count) {
  if (!(await docs.confirmDiscard())) return false;
  reset();
  for (let i = 0; i < (count || 1); i++) D.pages.push(docs.blankPage(w, h));
  D.name = 'Untitled.pdf'; D.open = true; D.dirty = true;
  PS.emit('doc:opened');
  return true;
};
docs.close = async function () {
  if (!(await docs.confirmDiscard())) return false;
  reset();
  PS.emit('doc:closed');
  return true;
};
/* Replaces the whole document by new PDF bytes (used after "apply" style operations). Undoable. */
docs.replaceWith = async function (bytes, label) {
  const src = await docs.loadSource(bytes, D.name, { noPrompt: true });
  const pages = await docs.pagesOf(src);
  docs.pushUndo(label);
  D.pages = pages; D.primary = src.id; D.form = {}; D.outline = null; D.outlineDirty = false;
  D.meta = null; D.metaDirty = false;
  docs.touch('all');
};

/* True while the document is still exactly the file that was opened: nothing added, moved, filled in or changed. */
docs.pristine = function () {
  const src = D.primary && D.sources.get(D.primary);
  if (!src || D.pages.length !== src.n) return false;
  if (!D.pages.every((p, k) => p.src === src.id && p.idx === k && !p.rot && !p.crop && !p.objs.length && !(p.delAnn && p.delAnn.length))) return false;
  if (Object.keys(D.form).length || D.outlineDirty || D.metaDirty || (D.attach && D.attach.length)) return false;
  return JSON.stringify(D.security || null) === JSON.stringify(src.security || null);
};

/* ---------- outline (bookmarks) ---------- */
async function convertOutline(src, items) {
  const out = [];
  for (const it of items || []) {
    const node = { id: PS.uid('b'), title: it.title || '', bold: !!it.bold, italic: !!it.italic, src: null, idx: -1, top: null, url: it.url || null, kids: [] };
    try {
      let dest = it.dest;
      if (typeof dest === 'string') dest = await src.pdf.getDestination(dest);
      if (Array.isArray(dest) && dest[0] != null) {
        const ref = dest[0];
        const idx = typeof ref === 'number' ? ref : await src.pdf.getPageIndex(ref);
        node.src = src.id; node.idx = idx;
        const kind = dest[1] && dest[1].name;
        if (kind === 'XYZ' && typeof dest[3] === 'number') node.top = dest[3];
        else if ((kind === 'FitH' || kind === 'FitBH') && typeof dest[2] === 'number') node.top = dest[2];
      }
    } catch (_) {}
    node.kids = await convertOutline(src, it.items);
    out.push(node);
  }
  return out;
}
docs.sourceOutline = async function (srcId) {
  const src = D.sources.get(srcId);
  if (!src) return [];
  try { return await convertOutline(src, await src.pdf.getOutline()); }
  catch (e) { console.warn('outline', e); return []; }
};
docs.getOutline = async function () {
  if (D.outline == null) D.outline = D.primary ? await docs.sourceOutline(D.primary) : [];
  return D.outline;
};

/* ---------- metadata ---------- */
docs.getMeta = async function () {
  if (D.meta) return D.meta;
  const m = { Title: '', Author: '', Subject: '', Keywords: '', Creator: '', Producer: '', CreationDate: '', ModDate: '' };
  const src = D.primary && D.sources.get(D.primary);
  if (src) {
    try {
      const md = await src.pdf.getMetadata();
      for (const k of Object.keys(m)) if (md.info && md.info[k] != null) m[k] = String(md.info[k]);
      m.PDFFormatVersion = md.info && md.info.PDFFormatVersion;
    } catch (_) {}
  }
  D.meta = m;
  return m;
};

/* total size of what is currently held in memory for the primary file */
docs.primaryBytes = () => { const s = D.primary && D.sources.get(D.primary); return s ? s.bytes.length : 0; };
})();
