/* 9XEK PDF Studio - tools: pointer interaction, text editing, properties panel */
(function () {
'use strict';
const PS = window.PS, D = PS.doc, docs = PS.docs, O = PS.objects, V = PS.view;
const S = PS.svgEl;

const DEF = {
  text: { font: 'Helvetica', size: 12, color: '#000000', bold: false, italic: false, underline: false, align: 'left', bg: null },
  shape: { stroke: '#e03131', fill: null, sw: 1.5, opacity: 1 },
  ink: { stroke: '#1c7ed6', sw: 1.8, opacity: 1 },
  highlight: { color: '#ffe066', opacity: 0.55 },
  underline: { color: '#2f9e44', opacity: 1 },
  strike: { color: '#e03131', opacity: 1 },
  squiggly: { color: '#e8590c', opacity: 1 },
  note: { color: '#ffd43b' },
  whiteout: { fill: '#ffffff' },
  mark: { color: '#000000', size: 14 },
  stamp: { color: '#c92a2a' },
  measure: { unit: 'mm', scale: 1 },
};
const Tl = PS.tools = { cur: 'select', arg: null, defaults: Object.assign({}, DEF, PS.settings.get('defaults', {})) };
for (const k in DEF) Tl.defaults[k] = Object.assign({}, DEF[k], Tl.defaults[k]);
const saveDefaults = PS.debounce(() => PS.settings.set('defaults', Tl.defaults), 400);

const CONTINUOUS = { ink: 1, whiteout: 1, redact: 1, highlight: 1, underline: 1, strike: 1, squiggly: 1, hlarea: 1, measure: 1 };
const TEXTSEL = { select: 1, highlight: 1, underline: 1, strike: 1, squiggly: 1, edittext: 1 };
const HINT = {
  select: 'Select text or click an object. Drag to move, use the handles to resize.',
  hand: 'Drag to move around the page.',
  text: 'Click where the text should go, or drag to set a text box width.',
  edittext: 'Click a line of existing text to change it.',
  rect: 'Drag to draw a rectangle.', ellipse: 'Drag to draw an ellipse.', line: 'Drag to draw a line.', arrow: 'Drag to draw an arrow.',
  ink: 'Draw freehand. Press Esc when finished.',
  highlight: 'Select text to highlight it.', underline: 'Select text to underline it.', strike: 'Select text to strike it through.', squiggly: 'Select text to add a squiggly underline.',
  hlarea: 'Drag over an area to highlight it (useful on scanned pages).',
  whiteout: 'Drag over content to cover it.', redact: 'Drag over what must be removed, then choose Apply redactions.',
  link: 'Drag a rectangle that will become a clickable link.', crop: 'Drag the area of the page to keep.',
  measure: 'Drag between two points to measure the distance.',
  place: 'Click on the page to place it. Esc to cancel.',
  certbox: 'Drag a box where the signature should appear (or click for a standard size). Esc to cancel.',
};

Tl.set = function (name, arg) {
  finishEdit();
  if (drag) cancelDrag();
  Tl.cur = name; Tl.arg = arg || null;
  const v = V.el;
  v.className = v.className.replace(/\btool-\S+/g, '').trim();
  v.classList.add('tool-' + name);
  if (!TEXTSEL[name] && name !== 'hand') v.classList.add('tool-draw');
  if (name !== 'select') O.clear();
  window.getSelection().removeAllRanges();
  hideSelBar();
  clearPreview();
  PS.status(name.startsWith('field') ? 'Drag to draw the form field, or click for a standard size.' : (name === 'place' && arg && arg.hint) || HINT[name] || '');
  PS.emit('tool:changed');
};
Tl.is = (n) => Tl.cur === n;
/* "place" mode: a ghost follows the pointer and a click drops the object */
Tl.place = function (opts) { Tl.set('place', opts); };

/* ---------- pointer handling ---------- */
let drag = null, lastInk = null;
function clearPreview() { for (const rec of V.recs.values()) if (rec.prevG) rec.prevG.replaceChildren(); }
function cancelDrag() { drag = null; clearPreview(); }
const snap = (v) => Math.round(v * 100) / 100;

Tl.init = function () {
  const v = V.el;
  v.addEventListener('pointerdown', onDown);
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  v.addEventListener('dblclick', onDbl);
  v.addEventListener('pointerleave', () => { if (Tl.cur === 'place' && !drag) clearPreview(); });
  document.addEventListener('selectionchange', PS.debounce(onSelection, 120));
  v.addEventListener('contextmenu', onContext);
  Tl.set('select');
};

function onDown(e) {
  if (e.button !== 0) return;
  if (e.target.closest('.txt-edit, .fld, .selbar')) return;
  const ae = document.activeElement;
  if (ae && PS.$('#props').contains(ae)) ae.blur();
  const tool = Tl.cur;
  if (tool === 'hand' || e.altKey && tool === 'select') {
    drag = { kind: 'pan', x: e.clientX, y: e.clientY, sl: V.el.scrollLeft, st: V.el.scrollTop };
    V.el.classList.add('panning'); e.preventDefault(); return;
  }
  const hit = V.hit(e.clientX, e.clientY);
  if (tool === 'select') {
    const hEl = e.target.closest('.sel-h');
    const oEl = e.target.closest('.obj');
    if (hEl && hit) {
      const o = O.find(hit.rec.pg.id, hEl.dataset.id);
      if (o) { drag = { kind: 'resize', rec: hit.rec, h: hEl.dataset.h, id: o.id, orig: PS.clone(o), ob: O.bbox(o), sx: hit.x, sy: hit.y, moved: false }; e.preventDefault(); }
      return;
    }
    if (oEl && hit) {
      finishEdit();
      const id = oEl.dataset.id, pid = hit.rec.pg.id;
      if (e.shiftKey) O.select(pid, [id], true);
      else if (!(O.selPage === pid && O.sel.includes(id))) O.select(pid, [id]);
      const objs = O.selected();
      if (objs.length) drag = { kind: 'move', rec: hit.rec, origs: PS.clone(objs), sx: hit.x, sy: hit.y, moved: false };
      e.preventDefault();
      return;
    }
    if (!e.target.closest('.selbar')) { finishEdit(); O.clear(); }
    return;
  }
  if (!hit) return;
  finishEdit();
  const rec = hit.rec;
  if (tool === 'edittext') {
    const span = e.target.closest('.textLayer span');
    if (span) { e.preventDefault(); editExisting(rec, span).catch(PS.fail); }
    return;
  }
  if (TEXTSEL[tool]) return;               // text-markup tools work from the text selection
  e.preventDefault();
  if (tool === 'place') {
    const a = Tl.arg; if (!a) return;
    const w = a.w, h = a.h;
    const o = a.make(snap(hit.x - w / 2), snap(hit.y - h / 2), rec.pg);
    if (o) { O.add(rec.pg, o, a.label || 'Place', !a.continuous); if (a.after) a.after(rec.pg, o); }
    if (!a.continuous) Tl.set('select');
    return;
  }
  if (tool === 'ink') { drag = { kind: 'ink', rec, pts: [snap(hit.x), snap(hit.y)] }; return; }
  drag = { kind: 'draw', tool, rec, sx: hit.x, sy: hit.y, x: hit.x, y: hit.y };
}

function onMove(e) {
  if (!drag) {
    if (Tl.cur === 'place' && Tl.arg) {
      clearPreview();
      const hit = V.hit(e.clientX, e.clientY);
      if (hit && hit.rec.prevG) {
        const a = Tl.arg;
        hit.rec.prevG.appendChild(S('rect', { class: 'ghost-place', x: hit.x - a.w / 2, y: hit.y - a.h / 2, width: a.w, height: a.h }));
        if (a.img) hit.rec.prevG.appendChild(S('image', { href: a.img, x: hit.x - a.w / 2, y: hit.y - a.h / 2, width: a.w, height: a.h, opacity: 0.7, preserveAspectRatio: 'none' }));
      }
    }
    return;
  }
  if (drag.kind === 'pan') { V.el.scrollLeft = drag.sl - (e.clientX - drag.x); V.el.scrollTop = drag.st - (e.clientY - drag.y); return; }
  const rec = drag.rec, p = V.toView(rec, e.clientX, e.clientY);
  if (drag.kind === 'move') {
    const dx = p.x - drag.sx, dy = p.y - drag.sy;
    if (!drag.moved) { if (Math.hypot(dx, dy) * V.scale < 3) return; drag.moved = true; docs.pushUndo('Move'); }
    const pg = rec.pg;
    for (const orig of drag.origs) {
      const i = pg.objs.findIndex(o => o.id === orig.id);
      if (i < 0) continue;
      const c = PS.clone(orig); O.move(c, dx, dy); pg.objs[i] = c;
    }
    O.paint(rec);
    return;
  }
  if (drag.kind === 'resize') {
    const pg = rec.pg, i = pg.objs.findIndex(o => o.id === drag.id);
    if (i < 0) return;
    if (!drag.moved) { drag.moved = true; docs.pushUndo('Resize'); }
    const c = PS.clone(drag.orig), h = drag.h, b = drag.ob;
    if (h === 'p1') { c.x1 = p.x; c.y1 = p.y; }
    else if (h === 'p2') { c.x2 = p.x; c.y2 = p.y; }
    else {
      let x0 = b.x, y0 = b.y, x1 = b.x + b.w, y1 = b.y + b.h;
      if (h.includes('w')) x0 = Math.min(p.x, x1 - 3);
      if (h.includes('e')) x1 = Math.max(p.x, x0 + 3);
      if (h.includes('n')) y0 = Math.min(p.y, y1 - 3);
      if (h.includes('s')) y1 = Math.max(p.y, y0 + 3);
      if (c.type === 'text' && h === 'se') {
        const f = Math.max(0.2, (y1 - y0) / b.h);
        c.size = Math.max(3, Math.round(drag.orig.size * f * 10) / 10);
        if (c.w) c.w = drag.orig.w * f;
      } else {
        const keep = (c.type === 'image' || c.type === 'stamp' || c.type === 'mark') ? !e.shiftKey : e.shiftKey;
        if (keep && h.length === 2 && b.w && b.h) {
          const r = b.w / b.h; let w = x1 - x0, hh = y1 - y0;
          if (w / hh > r) w = hh * r; else hh = w / r;
          if (h.includes('w')) x0 = x1 - w; else x1 = x0 + w;
          if (h.includes('n')) y0 = y1 - hh; else y1 = y0 + hh;
        }
        O.fit(c, { x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
      }
    }
    if (c.label != null && c.measure) c.label = measureLabel(c);
    pg.objs[i] = c;
    O.paint(rec);
    return;
  }
  if (drag.kind === 'ink') {
    const pts = drag.pts, n = pts.length;
    if (Math.hypot(p.x - pts[n - 2], p.y - pts[n - 1]) * V.scale < 1.5) return;
    pts.push(snap(p.x), snap(p.y));
    const d = Tl.defaults.ink;
    let path = '';
    for (const s of O.inkSegs(pts)) path += s[0] + s.slice(1).join(' ') + ' ';
    rec.prevG.replaceChildren(S('path', { d: path, fill: 'none', stroke: d.stroke, 'stroke-width': d.sw, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', opacity: d.opacity }));
    return;
  }
  if (drag.kind === 'draw') {
    drag.x = p.x; drag.y = p.y;
    if (e.shiftKey && (drag.tool === 'line' || drag.tool === 'arrow' || drag.tool === 'measure')) {
      if (Math.abs(p.x - drag.sx) > Math.abs(p.y - drag.sy)) drag.y = drag.sy; else drag.x = drag.sx;
    }
    drawPreview();
  }
}
function boxOf(d) { return { x: Math.min(d.sx, d.x), y: Math.min(d.sy, d.y), w: Math.abs(d.x - d.sx), h: Math.abs(d.y - d.sy) }; }
function drawPreview() {
  const d = drag, g = d.rec.prevG, b = boxOf(d);
  g.replaceChildren();
  const sd = Tl.defaults.shape;
  switch (d.tool) {
    case 'rect': g.appendChild(S('rect', { x: b.x, y: b.y, width: b.w, height: b.h, fill: sd.fill || 'none', stroke: sd.stroke, 'stroke-width': sd.sw, opacity: sd.opacity })); break;
    case 'ellipse': g.appendChild(S('ellipse', { cx: b.x + b.w / 2, cy: b.y + b.h / 2, rx: b.w / 2, ry: b.h / 2, fill: sd.fill || 'none', stroke: sd.stroke, 'stroke-width': sd.sw, opacity: sd.opacity })); break;
    case 'line': case 'arrow': case 'measure': {
      g.appendChild(S('line', { x1: d.sx, y1: d.sy, x2: d.x, y2: d.y, stroke: sd.stroke, 'stroke-width': sd.sw, 'stroke-linecap': 'round' }));
      if (d.tool === 'measure') { const t = S('text', { x: (d.sx + d.x) / 2, y: (d.sy + d.y) / 2 - 4, 'text-anchor': 'middle', 'font-size': 9, fill: sd.stroke }); t.textContent = measureLabel({ x1: d.sx, y1: d.sy, x2: d.x, y2: d.y }); g.appendChild(t); }
      break;
    }
    case 'hlarea': g.appendChild(S('rect', { x: b.x, y: b.y, width: b.w, height: b.h, fill: Tl.defaults.highlight.color, opacity: Tl.defaults.highlight.opacity })); break;
    case 'whiteout': g.appendChild(S('rect', { x: b.x, y: b.y, width: b.w, height: b.h, fill: Tl.defaults.whiteout.fill, stroke: '#999', 'stroke-width': 0.5, 'stroke-dasharray': '3 2' })); break;
    case 'redact': g.appendChild(S('rect', { x: b.x, y: b.y, width: b.w, height: b.h, fill: 'rgba(224,49,49,0.2)', stroke: '#e03131', 'stroke-width': 1 })); break;
    default: g.appendChild(S('rect', { class: 'ghost-place', x: b.x, y: b.y, width: b.w, height: b.h }));
  }
}
function measureLabel(o) {
  const m = Tl.defaults.measure;
  const pts = Math.hypot(o.x2 - o.x1, o.y2 - o.y1) * (m.scale || 1);
  const f = { mm: 25.4 / 72, cm: 2.54 / 72, in: 1 / 72, pt: 1 }[m.unit] || 1;
  return (pts * f).toFixed(m.unit === 'pt' ? 1 : 2) + ' ' + m.unit;
}

function onUp(e) {
  if (!drag) return;
  const d = drag; drag = null;
  V.el.classList.remove('panning');
  if (d.kind === 'pan') return;
  const rec = d.rec, pg = rec.pg;
  clearPreview();
  if (d.kind === 'move' || d.kind === 'resize') {
    if (d.moved) { docs.touch('page', pg.id); PS.emit('sel:changed'); }
    return;
  }
  if (d.kind === 'ink') {
    const df = Tl.defaults.ink;
    if (d.pts.length < 4) d.pts.push(d.pts[0] + 0.3, d.pts[1] + 0.3);
    const last = lastInk && pg.objs.find(o => o.id === lastInk.id);
    if (last && lastInk.page === pg.id && Date.now() - lastInk.t < 1600 && last.stroke === df.stroke && last.sw === df.sw) {
      docs.change('Draw', () => { last.paths.push(d.pts); }, 'page', pg.id);
    } else {
      const o = O.add(pg, { type: 'ink', paths: [d.pts], stroke: df.stroke, sw: df.sw, opacity: df.opacity }, 'Draw', false);
      lastInk = { id: o.id, page: pg.id, t: 0 };
    }
    lastInk.t = Date.now();
    return;
  }
  // finished drawing a box / line
  const b = boxOf(d), tiny = Math.hypot(d.x - d.sx, d.y - d.sy) * V.scale < 5;
  const sd = Tl.defaults.shape;
  let o = null, label = 'Add', stay = CONTINUOUS[d.tool];
  switch (d.tool) {
    case 'rect': case 'ellipse':
      if (tiny) return;
      o = { type: d.tool, x: b.x, y: b.y, w: b.w, h: b.h, stroke: sd.stroke, fill: sd.fill, sw: sd.sw, opacity: sd.opacity }; break;
    case 'line': case 'arrow':
      if (tiny) return;
      o = { type: d.tool, x1: d.sx, y1: d.sy, x2: d.x, y2: d.y, stroke: sd.stroke, sw: sd.sw, opacity: sd.opacity }; break;
    case 'measure':
      if (tiny) return;
      o = { type: 'line', x1: d.sx, y1: d.sy, x2: d.x, y2: d.y, stroke: sd.stroke, sw: Math.min(sd.sw, 1), opacity: 1, measure: true };
      o.label = measureLabel(o); break;
    case 'hlarea':
      if (tiny) return;
      o = { type: 'markup', kind: 'highlight', quads: [[b.x, b.y, b.w, b.h]], color: Tl.defaults.highlight.color, opacity: Tl.defaults.highlight.opacity }; break;
    case 'whiteout':
      if (tiny) return;
      o = { type: 'whiteout', x: b.x, y: b.y, w: b.w, h: b.h, fill: Tl.defaults.whiteout.fill }; break;
    case 'redact':
      if (tiny) return;
      o = { type: 'redact', x: b.x, y: b.y, w: b.w, h: b.h }; break;
    case 'text': {
      const t = Tl.defaults.text;
      o = Object.assign({ type: 'text', x: tiny ? d.sx : b.x, y: tiny ? d.sy - t.size * 0.6 : b.y, w: tiny ? null : Math.max(30, b.w), text: '' }, t);
      o.id = PS.uid('o');
      startEdit(rec, o, true);
      return;
    }
    case 'link':
      if (tiny) return;
      linkDialog(null).then(v => { if (v) O.add(pg, Object.assign({ type: 'link', x: b.x, y: b.y, w: b.w, h: b.h }, v), 'Add link'); Tl.set('select'); });
      return;
    case 'crop':
      if (tiny) return;
      PS.pagesOps.cropDialog(pg, b);
      return;
    case 'certbox': {
      // the place for a certificate signature: hand the box to whoever asked for it
      const a = Tl.arg, size = docs.size(pg);
      const box = (tiny || b.w < 40 || b.h < 16) ? { x: d.sx, y: d.sy, w: 210, h: 64 } : b;
      box.w = Math.min(box.w, size.w); box.h = Math.min(box.h, size.h);
      box.x = PS.clamp(box.x, 0, size.w - box.w); box.y = PS.clamp(box.y, 0, size.h - box.h);
      Tl.set('select');
      if (a && a.done) Promise.resolve().then(() => a.done(pg, box)).catch(PS.fail);
      return;
    }
    default:
      if (d.tool.startsWith('field-')) {
        const ft = d.tool.slice(6);
        const small = ft === 'checkbox' || ft === 'radio';
        const box = tiny ? { x: d.sx, y: d.sy, w: small ? 14 : 150, h: small ? 14 : (ft === 'multiline' ? 60 : 22) } : b;
        o = Object.assign({ type: 'field', ftype: ft, name: uniqueFieldName(ft), value: '', options: ft === 'dropdown' ? ['Option 1', 'Option 2'] : [], fontSize: 0, required: false, group: ft === 'radio' ? 'Group1' : '', exportValue: ft === 'radio' ? 'Choice' + (countFields('radio') + 1) : 'Yes' }, box);
        label = 'Add form field';
      }
  }
  if (!o) return;
  O.add(pg, o, label, !stay);
  if (!stay) Tl.set('select'), O.select(pg.id, [o.id]);
}
function countFields(ft) { let n = 0; for (const p of D.pages) for (const o of p.objs) if (o.type === 'field' && (!ft || o.ftype === ft)) n++; return n; }
function uniqueFieldName(ft) {
  const base = { text: 'Text', multiline: 'Notes', checkbox: 'Check', radio: 'Radio', dropdown: 'Dropdown', signature: 'Signature' }[ft] || 'Field';
  const used = new Set();
  for (const p of D.pages) for (const o of p.objs) if (o.type === 'field') used.add(o.name);
  let i = 1; while (used.has(base + i)) i++;
  return base + i;
}

function onDbl(e) {
  if (Tl.cur !== 'select') return;
  const oEl = e.target.closest('.obj'); if (!oEl) return;
  const hit = V.hit(e.clientX, e.clientY); if (!hit) return;
  const o = O.find(hit.rec.pg.id, oEl.dataset.id); if (!o) return;
  if (o.type === 'text') startEdit(hit.rec, o, false);
  else if (o.type === 'note') noteDialog(hit.rec.pg, o);
  else if (o.type === 'link') linkDialog(o).then(v => { if (v) docs.change('Edit link', () => Object.assign(o, v), 'page', hit.rec.pg.id); });
}
function onContext(e) {
  const oEl = e.target.closest('.obj');
  const hit = V.hit(e.clientX, e.clientY);
  if (!hit) return;
  e.preventDefault();
  if (oEl) { const id = oEl.dataset.id; if (!(O.selPage === hit.rec.pg.id && O.sel.includes(id))) O.select(hit.rec.pg.id, [id]); }
  const has = O.sel.length > 0 && !!oEl;
  PS.menu({ x: e.clientX, y: e.clientY }, [
    has && { label: 'Copy', icon: 'copy', key: 'Ctrl+C', run: () => O.copy() },
    has && { label: 'Duplicate', icon: 'duplicate', key: 'Ctrl+D', run: () => { O.copy(); O.paste(hit.rec.pg); } },
    has && { label: 'Bring to front', icon: 'front', run: () => O.order(true) },
    has && { label: 'Send to back', icon: 'back', run: () => O.order(false) },
    has && { label: 'Delete', icon: 'trash', key: 'Del', danger: true, run: () => O.remove() },
    has && '-',
    { label: 'Paste', icon: 'doc', key: 'Ctrl+V', disabled: !O.hasClip(), run: () => O.paste(hit.rec.pg) },
    { label: 'Add text here', icon: 'text', run: () => { const t = Tl.defaults.text; const o = Object.assign({ type: 'text', x: hit.x, y: hit.y - t.size * 0.6, w: null, text: '', id: PS.uid('o') }, t); startEdit(hit.rec, o, true); } },
    { label: 'Add note here', icon: 'note', run: () => { const o = O.add(hit.rec.pg, { type: 'note', x: hit.x, y: hit.y, text: '', color: Tl.defaults.note.color, date: new Date().toISOString() }, 'Add note'); noteDialog(hit.rec.pg, o); } },
    '-',
    { label: 'Rotate page right', icon: 'rotcw', run: () => PS.pagesOps.rotate([hit.rec.pg.id], 90) },
    { label: 'Delete page', icon: 'trash', danger: true, disabled: D.pages.length < 2, run: () => PS.pagesOps.remove([hit.rec.pg.id]) },
  ]);
}

/* ---------- text selection -> markup ---------- */
let selBar = null;
function hideSelBar() { if (selBar) { selBar.remove(); selBar = null; } }
/* groups the current text selection into merged line rectangles per page (view-space points) */
Tl.selectionQuads = function () {
  const sel = window.getSelection();
  if (!sel.rangeCount || sel.isCollapsed) return null;
  const range = sel.getRangeAt(0);
  if (!V.el.contains(range.commonAncestorContainer)) return null;
  const byPage = new Map();
  for (const r of range.getClientRects()) {
    if (r.width < 1 || r.height < 2) continue;
    const hit = V.hit(r.left + r.width / 2, r.top + r.height / 2);
    if (!hit) continue;
    const pr = hit.rec.el.getBoundingClientRect();
    if (r.width > pr.width * 0.985 && r.height > pr.height * 0.3) continue;   // a container, not text
    const sz = hit.rec.size;
    const q = [(r.left - pr.left) / pr.width * sz.w, (r.top - pr.top) / pr.height * sz.h, r.width / pr.width * sz.w, r.height / pr.height * sz.h];
    if (!byPage.has(hit.rec.pg.id)) byPage.set(hit.rec.pg.id, []);
    byPage.get(hit.rec.pg.id).push(q);
  }
  if (!byPage.size) return null;
  for (const [id, qs] of byPage) {
    qs.sort((a, b) => (a[1] + a[3] / 2) - (b[1] + b[3] / 2) || a[0] - b[0]);
    const lines = [];
    for (const q of qs) {
      const L = lines[lines.length - 1];
      const mid = q[1] + q[3] / 2;
      if (L && mid > L[1] && mid < L[1] + L[3]) L.items.push(q); else lines.push(Object.assign([q[0], q[1], q[2], q[3]], { items: [q] }));
      const T2 = lines[lines.length - 1];
      T2[1] = Math.min(...T2.items.map(i => i[1])); T2[3] = Math.max(...T2.items.map(i => i[1] + i[3])) - T2[1];
    }
    const out = [];
    for (const L of lines) {
      L.items.sort((a, b) => a[0] - b[0]);
      let cur = null;
      for (const q of L.items) {
        if (cur && q[0] <= cur[0] + cur[2] + L[3] * 0.9) cur[2] = Math.max(cur[0] + cur[2], q[0] + q[2]) - cur[0];
        else { cur = [q[0], L[1], q[2], L[3]]; out.push(cur); }
      }
    }
    byPage.set(id, out.map(q => q.map(snap)));
  }
  return byPage;
};
Tl.markupSelection = function (kind) {
  const quads = Tl.selectionQuads();
  if (!quads) return false;
  const text = String(window.getSelection());
  docs.pushUndo(kind === 'redact' ? 'Mark for redaction' : 'Mark up text');
  for (const [pid, qs] of quads) {
    const pg = docs.pageById(pid); if (!pg) continue;
    if (kind === 'redact') for (const q of qs) pg.objs.push({ id: PS.uid('o'), type: 'redact', x: q[0] - 0.5, y: q[1] - 0.5, w: q[2] + 1, h: q[3] + 1 });
    else {
      const d = Tl.defaults[kind];
      pg.objs.push({ id: PS.uid('o'), type: 'markup', kind, quads: qs, color: d.color, opacity: d.opacity, text: text.slice(0, 300), date: new Date().toISOString() });
    }
    docs.touch('page', pid);
  }
  window.getSelection().removeAllRanges();
  hideSelBar();
  return true;
};
function onSelection() {
  if (drag) return;
  const tool = Tl.cur;
  const sel = window.getSelection();
  if (!sel.rangeCount || sel.isCollapsed || !V.el.contains(sel.anchorNode) || !sel.anchorNode.parentElement.closest('.textLayer')) { hideSelBar(); return; }
  if (tool === 'highlight' || tool === 'underline' || tool === 'strike' || tool === 'squiggly') {
    if (!mouseDown) Tl.markupSelection(tool);
    return;
  }
  if (tool !== 'select') return;
  if (mouseDown) return;
  showSelBar();
}
let mouseDown = false;
window.addEventListener('mousedown', () => { mouseDown = true; }, true);
window.addEventListener('mouseup', () => { mouseDown = false; setTimeout(onSelection, 10); }, true);
function showSelBar() {
  const sel = window.getSelection();
  if (!sel.rangeCount || sel.isCollapsed) return hideSelBar();
  const rects = sel.getRangeAt(0).getClientRects();
  if (!rects.length) return hideSelBar();
  const r = rects[rects.length - 1];
  hideSelBar();
  const mk = (icon, title, fn) => PS.el('button', { class: 'ib', title, onmousedown: (e) => e.preventDefault(), onclick: fn }, [PS.icon(icon)]);
  selBar = PS.el('div', { class: 'selbar' }, [
    mk('highlight', 'Highlight', () => Tl.markupSelection('highlight')),
    mk('underline', 'Underline', () => Tl.markupSelection('underline')),
    mk('strike', 'Strikethrough', () => Tl.markupSelection('strike')),
    mk('squiggly', 'Squiggly underline', () => Tl.markupSelection('squiggly')),
    mk('redact', 'Mark for redaction', () => Tl.markupSelection('redact')),
    mk('copy', 'Copy text', () => { navigator.clipboard.writeText(String(sel)).then(() => PS.toast('Text copied'), () => document.execCommand('copy')); hideSelBar(); }),
    mk('search', 'Find this text', () => { const q = String(sel).trim().slice(0, 80); hideSelBar(); PS.$('#searchinput').value = q; PS.search.run(q); }),
  ]);
  document.body.appendChild(selBar);
  const br = selBar.getBoundingClientRect();
  selBar.style.left = PS.clamp(r.right - br.width / 2, 6, innerWidth - br.width - 6) + 'px';
  selBar.style.top = (r.bottom + 8 + br.height > innerHeight ? r.top - br.height - 8 : r.bottom + 8) + 'px';
}
PS.on('view:zoom', hideSelBar);

/* ---------- in-place text editing ---------- */
let edit = null;
function startEdit(rec, o, isNew) {
  finishEdit();
  const pg = rec.pg;
  O.clear();
  const ta = PS.el('textarea', { class: 'txt-edit', spellcheck: false, wrap: o.w ? 'soft' : 'off' });
  ta.value = o.text || '';
  rec.el.appendChild(ta);
  const g = rec.svg.querySelector('.obj[data-id="' + o.id + '"]');
  if (g) g.style.visibility = 'hidden';
  edit = { rec, pg, o, isNew, ta, orig: o.text || '' };
  const fit = () => {
    const tmp = Object.assign({}, o, { text: ta.value || ' ' });
    const L = PS.text.layout(tmp), sz = rec.size;
    ta.style.left = (o.x / sz.w * 100) + '%';
    ta.style.top = (o.y / sz.h * 100) + '%';
    ta.style.width = 'calc(var(--total-scale-factor) * ' + (Math.max(L.w, 24) + (o.w ? 0 : o.size * 0.8)) + 'px)';
    ta.style.height = 'calc(var(--total-scale-factor) * ' + (L.h + 1) + 'px)';
    ta.style.font = PS.text.cssFont(o, 1).replace('1px', 'calc(var(--total-scale-factor) * ' + o.size + 'px)');
    ta.style.lineHeight = (o.lh || 1.25);
    ta.style.padding = 'calc(var(--total-scale-factor) * ' + L.pad + 'px)';
    ta.style.color = o.color || '#000';
    ta.style.textAlign = o.align || 'left';
  };
  edit.fit = fit;
  fit();
  ta.addEventListener('input', fit);
  ta.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); finishEdit(true); }
    else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); finishEdit(); }
  });
  ta.addEventListener('blur', () => setTimeout(() => { if (edit && edit.ta === ta && document.activeElement !== ta && !PS.$('#props').contains(document.activeElement)) finishEdit(); }, 120));
  setTimeout(() => { ta.focus(); if (!isNew) ta.select(); }, 0);
  PS.emit('sel:changed');
}
function finishEdit(cancel) {
  if (!edit) return;
  const { rec, pg, o, isNew, ta, orig } = edit;
  edit = null;
  const text = cancel ? orig : ta.value.replace(/\s+$/, '');
  ta.remove();
  if (isNew) {
    if (text.trim() && !cancel) { o.text = text; O.add(pg, o, 'Add text'); if (!CONTINUOUS[Tl.cur]) Tl.set('select'), O.select(pg.id, [o.id]); }
    else if (o.cover && !cancel) { o.text = ''; O.add(pg, o, 'Remove text'); Tl.set('select'); }
  } else if (text !== orig) {
    if (!text.trim() && !o.cover) docs.change('Delete text', () => { pg.objs = pg.objs.filter(x => x.id !== o.id); }, 'page', pg.id);
    else docs.change('Edit text', () => { o.text = text; }, 'page', pg.id);
  } else O.paint(rec);
  PS.emit('sel:changed');
}
Tl.editing = () => edit;
Tl.editExisting = (rec, span) => editExisting(rec, span);
Tl.finishEdit = finishEdit;
Tl.startEdit = startEdit;

/* ---------- edit text that is already in the PDF (cover it and retype) ---------- */
function sampleColors(rec, r) {
  // looks at the rendered pixels to guess the paper colour and the ink colour
  const out = { bg: '#ffffff', fg: '#000000' };
  const c = rec.canvas; if (!c) return out;
  try {
    const k = c.width / rec.size.w;
    const x = Math.max(0, Math.floor(r.x * k)), y = Math.max(0, Math.floor(r.y * k));
    const w = Math.min(c.width - x, Math.ceil(r.w * k)), h = Math.min(c.height - y, Math.ceil(r.h * k));
    if (w < 2 || h < 2) return out;
    const d = c.getContext('2d', { willReadFrequently: true }).getImageData(x, y, w, h).data;
    const hist = new Map();
    const add = (i) => { const key = (d[i] >> 3) << 10 | (d[i + 1] >> 3) << 5 | (d[i + 2] >> 3); hist.set(key, (hist.get(key) || 0) + 1); };
    for (let px = 0; px < w; px++) { add(px * 4); add(((h - 1) * w + px) * 4); }
    for (let py = 0; py < h; py++) { add(py * w * 4); add((py * w + w - 1) * 4); }
    let bk = 0, bn = -1; for (const [key, n] of hist) if (n > bn) { bn = n; bk = key; }
    const bg = [(bk >> 10 & 31) << 3 | 4, (bk >> 5 & 31) << 3 | 4, (bk & 31) << 3 | 4];
    if (bg[0] > 243 && bg[1] > 243 && bg[2] > 243) bg[0] = bg[1] = bg[2] = 255;
    let max = 0; const n = w * h;
    const dist = new Float32Array(n);
    for (let i = 0; i < n; i++) { const q = i * 4; const dd = Math.abs(d[q] - bg[0]) + Math.abs(d[q + 1] - bg[1]) + Math.abs(d[q + 2] - bg[2]); dist[i] = dd; if (dd > max) max = dd; }
    if (max > 40) {
      // the pixels furthest from the paper colour are the solid middle of the letters
      let R = 0, G = 0, B = 0, cnt = 0;
      for (let i = 0; i < n; i++) if (dist[i] > max * 0.92) { R += d[i * 4]; G += d[i * 4 + 1]; B += d[i * 4 + 2]; cnt++; }
      if (cnt) {
        R /= cnt; G /= cnt; B /= cnt;
        if (Math.max(R, G, B) - Math.min(R, G, B) < 20) R = G = B = (R + G + B) / 3;   // near-grey: drop the colour fringe from smoothing
        if (R < 28 && G < 28 && B < 28) R = G = B = 0;
        out.fg = PS.rgbToHex(R, G, B);
      }
    }
    out.bg = PS.rgbToHex(bg[0], bg[1], bg[2]);
  } catch (e) { console.warn('sample', e); }
  return out;
}
async function editExisting(rec, span) {
  const i = rec.textDivs.indexOf(span);
  const items = rec.textItems;
  if (i < 0 || !items || !items[i]) return;
  const pg = rec.pg, m = docs.matrix(pg);
  const geo = (it) => {
    const t = it.transform, fh = it.height || Math.hypot(t[2], t[3]) || 10;
    const len = Math.hypot(t[0], t[1]) || 1, ux = t[0] / len, uy = t[1] / len;
    const p0 = PS.geom.apply(m, t[4], t[5]), p1 = PS.geom.apply(m, t[4] + ux * it.width, t[5] + uy * it.width);
    return { fh, p0, p1, ang: Math.atan2(p1[1] - p0[1], p1[0] - p0[0]) * 180 / Math.PI };
  };
  const g0 = geo(items[i]);
  const flat = Math.abs(g0.ang) < 1.5;
  // gather the rest of the line: runs on the same baseline with a similar size that touch each other
  let lo = i, hi = i;
  if (flat) {
    const same = (a, b) => { const ga = geo(a), gb = geo(b); return Math.abs(ga.p0[1] - gb.p0[1]) < ga.fh * 0.25 && Math.abs(ga.fh - gb.fh) < ga.fh * 0.2 && Math.abs(gb.ang) < 1.5 && gb.p0[0] - ga.p1[0] < ga.fh * 2.5 && gb.p0[0] - ga.p1[0] > -ga.fh; };
    while (lo > 0 && same(items[lo - 1], items[lo])) lo--;
    while (hi < items.length - 1 && same(items[hi], items[hi + 1])) hi++;
  }
  let text = '', x0 = Infinity, x1 = -Infinity;
  for (let k = lo; k <= hi; k++) {
    const it = items[k], g = geo(it);
    if (k > lo) { const prev = geo(items[k - 1]); if (g.p0[0] - prev.p1[0] > g.fh * 0.22 && !/\s$/.test(text) && !/^\s/.test(it.str)) text += ' '; }
    text += it.str;
    x0 = Math.min(x0, g.p0[0], g.p1[0]); x1 = Math.max(x1, g.p0[0], g.p1[0]);
  }
  const fh = g0.fh, base = g0.p0[1];
  let cover;
  if (flat) cover = [x0 - 1, base - fh * 0.92, (x1 - x0) + 2, fh * 1.24];
  else { const b = span.getBoundingClientRect(), a = V.toView(rec, b.left, b.top), c = V.toView(rec, b.right, b.bottom); cover = [a.x - 1, a.y - 1, c.x - a.x + 2, c.y - a.y + 2]; x0 = a.x; }
  const col = sampleColors(rec, { x: cover[0], y: cover[1], w: cover[2], h: cover[3] });
  // font guess
  const style = (rec.textStyles || {})[items[i].fontName] || {};
  let fam = /mono|courier/i.test(style.fontFamily || '') ? 'Courier' : /serif/i.test(style.fontFamily || '') && !/sans/i.test(style.fontFamily || '') ? 'Times' : 'Helvetica';
  let bold = false, italic = false;
  try {
    const page = await docs.pdfPage(pg);
    const fo = page.commonObjs.get(items[i].fontName);
    const nm = (fo && fo.name) || '';
    bold = !!(fo && fo.bold) || /bold|black|heavy|semibold|demi/i.test(nm);
    italic = !!(fo && fo.italic) || /italic|oblique/i.test(nm);
    if (/times|georgia|garamond|serif|minion|cambria|book/i.test(nm) && !/sans/i.test(nm)) fam = 'Times';
    else if (/courier|mono|consol/i.test(nm)) fam = 'Courier';
  } catch (_) {}
  const size = Math.round(fh * 10) / 10, pad = 0;
  const o = { id: PS.uid('o'), type: 'text', text: text.replace(/\s+$/, ''), font: fam, size, bold, italic, color: col.fg, align: 'left', pad, w: null,
    x: flat ? x0 : cover[0], y: cover[1], cover, coverFill: col.bg, edited: true };
  if (flat) o.y = base - PS.text.layout(o).ascent;
  if (!flat) o.angle = ((Math.round(g0.ang) % 360) + 360) % 360;
  docs.pushUndo('Edit text');
  pg.objs.push(o);
  docs.touch('page', pg.id);
  startEdit(rec, o, false);
}

/* ---------- small dialogs ---------- */
function noteDialog(pg, o) {
  return PS.formDialog('Note', [{ key: 'text', label: 'Comment', type: 'textarea', rows: 6, value: o.text || '' }], { ok: 'Save note' }).then(v => {
    if (v) docs.change('Edit note', () => { o.text = v.text; }, 'page', pg.id);
    PS.emit('sel:changed');
  });
}
Tl.noteDialog = noteDialog;
function linkDialog(o) {
  const isPage = o && o.url == null;
  return PS.formDialog(o ? 'Edit link' : 'Add link', [
    { key: 'kind', label: 'Link to', type: 'select', options: [['url', 'Web address'], ['page', 'Page in this document']], value: isPage ? 'page' : 'url' },
    { key: 'url', label: 'Web address', value: (o && o.url) || 'https://', showIf: v => v.kind === 'url' },
    { key: 'page', label: 'Page number', type: 'number', min: 1, max: D.pages.length, value: o && o.page != null ? o.page + 1 : 1, showIf: v => v.kind === 'page' },
  ], {
    ok: o ? 'Save' : 'Add link',
    validate: v => v.kind === 'url' ? (/^(https?:\/\/|mailto:)\S+\.\S+|^mailto:\S+@\S+/i.test(v.url) ? null : 'Enter a full address, for example https://example.com') : (v.page >= 1 && v.page <= D.pages.length ? null : 'That page does not exist'),
  }).then(v => v ? (v.kind === 'url' ? { url: v.url.trim(), page: null } : { url: null, page: v.page - 1, pageId: D.pages[v.page - 1].id }) : null);
}

/* ---------- properties panel ---------- */
const P = PS.props = {};
let coKey = null, coTime = 0;
function editObjs(objs, pg, label, fn) {
  const key = label + '|' + objs.map(o => o.id).join(',');
  if (key !== coKey || Date.now() - coTime > 900) docs.pushUndo(label);
  coKey = key; coTime = Date.now();
  for (const o of objs) fn(o);
  docs.touch('page', pg.id);
  const rec = V.recs.get(pg.id); if (rec) O.paintSel(rec);
}
function row(label, control) { return PS.el('div', { class: 'p-row' }, [PS.el('span', { class: 'p-label', text: label }), control]); }
function numInput(v, min, max, step, onInput) {
  const i = PS.el('input', { type: 'number', value: v, min, max, step: step || 1, class: 'p-num' });
  i.addEventListener('input', () => { if (i.value !== '' && !isNaN(+i.value)) onInput(PS.clamp(+i.value, min == null ? -1e9 : min, max == null ? 1e9 : max)); });
  return i;
}
function colorInput(v, onInput, allowNone) {
  const wrap = PS.el('div', { class: 'p-color' });
  const i = PS.el('input', { type: 'color', value: v || '#ffffff' });
  i.addEventListener('input', () => { if (none) none.checked = false; onInput(i.value); });
  wrap.appendChild(i);
  const sw = PS.el('div', { class: 'p-swatches' });
  for (const c of ['#000000', '#e03131', '#1c7ed6', '#2f9e44', '#f08c00', '#ffe066', '#ffffff']) {
    sw.appendChild(PS.el('button', { class: 'p-sw', style: { background: c }, title: c, onclick: () => { i.value = c; if (none) none.checked = false; onInput(c); } }));
  }
  wrap.appendChild(sw);
  let none = null;
  if (allowNone) {
    none = PS.el('input', { type: 'checkbox', checked: !v });
    none.addEventListener('change', () => onInput(none.checked ? null : i.value));
    wrap.appendChild(PS.el('label', { class: 'p-none' }, [none, 'None']));
  }
  return wrap;
}
function toggleBtn(icon, title, on, onClick) {
  const b = PS.el('button', { class: 'ib' + (on ? ' on' : ''), title, onclick: () => { b.classList.toggle('on'); onClick(b.classList.contains('on')); } }, [PS.icon(icon)]);
  return b;
}
function fontSelect(v, onChange) {
  const s = PS.el('select', { class: 'p-sel' });
  for (const f of PS.fonts.all()) s.appendChild(PS.el('option', { value: f.key, text: f.label }));
  s.appendChild(PS.el('option', { value: '__load', text: 'Load a font file…' }));
  if (PS.native || window.queryLocalFonts) s.appendChild(PS.el('option', { value: '__sys', text: 'Use a system font…' }));
  s.value = v;
  s.addEventListener('change', async () => {
    try {
      if (s.value === '__load') {
        s.value = v;
        const f = await PS.pickFiles({ accept: '.ttf,.otf' });
        if (!f.length) return;
        const key = await PS.fonts.add(f[0].bytes, f[0].name);
        onChange(key); P.render();
      } else if (s.value === '__sys') {
        s.value = v;
        const key = await PS.features.pickSystemFont();
        if (key) { onChange(key); P.render(); }
      } else onChange(s.value);
    } catch (e) { PS.fail(e, 'Font'); }
  });
  return s;
}
function textControls(get, set) {
  const box = PS.el('div');
  box.appendChild(row('Font', fontSelect(get('font'), v => set('font', v))));
  box.appendChild(row('Size', numInput(get('size'), 3, 400, 0.5, v => set('size', v))));
  box.appendChild(row('Style', PS.el('div', { class: 'p-btns' }, [
    toggleBtn('bold', 'Bold', get('bold'), v => set('bold', v)),
    toggleBtn('italic', 'Italic', get('italic'), v => set('italic', v)),
    toggleBtn('underline', 'Underline', get('underline'), v => set('underline', v)),
  ])));
  const al = PS.el('div', { class: 'p-btns' });
  for (const [k, ic] of [['left', 'alignl'], ['center', 'alignc'], ['right', 'alignr']]) {
    al.appendChild(PS.el('button', { class: 'ib' + ((get('align') || 'left') === k ? ' on' : ''), title: 'Align ' + k, onclick: (e) => { for (const b of al.children) b.classList.remove('on'); e.currentTarget.classList.add('on'); set('align', k); } }, [PS.icon(ic)]));
  }
  box.appendChild(row('Align', al));
  box.appendChild(row('Colour', colorInput(get('color'), v => set('color', v))));
  box.appendChild(row('Background', colorInput(get('bg'), v => set('bg', v), true)));
  return box;
}
function shapeControls(get, set, opts) {
  const box = PS.el('div');
  box.appendChild(row(opts.strokeLabel || 'Line colour', colorInput(get('stroke'), v => set('stroke', v), opts.fill)));
  if (opts.fill) box.appendChild(row('Fill', colorInput(get('fill'), v => set('fill', v), true)));
  box.appendChild(row('Thickness', numInput(get('sw'), 0.25, 40, 0.25, v => set('sw', v))));
  return box;
}
function opacityRow(get, set) {
  const r = PS.el('input', { type: 'range', min: 5, max: 100, step: 5, value: Math.round((get('opacity') == null ? 1 : get('opacity')) * 100) });
  r.addEventListener('input', () => set('opacity', +r.value / 100));
  return row('Opacity', r);
}

P.render = function () {
  const host = PS.$('#props');
  if (!host) return;
  const keepFocus = host.contains(document.activeElement);
  if (keepFocus && document.activeElement.tagName !== 'BUTTON') return;   // do not rebuild while typing in the panel
  host.replaceChildren();
  if (!D.open) return;
  const objs = O.selected(), pg = O.selPage && docs.pageById(O.selPage);
  const ed = edit;
  const head = (t) => host.appendChild(PS.el('div', { class: 'p-head', text: t }));

  if (ed) {
    head('Text');
    const o = ed.o;
    host.appendChild(textControls(k => o[k], (k, v) => { o[k] = v; Tl.defaults.text[k] = v; saveDefaults(); ed.fit(); }));
    return;
  }
  if (objs.length && pg) {
    const o = objs[0], same = objs.every(x => x.type === o.type);
    const set = (k, v, label) => editObjs(objs.filter(x => x.type === o.type), pg, label || 'Change ' + k, (x) => { x[k] = v; });
    const get = (k) => o[k];
    const names = { text: 'Text', rect: 'Rectangle', ellipse: 'Ellipse', line: o.measure ? 'Measurement' : 'Line', arrow: 'Arrow', ink: 'Drawing', markup: 'Text markup', note: 'Note', image: 'Image', stamp: 'Stamp', mark: 'Mark', whiteout: 'Whiteout', redact: 'Redaction mark', link: 'Link', field: 'Form field' };
    head(objs.length > 1 ? objs.length + ' objects' : names[o.type] || 'Object');
    if (same) switch (o.type) {
      case 'text':
        host.appendChild(textControls(get, (k, v) => { set(k, v); Tl.defaults.text[k] = v; saveDefaults(); }));
        host.appendChild(opacityRow(get, set));
        if (o.cover) host.appendChild(row('Cover colour', colorInput(o.coverFill, v => set('coverFill', v || '#ffffff'))));
        host.appendChild(PS.el('button', { class: 'btn small', text: 'Edit text', onclick: () => { const rec = V.recs.get(pg.id); if (rec) startEdit(rec, o, false); } }));
        break;
      case 'rect': case 'ellipse':
        host.appendChild(shapeControls(get, set, { fill: true })); host.appendChild(opacityRow(get, set)); break;
      case 'line': case 'arrow': case 'ink':
        host.appendChild(shapeControls(get, set, {})); host.appendChild(opacityRow(get, set));
        if (o.type !== 'ink') { const c = PS.el('input', { type: 'checkbox', checked: !!o.dash }); c.addEventListener('change', () => set('dash', c.checked)); host.appendChild(row('Dashed', c)); }
        break;
      case 'markup': {
        const s = PS.el('select', { class: 'p-sel' });
        for (const [k, l] of [['highlight', 'Highlight'], ['underline', 'Underline'], ['strike', 'Strikethrough'], ['squiggly', 'Squiggly']]) s.appendChild(PS.el('option', { value: k, text: l }));
        s.value = o.kind; s.addEventListener('change', () => set('kind', s.value));
        host.appendChild(row('Type', s));
        host.appendChild(row('Colour', colorInput(o.color, v => set('color', v))));
        host.appendChild(opacityRow(get, set));
        const ta = PS.el('textarea', { rows: 3, class: 'p-ta', placeholder: 'Comment (optional)' }); ta.value = o.note || '';
        ta.addEventListener('input', () => set('note', ta.value, 'Edit comment'));
        host.appendChild(ta);
        break;
      }
      case 'note': {
        host.appendChild(row('Colour', colorInput(o.color, v => set('color', v))));
        const ta = PS.el('textarea', { rows: 6, class: 'p-ta', placeholder: 'Type the comment' }); ta.value = o.text || '';
        ta.addEventListener('input', () => set('text', ta.value, 'Edit note'));
        host.appendChild(ta);
        break;
      }
      case 'image': host.appendChild(opacityRow(get, set)); break;
      case 'stamp': {
        const t = PS.el('input', { type: 'text', value: o.text || '' }); t.addEventListener('input', () => set('text', t.value));
        host.appendChild(row('Text', t));
        const s2 = PS.el('input', { type: 'text', value: o.sub || '' }); s2.addEventListener('input', () => set('sub', s2.value));
        host.appendChild(row('Second line', s2));
        host.appendChild(row('Colour', colorInput(o.color, v => set('color', v))));
        host.appendChild(opacityRow(get, set));
        break;
      }
      case 'mark': host.appendChild(row('Colour', colorInput(o.color, v => set('color', v)))); break;
      case 'whiteout': host.appendChild(row('Colour', colorInput(o.fill, v => { set('fill', v || '#ffffff'); Tl.defaults.whiteout.fill = v || '#ffffff'; saveDefaults(); }))); break;
      case 'redact': host.appendChild(PS.el('p', { class: 'p-note', text: 'Nothing is removed yet. Choose "Apply redactions" in Protect to remove what is under the marks for good.' })); break;
      case 'link':
        host.appendChild(PS.el('p', { class: 'p-note', text: o.url ? o.url : 'Goes to page ' + ((o.page || 0) + 1) }));
        host.appendChild(PS.el('button', { class: 'btn small', text: 'Change link', onclick: () => linkDialog(o).then(v => { if (v) { docs.change('Edit link', () => Object.assign(o, v), 'page', pg.id); P.render(); } }) }));
        break;
      case 'field': {
        const nm = PS.el('input', { type: 'text', value: o.name }); nm.addEventListener('input', () => set('name', nm.value.replace(/[.\s]+/g, '_') || 'Field'));
        host.appendChild(row('Name', nm));
        if (o.ftype === 'text' || o.ftype === 'multiline') {
          const dv = PS.el('input', { type: 'text', value: o.value || '' }); dv.addEventListener('input', () => set('value', dv.value));
          host.appendChild(row('Default text', dv));
          host.appendChild(row('Font size', numInput(o.fontSize || 0, 0, 72, 1, v => set('fontSize', v))));
          host.appendChild(PS.el('p', { class: 'p-note', text: 'Font size 0 = automatic.' }));
        }
        if (o.ftype === 'checkbox') { const c = PS.el('input', { type: 'checkbox', checked: !!o.value }); c.addEventListener('change', () => set('value', c.checked ? 'on' : '')); host.appendChild(row('Ticked by default', c)); }
        if (o.ftype === 'radio') {
          const gp = PS.el('input', { type: 'text', value: o.group || '' }); gp.addEventListener('input', () => set('group', gp.value.replace(/[.\s]+/g, '_') || 'Group1'));
          host.appendChild(row('Group', gp));
          const ev = PS.el('input', { type: 'text', value: o.exportValue || '' }); ev.addEventListener('input', () => set('exportValue', ev.value || 'Choice'));
          host.appendChild(row('Choice value', ev));
          host.appendChild(PS.el('p', { class: 'p-note', text: 'Buttons with the same group name form one question.' }));
        }
        if (o.ftype === 'dropdown') {
          const ta = PS.el('textarea', { rows: 5, class: 'p-ta' }); ta.value = (o.options || []).join('\n');
          ta.addEventListener('input', () => set('options', ta.value.split('\n').map(s => s.trim()).filter(Boolean)));
          host.appendChild(PS.el('div', { class: 'p-label', text: 'Choices (one per line)' })); host.appendChild(ta);
        }
        const rq = PS.el('input', { type: 'checkbox', checked: !!o.required }); rq.addEventListener('change', () => set('required', rq.checked));
        host.appendChild(row('Required', rq));
        break;
      }
    }
    // position
    if (objs.length === 1) {
      const b = O.bbox(o);
      const geo = PS.el('div', { class: 'p-grid' });
      const mk = (lab, val, fn) => geo.appendChild(PS.el('label', null, [lab, numInput(Math.round(val * 10) / 10, null, null, 1, fn)]));
      mk('X', b.x, v => editObjs([o], pg, 'Move', x => O.move(x, v - O.bbox(x).x, 0)));
      mk('Y', b.y, v => editObjs([o], pg, 'Move', x => O.move(x, 0, v - O.bbox(x).y)));
      if (O.isBox(o)) {
        mk('W', b.w, v => editObjs([o], pg, 'Resize', x => { x.w = Math.max(2, v); }));
        mk('H', b.h, v => editObjs([o], pg, 'Resize', x => { x.h = Math.max(2, v); }));
      }
      if (o.type === 'text' || o.type === 'image' || o.type === 'stamp' || o.type === 'mark') mk('Angle', o.angle || 0, v => editObjs([o], pg, 'Rotate', x => { x.angle = ((v % 360) + 360) % 360; }));
      host.appendChild(PS.el('div', { class: 'p-sub', text: 'Position (points)' }));
      host.appendChild(geo);
    }
    host.appendChild(PS.el('div', { class: 'p-actions' }, [
      PS.el('button', { class: 'ib', title: 'Duplicate (Ctrl+D)', onclick: () => { O.copy(); O.paste(pg); } }, [PS.icon('duplicate')]),
      PS.el('button', { class: 'ib', title: 'Bring to front', onclick: () => O.order(true) }, [PS.icon('front')]),
      PS.el('button', { class: 'ib', title: 'Send to back', onclick: () => O.order(false) }, [PS.icon('back')]),
      PS.el('button', { class: 'ib danger', title: 'Delete (Del)', onclick: () => O.remove() }, [PS.icon('trash')]),
    ]));
    return;
  }

  // nothing selected: defaults of the active tool
  const tool = Tl.cur, df = Tl.defaults;
  const dset = (grp) => (k, v) => { df[grp][k] = v; saveDefaults(); };
  if (tool === 'text') { head('New text'); host.appendChild(textControls(k => df.text[k], dset('text'))); }
  else if (['rect', 'ellipse'].includes(tool)) { head('New shape'); host.appendChild(shapeControls(k => df.shape[k], dset('shape'), { fill: true })); host.appendChild(opacityRow(k => df.shape[k], dset('shape'))); }
  else if (['line', 'arrow', 'measure'].includes(tool)) {
    head(tool === 'measure' ? 'Measure' : 'New line'); host.appendChild(shapeControls(k => df.shape[k], dset('shape'), {}));
    if (tool === 'measure') {
      const u = PS.el('select', { class: 'p-sel' }); for (const k of ['mm', 'cm', 'in', 'pt']) u.appendChild(PS.el('option', { value: k, text: k }));
      u.value = df.measure.unit; u.addEventListener('change', () => dset('measure')('unit', u.value));
      host.appendChild(row('Unit', u));
      host.appendChild(row('Scale 1 :', numInput(df.measure.scale, 0.001, 100000, 1, v => dset('measure')('scale', v))));
      host.appendChild(PS.el('p', { class: 'p-note', text: 'Set the scale for drawings, for example 100 for a 1:100 plan.' }));
    }
  }
  else if (tool === 'ink') { head('Pen'); host.appendChild(shapeControls(k => df.ink[k], dset('ink'), {})); host.appendChild(opacityRow(k => df.ink[k], dset('ink'))); }
  else if (['highlight', 'underline', 'strike', 'squiggly', 'hlarea'].includes(tool)) {
    const grp = tool === 'hlarea' ? 'highlight' : tool;
    head({ highlight: 'Highlight', underline: 'Underline', strike: 'Strikethrough', squiggly: 'Squiggly', hlarea: 'Area highlight' }[tool]);
    host.appendChild(row('Colour', colorInput(df[grp].color, v => dset(grp)('color', v))));
    host.appendChild(opacityRow(k => df[grp][k], dset(grp)));
  }
  else if (tool === 'whiteout') { head('Whiteout'); host.appendChild(row('Colour', colorInput(df.whiteout.fill, v => dset('whiteout')('fill', v || '#ffffff')))); }
  else {
    head('Document');
    const cur = V.currentPage();
    const info = PS.el('div', { class: 'p-info' });
    const line = (a, b) => info.appendChild(PS.el('div', null, [PS.el('span', { text: a }), PS.el('b', { text: b })]));
    line('Pages', String(D.pages.length));
    if (cur) { const s = docs.size(cur); line('Page size', (s.w / 72 * 25.4).toFixed(0) + ' × ' + (s.h / 72 * 25.4).toFixed(0) + ' mm'); }
    const nObj = D.pages.reduce((n, p) => n + p.objs.length, 0);
    line('Unsaved additions', String(nObj));
    if (D.primary) line('File size', PS.fmtBytes(docs.primaryBytes()));
    if (D.security) line('Security', 'Password protected');
    host.appendChild(info);
    host.appendChild(PS.el('p', { class: 'p-note', text: 'Pick a tool above. Select an object to change its colour, size and position here.' }));
  }
};
PS.on('sel:changed', () => P.render());
PS.on('tool:changed', () => P.render());
PS.on('doc:opened', () => P.render());
PS.on('doc:closed', () => P.render());
PS.on('view:page', PS.debounce(() => { if (!O.sel.length && !edit) P.render(); }, 200));
})();
