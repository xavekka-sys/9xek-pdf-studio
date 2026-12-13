/* 9XEK PDF Studio - core: namespace, helpers, asset loader, dialogs, host bridge */
(function () {
'use strict';

const PS = window.PS = {
  version: '1.1.0',
  build: '2026.12.13.4',          // changes when bundled libraries change, so browsers fetch them again
  appName: '9XEK PDF Studio',
  inlined: !!window.__PS_INLINE__,
  native: !!(window.chrome && window.chrome.webview),
};

/* ---------- small helpers ---------- */
PS.$ = (sel, root) => (root || document).querySelector(sel);
PS.$$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
PS.uid = (p) => (p || 'o') + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
PS.clamp = (v, a, b) => Math.max(a, Math.min(b, v));
PS.sleep = (ms) => new Promise(r => setTimeout(r, ms));
PS.nextFrame = () => new Promise(r => { let done = false; const go = () => { if (!done) { done = true; r(); } }; requestAnimationFrame(go); setTimeout(go, 60); });
PS.clone = (o) => (o === undefined ? undefined : JSON.parse(JSON.stringify(o)));

PS.el = function (tag, attrs, kids) {
  const e = document.createElement(tag);
  if (attrs) for (const k in attrs) {
    const v = attrs[k];
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k === 'html') e.innerHTML = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(e.style, v);
    else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(e.dataset, v);
    else if (k in e && k !== 'list' && k !== 'form') { try { e[k] = v; } catch (_) { e.setAttribute(k, v); } }
    else e.setAttribute(k, v === true ? '' : v);
  }
  if (kids != null) for (const c of [].concat(kids)) {
    if (c == null || c === false) continue;
    e.appendChild(typeof c === 'object' ? c : document.createTextNode(String(c)));
  }
  return e;
};
PS.svgEl = function (tag, attrs) {
  const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
  if (attrs) for (const k in attrs) if (attrs[k] != null) e.setAttribute(k, attrs[k]);
  return e;
};
PS.esc = (s) => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
PS.fmtBytes = (n) => n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(2) + ' MB';
PS.baseName = (n) => String(n || 'document').replace(/\.[^.\\/]+$/, '');
PS.debounce = function (fn, ms) { let t; return function () { clearTimeout(t); const a = arguments; t = setTimeout(() => fn.apply(this, a), ms); }; };

PS.hexToRgb = function (hex) {
  let h = String(hex || '#000').replace('#', '');
  if (h.length === 3) h = h.split('').map(c => c + c).join('');
  const n = parseInt(h, 16) || 0;
  return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255];
};
PS.rgbToHex = (r, g, b) => '#' + [r, g, b].map(v => PS.clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('');

/* "1-3, 5, 8-" -> zero-based page indexes (in the order given, no duplicates) */
PS.parseRanges = function (text, n) {
  const out = []; const seen = new Set();
  const t = String(text || '').trim().toLowerCase();
  if (!t || t === 'all') { for (let i = 0; i < n; i++) out.push(i); return out; }
  for (const part of t.split(/[,;\s]+/)) {
    if (!part) continue;
    let m;
    if (part === 'odd' || part === 'even') {
      for (let i = part === 'odd' ? 0 : 1; i < n; i += 2) if (!seen.has(i)) { seen.add(i); out.push(i); }
    } else if ((m = /^(\d+)?-(\d+)?$/.exec(part)) && (m[1] || m[2])) {
      const a = m[1] ? +m[1] : 1, b = m[2] ? +m[2] : n;
      const step = a <= b ? 1 : -1;
      for (let p = a; step > 0 ? p <= b : p >= b; p += step) {
        if (p >= 1 && p <= n && !seen.has(p - 1)) { seen.add(p - 1); out.push(p - 1); }
      }
    } else if (/^\d+$/.test(part)) {
      const p = +part;
      if (p >= 1 && p <= n && !seen.has(p - 1)) { seen.add(p - 1); out.push(p - 1); }
    } else throw new Error('Cannot read page range "' + part + '"');
  }
  return out;
};

/* ---------- events ---------- */
const subs = {};
PS.on = (name, fn) => { (subs[name] = subs[name] || []).push(fn); };
PS.emit = (name, data) => { for (const fn of subs[name] || []) { try { fn(data); } catch (e) { console.error(e); } } };

/* ---------- bytes / base64 ---------- */
PS.b64ToBytes = function (b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};
PS.bytesToB64 = function (bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
PS.dataUrlToBytes = (url) => PS.b64ToBytes(url.slice(url.indexOf(',') + 1));
PS.readFile = (file) => file.arrayBuffer().then(b => new Uint8Array(b));
PS.blobToBytes = (blob) => blob.arrayBuffer().then(b => new Uint8Array(b));
PS.canvasToBytes = (canvas, mime, q) => new Promise((res, rej) =>
  canvas.toBlob(b => b ? PS.blobToBytes(b).then(res, rej) : rej(new Error('Could not encode image')), mime || 'image/png', q));
PS.loadImage = (url) => new Promise((res, rej) => {
  const im = new Image();
  im.onload = () => res(im); im.onerror = () => rej(new Error('Could not read the image'));
  im.src = url;
});

/* ---------- assets (works as separate files or inlined into one HTML file) ---------- */
const MIME = { js: 'text/javascript', mjs: 'text/javascript', wasm: 'application/wasm', css: 'text/css', gz: 'application/gzip', json: 'application/json' };
const assetUrls = new Map(), assetBytes = new Map();
function inlineNode(path) {
  return document.querySelector('script[type="application/x-ps-asset"][data-path="' + path + '"]');
}
PS.assets = {
  has(path) { return PS.inlined ? !!inlineNode(path) : true; },
  abs(path) { return new URL(path, document.baseURI).href; },
  inlineBytes(path) {
    if (assetBytes.has(path)) return assetBytes.get(path);
    const n = inlineNode(path);
    if (!n) return null;
    const b = PS.b64ToBytes(n.textContent.trim());
    assetBytes.set(path, b);
    return b;
  },
  url(path) {
    if (!PS.inlined) return PS.assets.abs(path) + '?v=' + PS.build;
    if (assetUrls.has(path)) return assetUrls.get(path);
    const b = PS.assets.inlineBytes(path);
    if (!b) return PS.assets.abs(path);
    const ext = path.split('.').pop().toLowerCase();
    const u = URL.createObjectURL(new Blob([b], { type: MIME[ext] || 'application/octet-stream' }));
    assetUrls.set(path, u);
    return u;
  },
  async bytes(path) {
    if (PS.inlined) {
      const b = PS.assets.inlineBytes(path);
      if (b) return b;
    }
    const r = await fetch(PS.assets.abs(path));
    if (!r.ok) throw new Error('Missing file: ' + path);
    return new Uint8Array(await r.arrayBuffer());
  },
};

const scriptLoads = new Map();
PS.loadScript = function (path) {
  if (scriptLoads.has(path)) return scriptLoads.get(path);
  const p = new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = PS.assets.url(path);
    s.onload = () => res();
    s.onerror = () => rej(new Error('Could not load ' + path));
    document.head.appendChild(s);
  });
  scriptLoads.set(path, p);
  return p;
};

/* ---------- libraries (lazy) ---------- */
const libs = {};
PS.lib = {
  async pdfjs() {
    if (libs.pdfjs) return libs.pdfjs;
    return (libs.pdfjs = (async () => {
      const lib = await import(PS.assets.url('vendor/pdfjs/pdf.min.mjs'));
      // A page opened from disk (file://) may not start module workers, so the single-file edition
      // carries the same worker converted to a classic script (see tools/build-single.js).
      const port = PS.inlined
        ? new Worker(PS.assets.url('vendor/pdfjs/pdf.worker.classic.js'))
        : new Worker(PS.assets.url('vendor/pdfjs/pdf.worker.min.mjs'), { type: 'module' });
      PS.pdfWorker = new lib.PDFWorker({ port });
      // When everything is inlined into one HTML file, fonts/cmaps/wasm are read from the page itself.
      const dirs = { cMapUrl: 'vendor/pdfjs/cmaps/', standardFontDataUrl: 'vendor/pdfjs/standard_fonts/', wasmUrl: 'vendor/pdfjs/wasm/' };
      PS.pdfjsOpts = {
        worker: PS.pdfWorker,
        cMapUrl: PS.assets.abs(dirs.cMapUrl), cMapPacked: true,
        standardFontDataUrl: PS.assets.abs(dirs.standardFontDataUrl),
        wasmUrl: PS.assets.abs(dirs.wasmUrl),
        iccUrl: PS.assets.abs('vendor/pdfjs/iccs/'),
        enableXfa: false,
      };
      if (PS.inlined) {
        delete PS.pdfjsOpts.iccUrl;
        PS.pdfjsOpts.useWorkerFetch = false;
        PS.pdfjsOpts.BinaryDataFactory = class {
          constructor() {}
          async fetch({ kind, filename }) {
            const b = PS.assets.inlineBytes(dirs[kind] + filename);
            if (!b) throw new Error('Not bundled: ' + filename);
            return b.slice();
          }
        };
      }
      return lib;
    })());
  },
  async pdflib() {
    if (!libs.pdflib) libs.pdflib = PS.loadScript('vendor/pdf-lib/pdf-lib.min.js').then(() => window.PDFLib);
    return libs.pdflib;
  },
  async fontkit() {
    if (!libs.fontkit) libs.fontkit = PS.loadScript('vendor/fontkit/fontkit.umd.min.js').then(() => window.fontkit);
    return libs.fontkit;
  },
  async jszip() {
    if (!libs.jszip) libs.jszip = PS.loadScript('vendor/jszip/jszip.min.js').then(() => window.JSZip);
    return libs.jszip;
  },
  async forge() {
    if (!libs.forge) libs.forge = PS.loadScript('vendor/forge/forge.min.js').then(() => window.forge);
    return libs.forge;
  },
  async tesseract() {
    if (!libs.tess) libs.tess = PS.loadScript('vendor/tesseract/tesseract.min.js').then(() => window.Tesseract);
    return libs.tess;
  },
  async qpdf() {
    if (!libs.qpdf) libs.qpdf = (async () => {
      await PS.loadScript('vendor/qpdf/qpdf.js');
      const wasm = PS.assets.url('vendor/qpdf/qpdf.wasm');
      return () => window.Module({ locateFile: () => wasm, noInitialRun: true, print: () => {}, printErr: () => {} });
    })();
    return libs.qpdf;
  },
};

/* ---------- toasts ---------- */
PS.toast = function (msg, type, ms) {
  const box = PS.$('#toasts');
  const t = PS.el('div', { class: 'toast ' + (type || 'info') }, [PS.el('span', { text: msg })]);
  box.appendChild(t);
  const kill = () => { t.classList.add('out'); setTimeout(() => t.remove(), 250); };
  t.addEventListener('click', kill);
  setTimeout(kill, ms || (type === 'error' ? 7000 : 3500));
  PS.status(msg);
  return t;
};
PS.status = function (msg) { const s = PS.$('#statusmsg'); if (s) s.textContent = msg || ''; };
PS.fail = function (e, prefix) {
  console.error(e);
  if (e && e.silent) return;
  PS.toast((prefix ? prefix + ': ' : '') + (e && e.message ? e.message : String(e)), 'error');
};
PS.cancelled = function () { const e = new Error('Cancelled'); e.silent = true; return e; };

/* ---------- dialogs ---------- */
PS.dialog = function (opts) {
  return new Promise((resolve) => {
    const back = PS.el('div', { class: 'modal-back' });
    const box = PS.el('div', { class: 'modal' + (opts.wide ? ' wide' : '') + (opts.full ? ' full' : '') });
    if (opts.width) box.style.width = opts.width + 'px';
    const body = PS.el('div', { class: 'modal-body' });
    if (typeof opts.content === 'string') body.appendChild(PS.el('p', { class: 'modal-text', text: opts.content }));
    else if (opts.content) body.appendChild(opts.content);
    const foot = PS.el('div', { class: 'modal-foot' });
    let done = false;
    const close = (v) => {
      if (done) return; done = true;
      back._close = null;
      document.removeEventListener('keydown', onKey, true);
      back.remove();
      if (opts.onClose) opts.onClose(v);
      resolve(v);
    };
    const api = { close, box, body, foot, setBusy(b) { box.classList.toggle('busy', !!b); } };
    const buttons = opts.buttons || [{ label: 'Close', value: null }];
    for (const b of buttons) {
      const btn = PS.el('button', {
        class: 'btn' + (b.primary ? ' primary' : '') + (b.danger ? ' danger' : ''), text: b.label,
        onclick: async () => {
          if (b.onClick) {
            try { const r = await b.onClick(api); if (r === false) return; if (r !== undefined) return close(r); }
            catch (e) { PS.fail(e); return; }
          }
          close(b.value);
        },
      });
      if (b.primary) api.primaryBtn = btn;
      foot.appendChild(btn);
    }
    const onKey = (e) => {
      if (back !== PS.$('#overlays').lastElementChild) return;
      if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); close(opts.escValue === undefined ? null : opts.escValue); }
      else if (e.key === 'Enter' && api.primaryBtn && !/TEXTAREA|BUTTON|SELECT/.test(e.target.tagName)) {
        e.stopPropagation(); e.preventDefault(); api.primaryBtn.click();
      }
    };
    document.addEventListener('keydown', onKey, true);
    const head = PS.el('div', { class: 'modal-head' }, [
      PS.el('h3', { text: opts.title || '' }),
      PS.el('button', { class: 'ib', title: 'Close', onclick: () => close(opts.escValue === undefined ? null : opts.escValue) }, [PS.icon ? PS.icon('x') : '×']),
    ]);
    box.append(head, body, foot);
    back.appendChild(box);
    back._close = close;
    back.addEventListener('mousedown', (e) => { if (e.target === back && !opts.sticky) close(null); });
    PS.$('#overlays').appendChild(back);
    if (opts.onOpen) opts.onOpen(api);
    const first = body.querySelector('input:not([type=hidden]),select,textarea');
    if (first && !opts.noFocus) setTimeout(() => { try { first.focus(); if (first.select && first.type !== 'file') first.select(); } catch (_) {} }, 30);
  });
};
PS.closeAllDialogs = () => { for (const b of PS.$$('.modal-back')) if (b._close) b._close(null); };
PS.alert = (title, text) => PS.dialog({ title, content: text, buttons: [{ label: 'OK', value: true, primary: true }] });
PS.confirm = (title, text, okLabel, danger) => PS.dialog({
  title, content: text,
  buttons: [{ label: 'Cancel', value: false }, { label: okLabel || 'OK', value: true, primary: !danger, danger: !!danger }],
}).then(v => !!v);

/* Builds a form from a field list. Returns { el, get(), set(key, v), inputs } */
PS.form = function (fields) {
  const el = PS.el('div', { class: 'form' });
  const inputs = {};
  const vis = [];
  for (const f of fields) {
    if (f.type === 'heading') { el.appendChild(PS.el('div', { class: 'form-heading', text: f.label })); continue; }
    if (f.type === 'note') { const n = PS.el('div', { class: 'form-note', text: f.label }); el.appendChild(n); if (f.key) inputs[f.key] = n; continue; }
    let inp;
    if (f.type === 'select') {
      inp = PS.el('select');
      for (const o of f.options) {
        const [val, lab] = Array.isArray(o) ? o : [o, o];
        inp.appendChild(PS.el('option', { value: val, text: lab }));
      }
      inp.value = f.value != null ? f.value : inp.options[0].value;
    } else if (f.type === 'textarea') {
      inp = PS.el('textarea', { rows: f.rows || 4, placeholder: f.placeholder || '' }); inp.value = f.value || '';
    } else if (f.type === 'checkbox') {
      inp = PS.el('input', { type: 'checkbox' }); inp.checked = !!f.value;
    } else if (f.type === 'file') {
      inp = PS.el('input', { type: 'file' }); if (f.accept) inp.accept = f.accept; if (f.multiple) inp.multiple = true;
    } else {
      inp = PS.el('input', { type: f.type || 'text', placeholder: f.placeholder || '' });
      if (f.min != null) inp.min = f.min; if (f.max != null) inp.max = f.max; if (f.step != null) inp.step = f.step;
      if (f.value != null) inp.value = f.value;
      if (f.type === 'password') inp.autocomplete = 'new-password';
    }
    inputs[f.key] = inp;
    const row = PS.el('label', { class: 'form-row' + (f.type === 'checkbox' ? ' check' : '') });
    if (f.type === 'checkbox') row.append(inp, PS.el('span', { text: f.label }));
    else row.append(PS.el('span', { class: 'form-label', text: f.label }), inp);
    if (f.hint) row.appendChild(PS.el('small', { class: 'form-hint', text: f.hint }));
    el.appendChild(row);
    if (f.showIf) vis.push([row, f.showIf]);
    if (f.onChange) inp.addEventListener('input', () => f.onChange(api));
  }
  const api = {
    el, inputs,
    get() {
      const o = {};
      for (const f of fields) {
        const i = inputs[f.key];
        if (!i || f.type === 'heading' || f.type === 'note') continue;
        if (f.type === 'checkbox') o[f.key] = i.checked;
        else if (f.type === 'number' || f.type === 'range') o[f.key] = i.value === '' ? null : +i.value;
        else if (f.type === 'file') o[f.key] = Array.from(i.files || []);
        else o[f.key] = i.value;
      }
      return o;
    },
    set(key, v) { const i = inputs[key]; if (!i) return; if (i.type === 'checkbox') i.checked = !!v; else i.value = v; refresh(); },
    refresh,
  };
  function refresh() { const v = api.get(); for (const [row, fn] of vis) row.style.display = fn(v) ? '' : 'none'; }
  el.addEventListener('input', refresh);
  el.addEventListener('change', refresh);
  refresh();
  return api;
};
/* Shows a form in a dialog. Resolves with the values, or null when cancelled. */
PS.formDialog = function (title, fields, opts) {
  opts = opts || {};
  const f = PS.form(fields);
  const content = PS.el('div');
  if (opts.intro) content.appendChild(PS.el('p', { class: 'modal-text', text: opts.intro }));
  content.appendChild(f.el);
  if (opts.extra) content.appendChild(opts.extra);
  return PS.dialog({
    title, content, width: opts.width,
    buttons: [{ label: 'Cancel', value: null }, {
      label: opts.ok || 'OK', primary: !opts.danger, danger: !!opts.danger,
      onClick: () => {
        const v = f.get();
        if (opts.validate) { const err = opts.validate(v); if (err) { PS.toast(err, 'error'); return false; } }
        return v;
      },
    }],
    onOpen: opts.onOpen ? (api) => opts.onOpen(f, api) : null,
  });
};
PS.prompt = (title, label, value) => PS.formDialog(title, [{ key: 'v', label, value: value || '' }]).then(r => r ? r.v : null);

/* ---------- busy overlay ---------- */
let busyEl = null, busyDepth = 0;
PS.busy = async function (text, fn) {
  busyDepth++;
  if (!busyEl) {
    busyEl = PS.el('div', { class: 'busy-back' }, [PS.el('div', { class: 'busy-box' }, [
      PS.el('div', { class: 'spinner' }), PS.el('div', { class: 'busy-text' }), PS.el('div', { class: 'busy-bar' }, [PS.el('i')]),
    ])]);
    document.body.appendChild(busyEl);
  }
  PS.progress(null, text);
  await PS.nextFrame(); await PS.sleep(10);
  try { return await fn(); }
  finally {
    busyDepth--;
    if (busyDepth <= 0 && busyEl) { busyEl.remove(); busyEl = null; busyDepth = 0; }
  }
};
PS.progress = function (frac, text) {
  if (!busyEl) return;
  if (text != null) busyEl.querySelector('.busy-text').textContent = text;
  const bar = busyEl.querySelector('.busy-bar');
  bar.style.visibility = frac == null ? 'hidden' : 'visible';
  if (frac != null) bar.firstChild.style.width = Math.round(PS.clamp(frac, 0, 1) * 100) + '%';
};
/* lets the UI repaint during long loops */
PS.tick = (frac, text) => { PS.progress(frac, text); return PS.sleep(0); };

/* ---------- menus ---------- */
PS.menu = function (anchor, items) {
  PS.closeMenus();
  const m = PS.el('div', { class: 'menu' });
  for (const it of items) {
    if (!it) continue;
    if (it === '-') { m.appendChild(PS.el('div', { class: 'menu-sep' })); continue; }
    if (it.heading) { m.appendChild(PS.el('div', { class: 'menu-head', text: it.heading })); continue; }
    const row = PS.el('button', { class: 'menu-item' + (it.danger ? ' danger' : ''), disabled: !!it.disabled }, [
      it.icon && PS.icon ? PS.icon(it.icon) : PS.el('span', { class: 'ico' }),
      PS.el('span', { class: 'menu-label', text: it.label }),
      it.key ? PS.el('kbd', { text: it.key }) : null,
      it.checked ? PS.icon('check') : null,
    ]);
    row.addEventListener('click', () => { PS.closeMenus(); Promise.resolve().then(it.run).catch(PS.fail); });
    m.appendChild(row);
  }
  document.body.appendChild(m);
  let x, y;
  if (anchor instanceof Element) { const r = anchor.getBoundingClientRect(); x = r.left; y = r.bottom + 4; }
  else { x = anchor.x; y = anchor.y; }
  const mr = m.getBoundingClientRect();
  if (x + mr.width > innerWidth - 8) x = innerWidth - mr.width - 8;
  if (y + mr.height > innerHeight - 8) y = Math.max(8, innerHeight - mr.height - 8);
  m.style.left = Math.max(4, x) + 'px'; m.style.top = y + 'px';
  setTimeout(() => document.addEventListener('mousedown', outside, true), 0);
  function outside(e) { if (!m.contains(e.target)) PS.closeMenus(); }
  m._off = () => document.removeEventListener('mousedown', outside, true);
  return m;
};
PS.closeMenus = function () { for (const m of PS.$$('.menu')) { if (m._off) m._off(); m.remove(); } };

/* ---------- files: open / save (browser or the Windows app) ---------- */
PS.pickFiles = function (opts) {
  opts = opts || {};
  if (PS.native) return PS.host.openDialog(opts);
  return new Promise((resolve) => {
    const inp = PS.$('#filepick');
    inp.value = '';
    inp.accept = opts.accept || '';
    inp.multiple = !!opts.multiple;
    let settled = false;
    inp.onchange = async () => {
      settled = true;
      const out = [];
      for (const f of Array.from(inp.files || [])) out.push({ name: f.name, bytes: await PS.readFile(f), type: f.type });
      resolve(out);
    };
    inp.oncancel = () => { if (!settled) resolve([]); };
    inp.click();
  });
};
PS.download = function (bytes, name, mime) {
  const blob = bytes instanceof Blob ? bytes : new Blob([bytes], { type: mime || 'application/octet-stream' });
  const a = PS.el('a', { href: URL.createObjectURL(blob), download: name });
  document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
};
/* Saves bytes. Returns { name, handle } or null if the user cancelled. */
PS.saveFile = async function (bytes, name, opts) {
  opts = opts || {};
  const mime = opts.mime || 'application/pdf';
  const ext = '.' + name.split('.').pop().toLowerCase();
  if (PS.native) return PS.host.save(bytes, name, opts);
  if (opts.handle && opts.handle.createWritable && !opts.saveAs) {
    const w = await opts.handle.createWritable(); await w.write(bytes); await w.close();
    return { name: opts.handle.name, handle: opts.handle };
  }
  if (window.showSaveFilePicker && !opts.forceDownload) {
    try {
      const h = await window.showSaveFilePicker({ suggestedName: name, types: [{ description: opts.desc || 'File', accept: { [mime]: [ext] } }] });
      const w = await h.createWritable(); await w.write(bytes); await w.close();
      return { name: h.name, handle: h };
    } catch (e) {
      if (e && e.name === 'AbortError') return null;
      console.warn('Save picker failed, downloading instead', e);
    }
  }
  PS.download(bytes, name, mime);
  return { name, handle: null };
};

/* ---------- Windows app bridge (WebView2 host answers /__host/* requests) ---------- */
PS.host = {
  info: null,
  async call(path, params, body) {
    const q = new URLSearchParams(params || {}).toString();
    const r = await fetch('/__host/' + path + (q ? '?' + q : ''), body ? { method: 'POST', body } : { method: body === null ? 'POST' : 'GET' });
    if (!r.ok) throw new Error((await r.text()) || ('Host error ' + r.status));
    return r;
  },
  async init() {
    if (!PS.native) return;
    try { PS.host.info = await (await PS.host.call('info')).json(); }
    catch (e) { console.warn('host info failed', e); PS.native = false; }
  },
  async read(path) { return new Uint8Array(await (await PS.host.call('read', { path })).arrayBuffer()); },
  async openDialog(opts) {
    const r = await (await PS.host.call('open-dialog', { multiple: opts.multiple ? 1 : 0, accept: opts.accept || '' }, null)).json();
    const out = [];
    for (const f of r.files || []) out.push({ name: f.name, path: f.path, bytes: await PS.host.read(f.path) });
    return out;
  },
  async save(bytes, name, opts) {
    let path = (!opts.saveAs && opts.handle && opts.handle.path) || null;
    if (!path) {
      const r = await (await PS.host.call('save-dialog', { name, ext: name.split('.').pop() }, null)).json();
      if (!r.path) return null;
      path = r.path;
    }
    await PS.host.call('write', { path }, bytes instanceof Blob ? bytes : new Blob([bytes]));
    return { name: path.split(/[\\/]/).pop(), handle: { path } };
  },
  setTitle(t) { if (PS.native) PS.host.call('title', { t }, null).catch(() => {}); },
};

/* ---------- settings ---------- */
PS.settings = {
  get(k, d) { try { const v = localStorage.getItem('9xekpdf.' + k); return v == null ? d : JSON.parse(v); } catch (_) { return d; } },
  set(k, v) { try { localStorage.setItem('9xekpdf.' + k, JSON.stringify(v)); } catch (_) {} },
};

/* ---------- geometry: page "view space" (points, origin top-left, y down) <-> PDF user space ---------- */
PS.geom = {
  /* matrix that maps PDF user space to view space for a page box and rotation (same maths as pdf.js) */
  viewMatrix(box, rot) {
    const [x0, y0, x1, y1] = box;
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    let a, b, c, d;
    switch (((rot % 360) + 360) % 360) {
      case 90: a = 0; b = 1; c = 1; d = 0; break;
      case 180: a = -1; b = 0; c = 0; d = 1; break;
      case 270: a = 0; b = -1; c = -1; d = 0; break;
      default: a = 1; b = 0; c = 0; d = -1;
    }
    let ox, oy;
    if (a === 0) { ox = Math.abs(cy - y0); oy = Math.abs(cx - x0); }
    else { ox = Math.abs(cx - x0); oy = Math.abs(cy - y0); }
    return [a, b, c, d, ox - a * cx - c * cy, oy - b * cx - d * cy];
  },
  invert(m) {
    const det = m[0] * m[3] - m[1] * m[2];
    return [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det,
      (m[2] * m[5] - m[3] * m[4]) / det, (m[1] * m[4] - m[0] * m[5]) / det];
  },
  apply(m, x, y) { return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]; },
  /* mul(A, B): the map "B first, then A" */
  mul(A, B) {
    return [A[0] * B[0] + A[2] * B[1], A[1] * B[0] + A[3] * B[1], A[0] * B[2] + A[2] * B[3], A[1] * B[2] + A[3] * B[3],
      A[0] * B[4] + A[2] * B[5] + A[4], A[1] * B[4] + A[3] * B[5] + A[5]];
  },
  applyVec(m, x, y) { return [m[0] * x + m[2] * y, m[1] * x + m[3] * y]; },
  /* view-space rect -> axis-aligned user-space rect [x, y, w, h] (y = bottom) */
  rectToUser(inv, x, y, w, h) {
    const p = PS.geom.apply(inv, x, y), q = PS.geom.apply(inv, x + w, y + h);
    return [Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.abs(q[0] - p[0]), Math.abs(q[1] - p[1])];
  },
  rectToView(m, r) {
    const p = PS.geom.apply(m, r[0], r[1]), q = PS.geom.apply(m, r[2], r[3]);
    return { x: Math.min(p[0], q[0]), y: Math.min(p[1], q[1]), w: Math.abs(q[0] - p[0]), h: Math.abs(q[1] - p[1]) };
  },
};

window.addEventListener('error', (e) => { if (e && e.message) console.error('Unhandled:', e.message); });
window.addEventListener('unhandledrejection', (e) => { if (e.reason && !e.reason.silent) console.error('Unhandled promise:', e.reason); });
})();
