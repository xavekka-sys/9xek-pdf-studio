/* 9XEK PDF Studio - viewer: page rendering, zoom, text layer, forms, links, search, thumbnails */
(function () {
'use strict';
const PS = window.PS, D = PS.doc, docs = PS.docs;

const V = PS.view = { scale: 1, zoomMode: 'fitw', recs: new Map(), cur: 0, el: null, inner: null };
const MAX_CANVAS_PX = 18e6;
let io = null, pumping = false, pdfjs = null;

V.init = function () {
  V.el = PS.$('#viewer');
  V.inner = PS.el('div', { class: 'pages' });
  V.el.appendChild(V.inner);
  io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      const rec = V.recs.get(e.target.dataset.id);
      if (!rec) continue;
      rec.visible = e.isIntersecting;
    }
    pump();
  }, { root: V.el, rootMargin: '80% 0px 80% 0px' });
  V.el.addEventListener('scroll', onScroll, { passive: true });
  V.el.addEventListener('wheel', (e) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    const f = Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0022));
    V.setScale(V.scale * f, { x: e.clientX, y: e.clientY });
  }, { passive: false });
  new ResizeObserver(PS.debounce(() => { if (D.open && V.zoomMode !== 'custom') V.setZoomMode(V.zoomMode); }, 80)).observe(V.el);
  PS.on('doc:opened', () => { V.rebuild(); V.setZoomMode(V.zoomMode === 'custom' ? 'fitw' : V.zoomMode); V.el.scrollTop = 0; V.cur = 0; PS.emit('view:page'); });
  PS.on('doc:closed', () => { V.rebuild(); });
  PS.on('doc:changed', (c) => {
    if (c.kind === 'page') { const r = V.recs.get(c.id); if (r) PS.objects.paint(r); }
    else if (c.kind === 'all') V.rebuild();
  });
};

/* signature that tells whether a page's rendered canvas is still valid */
const sigOf = (pg) => [pg.src, pg.idx, pg.rot, pg.crop ? pg.crop.join(',') : '', pg.box.join(',')].join('|');

V.rebuild = function () {
  const keep = new Map();
  for (const pg of D.pages) {
    let rec = V.recs.get(pg.id);
    if (rec && rec.sig !== sigOf(pg)) { dispose(rec); rec = null; }
    if (!rec) rec = makeRec(pg);
    rec.pg = pg;
    keep.set(pg.id, rec);
  }
  for (const [id, rec] of V.recs) if (!keep.has(id)) dispose(rec);
  V.recs = keep;
  // put DOM in order
  let i = 0;
  for (const pg of D.pages) {
    const rec = keep.get(pg.id);
    if (V.inner.children[i] !== rec.el) V.inner.insertBefore(rec.el, V.inner.children[i] || null);
    rec.el.dataset.n = i + 1;
    i++;
    PS.objects.paint(rec);
    if (rec.annBuilt) syncForm(rec);
  }
  while (V.inner.children.length > i) V.inner.lastChild.remove();
  V.cur = PS.clamp(V.cur, 0, Math.max(0, D.pages.length - 1));
  PS.$('#stage').classList.toggle('has-doc', D.open);
  onScroll();
  pump();
  PS.emit('view:rebuilt');
};

function makeRec(pg) {
  const size = docs.size(pg);
  const el = PS.el('div', { class: 'page', dataset: { id: pg.id } });
  el.style.width = 'calc(var(--total-scale-factor) * ' + size.w + 'px)';
  el.style.height = 'calc(var(--total-scale-factor) * ' + size.h + 'px)';
  const canvasBox = PS.el('div', { class: 'pg-canvasbox' });
  const tlWrap = PS.el('div', { class: 'tl-wrap' });
  const textEl = PS.el('div', { class: 'textLayer' });
  tlWrap.appendChild(textEl);
  const searchEl = PS.el('div', { class: 'searchLayer' });
  const annEl = PS.el('div', { class: 'annLayer' });
  const svg = PS.svgEl('svg', { class: 'objLayer', viewBox: '0 0 ' + size.w + ' ' + size.h, preserveAspectRatio: 'none' });
  el.append(canvasBox, tlWrap, searchEl, annEl, svg);
  const rec = { pg, el, canvasBox, tlWrap, textEl, searchEl, annEl, svg, size, sig: sigOf(pg), visible: false, drawnScale: 0, token: 0, task: null, textDone: false, annBuilt: false, textDivs: [], anns: [] };
  io.observe(el);
  return rec;
}
function dispose(rec) {
  rec.token++;
  try { if (rec.task) rec.task.cancel(); } catch (_) {}
  io.unobserve(rec.el);
  rec.el.remove();
}

/* ---------- render queue ---------- */
async function pump() {
  if (pumping) return;
  pumping = true;
  try {
    for (;;) {
      let best = null, bestD = Infinity;
      for (const rec of V.recs.values()) {
        if (!rec.visible || (rec.drawnScale === V.scale && !rec.stale)) continue;
        const d = Math.abs(docs.indexOf(rec.pg.id) - V.cur);
        if (d < bestD) { bestD = d; best = rec; }
      }
      if (!best) break;
      try { await renderPage(best); } catch (e) { if (!/cancel/i.test(String(e && e.name) + (e && e.message))) console.warn('render', e); best.drawnScale = V.scale; best.stale = false; }
    }
    // free canvases that are far away
    let live = 0;
    for (const rec of V.recs.values()) if (rec.canvas) live++;
    if (live > 14) {
      for (const rec of V.recs.values()) {
        if (rec.canvas && !rec.visible && Math.abs(docs.indexOf(rec.pg.id) - V.cur) > 6) {
          rec.canvas.width = rec.canvas.height = 0; rec.canvas.remove(); rec.canvas = null; rec.drawnScale = 0;
        }
      }
    }
  } finally { pumping = false; }
}
V.pump = pump;

async function renderPage(rec) {
  pdfjs = pdfjs || await PS.lib.pdfjs();
  const pg = rec.pg, token = ++rec.token, scale = V.scale, size = rec.size, rot = docs.rot(pg);
  if (rec.task) { try { rec.task.cancel(); } catch (_) {} rec.task = null; }
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  let out = scale * dpr;
  if (size.w * out * size.h * out > MAX_CANVAS_PX) out = Math.sqrt(MAX_CANVAS_PX / (size.w * size.h));
  const canvas = document.createElement('canvas');
  canvas.className = 'pg-canvas';
  canvas.width = Math.max(1, Math.round(size.w * out));
  canvas.height = Math.max(1, Math.round(size.h * out));
  let page = null, off = { x: 0, y: 0 };
  if (pg.src) {
    page = await docs.pdfPage(pg);
    if (pg.crop) { const r = PS.geom.rectToView(PS.geom.viewMatrix(pg.box, rot), pg.crop); off = { x: r.x, y: r.y }; }
    const vp = page.getViewport({ scale: out, rotation: rot, offsetX: -off.x * out, offsetY: -off.y * out });
    rec.task = page.render({ canvas, viewport: vp, annotationMode: pdfjs.AnnotationMode.ENABLE_FORMS, background: '#ffffff' });
    await rec.task.promise;
    rec.task = null;
  } else {
    const g = canvas.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, canvas.width, canvas.height);
  }
  if (token !== rec.token) return;
  if (rec.canvas) rec.canvas.remove();
  rec.canvas = canvas;
  rec.canvasBox.appendChild(canvas);
  rec.drawnScale = scale; rec.stale = false;
  rec.el.classList.add('ready');

  if (page && !rec.textDone) {
    rec.textDone = true;
    const full = PS.geom.viewMatrix(pg.box, rot);
    void full;
    rec.tlWrap.style.left = 'calc(var(--total-scale-factor) * ' + (-off.x) + 'px)';
    rec.tlWrap.style.top = 'calc(var(--total-scale-factor) * ' + (-off.y) + 'px)';
    try {
      const tc = await docs.text(pg);
      if (token !== rec.token) return;
      rec.textEl.replaceChildren();
      const tl = new pdfjs.TextLayer({ textContentSource: tc, container: rec.textEl, viewport: page.getViewport({ scale: 1, rotation: rot }) });
      await tl.render();
      rec.textDivs = tl.textDivs;
      rec.textItems = tc.items;
      rec.textStyles = tc.styles;
    } catch (e) { console.warn('text layer', e); }
    PS.search.paint(rec);
  }
  if (page && !rec.annBuilt) {
    rec.annBuilt = true;
    try { rec.anns = await page.getAnnotations({ intent: 'display' }); } catch (_) { rec.anns = []; }
    if (token !== rec.token) return;
    buildAnnLayer(rec);
  }
  PS.emit('page:rendered', rec);
}

/* ---------- links and form fields that already exist in the PDF ---------- */
function pct(v, total) { return (v / total * 100) + '%'; }
function place(el, r, size) {
  el.style.left = pct(r.x, size.w); el.style.top = pct(r.y, size.h);
  el.style.width = pct(r.w, size.w); el.style.height = pct(r.h, size.h);
}
function buildAnnLayer(rec) {
  const pg = rec.pg, m = docs.matrix(pg), size = rec.size;
  rec.annEl.replaceChildren();
  for (const a of rec.anns) {
    if (!a.rect || a.hidden) continue;
    if (pg.delAnn.includes(a.id)) continue;
    const r = PS.geom.rectToView(m, a.rect);
    if (a.subtype === 'Link') {
      const link = PS.el('a', { class: 'pdf-link', title: a.url || 'Go to linked page' });
      if (a.url) { link.href = a.url; link.target = '_blank'; link.rel = 'noopener noreferrer'; }
      else link.addEventListener('click', (e) => { e.preventDefault(); V.followDest(pg.src, a.dest); });
      place(link, r, size);
      rec.annEl.appendChild(link);
    } else if (a.subtype === 'Widget') {
      const w = buildWidget(a, r);
      if (w) { place(w, r, size); rec.annEl.appendChild(w); }
    }
  }
}
function fieldValue(a) { return Object.prototype.hasOwnProperty.call(D.form, a.fieldName) ? D.form[a.fieldName] : a.fieldValue; }
function setField(name, value) {
  D.form[name] = value; D.dirty = true;
  PS.emit('form:changed', name); PS.emit('undo:changed');
}
function buildWidget(a, r) {
  const name = a.fieldName || '';
  let el = null;
  const fs = (a.defaultAppearanceData && a.defaultAppearanceData.fontSize) || 0;
  const fontPx = fs > 0 ? fs : Math.max(6, Math.min(12, r.h * 0.62));
  const fontCss = 'calc(var(--total-scale-factor) * ' + fontPx + 'px)';
  if (a.fieldType === 'Tx') {
    el = PS.el(a.multiLine ? 'textarea' : 'input', { class: 'fld fld-text' });
    if (!a.multiLine) el.type = a.password ? 'password' : 'text';
    const v = fieldValue(a);
    el.value = v == null ? '' : String(v);
    if (a.maxLen) el.maxLength = a.maxLen;
    if (a.textAlignment === 1) el.style.textAlign = 'center'; else if (a.textAlignment === 2) el.style.textAlign = 'right';
    el.addEventListener('input', () => setField(name, el.value));
  } else if (a.fieldType === 'Btn' && a.checkBox) {
    el = PS.el('input', { type: 'checkbox', class: 'fld fld-check' });
    const v = fieldValue(a);
    el.checked = v != null && v !== 'Off' && v === a.exportValue;
    el.addEventListener('change', () => setField(name, el.checked ? a.exportValue : 'Off'));
  } else if (a.fieldType === 'Btn' && a.radioButton) {
    el = PS.el('input', { type: 'radio', class: 'fld fld-check', name: 'f_' + name });
    el.checked = fieldValue(a) === a.buttonValue;
    el.addEventListener('change', () => { if (el.checked) setField(name, a.buttonValue); });
  } else if (a.fieldType === 'Ch') {
    el = PS.el('select', { class: 'fld fld-text' });
    if (a.multiSelect) el.multiple = true;
    const cur = [].concat(fieldValue(a) == null ? [] : fieldValue(a)).map(String);
    if (!a.multiSelect && a.combo) el.appendChild(PS.el('option', { value: '', text: '' }));
    for (const o of a.options || []) {
      const op = PS.el('option', { value: o.exportValue, text: o.displayValue });
      if (cur.includes(String(o.exportValue)) || cur.includes(String(o.displayValue))) op.selected = true;
      el.appendChild(op);
    }
    el.addEventListener('change', () => setField(name, a.multiSelect ? Array.from(el.selectedOptions).map(o => o.value) : el.value));
  } else if (a.fieldType === 'Sig') {
    el = PS.el('div', { class: 'fld fld-sig', title: 'Signature field: ' + name });
    if (PS.sign) PS.sign.markWidget(el, name);      // a field that already holds a signature looks and behaves differently
  } else return null;
  el.dataset.field = name;
  el.dataset.annId = a.id;
  if (a.buttonValue != null) el.dataset.bv = a.buttonValue;
  if (a.exportValue != null) el.dataset.ev = a.exportValue;
  el.title = el.title || (a.alternativeText || name);
  if (a.readOnly) { el.disabled = true; el.classList.add('ro'); }
  if (a.required) el.classList.add('req');
  el.style.fontSize = fontCss;
  return el;
}
/* refresh widget elements from D.form (after undo, or when the same field is shown twice) */
function syncForm(rec) {
  for (const el of PS.$$('.fld', rec.annEl)) {
    const name = el.dataset.field;
    if (!Object.prototype.hasOwnProperty.call(D.form, name)) continue;
    const v = D.form[name];
    if (el.type === 'checkbox') el.checked = v !== 'Off' && v === el.dataset.ev;
    else if (el.type === 'radio') el.checked = v === el.dataset.bv;
    else if (el.tagName === 'SELECT' && el.multiple) { const set = [].concat(v).map(String); for (const o of el.options) o.selected = set.includes(o.value); }
    else if (document.activeElement !== el && el.value !== String(v == null ? '' : v)) el.value = v == null ? '' : v;
  }
}
PS.on('form:changed', () => { for (const rec of V.recs.values()) if (rec.annBuilt) syncForm(rec); });

V.followDest = async function (srcId, dest) {
  try {
    const src = D.sources.get(srcId);
    if (typeof dest === 'string') dest = await src.pdf.getDestination(dest);
    if (!Array.isArray(dest) || dest[0] == null) return;
    const idx = typeof dest[0] === 'number' ? dest[0] : await src.pdf.getPageIndex(dest[0]);
    const i = docs.findPage(srcId, idx);
    if (i >= 0) V.goto(i); else PS.toast('That page is no longer in the document', 'warn');
  } catch (e) { console.warn(e); }
};

/* redraw a page from scratch (after its annotations / crop / rotation changed) */
V.invalidate = function (pageId) {
  const rec = V.recs.get(pageId);
  if (!rec) return;
  rec.stale = true; rec.annBuilt = false; rec.textDone = false;
  pump();
};

/* ---------- zoom ---------- */
function applyScaleVar() {
  V.el.style.setProperty('--scale-factor', V.scale);
  V.el.style.setProperty('--total-scale-factor', V.scale);
}
const rerender = PS.debounce(() => pump(), 140);
V.setScale = function (s, anchor, mode) {
  s = PS.clamp(s, 0.1, 8);
  V.zoomMode = mode || 'custom';
  if (Math.abs(s - V.scale) < 1e-4) { PS.emit('view:zoom'); return; }
  const vr = V.el.getBoundingClientRect();
  const ax = anchor ? anchor.x - vr.left : vr.width / 2, ay = anchor ? anchor.y - vr.top : vr.height / 2;
  // keep the point under the anchor fixed
  const ir = V.inner.getBoundingClientRect();
  const fx = (ax + vr.left - ir.left) / Math.max(1, ir.width), fy = (ay + vr.top - ir.top) / Math.max(1, ir.height);
  V.scale = s;
  applyScaleVar();
  const nr = V.inner.getBoundingClientRect();
  V.el.scrollLeft += (nr.left + fx * nr.width) - (vr.left + ax);
  V.el.scrollTop += (nr.top + fy * nr.height) - (vr.top + ay);
  rerender();
  PS.emit('view:zoom');
};
V.setZoomMode = function (mode) {
  if (!D.pages.length) { V.zoomMode = mode; applyScaleVar(); return; }
  const pg = D.pages[PS.clamp(V.cur, 0, D.pages.length - 1)];
  const size = docs.size(pg);
  const availW = V.el.clientWidth - 48, availH = V.el.clientHeight - 32;
  if (availW <= 50) { V.zoomMode = mode; return; }
  let s = V.scale;
  // fit width uses the widest page, so no page needs sideways scrolling
  if (mode === 'fitw') s = availW / Math.max(...D.pages.map(p => docs.size(p).w));
  else if (mode === 'fitp') s = Math.min(availW / size.w, availH / size.h);
  else if (mode === 'actual') s = 96 / 72;
  const idx = V.cur;
  V.setScale(s, null, mode === 'actual' ? 'custom' : mode);
  V.zoomMode = mode === 'actual' ? 'custom' : mode;
  if (mode === 'fitp') V.goto(idx);
};
V.zoomBy = (f) => V.setScale(V.scale * f);

/* ---------- navigation ---------- */
function onScroll() {
  if (!D.pages.length) return;
  const vr = V.el.getBoundingClientRect();
  const mid = vr.top + Math.min(vr.height / 2, 260);
  let best = V.cur, bestD = Infinity, i = 0;
  for (const pg of D.pages) {
    const rec = V.recs.get(pg.id);
    if (rec) {
      const r = rec.el.getBoundingClientRect();
      const d = mid < r.top ? r.top - mid : mid > r.bottom ? mid - r.bottom : 0;
      if (d < bestD) { bestD = d; best = i; if (d === 0) break; }
    }
    i++;
  }
  if (best !== V.cur) { V.cur = best; PS.emit('view:page'); }
}
V.goto = function (index, viewY) {
  index = PS.clamp(index, 0, D.pages.length - 1);
  const rec = V.recs.get(D.pages[index].id);
  if (!rec) return;
  const top = rec.el.offsetTop - 12 + (viewY ? viewY * V.scale - 40 : 0);
  V.el.scrollTop = Math.max(0, top);
  V.cur = index;
  PS.emit('view:page');
  pump();
};
V.currentPage = () => D.pages[V.cur] || null;
V.currentRec = () => { const p = V.currentPage(); return p ? V.recs.get(p.id) : null; };
/* page record under a screen point, plus the point in that page's view space (points) */
V.hit = function (clientX, clientY) {
  for (const rec of V.recs.values()) {
    const r = rec.el.getBoundingClientRect();
    if (clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) {
      return { rec, x: (clientX - r.left) / r.width * rec.size.w, y: (clientY - r.top) / r.height * rec.size.h };
    }
  }
  return null;
};
V.toView = function (rec, clientX, clientY) {
  const r = rec.el.getBoundingClientRect();
  return { x: (clientX - r.left) / r.width * rec.size.w, y: (clientY - r.top) / r.height * rec.size.h };
};

/* Renders a page (with its pending objects left out) to a new canvas at a given scale. */
V.renderToCanvas = async function (pg, scale, opts) {
  opts = opts || {};
  pdfjs = pdfjs || await PS.lib.pdfjs();
  const size = docs.size(pg), rot = docs.rot(pg);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(size.w * scale));
  canvas.height = Math.max(1, Math.round(size.h * scale));
  const g = canvas.getContext('2d');
  g.fillStyle = opts.background || '#fff'; g.fillRect(0, 0, canvas.width, canvas.height);
  if (pg.src) {
    const page = await docs.pdfPage(pg);
    let ox = 0, oy = 0;
    if (pg.crop) { const r = PS.geom.rectToView(PS.geom.viewMatrix(pg.box, rot), pg.crop); ox = r.x; oy = r.y; }
    const vp = page.getViewport({ scale, rotation: rot, offsetX: -ox * scale, offsetY: -oy * scale });
    await page.render({ canvas, viewport: vp, annotationMode: opts.forms ? pdfjs.AnnotationMode.ENABLE_FORMS : pdfjs.AnnotationMode.ENABLE, background: opts.background || '#ffffff', intent: opts.intent || 'display' }).promise;
  }
  return canvas;
};

/* ---------- thumbnails ---------- */
const thumbQueue = [];
let thumbBusy = 0;
function thumbPump() {
  while (thumbBusy < 2 && thumbQueue.length) {
    const job = thumbQueue.shift();
    if (job.cancelled) continue;
    thumbBusy++;
    (async () => {
      try {
        const size = docs.size(job.pg);
        const c = await V.renderToCanvas(job.pg, job.width / size.w);
        if (!job.cancelled) job.done(c);
      } catch (e) { /* ignore */ }
      thumbBusy--; thumbPump();
    })();
  }
}
PS.thumbs = {
  /* Draws a thumbnail into `holder` when it scrolls into view. Returns a cancel function. */
  attach(holder, pg, width, root) {
    const job = { pg, width, cancelled: false, done: (c) => { c.className = 'thumb-canvas'; holder.replaceChildren(c); } };
    const ob = new IntersectionObserver((es) => {
      if (es.some(e => e.isIntersecting)) { ob.disconnect(); thumbQueue.push(job); thumbPump(); }
    }, { root: root || null, rootMargin: '300px' });
    ob.observe(holder);
    return () => { job.cancelled = true; ob.disconnect(); };
  },
};

/* ---------- search ---------- */
const S = PS.search = { query: '', matches: [], at: -1, opts: { matchCase: false, whole: false }, token: 0 };
S.clear = function () { S.query = ''; S.matches = []; S.at = -1; S.token++; for (const rec of V.recs.values()) rec.searchEl.replaceChildren(); PS.emit('search:changed'); };
S.pageText = async function (pg) {
  const tc = await docs.text(pg);
  let text = ''; const map = []; // map[k] = [itemIndex, offsetInItem] for every char of text
  tc.items.forEach((it, i) => {
    for (let k = 0; k < it.str.length; k++) map.push([i, k]);
    text += it.str;
    if (it.hasEOL) { text += '\n'; map.push([i, it.str.length]); }
    else if (it.str && !/\s$/.test(it.str)) {
      const nx = tc.items[i + 1];
      if (nx && nx.str && !/^\s/.test(nx.str) && Math.abs(nx.transform[5] - it.transform[5]) < 1 && nx.transform[4] - (it.transform[4] + it.width) > it.height * 0.18) { text += ' '; map.push([i, it.str.length]); }
    }
  });
  return { text, map, items: tc.items };
};
S.run = async function (query, opts) {
  const token = ++S.token;
  S.query = query; S.matches = []; S.at = -1;
  if (opts) Object.assign(S.opts, opts);
  for (const rec of V.recs.values()) rec.searchEl.replaceChildren();
  if (!query) { PS.emit('search:changed'); return; }
  const needle = S.opts.matchCase ? query : query.toLowerCase();
  for (let i = 0; i < D.pages.length; i++) {
    const pg = D.pages[i];
    if (!pg.src) continue;
    const pt = await S.pageText(pg);
    if (token !== S.token) return;
    const hay = S.opts.matchCase ? pt.text : pt.text.toLowerCase();
    let from = 0;
    for (;;) {
      const k = hay.indexOf(needle, from);
      if (k < 0) break;
      from = k + Math.max(1, needle.length);
      if (S.opts.whole) {
        const a = hay[k - 1], b = hay[k + needle.length];
        if ((a && /[\p{L}\p{N}_]/u.test(a)) || (b && /[\p{L}\p{N}_]/u.test(b))) continue;
      }
      S.matches.push({ page: pg.id, start: pt.map[k], end: pt.map[k + needle.length - 1], ctx: pt.text.slice(Math.max(0, k - 30), k + needle.length + 40).replace(/\s+/g, ' ') });
    }
    if (i % 20 === 19) { PS.emit('search:changed'); await PS.sleep(0); }
  }
  if (token !== S.token) return;
  for (const rec of V.recs.values()) S.paint(rec);
  PS.emit('search:changed');
  if (S.matches.length) {
    // start from the first match on or after the current page
    let k = S.matches.findIndex(m => docs.indexOf(m.page) >= V.cur);
    S.go(k < 0 ? 0 : k);
  }
};
/* rectangles (fractions of the page box) that cover a match, measured on the text layer */
function matchRects(rec, m) {
  const out = [];
  if (!rec.textDivs || !rec.textDivs.length) return out;
  const pr = rec.el.getBoundingClientRect();
  if (!pr.width) return out;
  for (let i = m.start[0]; i <= m.end[0]; i++) {
    const div = rec.textDivs[i];
    const node = div && div.firstChild;
    if (!node || node.nodeType !== 3) continue;
    const a = i === m.start[0] ? m.start[1] : 0;
    const b = i === m.end[0] ? m.end[1] + 1 : node.length;
    if (a >= node.length || b <= a) continue;
    const range = document.createRange();
    range.setStart(node, a); range.setEnd(node, Math.min(b, node.length));
    for (const r of range.getClientRects()) {
      if (r.width < 0.5 || r.height < 0.5) continue;
      out.push([(r.left - pr.left) / pr.width, (r.top - pr.top) / pr.height, r.width / pr.width, r.height / pr.height]);
    }
  }
  return out;
}
S.rects = matchRects;
/* Match rectangles (fractions of the page) for any page, rendered or not. Uses a hidden text layer when needed. */
S.measure = async function (pg, matches) {
  const live = V.recs.get(pg.id);
  if (live && live.textDivs && live.textDivs.length) return [].concat(...matches.map(m => matchRects(live, m)));
  pdfjs = pdfjs || await PS.lib.pdfjs();
  const page = await docs.pdfPage(pg), rot = docs.rot(pg), size = docs.size(pg);
  let off = { x: 0, y: 0 };
  if (pg.crop) { const r = PS.geom.rectToView(PS.geom.viewMatrix(pg.box, rot), pg.crop); off = { x: r.x, y: r.y }; }
  const el = PS.el('div', { class: 'page measure', style: { position: 'absolute', left: '-99999px', top: '0', width: size.w + 'px', height: size.h + 'px', overflow: 'hidden' } });
  el.style.setProperty('--scale-factor', 1); el.style.setProperty('--total-scale-factor', 1);
  const wrap = PS.el('div', { class: 'tl-wrap', style: { left: -off.x + 'px', top: -off.y + 'px' } });
  const textEl = PS.el('div', { class: 'textLayer' });
  wrap.appendChild(textEl); el.appendChild(wrap); document.body.appendChild(el);
  try {
    const tl = new pdfjs.TextLayer({ textContentSource: await docs.text(pg), container: textEl, viewport: page.getViewport({ scale: 1, rotation: rot }) });
    await tl.render();
    const rec = { el, textDivs: tl.textDivs };
    return [].concat(...matches.map(m => matchRects(rec, m)));
  } finally { el.remove(); }
};
S.paint = function (rec) {
  rec.searchEl.replaceChildren();
  if (!S.matches.length) return;
  S.matches.forEach((m, k) => {
    if (m.page !== rec.pg.id) return;
    for (const r of matchRects(rec, m)) {
      const h = PS.el('div', { class: 'hit' + (k === S.at ? ' cur' : '') });
      h.style.left = r[0] * 100 + '%'; h.style.top = r[1] * 100 + '%'; h.style.width = r[2] * 100 + '%'; h.style.height = r[3] * 100 + '%';
      rec.searchEl.appendChild(h);
    }
  });
};
S.go = function (k) {
  if (!S.matches.length) return;
  S.at = ((k % S.matches.length) + S.matches.length) % S.matches.length;
  const m = S.matches[S.at];
  const idx = docs.indexOf(m.page);
  const rec = V.recs.get(m.page);
  const show = () => {
    for (const r of V.recs.values()) S.paint(r);
    const cur = rec && rec.searchEl.querySelector('.hit.cur');
    if (cur) cur.scrollIntoView({ block: 'center', inline: 'nearest' });
  };
  if (rec && rec.textDivs && rec.textDivs.length) show();
  else { V.goto(idx); S.pending = { page: m.page, show }; }
  PS.emit('search:changed');
};
PS.on('page:rendered', (rec) => {
  if (S.pending && S.pending.page === rec.pg.id) { const p = S.pending; S.pending = null; setTimeout(p.show, 30); }
});
S.next = () => S.go(S.at + 1);
S.prev = () => S.go(S.at - 1);
})();
