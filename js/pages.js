/* 9XEK PDF Studio - page operations and the page organizer */
(function () {
'use strict';
const PS = window.PS, D = PS.doc, docs = PS.docs, O = PS.objects, V = PS.view;

const PO = PS.pagesOps = {};

PO.rotate = function (ids, delta) {
  const set = new Set(ids);
  docs.change('Rotate pages', () => {
    for (const pg of D.pages) {
      if (!set.has(pg.id)) continue;
      const oldM = docs.matrix(pg);
      pg.rot = (((pg.rot + delta) % 360) + 360) % 360;
      const map = PS.geom.mul(docs.matrix(pg), PS.geom.invert(oldM));
      for (const o of pg.objs) O.transform(o, map, delta);
    }
  });
};
PO.remove = function (ids) {
  const set = new Set(ids);
  if (set.size >= D.pages.length) { PS.toast('A document needs at least one page', 'warn'); return false; }
  docs.change('Delete pages', () => { D.pages = D.pages.filter(p => !set.has(p.id)); });
  return true;
};
PO.duplicate = function (ids) {
  const set = new Set(ids), made = [];
  docs.change('Duplicate pages', () => {
    const out = [];
    for (const pg of D.pages) {
      out.push(pg);
      if (set.has(pg.id)) {
        const c = Object.assign({}, pg, { id: PS.uid('p'), box: pg.box.slice(), crop: pg.crop ? pg.crop.slice() : null, objs: PS.clone(pg.objs).map(o => Object.assign(o, { id: PS.uid('o') })), delAnn: [] });
        out.push(c); made.push(c.id);
      }
    }
    D.pages = out;
  });
  return made;
};
/* moves pages so that they start at position `to` (index in the list before the move) */
PO.move = function (ids, to) {
  const set = new Set(ids);
  const moving = D.pages.filter(p => set.has(p.id));
  if (!moving.length) return;
  const before = D.pages.slice(0, to).filter(p => !set.has(p.id)).length;
  const rest = D.pages.filter(p => !set.has(p.id));
  const next = rest.slice(0, before).concat(moving, rest.slice(before));
  if (next.every((p, i) => p === D.pages[i])) return;
  docs.change('Move pages', () => { D.pages = next; });
};
PO.reverse = function () { docs.change('Reverse page order', () => { D.pages.reverse(); }); };
PO.insertBlank = async function (at) {
  const ref = D.pages[PS.clamp(at - 1, 0, D.pages.length - 1)];
  const rs = ref ? docs.size(ref) : { w: 595.28, h: 841.89 };
  const sizes = { same: [rs.w, rs.h], a4: [595.28, 841.89], a4l: [841.89, 595.28], letter: [612, 792], legal: [612, 1008], a3: [841.89, 1190.55], a5: [419.53, 595.28] };
  const v = await PS.formDialog('Insert blank page', [
    { key: 'size', label: 'Page size', type: 'select', options: [['same', 'Same as the page before'], ['a4', 'A4 portrait'], ['a4l', 'A4 landscape'], ['letter', 'US Letter'], ['legal', 'US Legal'], ['a3', 'A3'], ['a5', 'A5']] },
    { key: 'count', label: 'How many', type: 'number', min: 1, max: 500, value: 1 },
    { key: 'pos', label: 'Insert after page', type: 'number', min: 0, max: D.pages.length, value: at, hint: '0 puts it at the very start' },
  ], { ok: 'Insert' });
  if (!v) return;
  const [w, h] = sizes[v.size];
  docs.change('Insert blank page', () => {
    const add = []; for (let i = 0; i < PS.clamp(v.count || 1, 1, 500); i++) add.push(docs.blankPage(w, h));
    D.pages.splice(PS.clamp(v.pos, 0, D.pages.length), 0, ...add);
  });
};

/* Turns picked files (PDFs and images) into page records. */
PO.pagesFromFiles = async function (files) {
  const out = [];
  let k = 0;
  for (const f of files) {
    await PS.tick(k++ / files.length, 'Adding ' + f.name + '…');
    const isPdf = /\.pdf$/i.test(f.name) || (f.bytes[0] === 0x25 && f.bytes[1] === 0x50);
    if (isPdf) {
      const src = await docs.loadSource(f.bytes, f.name);
      out.push({ pages: await docs.pagesOf(src), src, name: f.name });
    } else if (/\.(png|jpe?g|webp|gif|bmp|svg|avif)$/i.test(f.name) || /^image\//.test(f.type || '')) {
      const im = await docs.addImage(f.bytes, f.type);
      const land = im.w > im.h;
      const w = land ? 841.89 : 595.28, h = w * im.h / im.w;
      const pg = docs.blankPage(w, h);
      pg.objs.push({ id: PS.uid('o'), type: 'image', img: im.id, x: 0, y: 0, w, h, opacity: 1 });
      out.push({ pages: [pg], src: null, name: f.name });
    } else if (/\.(txt|md|csv|log)$/i.test(f.name)) {
      out.push({ pages: PS.convert.textToPages(new TextDecoder().decode(f.bytes)), src: null, name: f.name });
    } else throw new Error('"' + f.name + '" is not a PDF, image or text file');
  }
  return out;
};
PO.insertFiles = async function (at, files) {
  files = files || await PS.pickFiles({ accept: '.pdf,image/*,.txt', multiple: true });
  if (!files.length) return false;
  await PS.busy('Adding files…', async () => {
    const groups = await PO.pagesFromFiles(files);
    const extra = [];
    for (const g of groups) if (g.src) { const ol = await docs.sourceOutline(g.src.id); if (ol.length) extra.push({ id: PS.uid('b'), title: PS.baseName(g.name), bold: true, italic: false, src: g.src.id, idx: 0, top: null, url: null, kids: ol }); }
    if (extra.length) await docs.getOutline();
    docs.change('Insert pages', () => {
      const all = [].concat(...groups.map(g => g.pages));
      D.pages.splice(PS.clamp(at == null ? D.pages.length : at, 0, D.pages.length), 0, ...all);
      if (extra.length) { D.outline = (D.outline || []).concat(extra); D.outlineDirty = true; }
    });
    PS.toast(groups.reduce((n, g) => n + g.pages.length, 0) + ' page(s) added from ' + files.length + ' file(s)');
  });
  return true;
};
/* opens several files as one new document */
PO.combine = async function () {
  const files = await PS.pickFiles({ accept: '.pdf,image/*,.txt', multiple: true });
  if (!files.length) return;
  if (D.open) return PO.insertFiles(D.pages.length, files);
  const first = files.findIndex(f => /\.pdf$/i.test(f.name));
  if (first >= 0) {
    const f = files[first];
    if (!(await docs.open(f.bytes, files.length > 1 ? 'Combined.pdf' : f.name, null))) return;
    const before = files.slice(0, first), after = files.slice(first + 1);
    if (before.length) await PO.insertFiles(0, before);
    if (after.length) await PO.insertFiles(D.pages.length, after);
  } else {
    if (!(await docs.newBlank())) return;
    await PO.insertFiles(1, files);
    D.pages.shift();
    D.name = PS.baseName(files[0].name) + '.pdf';
    D.undo = []; D.redo = [];
    docs.touch('all');
    PS.emit('doc:opened');
  }
  if (files.length > 1) D.dirty = true;
};

PO.extract = async function (ids, andDelete) {
  if (!ids.length) return;
  const bytes = await PS.busy('Extracting pages…', () => PS.save.build({ pageIds: ids, noSecurity: true }));
  PS.save.showWarnings();
  const r = await PS.saveFile(bytes, PS.baseName(D.name) + '-pages.pdf', { desc: 'PDF document', saveAs: true });
  if (r && andDelete) PO.remove(ids);
  if (r) PS.toast(ids.length + ' page(s) saved to ' + r.name);
};
PO.splitDialog = async function () {
  const n = D.pages.length;
  const v = await PS.formDialog('Split document', [
    { key: 'mode', label: 'Split', type: 'select', options: [['every', 'Every N pages'], ['ranges', 'By page ranges'], ['single', 'One file per page'], ['marks', 'At top-level bookmarks']] },
    { key: 'n', label: 'Pages per file', type: 'number', min: 1, max: n, value: Math.min(n, 1), showIf: x => x.mode === 'every' },
    { key: 'ranges', label: 'Ranges', value: '1-' + Math.ceil(n / 2) + '; ' + (Math.ceil(n / 2) + 1) + '-' + n, hint: 'Separate files with a semicolon, e.g. 1-3; 4-8; 9-', showIf: x => x.mode === 'ranges' },
  ], { ok: 'Split', intro: 'The parts are saved as separate PDF files inside one ZIP file.' });
  if (!v) return;
  let parts = [];
  const ids = D.pages.map(p => p.id);
  if (v.mode === 'every') { const k = PS.clamp(v.n || 1, 1, n); for (let i = 0; i < n; i += k) parts.push(ids.slice(i, i + k)); }
  else if (v.mode === 'single') parts = ids.map(id => [id]);
  else if (v.mode === 'ranges') parts = v.ranges.split(';').map(s => s.trim()).filter(Boolean).map(s => PS.parseRanges(s, n).map(i => ids[i])).filter(p => p.length);
  else {
    const ol = await docs.getOutline();
    const starts = Array.from(new Set(ol.map(it => it.pageId ? docs.indexOf(it.pageId) : docs.findPage(it.src, it.idx)).filter(i => i >= 0))).sort((a, b) => a - b);
    if (starts[0] !== 0) starts.unshift(0);
    if (starts.length < 2) { PS.toast('This document has no bookmarks to split at', 'warn'); return; }
    starts.forEach((s, i) => parts.push(ids.slice(s, starts[i + 1] == null ? n : starts[i + 1])));
  }
  if (!parts.length) return;
  await PS.busy('Splitting…', async () => {
    const JSZip = await PS.lib.jszip();
    const zip = new JSZip(), base = PS.baseName(D.name), pad = String(parts.length).length;
    for (let i = 0; i < parts.length; i++) {
      await PS.tick(i / parts.length, 'Writing part ' + (i + 1) + ' of ' + parts.length + '…');
      zip.file(base + '-part' + String(i + 1).padStart(pad, '0') + '.pdf', await PS.save.build({ pageIds: parts[i], noSecurity: true }));
    }
    const blob = await zip.generateAsync({ type: 'uint8array', compression: 'STORE' });
    const r = await PS.saveFile(blob, base + '-split.zip', { mime: 'application/zip', desc: 'ZIP archive', saveAs: true });
    if (r) PS.toast(parts.length + ' files saved in ' + r.name);
  });
};

/* ---------- crop ---------- */
PO.setCrop = function (pg, viewRect) {
  const size = docs.size(pg);
  const x0 = PS.clamp(viewRect.x, 0, size.w), y0 = PS.clamp(viewRect.y, 0, size.h);
  const x1 = PS.clamp(viewRect.x + viewRect.w, 0, size.w), y1 = PS.clamp(viewRect.y + viewRect.h, 0, size.h);
  if (x1 - x0 < 10 || y1 - y0 < 10) return;
  const oldM = docs.matrix(pg);
  const u = PS.geom.rectToUser(PS.geom.invert(oldM), x0, y0, x1 - x0, y1 - y0);
  pg.crop = [u[0], u[1], u[0] + u[2], u[1] + u[3]];
  const newM = docs.matrix(pg);
  const shift = [1, 0, 0, 1, newM[4] - oldM[4], newM[5] - oldM[5]];
  for (const o of pg.objs) O.transform(o, shift, 0);
};
PO.cropDialog = async function (pg, b) {
  const size = docs.size(pg), n = D.pages.length, at = docs.indexOf(pg.id) + 1;
  const mm = (pt) => Math.round(pt / 72 * 25.4 * 10) / 10, pt = (m) => m / 25.4 * 72;
  const v = await PS.formDialog('Crop pages', [
    { type: 'heading', label: 'Remove from each edge (mm)' },
    { key: 'l', label: 'Left', type: 'number', min: 0, step: 0.5, value: mm(b.x) },
    { key: 't', label: 'Top', type: 'number', min: 0, step: 0.5, value: mm(b.y) },
    { key: 'r', label: 'Right', type: 'number', min: 0, step: 0.5, value: mm(size.w - b.x - b.w) },
    { key: 'b', label: 'Bottom', type: 'number', min: 0, step: 0.5, value: mm(size.h - b.y - b.h) },
    { key: 'scope', label: 'Apply to', type: 'select', options: [['this', 'This page (' + at + ')'], ['all', 'All pages'], ['range', 'Page range']] },
    { key: 'range', label: 'Pages', value: at + '-' + n, showIf: x => x.scope === 'range' },
  ], { ok: 'Crop', intro: 'Cropping hides the outer area. The hidden content stays in the file; use Redact to remove content for good.' });
  PS.tools.set('select');
  if (!v) return;
  const targets = v.scope === 'this' ? [pg] : v.scope === 'all' ? D.pages.slice() : PS.parseRanges(v.range, n).map(i => D.pages[i]);
  docs.change('Crop pages', () => {
    for (const p of targets) {
      const s = docs.size(p);
      PO.setCrop(p, { x: pt(v.l), y: pt(v.t), w: s.w - pt(v.l) - pt(v.r), h: s.h - pt(v.t) - pt(v.b) });
    }
  });
};
PO.uncrop = function (ids) {
  const set = new Set(ids);
  docs.change('Remove crop', () => {
    for (const pg of D.pages) {
      if (!set.has(pg.id) || !pg.crop) continue;
      const oldM = docs.matrix(pg); pg.crop = null; const newM = docs.matrix(pg);
      for (const o of pg.objs) O.transform(o, [1, 0, 0, 1, newM[4] - oldM[4], newM[5] - oldM[5]], 0);
    }
  });
};

/* ---------- page grid (used by the organizer and the thumbnail sidebar) ---------- */
function Grid(host, opts) {
  const G = { host, sel: new Set(), last: null, cancels: [] };
  const width = opts.width;
  G.render = function () {
    for (const c of G.cancels) c();
    G.cancels = [];
    host.replaceChildren();
    for (const id of Array.from(G.sel)) if (!docs.pageById(id)) G.sel.delete(id);
    D.pages.forEach((pg, i) => {
      const size = docs.size(pg);
      const h = Math.round(width * size.h / size.w);
      const holder = PS.el('div', { class: 'thumb-holder', style: { width: width + 'px', height: Math.min(h, width * 2.2) + 'px' } });
      const card = PS.el('div', { class: 'thumb' + (G.sel.has(pg.id) ? ' sel' : '') + (opts.current && i === V.cur ? ' cur' : ''), draggable: true, dataset: { id: pg.id, i } }, [
        holder,
        PS.el('div', { class: 'thumb-foot' }, [PS.el('span', { class: 'thumb-n', text: String(i + 1) }), pg.objs.length ? PS.el('span', { class: 'thumb-dot', title: pg.objs.length + ' unsaved addition(s)' }) : null]),
      ]);
      if (opts.actions) {
        card.appendChild(PS.el('div', { class: 'thumb-actions' }, [
          PS.el('button', { class: 'ib', title: 'Rotate left', onclick: (e) => { e.stopPropagation(); PO.rotate([pg.id], -90); } }, [PS.icon('rotccw', 15)]),
          PS.el('button', { class: 'ib', title: 'Rotate right', onclick: (e) => { e.stopPropagation(); PO.rotate([pg.id], 90); } }, [PS.icon('rotcw', 15)]),
          PS.el('button', { class: 'ib', title: 'Delete page', onclick: (e) => { e.stopPropagation(); PO.remove([pg.id]); } }, [PS.icon('trash', 15)]),
        ]));
      }
      host.appendChild(card);
      G.cancels.push(PS.thumbs.attach(holder, pg, width * Math.min(2, window.devicePixelRatio || 1), opts.root || host));
    });
    if (opts.onSel) opts.onSel(G);
  };
  G.ids = () => D.pages.filter(p => G.sel.has(p.id)).map(p => p.id);
  G.paintSel = function () {
    for (const c of host.children) c.classList.toggle('sel', G.sel.has(c.dataset.id));
    if (opts.onSel) opts.onSel(G);
  };
  host.addEventListener('click', (e) => {
    const card = e.target.closest('.thumb');
    if (!card) { if (!e.ctrlKey && !e.shiftKey) { G.sel.clear(); G.paintSel(); } return; }
    const id = card.dataset.id, i = +card.dataset.i;
    if (e.shiftKey && G.last != null) {
      const a = Math.min(G.last, i), b = Math.max(G.last, i);
      if (!e.ctrlKey) G.sel.clear();
      for (let k = a; k <= b; k++) G.sel.add(D.pages[k].id);
    } else if (e.ctrlKey || e.metaKey || opts.multi === 'toggle') { if (G.sel.has(id)) G.sel.delete(id); else G.sel.add(id); G.last = i; }
    else { G.sel.clear(); G.sel.add(id); G.last = i; }
    G.paintSel();
    if (opts.onClick) opts.onClick(i, e);
  });
  host.addEventListener('dblclick', (e) => { const card = e.target.closest('.thumb'); if (card && opts.onOpen) opts.onOpen(+card.dataset.i); });
  host.addEventListener('contextmenu', (e) => {
    const card = e.target.closest('.thumb'); if (!card) return;
    e.preventDefault();
    if (!G.sel.has(card.dataset.id)) { G.sel.clear(); G.sel.add(card.dataset.id); G.last = +card.dataset.i; G.paintSel(); }
    const ids = G.ids(), i = +card.dataset.i;
    PS.menu({ x: e.clientX, y: e.clientY }, [
      { label: 'Rotate right', icon: 'rotcw', run: () => PO.rotate(ids, 90) },
      { label: 'Rotate left', icon: 'rotccw', run: () => PO.rotate(ids, -90) },
      { label: 'Duplicate', icon: 'duplicate', run: () => PO.duplicate(ids) },
      { label: 'Extract to a new PDF…', icon: 'extract', run: () => PO.extract(ids) },
      '-',
      { label: 'Insert blank page after…', icon: 'newdoc', run: () => PO.insertBlank(i + 1) },
      { label: 'Insert from files after…', icon: 'merge', run: () => PO.insertFiles(i + 1) },
      '-',
      { label: 'Delete', icon: 'trash', danger: true, disabled: ids.length >= D.pages.length, run: () => PO.remove(ids) },
    ]);
  });
  // drag to reorder
  let dragIds = null, marker = null;
  host.addEventListener('dragstart', (e) => {
    const card = e.target.closest('.thumb'); if (!card) return;
    if (!G.sel.has(card.dataset.id)) { G.sel.clear(); G.sel.add(card.dataset.id); G.paintSel(); }
    dragIds = G.ids();
    e.dataTransfer.effectAllowed = 'move';
    try { e.dataTransfer.setData('text/x-ps-pages', dragIds.join(',')); } catch (_) {}
    host.classList.add('dragging');
  });
  function dropIndex(e) {
    let best = D.pages.length, bestD = Infinity, side = 0, target = null;
    for (const c of host.children) {
      if (!c.classList.contains('thumb')) continue;
      const r = c.getBoundingClientRect();
      const d = Math.hypot(e.clientX - (r.left + r.width / 2), e.clientY - (r.top + r.height / 2));
      if (d < bestD) { bestD = d; target = c; side = opts.vertical ? (e.clientY > r.top + r.height / 2 ? 1 : 0) : (e.clientX > r.left + r.width / 2 ? 1 : 0); best = +c.dataset.i + side; }
    }
    return { index: best, target, side };
  }
  host.addEventListener('dragover', (e) => {
    const files = e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
    if (!dragIds && !files) return;
    e.preventDefault();
    const d = dropIndex(e);
    if (!marker) marker = PS.el('div', { class: 'drop-marker' });
    if (d.target) { d.target.insertAdjacentElement(d.side ? 'afterend' : 'beforebegin', marker); marker.style.height = opts.vertical ? '3px' : d.target.offsetHeight + 'px'; marker.style.width = opts.vertical ? '80%' : '3px'; }
  });
  const endDrag = () => { if (marker) marker.remove(); marker = null; dragIds = null; host.classList.remove('dragging'); };
  host.addEventListener('dragleave', (e) => { if (!host.contains(e.relatedTarget) && marker) { marker.remove(); marker = null; } });
  host.addEventListener('dragend', endDrag);
  host.addEventListener('drop', async (e) => {
    e.preventDefault(); e.stopPropagation();
    const d = dropIndex(e), ids = dragIds;
    const files = e.dataTransfer.files && e.dataTransfer.files.length ? Array.from(e.dataTransfer.files) : null;
    endDrag();
    try {
      if (ids) PO.move(ids, d.index);
      else if (files) { const list = []; for (const f of files) list.push({ name: f.name, bytes: await PS.readFile(f), type: f.type }); await PO.insertFiles(d.index, list); }
    } catch (err) { PS.fail(err); }
  });
  return G;
}
PO.Grid = Grid;

/* ---------- organizer ---------- */
const Org = PS.organizer = { grid: null, size: PS.settings.get('orgSize', 150), active: false };
Org.show = function (on) {
  Org.active = on;
  PS.$('#stage').classList.toggle('organizing', on);
  if (on) Org.render();
  else if (D.open) { V.pump(); }
};
Org.render = function () {
  const host = PS.$('#organizer');
  if (!Org.active) return;
  if (!Org.grid || Org.grid.width !== Org.size) {
    host.replaceChildren();
    const inner = PS.el('div', { class: 'org-grid' });
    host.appendChild(inner);
    Org.grid = Grid(inner, { width: Org.size, actions: true, root: host, onOpen: (i) => { PS.ui.setMode('view'); V.goto(i); }, onSel: () => PS.emit('org:sel') });
    Org.grid.width = Org.size;
  }
  Org.grid.render();
};
Org.ids = () => (Org.grid ? Org.grid.ids() : []);
Org.selectAll = () => { if (!Org.grid) return; for (const p of D.pages) Org.grid.sel.add(p.id); Org.grid.paintSel(); };
Org.selectRange = async function () {
  const t = await PS.prompt('Select pages', 'Pages (e.g. 1-5, 8, odd, even)', '');
  if (t == null) return;
  try { const idx = PS.parseRanges(t, D.pages.length); Org.grid.sel.clear(); for (const i of idx) Org.grid.sel.add(D.pages[i].id); Org.grid.paintSel(); }
  catch (e) { PS.fail(e); }
};
/* pages the page tools act on: the selection in the organizer, else the page in view */
Org.targetIds = function () {
  if (Org.active) { const ids = Org.ids(); return ids; }
  const p = V.currentPage(); return p ? [p.id] : [];
};
PS.on('doc:changed', (c) => { if (Org.active && c.kind === 'all') Org.render(); else if (Org.active && c.kind === 'page') Org.render(); });
PS.on('doc:opened', () => { if (Org.grid) Org.grid.sel.clear(); if (Org.active) Org.render(); });
})();
