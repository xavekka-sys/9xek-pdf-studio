/* 9XEK PDF Studio - document features: stamps, signatures, watermark, header/footer, bookmarks, comments, print */
(function () {
'use strict';
const PS = window.PS, D = PS.doc, docs = PS.docs, O = PS.objects, V = PS.view, Tl = PS.tools;
const F = PS.features = {};

function targetPages(v) {
  const n = D.pages.length;
  if (v.scope === 'cur') { const p = V.currentPage(); return p ? [p] : []; }
  if (v.scope === 'range') return PS.parseRanges(v.range, n).map(i => D.pages[i]);
  return D.pages.slice();
}
const scopeFields = () => [
  { key: 'scope', label: 'Pages', type: 'select', options: [['all', 'All pages'], ['cur', 'Current page'], ['range', 'Page range']] },
  { key: 'range', label: 'Range', value: '1-' + D.pages.length, hint: 'For example 1-5, 8, odd, even', showIf: v => v.scope === 'range' },
];
function removeTagged(tag) {
  let n = 0;
  for (const pg of D.pages) n += pg.objs.filter(o => o.tag === tag).length;
  if (!n) { PS.toast('Nothing to remove. Only items added in this session can be removed this way.', 'warn'); return; }
  docs.change('Remove ' + tag, () => { for (const pg of D.pages) pg.objs = pg.objs.filter(o => o.tag !== tag); });
  PS.toast(n + ' item(s) removed');
}

/* ---------- stamps ---------- */
const STAMPS = [
  ['APPROVED', '#2f9e44'], ['FINAL', '#2f9e44'], ['PAID', '#2f9e44'], ['DRAFT', '#1971c2'], ['COPY', '#1971c2'], ['SIGN HERE', '#1971c2'],
  ['FOR REVIEW', '#e8590c'], ['CONFIDENTIAL', '#c92a2a'], ['REJECTED', '#c92a2a'], ['NOT APPROVED', '#c92a2a'], ['VOID', '#c92a2a'], ['URGENT', '#c92a2a'],
];
F.placeStamp = function (text, color, sub) {
  const w = Math.max(110, Math.min(220, 30 + text.length * 13)), h = sub ? 56 : 44;
  Tl.place({ w, h, label: 'Add stamp', hint: 'Click on the page to place the stamp. Esc to cancel.', make: (x, y) => ({ type: 'stamp', x, y, w, h, text, sub: sub || '', color, opacity: 1 }) });
};
F.stampMenu = function (anchor) {
  const withDate = PS.settings.get('stampDate', false);
  const sub = () => withDate ? (PS.settings.get('author', '') ? PS.settings.get('author') + ' · ' : '') + new Date().toLocaleDateString() : '';
  PS.menu(anchor, [
    ...STAMPS.map(([t, c]) => ({ label: t, icon: 'stamp', run: () => F.placeStamp(t, c, sub()) })),
    '-',
    { label: 'Custom stamp…', icon: 'edittext', run: async () => {
      const v = await PS.formDialog('Custom stamp', [
        { key: 'text', label: 'Text', value: 'RECEIVED' }, { key: 'sub', label: 'Second line (optional)', value: sub() }, { key: 'color', label: 'Colour', type: 'color', value: '#c92a2a' },
      ], { ok: 'Place stamp', validate: x => x.text.trim() ? null : 'Type the stamp text' });
      if (v) F.placeStamp(v.text.trim().toUpperCase(), v.color, v.sub.trim());
    } },
    { label: 'Add name and date line', icon: 'calendar', checked: withDate, run: () => { PS.settings.set('stampDate', !withDate); PS.toast(!withDate ? 'Stamps will include a date line' : 'Stamps will not include a date line'); } },
  ]);
};

/* ---------- signatures ---------- */
function trimCanvas(c) {
  const g = c.getContext('2d'), d = g.getImageData(0, 0, c.width, c.height).data;
  let x0 = c.width, y0 = c.height, x1 = -1, y1 = -1;
  for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) if (d[(y * c.width + x) * 4 + 3] > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) return null;
  const pad = 4; x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(c.width - 1, x1 + pad); y1 = Math.min(c.height - 1, y1 + pad);
  const out = document.createElement('canvas'); out.width = x1 - x0 + 1; out.height = y1 - y0 + 1;
  out.getContext('2d').drawImage(c, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
  return out;
}
F.signDialog = async function () {
  const saved = PS.settings.get('signatures', []);
  let mode = saved.length ? 'saved' : 'draw', color = '#101828', pickedSaved = saved.length ? 0 : -1, upload = null;
  const body = PS.el('div', { class: 'sign' });
  const tabs = PS.el('div', { class: 'seg' });
  const panes = {};
  const setMode = (m) => { mode = m; for (const b of tabs.children) b.classList.toggle('on', b.dataset.m === m); for (const k in panes) panes[k].style.display = k === m ? '' : 'none'; };
  for (const [m, l] of [['saved', 'Saved'], ['draw', 'Draw'], ['type', 'Type'], ['image', 'Image']]) tabs.appendChild(PS.el('button', { class: 'seg-b', text: l, dataset: { m }, onclick: () => setMode(m) }));
  body.appendChild(tabs);

  // saved
  panes.saved = PS.el('div', { class: 'sign-saved' });
  const drawSaved = () => {
    panes.saved.replaceChildren();
    if (!saved.length) panes.saved.appendChild(PS.el('p', { class: 'modal-text', text: 'No saved signatures yet. Draw, type or upload one; it can be kept for next time.' }));
    saved.forEach((url, i) => {
      panes.saved.appendChild(PS.el('div', { class: 'sign-item' + (i === pickedSaved ? ' on' : ''), onclick: () => { pickedSaved = i; drawSaved(); } }, [
        PS.el('img', { src: url }),
        PS.el('button', { class: 'ib', title: 'Remove this saved signature', onclick: (e) => { e.stopPropagation(); saved.splice(i, 1); PS.settings.set('signatures', saved); pickedSaved = saved.length ? 0 : -1; drawSaved(); } }, [PS.icon('trash', 15)]),
      ]));
    });
  };
  drawSaved();

  // draw
  const cv = PS.el('canvas', { class: 'sign-pad', width: 1040, height: 360 });
  const g = cv.getContext('2d'); g.lineCap = 'round'; g.lineJoin = 'round';
  let drawing = false, last = null, inked = false;
  const pos = (e) => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) / r.width * cv.width, (e.clientY - r.top) / r.height * cv.height]; };
  cv.addEventListener('pointerdown', (e) => { drawing = true; last = pos(e); cv.setPointerCapture(e.pointerId); g.fillStyle = color; g.beginPath(); g.arc(last[0], last[1], 2.4, 0, 7); g.fill(); inked = true; });
  cv.addEventListener('pointermove', (e) => {
    if (!drawing) return;
    const p = pos(e), sp = Math.hypot(p[0] - last[0], p[1] - last[1]);
    g.strokeStyle = color; g.lineWidth = PS.clamp(6.5 - sp * 0.06, 2.6, 6.5);
    g.beginPath(); g.moveTo(last[0], last[1]); g.lineTo(p[0], p[1]); g.stroke(); last = p;
  });
  cv.addEventListener('pointerup', () => { drawing = false; });
  const colorSel = PS.el('div', { class: 'sign-colors' });
  for (const c of ['#101828', '#1c3faa', '#c92a2a']) colorSel.appendChild(PS.el('button', { class: 'p-sw', style: { background: c }, title: 'Ink colour', onclick: () => { color = c; renderTyped(); } }));
  panes.draw = PS.el('div', null, [cv, PS.el('div', { class: 'sign-row' }, [colorSel, PS.el('button', { class: 'btn small', text: 'Clear', onclick: () => { g.clearRect(0, 0, cv.width, cv.height); inked = false; } })])]);

  // type
  const tIn = PS.el('input', { type: 'text', placeholder: 'Type your name', class: 'sign-text' });
  const tFont = PS.el('select');
  for (const f of ['Segoe Script', 'Brush Script MT', 'Lucida Handwriting', 'Ink Free', 'Gabriola', 'cursive']) tFont.appendChild(PS.el('option', { value: f, text: f }));
  const tPrev = PS.el('canvas', { class: 'sign-pad', width: 1040, height: 260 });
  function renderTyped() {
    const c = tPrev.getContext('2d'); c.clearRect(0, 0, tPrev.width, tPrev.height);
    const txt = tIn.value.trim(); if (!txt) return;
    let fs = 150; c.font = fs + 'px "' + tFont.value + '", cursive';
    const w = c.measureText(txt).width; if (w > tPrev.width - 60) { fs = fs * (tPrev.width - 60) / w; c.font = fs + 'px "' + tFont.value + '", cursive'; }
    c.fillStyle = color; c.textBaseline = 'middle'; c.textAlign = 'center'; c.fillText(txt, tPrev.width / 2, tPrev.height / 2);
  }
  tIn.addEventListener('input', renderTyped); tFont.addEventListener('change', renderTyped);
  panes.type = PS.el('div', null, [PS.el('div', { class: 'sign-row' }, [tIn, tFont]), tPrev]);

  // image
  const upPrev = PS.el('div', { class: 'sign-up', text: 'Choose a photo or scan of your signature.' });
  const whiteOut = PS.el('input', { type: 'checkbox', checked: true });
  panes.image = PS.el('div', null, [
    PS.el('div', { class: 'sign-row' }, [
      PS.el('button', { class: 'btn', text: 'Choose image…', onclick: async () => {
        const f = await PS.pickFiles({ accept: 'image/*' }); if (!f.length) return;
        upload = f[0]; const u = URL.createObjectURL(new Blob([upload.bytes])); upPrev.replaceChildren(PS.el('img', { src: u }));
      } }),
      PS.el('label', { class: 'p-none' }, [whiteOut, 'Make the white paper transparent']),
    ]), upPrev,
  ]);
  const keep = PS.el('input', { type: 'checkbox', checked: true });
  for (const k of ['saved', 'draw', 'type', 'image']) body.appendChild(panes[k]);
  body.appendChild(PS.el('label', { class: 'form-row check' }, [keep, PS.el('span', { text: 'Keep this signature on this computer for next time' })]));
  body.appendChild(PS.el('p', { class: 'form-note', text: 'This places a picture of your signature on the page. It is not a certificate-based digital signature.' }));
  setMode(mode);

  const result = await PS.dialog({
    title: 'Add signature', content: body, width: 620,
    buttons: [{ label: 'Cancel', value: null }, { label: 'Use signature', primary: true, onClick: async () => {
      let canvas = null;
      if (mode === 'saved') { if (pickedSaved < 0) { PS.toast('Pick a saved signature or create a new one', 'warn'); return false; } return { url: saved[pickedSaved], isSaved: true }; }
      if (mode === 'draw') { if (!inked) { PS.toast('Draw your signature first', 'warn'); return false; } canvas = trimCanvas(cv); }
      else if (mode === 'type') { renderTyped(); canvas = trimCanvas(tPrev); if (!canvas) { PS.toast('Type your name first', 'warn'); return false; } }
      else {
        if (!upload) { PS.toast('Choose an image first', 'warn'); return false; }
        const im = await PS.loadImage(URL.createObjectURL(new Blob([upload.bytes])));
        const k = Math.min(1, 1200 / im.naturalWidth);
        const c = document.createElement('canvas'); c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k);
        const cg = c.getContext('2d'); cg.drawImage(im, 0, 0, c.width, c.height);
        if (whiteOut.checked) {
          const id = cg.getImageData(0, 0, c.width, c.height), d = id.data;
          for (let i = 0; i < d.length; i += 4) { const lum = (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000; if (lum > 205) d[i + 3] = 0; else if (lum > 150) d[i + 3] = Math.round(255 * (205 - lum) / 55); }
          cg.putImageData(id, 0, 0);
        }
        canvas = trimCanvas(c) || c;
      }
      if (!canvas) return false;
      return { url: canvas.toDataURL('image/png') };
    } }],
  });
  if (!result) return;
  if (!result.isSaved && keep.checked) { saved.unshift(result.url); PS.settings.set('signatures', saved.slice(0, 8)); }
  const im = await docs.addImage(PS.dataUrlToBytes(result.url), 'image/png');
  const w = 150, h = Math.max(12, w * im.h / im.w);
  Tl.place({ w, h, img: im.url, label: 'Add signature', hint: 'Click where the signature should go. Esc to cancel.', make: (x, y) => ({ type: 'image', img: im.id, x, y, w, h, opacity: 1, sig: true }) });
};
F.placeMark = function (kind) {
  const s = Tl.defaults.mark.size;
  Tl.place({ w: s, h: s, label: 'Add mark', continuous: true, hint: 'Click to place. Keep clicking for more; Esc when finished.', make: (x, y) => ({ type: 'mark', kind, x, y, w: s, h: s, color: Tl.defaults.mark.color }) });
};
F.placeDate = function () {
  const t = Tl.defaults.text, text = new Date().toLocaleDateString();
  const probe = Object.assign({ type: 'text', text, w: null }, t);
  const L = PS.text.layout(probe);
  Tl.place({ w: L.w, h: L.h, label: 'Add date', hint: 'Click where today\'s date should go.', make: (x, y) => Object.assign({ type: 'text', x, y, w: null, text }, t) });
};
F.addImage = async function () {
  const f = await PS.pickFiles({ accept: 'image/*' });
  if (!f.length) return;
  const im = await docs.addImage(f[0].bytes, f[0].type);
  const pg = V.currentPage(), size = pg ? docs.size(pg) : { w: 595, h: 842 };
  const k = Math.min(1, (size.w * 0.5) / im.w, (size.h * 0.5) / im.h, 300 / im.w * Math.max(1, im.w / 300));
  const w = Math.max(20, im.w * k), h = Math.max(20, im.h * k);
  Tl.place({ w, h, img: im.url, label: 'Add image', hint: 'Click on the page to place the image. Esc to cancel.', make: (x, y) => ({ type: 'image', img: im.id, x, y, w, h, opacity: 1 }) });
};
F.addImageBytes = async function (bytes, mime) {
  const pg = V.currentPage(); if (!pg) return;
  const im = await docs.addImage(bytes, mime), size = docs.size(pg);
  const k = Math.min(1, (size.w * 0.6) / im.w, (size.h * 0.6) / im.h);
  const w = im.w * k, h = im.h * k;
  O.add(pg, { type: 'image', img: im.id, x: (size.w - w) / 2, y: (size.h - h) / 2, w, h, opacity: 1 }, 'Paste image');
  Tl.set('select');
};

/* ---------- watermark / background ---------- */
F.watermark = async function () {
  let image = null;
  const v = await PS.formDialog('Watermark', [
    { key: 'kind', label: 'Type', type: 'select', options: [['text', 'Text'], ['image', 'Image']] },
    { key: 'text', label: 'Text', value: 'CONFIDENTIAL', showIf: x => x.kind === 'text' },
    { key: 'size', label: 'Font size', type: 'number', min: 6, max: 400, value: 72, showIf: x => x.kind === 'text' },
    { key: 'color', label: 'Colour', type: 'color', value: '#c92a2a', showIf: x => x.kind === 'text' },
    { key: 'scale', label: 'Image width (% of page)', type: 'number', min: 5, max: 100, value: 50, showIf: x => x.kind === 'image' },
    { key: 'angle', label: 'Angle', type: 'select', options: [['315', 'Diagonal, rising'], ['45', 'Diagonal, falling'], ['0', 'Horizontal'], ['270', 'Vertical']] },
    { key: 'opacity', label: 'Opacity %', type: 'number', min: 3, max: 100, value: 18 },
    { key: 'layer', label: 'Position', type: 'select', options: [['over', 'On top of the page'], ['under', 'Behind the page content']], hint: 'Behind only shows where the page itself is not painted (scans cover it).' },
    ...scopeFields(),
  ], {
    ok: 'Add watermark',
    extra: PS.el('div', { class: 'form-extra' }, [PS.el('button', { class: 'btn small', text: 'Remove watermarks added in this session', onclick: () => removeTagged('watermark') })]),
    validate: x => x.kind === 'text' && !x.text.trim() ? 'Type the watermark text' : null,
  });
  if (!v) return;
  if (v.kind === 'image') {
    const f = await PS.pickFiles({ accept: 'image/*' }); if (!f.length) return;
    image = await docs.addImage(f[0].bytes, f[0].type);
  }
  const pages = targetPages(v);
  docs.change('Add watermark', () => {
    for (const pg of pages) {
      const s = docs.size(pg);
      let o;
      if (image) { const w = s.w * v.scale / 100, h = w * image.h / image.w; o = { type: 'image', img: image.id, x: (s.w - w) / 2, y: (s.h - h) / 2, w, h }; }
      else { o = { type: 'text', text: v.text, font: 'Helvetica', bold: true, size: v.size, color: v.color, align: 'center', w: null, pad: 0 }; const L = PS.text.layout(o); o.x = (s.w - L.w) / 2; o.y = (s.h - L.h) / 2; }
      Object.assign(o, { id: PS.uid('o'), angle: +v.angle, opacity: v.opacity / 100, tag: 'watermark', under: v.layer === 'under' });
      if (o.under) pg.objs.unshift(o); else pg.objs.push(o);
    }
  });
  PS.toast('Watermark added to ' + pages.length + ' page(s)');
};
F.background = async function () {
  const v = await PS.formDialog('Page background', [
    { key: 'color', label: 'Colour', type: 'color', value: '#fff9db' },
    ...scopeFields(),
  ], { ok: 'Add background', intro: 'Puts a colour behind the page content. Pages that are scans or already paint their own white background will not show it.',
    extra: PS.el('div', { class: 'form-extra' }, [PS.el('button', { class: 'btn small', text: 'Remove backgrounds added in this session', onclick: () => removeTagged('background') })]) });
  if (!v) return;
  const pages = targetPages(v);
  docs.change('Add background', () => {
    for (const pg of pages) { const s = docs.size(pg); pg.objs = pg.objs.filter(o => o.tag !== 'background'); pg.objs.unshift({ id: PS.uid('o'), type: 'rect', x: 0, y: 0, w: s.w, h: s.h, fill: v.color, stroke: null, sw: 0, opacity: 1, under: true, tag: 'background' }); }
  });
};

/* ---------- header, footer, page numbers, Bates numbers ---------- */
F.headerFooter = async function (preset) {
  const pre = { numbers: { fc: 'Page {page} of {pages}' }, bates: { fr: '{bates}' } }[preset] || {};
  const slots = [['hl', 'Header left'], ['hc', 'Header centre'], ['hr', 'Header right'], ['fl', 'Footer left'], ['fc', 'Footer centre'], ['fr', 'Footer right']];
  const v = await PS.formDialog(preset === 'bates' ? 'Bates numbering' : preset === 'numbers' ? 'Page numbers' : 'Header and footer', [
    ...slots.map(([k, l]) => ({ key: k, label: l, value: pre[k] || '' })),
    { type: 'note', label: 'Use {page}, {pages}, {date}, {file} and {bates} to insert the page number, page count, today\'s date, file name and Bates number.' },
    { key: 'size', label: 'Font size', type: 'number', min: 4, max: 72, value: 9 },
    { key: 'color', label: 'Colour', type: 'color', value: '#333333' },
    { key: 'margin', label: 'Distance from edge (mm)', type: 'number', min: 2, max: 80, value: 10 },
    { key: 'start', label: 'First page number', type: 'number', min: 0, value: 1 },
    { key: 'prefix', label: 'Bates prefix', value: preset === 'bates' ? 'DOC' : '' },
    { key: 'digits', label: 'Bates digits', type: 'number', min: 1, max: 15, value: 6 },
    { key: 'bstart', label: 'Bates start number', type: 'number', min: 0, value: 1 },
    ...scopeFields(),
  ], {
    ok: 'Add', width: 520,
    extra: PS.el('div', { class: 'form-extra' }, [PS.el('button', { class: 'btn small', text: 'Remove headers/footers added in this session', onclick: () => removeTagged('header-footer') })]),
    validate: x => slots.some(([k]) => x[k].trim()) ? null : 'Fill in at least one position',
  });
  if (!v) return;
  const pages = targetPages(v), total = D.pages.length, m = v.margin / 25.4 * 72;
  docs.change('Add header/footer', () => {
    pages.forEach((pg, k) => {
      const s = docs.size(pg), num = (v.start == null ? 1 : v.start) + docs.indexOf(pg.id);
      const bates = (v.prefix || '') + String((v.bstart == null ? 1 : v.bstart) + k).padStart(v.digits || 6, '0');
      const fill = (t) => t.replace(/\{page\}/gi, num).replace(/\{pages\}/gi, total + (v.start == null ? 0 : v.start - 1)).replace(/\{date\}/gi, new Date().toLocaleDateString()).replace(/\{file\}/gi, PS.baseName(D.name)).replace(/\{bates\}/gi, bates);
      for (const [key] of slots) {
        const raw = v[key].trim(); if (!raw) continue;
        const o = { id: PS.uid('o'), type: 'text', text: fill(raw), font: 'Helvetica', size: v.size, color: v.color, w: null, pad: 0, tag: 'header-footer', align: 'left' };
        const L = PS.text.layout(o);
        o.x = key[1] === 'l' ? m : key[1] === 'c' ? (s.w - L.w) / 2 : s.w - m - L.w;
        o.y = key[0] === 'h' ? m : s.h - m - L.h;
        pg.objs.push(o);
      }
    });
  });
  PS.toast('Added to ' + pages.length + ' page(s)');
};

/* ---------- bookmarks panel ---------- */
const BM = F.bookmarks = {};
BM.indexOf = (it) => it.pageId ? docs.indexOf(it.pageId) : (it.src == null ? -1 : docs.findPage(it.src, it.idx));
BM.render = async function (host) {
  host.replaceChildren(PS.el('div', { class: 'side-empty', text: 'Loading…' }));
  const items = await docs.getOutline();
  const bar = PS.el('div', { class: 'side-bar' }, [
    PS.el('button', { class: 'btn small', onclick: () => BM.add() }, [PS.icon('plus', 14), 'Bookmark this page']),
  ]);
  host.replaceChildren(bar);
  if (!items.length) { host.appendChild(PS.el('div', { class: 'side-empty', text: 'No bookmarks. Add one for the page in view.' })); return; }
  const tree = PS.el('div', { class: 'bm-tree' });
  const walk = (list, depth, parent) => {
    list.forEach((it, i) => {
      const idx = BM.indexOf(it);
      const row = PS.el('div', { class: 'bm-row' + (idx < 0 && !it.url ? ' dead' : ''), style: { paddingLeft: (8 + depth * 14) + 'px' }, title: idx >= 0 ? 'Page ' + (idx + 1) : it.url || 'The page for this bookmark was removed' }, [
        PS.el('span', { class: 'bm-title', text: it.title || 'Untitled', style: { fontWeight: it.bold ? '600' : '', fontStyle: it.italic ? 'italic' : '' } }),
        PS.el('span', { class: 'bm-page', text: idx >= 0 ? String(idx + 1) : '' }),
      ]);
      row.addEventListener('click', () => { if (idx >= 0) { PS.ui.setMode(PS.ui.mode === 'pages' ? 'view' : PS.ui.mode); V.goto(idx); } else if (it.url) window.open(it.url, '_blank', 'noopener'); });
      row.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        PS.menu({ x: e.clientX, y: e.clientY }, [
          { label: 'Rename…', icon: 'edittext', run: async () => { const t = await PS.prompt('Rename bookmark', 'Title', it.title); if (t != null) BM.edit(() => { it.title = t; }); } },
          { label: 'Point to the page in view', icon: 'bookmark', run: () => BM.edit(() => { const p = V.currentPage(); it.pageId = p.id; it.src = p.src; it.idx = p.idx; it.top = null; it.url = null; }) },
          { label: 'Add a bookmark inside', icon: 'plus', run: () => BM.add(it) },
          { label: 'Move up', icon: 'up', disabled: i === 0, run: () => BM.edit(() => { list.splice(i - 1, 0, list.splice(i, 1)[0]); }) },
          { label: 'Move down', icon: 'down', disabled: i === list.length - 1, run: () => BM.edit(() => { list.splice(i + 1, 0, list.splice(i, 1)[0]); }) },
          { label: 'Bold', icon: 'bold', checked: it.bold, run: () => BM.edit(() => { it.bold = !it.bold; }) },
          '-',
          { label: 'Delete', icon: 'trash', danger: true, run: () => BM.edit(() => { list.splice(i, 1); }) },
        ]);
      });
      tree.appendChild(row);
      if (it.kids && it.kids.length) walk(it.kids, depth + 1, it);
    });
    void parent;
  };
  walk(items, 0, null);
  host.appendChild(tree);
};
/* outline edits work on the live tree; take the undo snapshot first, then mutate */
BM.edit = function (fn) {
  docs.pushUndo('Edit bookmarks');
  fn();
  D.outlineDirty = true;
  docs.touch('meta');
  PS.emit('outline:changed');
};
BM.add = async function (parent) {
  const pg = V.currentPage(); if (!pg) return;
  await docs.getOutline();
  const sel = String(window.getSelection()).trim().replace(/\s+/g, ' ').slice(0, 80);
  const t = await PS.prompt('New bookmark', 'Title', sel || 'Page ' + (V.cur + 1));
  if (t == null) return;
  BM.edit(() => {
    const node = { id: PS.uid('b'), title: t, bold: false, italic: false, pageId: pg.id, src: pg.src, idx: pg.idx, top: null, url: null, kids: [] };
    (parent ? parent.kids : D.outline).push(node);
  });
};

/* ---------- comments panel ---------- */
const ICON = { markup: 'highlight', note: 'note', ink: 'pen', rect: 'rect', ellipse: 'ellipse', line: 'line', arrow: 'arrow', stamp: 'stamp', text: 'text', image: 'image', redact: 'redact', link: 'link', field: 'fieldtext', whiteout: 'whiteout', mark: 'tick' };
const LABEL = { markup: 'Text markup', note: 'Note', ink: 'Drawing', rect: 'Rectangle', ellipse: 'Ellipse', line: 'Line', arrow: 'Arrow', stamp: 'Stamp', text: 'Text', image: 'Image', redact: 'Redaction mark', link: 'Link', field: 'Form field', whiteout: 'Whiteout', mark: 'Mark' };
const existingCache = new Map();
async function existingAnnots(pg) {
  if (!pg.src) return [];
  const key = pg.src + ':' + pg.idx;
  if (!existingCache.has(key)) {
    existingCache.set(key, (async () => {
      try {
        const page = await docs.pdfPage(pg);
        const list = await page.getAnnotations({ intent: 'display' });
        return list.filter(a => a.subtype && !['Link', 'Widget', 'Popup'].includes(a.subtype)).map(a => ({
          id: a.id, subtype: a.subtype, text: (a.contentsObj && a.contentsObj.str) || a.contents || '', author: (a.titleObj && a.titleObj.str) || '', rect: a.rect,
        }));
      } catch (_) { return []; }
    })());
  }
  return existingCache.get(key);
}
F.comments = {};
F.comments.collect = async function () {
  const out = [];
  for (let i = 0; i < D.pages.length; i++) {
    const pg = D.pages[i];
    for (const o of pg.objs) {
      if (o.tag) continue;
      const text = o.type === 'note' ? o.text : o.type === 'markup' ? (o.note || o.text || '') : o.type === 'text' ? o.text : o.type === 'stamp' ? o.text : o.type === 'link' ? (o.url || 'Page ' + ((o.page || 0) + 1)) : o.type === 'field' ? o.name : (o.label || '');
      out.push({ page: i, pg, isNew: true, o, type: o.type, kind: o.kind, text: text || '', label: o.type === 'markup' ? { highlight: 'Highlight', underline: 'Underline', strike: 'Strikethrough', squiggly: 'Squiggly' }[o.kind] : LABEL[o.type] });
    }
    for (const a of await existingAnnots(pg)) out.push({ page: i, pg, isNew: false, a, type: a.subtype, text: a.text, author: a.author, label: a.subtype });
  }
  return out;
};
F.comments.render = async function (host) {
  host.replaceChildren(PS.el('div', { class: 'side-empty', text: 'Reading comments…' }));
  const token = F.comments.token = (F.comments.token || 0) + 1;
  const all = await F.comments.collect();
  if (token !== F.comments.token) return;
  host.replaceChildren();
  host.appendChild(PS.el('div', { class: 'side-bar' }, [
    PS.el('span', { class: 'side-count', text: all.length + ' item' + (all.length === 1 ? '' : 's') }),
    PS.el('button', { class: 'btn small', disabled: !all.length, onclick: () => F.comments.exportList(all) }, [PS.icon('download', 14), 'Export list']),
  ]));
  if (!all.length) { host.appendChild(PS.el('div', { class: 'side-empty', text: 'No comments or additions yet. Use the Comment tools to add some.' })); return; }
  let lastPage = -1;
  for (const c of all) {
    if (c.page !== lastPage) { host.appendChild(PS.el('div', { class: 'cm-page', text: 'Page ' + (c.page + 1) })); lastPage = c.page; }
    const row = PS.el('div', { class: 'cm-row' + (c.isNew ? ' new' : '') }, [
      PS.icon(ICON[c.type] || 'comment', 15),
      PS.el('div', { class: 'cm-body' }, [
        PS.el('div', { class: 'cm-type', text: c.label + (c.isNew ? '' : ' · saved in file') + (c.author ? ' · ' + c.author : '') }),
        c.text ? PS.el('div', { class: 'cm-text', text: c.text.slice(0, 220) }) : null,
      ]),
      PS.el('button', { class: 'ib', title: 'Delete', onclick: async (e) => {
        e.stopPropagation();
        try {
          if (c.isNew) docs.change('Delete', () => { c.pg.objs = c.pg.objs.filter(x => x.id !== c.o.id); }, 'page', c.pg.id);
          else await F.removeExisting(c.pg, [c.a.id]);
        } catch (err) { PS.fail(err); }
      } }, [PS.icon('trash', 14)]),
    ]);
    row.addEventListener('click', () => {
      if (PS.ui.mode === 'pages') PS.ui.setMode('view');
      const y = c.isNew ? O.bbox(c.o).y : PS.geom.rectToView(docs.matrix(c.pg), c.a.rect).y;
      V.goto(c.page, y);
      if (c.isNew) { Tl.set('select'); O.select(c.pg.id, [c.o.id]); }
    });
    host.appendChild(row);
  }
};
F.comments.exportList = function (all) {
  const lines = ['Comments for ' + D.name, ''];
  for (const c of all) lines.push('Page ' + (c.page + 1) + ' · ' + c.label + (c.author ? ' · ' + c.author : '') + (c.text ? '\r\n    ' + c.text.replace(/\s+/g, ' ') : ''));
  PS.saveFile(new TextEncoder().encode(lines.join('\r\n')), PS.baseName(D.name) + '-comments.txt', { mime: 'text/plain', desc: 'Text file', saveAs: true });
};
/* Removes annotations that are already saved in the file (rewrites that source PDF). */
F.removeExisting = async function (pg, annIds) {
  const src = D.sources.get(pg.src);
  await PS.busy('Removing…', async () => {
    const L = await PS.lib.pdflib();
    const doc = await PS.save.load(src.bytes);
    const page = doc.getPages()[pg.idx], annots = page.node.Annots();
    const want = new Set(annIds.map(id => { const m = /^(\d+)R(\d+)?$/.exec(id); return m ? L.PDFRef.of(+m[1], +(m[2] || 0)) : null; }).filter(Boolean));
    let removed = 0;
    if (annots) {
      // also drop their popup windows
      for (const r of Array.from(want)) { const d = doc.context.lookup(r); const pop = d instanceof L.PDFDict ? d.get(L.PDFName.of('Popup')) : null; if (pop instanceof L.PDFRef) want.add(pop); }
      for (let i = annots.size() - 1; i >= 0; i--) if (want.has(annots.get(i))) { annots.remove(i); removed++; }
    }
    if (!removed) throw new Error('That item could not be found in the file');
    for (const r of want) doc.context.delete(r);
    const bytes = await doc.save({ useObjectStreams: true, updateFieldAppearances: false });
    const ns = await docs.loadSource(bytes, src.name, { noPrompt: true });
    docs.change('Delete comment', () => {
      for (const p of D.pages) if (p.src === src.id) p.src = ns.id;
      if (D.primary === src.id) D.primary = ns.id;
      const fix = (list) => { for (const it of list || []) { if (it.src === src.id) it.src = ns.id; fix(it.kids); } };
      fix(D.outline);
    });
  });
};
PS.on('doc:changed', () => existingCache.clear());
PS.on('doc:opened', () => existingCache.clear());

/* ---------- attachments ---------- */
F.attachments = {};
F.attachments.render = async function (host) {
  host.replaceChildren();
  host.appendChild(PS.el('div', { class: 'side-bar' }, [PS.el('button', { class: 'btn small', onclick: async () => {
    const f = await PS.pickFiles({ multiple: true }); if (!f.length) return;
    D.attach = (D.attach || []).concat(f.map(x => ({ name: x.name, bytes: x.bytes, mime: x.type || 'application/octet-stream' })));
    docs.touch('meta'); F.attachments.render(host);
  } }, [PS.icon('plus', 14), 'Attach a file'])]));
  const src = D.primary && D.sources.get(D.primary);
  let existing = null;
  try { existing = src ? await src.pdf.getAttachments() : null; } catch (_) {}
  const rows = [];
  if (existing) {
    const entries = existing instanceof Map ? Array.from(existing.entries()) : Object.entries(existing);
    for (const [id, a] of entries) rows.push({ name: a.filename || id, get: async () => a.content || await src.pdf.getAttachmentContent(id), saved: true });
  }
  for (const a of D.attach || []) rows.push({ name: a.name, get: async () => a.bytes, saved: false, rec: a });
  if (!rows.length) { host.appendChild(PS.el('div', { class: 'side-empty', text: 'No files are attached to this PDF.' })); return; }
  for (const r of rows) {
    host.appendChild(PS.el('div', { class: 'cm-row' }, [
      PS.icon('attach', 15),
      PS.el('div', { class: 'cm-body' }, [PS.el('div', { class: 'cm-text', text: r.name }), PS.el('div', { class: 'cm-type', text: r.saved ? 'Saved in file' : 'Will be added on save' })]),
      PS.el('button', { class: 'ib', title: 'Save a copy', onclick: async () => { try { const b = await r.get(); if (b) await PS.saveFile(b, r.name, { mime: 'application/octet-stream', saveAs: true, desc: 'File' }); } catch (e) { PS.fail(e); } } }, [PS.icon('download', 14)]),
      r.saved ? null : PS.el('button', { class: 'ib', title: 'Remove', onclick: () => { D.attach = D.attach.filter(x => x !== r.rec); F.attachments.render(host); } }, [PS.icon('trash', 14)]),
    ]));
  }
};

/* ---------- document properties ---------- */
F.properties = async function () {
  const m = await docs.getMeta();
  const cur = V.currentPage(), s = cur ? docs.size(cur) : null;
  const fmtDate = (d) => { const x = /D:(\d{4})(\d\d)(\d\d)(\d\d)?(\d\d)?/.exec(d || ''); return x ? x[1] + '-' + x[2] + '-' + x[3] + (x[4] ? ' ' + x[4] + ':' + (x[5] || '00') : '') : (d || '—'); };
  const info = PS.el('div', { class: 'p-info wide' });
  const line = (a, b) => info.appendChild(PS.el('div', null, [PS.el('span', { text: a }), PS.el('b', { text: b })]));
  line('File', D.name);
  if (D.primary) line('Size on open', PS.fmtBytes(docs.primaryBytes()));
  line('Pages', String(D.pages.length));
  if (s) line('Current page size', (s.w / 72 * 25.4).toFixed(1) + ' × ' + (s.h / 72 * 25.4).toFixed(1) + ' mm (' + (s.w / 72).toFixed(2) + ' × ' + (s.h / 72).toFixed(2) + ' in)');
  if (m.PDFFormatVersion) line('PDF version', m.PDFFormatVersion);
  line('Producer', m.Producer || '—'); line('Created', fmtDate(m.CreationDate)); line('Modified', fmtDate(m.ModDate));
  line('Security', D.security ? 'Password protected on save' : D.restricted ? 'Had permission restrictions when opened' : 'None');
  const v = await PS.formDialog('Document properties', [
    { key: 'Title', label: 'Title', value: m.Title }, { key: 'Author', label: 'Author', value: m.Author },
    { key: 'Subject', label: 'Subject', value: m.Subject }, { key: 'Keywords', label: 'Keywords', value: m.Keywords },
    { key: 'Creator', label: 'Created with', value: m.Creator },
  ], { ok: 'Save properties', width: 540, extra: info });
  if (!v) return;
  if (['Title', 'Author', 'Subject', 'Keywords', 'Creator'].every(k => v[k] === m[k])) return;
  docs.change('Edit properties', () => { D.meta = Object.assign({}, m, v); D.metaDirty = true; }, 'meta');
  PS.toast('Properties will be written when you save');
};

/* ---------- system fonts ---------- */
F.pickSystemFont = async function () {
  let list = [];
  if (PS.native) list = (await (await PS.host.call('fonts')).json()).fonts.map(f => ({ label: f.name, get: async () => new Uint8Array(await (await PS.host.call('font', { file: f.file })).arrayBuffer()) }));
  else if (window.queryLocalFonts) {
    const fonts = await window.queryLocalFonts();
    list = fonts.map(f => ({ label: f.fullName, get: async () => PS.blobToBytes(await f.blob()) }));
  }
  if (!list.length) { PS.toast('No system fonts are available here. Use "Load a font file" instead.', 'warn'); return null; }
  list.sort((a, b) => a.label.localeCompare(b.label));
  const v = await PS.formDialog('Use a system font', [
    { key: 'i', label: 'Font', type: 'select', options: list.map((f, i) => [String(i), f.label]) },
  ], { ok: 'Use font', intro: 'The font is embedded in the PDF when you save, so the text looks the same everywhere. Check that the font\'s licence allows embedding.' });
  if (!v) return null;
  const f = list[+v.i];
  return PS.fonts.add(await f.get(), f.label);
};

/* ---------- read aloud ---------- */
F.speaking = false;
F.readAloud = async function () {
  if (!('speechSynthesis' in window)) { PS.toast('This browser cannot read text aloud', 'warn'); return; }
  if (F.speaking) { speechSynthesis.cancel(); F.speaking = false; PS.emit('speak:changed'); return; }
  const pg = V.currentPage(); if (!pg) return;
  const sel = String(window.getSelection()).trim();
  const text = sel || (await PS.search.pageText(pg)).text.replace(/\s+/g, ' ').trim();
  if (!text) { PS.toast('There is no readable text on this page. Scanned pages need "Recognize text (OCR)" first.', 'warn'); return; }
  const u = new SpeechSynthesisUtterance(text.slice(0, 30000));
  u.onend = u.onerror = () => { F.speaking = false; PS.emit('speak:changed'); };
  F.speaking = true; PS.emit('speak:changed');
  speechSynthesis.speak(u);
};

/* ---------- print ---------- */
F.print = async function () {
  const n = D.pages.length;
  const v = await PS.formDialog('Print', [
    { key: 'range', label: 'Pages', value: '1-' + n, hint: 'For example 1-3, 7' },
    { key: 'dpi', label: 'Quality', type: 'select', options: [['150', 'Normal (150 dpi)'], ['220', 'High (220 dpi)'], ['96', 'Draft (96 dpi)']] },
  ], { ok: 'Print', intro: 'Pages are sent to the printer as images, including everything you added.' });
  if (!v) return;
  const idx = PS.parseRanges(v.range, n);
  if (!idx.length) return;
  const box = PS.el('div', { id: 'printbox' });
  await PS.busy('Preparing pages…', async () => {
    await PS.convert.withBuilt({}, async (pdf) => {
      for (let k = 0; k < idx.length; k++) {
        await PS.tick(k / idx.length, 'Preparing page ' + (k + 1) + ' of ' + idx.length + '…');
        const page = await pdf.getPage(idx[k] + 1);
        const vp = page.getViewport({ scale: +v.dpi / 72 });
        const c = document.createElement('canvas'); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
        await page.render({ canvas: c, viewport: vp, intent: 'print', background: '#ffffff' }).promise;
        const img = PS.el('img', { src: c.toDataURL('image/jpeg', 0.92) });
        img.className = vp.width > vp.height ? 'land' : 'port';
        box.appendChild(PS.el('div', { class: 'print-page' }, [img]));
        c.width = c.height = 0;
      }
    });
  });
  document.body.appendChild(box);
  await Promise.all(PS.$$('img', box).map(i => i.decode ? i.decode().catch(() => {}) : null));
  const done = () => { box.remove(); window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  window.print();
  setTimeout(() => { if (document.body.contains(box) && !window.matchMedia('print').matches) done(); }, 60000);
};
})();
