/* 9XEK PDF Studio - objects drawn on top of pages: model helpers, SVG rendering, selection */
(function () {
'use strict';
const PS = window.PS, D = PS.doc, docs = PS.docs;
const S = PS.svgEl;

/* ---------- fonts ---------- */
const F = PS.fonts = {
  families: [
    { key: 'Helvetica', label: 'Helvetica (Arial)', css: 'Arial, Helvetica, sans-serif' },
    { key: 'Times', label: 'Times', css: '"Times New Roman", Times, serif' },
    { key: 'Courier', label: 'Courier', css: '"Courier New", Courier, monospace' },
  ],
  custom: new Map(),
  css(key) {
    const f = F.families.find(x => x.key === key) || F.custom.get(key);
    return f ? f.css : F.families[0].css;
  },
  /* name of the built-in PDF font for a family + style */
  std(key, bold, italic) {
    const base = key === 'Times' ? 'TimesRoman' : key === 'Courier' ? 'Courier' : 'Helvetica';
    if (base === 'TimesRoman') return bold && italic ? 'TimesRomanBoldItalic' : bold ? 'TimesRomanBold' : italic ? 'TimesRomanItalic' : 'TimesRoman';
    return base + (bold ? 'Bold' : '') + (italic ? 'Oblique' : '');
  },
  isCustom: (key) => F.custom.has(key),
  /* registers a TTF/OTF file so it can be used for new text (embedded on save) */
  /* embedding permission from the font's OS/2 table: bit 1 = "restricted licence", must not be embedded */
  mayEmbed(bytes) {
    try {
      const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const tag = dv.getUint32(0);
      if (tag !== 0x00010000 && tag !== 0x4F54544F && tag !== 0x74727565) return true;      // not a plain TTF/OTF: cannot tell
      const n = dv.getUint16(4);
      for (let i = 0; i < n; i++) {
        const o = 12 + i * 16;
        if (dv.getUint32(o) === 0x4F532F32) { const fsType = dv.getUint16(dv.getUint32(o + 8) + 8); return (fsType & 0x000F) !== 0x0002; }
      }
    } catch (_) {}
    return true;
  },
  async add(bytes, name) {
    const key = 'font:' + PS.baseName(name).replace(/[^\w -]/g, '');
    if (F.custom.has(key)) return key;
    if (!F.mayEmbed(bytes)) throw new Error('The licence of "' + PS.baseName(name) + '" does not allow it to be embedded in documents. Choose another font.');
    const family = 'psf_' + F.custom.size + '_' + Date.now().toString(36);
    const face = new FontFace(family, bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    await face.load();
    document.fonts.add(face);
    F.custom.set(key, { key, label: PS.baseName(name), css: '"' + family + '", sans-serif', bytes });
    PS.emit('fonts:changed');
    return key;
  },
  all: () => F.families.concat(Array.from(F.custom.values())),
};

/* ---------- text layout (same line breaks on screen and in the saved PDF) ---------- */
const mctx = document.createElement('canvas').getContext('2d');
const T = PS.text = {
  cssFont: (o, size) => (o.italic ? 'italic ' : '') + (o.bold ? 'bold ' : '') + (size || o.size) + 'px ' + F.css(o.font),
  measure(str, o) { mctx.font = T.cssFont(o); return mctx.measureText(str).width; },
  layout(o) {
    const size = o.size || 12, lh = size * (o.lh || 1.25), pad = o.pad == null ? 2 : o.pad;
    const maxW = o.w ? Math.max(8, o.w - 2 * pad) : Infinity;
    mctx.font = T.cssFont(o);
    const lines = [];
    for (const para of String(o.text == null ? '' : o.text).split('\n')) {
      if (maxW === Infinity || mctx.measureText(para).width <= maxW) { lines.push(para); continue; }
      let cur = '';
      for (const word of para.split(/(\s+)/)) {
        if (!word) continue;
        if (mctx.measureText(cur + word).width <= maxW) { cur += word; continue; }
        if (cur.trim()) { lines.push(cur.replace(/\s+$/, '')); cur = ''; }
        if (/^\s+$/.test(word)) continue;
        if (mctx.measureText(word).width <= maxW) { cur = word; continue; }
        for (const ch of word) {           // a single word wider than the box: break inside it
          if (cur && mctx.measureText(cur + ch).width > maxW) { lines.push(cur); cur = ''; }
          cur += ch;
        }
      }
      lines.push(cur.replace(/\s+$/, ''));
    }
    const widths = lines.map(l => mctx.measureText(l).width);
    const w = o.w || (Math.max(0, ...widths) + 2 * pad);
    // baseline position that matches how a browser text box places its first line
    const ascent = size * (((o.lh || 1.25) - 1.12) / 2 + 0.9);
    return { lines, widths, lh, pad, size, w, h: Math.max(lines.length, 1) * lh + 2 * pad, ascent };
  },
};

/* ---------- object geometry ---------- */
const O = PS.objects = { sel: [], selPage: null, preview: null };
const NOTE = 20;
const ANGLE_TYPES = { text: 1, image: 1, stamp: 1, mark: 1 };
const BOX_TYPES = { rect: 1, ellipse: 1, whiteout: 1, redact: 1, link: 1, field: 1, image: 1, stamp: 1, mark: 1 };
O.isBox = (o) => !!BOX_TYPES[o.type];

O.bbox = function (o) {
  switch (o.type) {
    case 'text': { const L = T.layout(o); return { x: o.x, y: o.y, w: L.w, h: L.h }; }
    case 'line': case 'arrow':
      return { x: Math.min(o.x1, o.x2), y: Math.min(o.y1, o.y2), w: Math.abs(o.x2 - o.x1), h: Math.abs(o.y2 - o.y1) };
    case 'ink': {
      let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
      for (const p of o.paths) for (let i = 0; i < p.length; i += 2) { a = Math.min(a, p[i]); c = Math.max(c, p[i]); b = Math.min(b, p[i + 1]); d = Math.max(d, p[i + 1]); }
      return { x: a, y: b, w: c - a, h: d - b };
    }
    case 'markup': {
      let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
      for (const q of o.quads) { a = Math.min(a, q[0]); b = Math.min(b, q[1]); c = Math.max(c, q[0] + q[2]); d = Math.max(d, q[1] + q[3]); }
      return { x: a, y: b, w: c - a, h: d - b };
    }
    case 'note': return { x: o.x, y: o.y, w: NOTE, h: NOTE };
    default: return { x: o.x, y: o.y, w: o.w, h: o.h };
  }
};
O.move = function (o, dx, dy) {
  switch (o.type) {
    case 'line': case 'arrow': o.x1 += dx; o.y1 += dy; o.x2 += dx; o.y2 += dy; break;
    case 'ink': for (const p of o.paths) for (let i = 0; i < p.length; i += 2) { p[i] += dx; p[i + 1] += dy; } break;
    case 'markup': for (const q of o.quads) { q[0] += dx; q[1] += dy; } break;
    default: o.x += dx; o.y += dy;
  }
  if (o.cover) { o.cover[0] += 0; } // the cover of an edited text stays where the original text was
};
/* fits an object into a new bounding box (resize) */
O.fit = function (o, nb) {
  const ob = O.bbox(o);
  const sx = ob.w ? nb.w / ob.w : 1, sy = ob.h ? nb.h / ob.h : 1;
  const fx = (x) => nb.x + (x - ob.x) * sx, fy = (y) => nb.y + (y - ob.y) * sy;
  switch (o.type) {
    case 'ink': for (const p of o.paths) for (let i = 0; i < p.length; i += 2) { p[i] = fx(p[i]); p[i + 1] = fy(p[i + 1]); } break;
    case 'text': o.x = nb.x; o.y = nb.y; o.w = Math.max(20, nb.w); break;
    case 'markup': case 'note': case 'line': case 'arrow': break;
    default: o.x = nb.x; o.y = nb.y; o.w = Math.max(2, nb.w); o.h = Math.max(2, nb.h);
  }
};
/* applies an affine map (old view space -> new view space), used when a page is rotated or cropped */
O.transform = function (o, m, dAngle) {
  const P = (x, y) => PS.geom.apply(m, x, y);
  const boxMap = (x, y, w, h) => { const a = P(x, y), b = P(x + w, y + h); return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1])]; };
  if (ANGLE_TYPES[o.type]) {
    const b = O.bbox(o), c = P(b.x + b.w / 2, b.y + b.h / 2);
    o.x = c[0] - b.w / 2; o.y = c[1] - b.h / 2;
    o.angle = ((((o.angle || 0) + (dAngle || 0)) % 360) + 360) % 360;
    if (o.cover) o.cover = boxMap(o.cover[0], o.cover[1], o.cover[2], o.cover[3]);
    return;
  }
  switch (o.type) {
    case 'line': case 'arrow': { const a = P(o.x1, o.y1), b = P(o.x2, o.y2); o.x1 = a[0]; o.y1 = a[1]; o.x2 = b[0]; o.y2 = b[1]; break; }
    case 'ink': for (const p of o.paths) for (let i = 0; i < p.length; i += 2) { const q = P(p[i], p[i + 1]); p[i] = q[0]; p[i + 1] = q[1]; } break;
    case 'markup': o.quads = o.quads.map(q => boxMap(q[0], q[1], q[2], q[3])); o.vert = dAngle % 180 ? !o.vert : !!o.vert; break;
    case 'note': { const c = P(o.x + NOTE / 2, o.y + NOTE / 2); o.x = c[0] - NOTE / 2; o.y = c[1] - NOTE / 2; break; }
    default: { const r = boxMap(o.x, o.y, o.w, o.h); o.x = r[0]; o.y = r[1]; o.w = r[2]; o.h = r[3]; }
  }
};

/* ---------- shared shape maths (used for both SVG and PDF output) ---------- */
O.arrowHead = function (o, atStart) {
  const [tx, ty, fx, fy] = atStart ? [o.x1, o.y1, o.x2, o.y2] : [o.x2, o.y2, o.x1, o.y1];
  const len = Math.hypot(tx - fx, ty - fy) || 1, ux = (tx - fx) / len, uy = (ty - fy) / len;
  const L = Math.max(7, (o.sw || 1.5) * 4.2), W = L * 0.42;
  const bx = tx - ux * L, by = ty - uy * L;
  return [[tx, ty], [bx - uy * W, by + ux * W], [bx + uy * W, by - ux * W]];
};
/* smooth path through freehand points: [['M',x,y], ['Q',cx,cy,x,y]..., ['L',x,y]] */
O.inkSegs = function (p) {
  const n = p.length / 2, out = [['M', p[0], p[1]]];
  if (n === 1) { out.push(['L', p[0] + 0.01, p[1] + 0.01]); return out; }
  if (n === 2) { out.push(['L', p[2], p[3]]); return out; }
  for (let i = 1; i < n - 1; i++) {
    const mx = (p[i * 2] + p[i * 2 + 2]) / 2, my = (p[i * 2 + 1] + p[i * 2 + 3]) / 2;
    out.push(['Q', p[i * 2], p[i * 2 + 1], mx, my]);
  }
  out.push(['L', p[n * 2 - 2], p[n * 2 - 1]]);
  return out;
};
O.squiggle = function (q) {
  const [x, y, w, h] = q, amp = Math.max(0.8, h * 0.07), step = Math.max(2, h * 0.16), base = y + h - amp;
  const pts = []; let up = false;
  for (let px = x; px <= x + w + 0.01; px += step) { pts.push([Math.min(px, x + w), base + (up ? -amp : amp)]); up = !up; }
  return pts;
};
O.stampLayout = function (o) {
  const probe = { font: 'Helvetica', bold: true, size: 100 };
  const tw = T.measure(o.text || ' ', probe) / 100;
  const hasSub = !!o.sub;
  const fs = Math.max(4, Math.min(o.h * (hasSub ? 0.42 : 0.56), (o.w * 0.86) / Math.max(tw, 0.1)));
  let subFs = 0;
  if (hasSub) { const sw = T.measure(o.sub, { font: 'Helvetica', size: 100 }) / 100; subFs = Math.max(3, Math.min(o.h * 0.2, (o.w * 0.86) / Math.max(sw, 0.1))); }
  const border = Math.max(1, Math.min(o.w, o.h) * 0.045);
  const cy = o.y + o.h / 2;
  return {
    fs, subFs, border, radius: Math.min(o.w, o.h) * 0.16,
    textW: tw * fs, textY: hasSub ? cy - subFs * 0.35 + fs * 0.1 : cy + fs * 0.35,
    subY: cy + fs * 0.42 + subFs * 0.55,
  };
};
O.markPath = function (o) {
  const { x, y, w, h } = o;
  if (o.kind === 'cross') return [[[x + w * 0.15, y + h * 0.15], [x + w * 0.85, y + h * 0.85]], [[x + w * 0.85, y + h * 0.15], [x + w * 0.15, y + h * 0.85]]];
  return [[[x + w * 0.12, y + h * 0.55], [x + w * 0.4, y + h * 0.84], [x + w * 0.9, y + h * 0.14]]];
};
O.markWidth = (o) => Math.max(1, Math.min(o.w, o.h) * 0.13);

/* ---------- SVG rendering ---------- */
function drawObj(o) {
  const g = S('g', { class: 'obj obj-' + o.type, 'data-id': o.id });
  const op = o.opacity == null ? 1 : o.opacity;
  if (op !== 1) g.setAttribute('opacity', op);
  const b = O.bbox(o);
  if (o.angle) g.setAttribute('transform', 'rotate(' + o.angle + ' ' + (b.x + b.w / 2) + ' ' + (b.y + b.h / 2) + ')');
  if (o.under) { g.style.mixBlendMode = 'multiply'; g.classList.add('obj-under'); }
  switch (o.type) {
    case 'rect': case 'whiteout':
      g.appendChild(S('rect', { x: o.x, y: o.y, width: o.w, height: o.h, fill: o.fill || 'none', stroke: o.type === 'whiteout' ? 'none' : (o.stroke || 'none'), 'stroke-width': o.sw || 0, 'pointer-events': 'all' }));
      if (o.type === 'whiteout') g.appendChild(S('rect', { class: 'ghost', x: o.x, y: o.y, width: o.w, height: o.h, fill: 'none' }));
      break;
    case 'ellipse':
      g.appendChild(S('ellipse', { cx: o.x + o.w / 2, cy: o.y + o.h / 2, rx: o.w / 2, ry: o.h / 2, fill: o.fill || 'none', stroke: o.stroke || 'none', 'stroke-width': o.sw || 0, 'pointer-events': 'all' }));
      break;
    case 'line': case 'arrow': {
      g.appendChild(S('line', { x1: o.x1, y1: o.y1, x2: o.x2, y2: o.y2, stroke: 'transparent', 'stroke-width': Math.max((o.sw || 1) + 8, 10), 'pointer-events': 'stroke' }));
      let ex = o.x2, ey = o.y2;
      if (o.type === 'arrow') {
        const h = O.arrowHead(o);
        g.appendChild(S('polygon', { points: h.map(p => p.join(',')).join(' '), fill: o.stroke }));
        ex = (h[1][0] + h[2][0]) / 2; ey = (h[1][1] + h[2][1]) / 2;
      }
      g.appendChild(S('line', { x1: o.x1, y1: o.y1, x2: ex, y2: ey, stroke: o.stroke, 'stroke-width': o.sw || 1, 'stroke-linecap': 'round', 'stroke-dasharray': o.dash ? [o.sw * 3, o.sw * 2.5].join(' ') : null }));
      if (o.label) {
        const mx = (o.x1 + o.x2) / 2, my = (o.y1 + o.y2) / 2;
        const t = S('text', { x: mx, y: my - 4, 'text-anchor': 'middle', 'font-size': 9, 'font-family': 'Arial, sans-serif', fill: o.stroke, 'paint-order': 'stroke', stroke: '#fff', 'stroke-width': 2.5 });
        t.textContent = o.label; g.appendChild(t);
      }
      break;
    }
    case 'ink': {
      let d = '';
      for (const p of o.paths) for (const s of O.inkSegs(p)) d += s[0] + s.slice(1).map(v => +v.toFixed(2)).join(' ') + ' ';
      g.appendChild(S('path', { d, fill: 'none', stroke: 'transparent', 'stroke-width': Math.max((o.sw || 1) + 8, 10), 'pointer-events': 'stroke' }));
      g.appendChild(S('path', { d, fill: 'none', stroke: o.stroke, 'stroke-width': o.sw || 1.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
      break;
    }
    case 'markup':
      for (const q of o.quads) {
        if (o.kind === 'highlight') g.appendChild(S('rect', { x: q[0], y: q[1], width: q[2], height: q[3], fill: o.color, style: 'mix-blend-mode:multiply', 'pointer-events': 'all' }));
        else {
          g.appendChild(S('rect', { x: q[0], y: q[1], width: q[2], height: q[3], fill: 'transparent', 'pointer-events': 'all' }));
          const lw = Math.max(0.7, q[3] * 0.07);
          if (o.kind === 'squiggly') g.appendChild(S('polyline', { points: O.squiggle(q).map(p => p.join(',')).join(' '), fill: 'none', stroke: o.color, 'stroke-width': lw * 0.8 }));
          else { const yy = o.kind === 'strike' ? q[1] + q[3] * 0.55 : q[1] + q[3] - lw; g.appendChild(S('line', { x1: q[0], y1: yy, x2: q[0] + q[2], y2: yy, stroke: o.color, 'stroke-width': lw })); }
        }
      }
      break;
    case 'note': {
      const k = NOTE / 20;
      const p = S('path', { d: 'M2 2h16v12H9l-4 4v-4H2z', transform: 'translate(' + o.x + ' ' + o.y + ') scale(' + k + ')', fill: o.color || '#ffd43b', stroke: '#7a5d00', 'stroke-width': 1, 'stroke-linejoin': 'round' });
      const l = S('path', { d: 'M5.500 6h9M5.500 9.500h6', transform: 'translate(' + o.x + ' ' + o.y + ') scale(' + k + ')', stroke: '#7a5d00', 'stroke-width': 1.200, fill: 'none' });
      const title = S('title'); title.textContent = o.text || '(empty note)';
      g.append(p, l, title);
      break;
    }
    case 'text': {
      const L = T.layout(o);
      if (o.cover) g.appendChild(S('rect', { x: o.cover[0], y: o.cover[1], width: o.cover[2], height: o.cover[3], fill: o.coverFill || '#ffffff', transform: o.angle ? 'rotate(' + (-o.angle) + ' ' + (b.x + b.w / 2) + ' ' + (b.y + b.h / 2) + ')' : null }));
      g.appendChild(S('rect', { x: o.x, y: o.y, width: L.w, height: L.h, fill: o.bg || 'transparent', stroke: o.border || 'none', 'stroke-width': o.border ? (o.bw || 1) : 0, 'pointer-events': 'all' }));
      const t = S('text', { 'font-family': PS.fonts.css(o.font), 'font-size': L.size, 'font-weight': o.bold ? 'bold' : 'normal', 'font-style': o.italic ? 'italic' : 'normal', fill: o.color || '#000', 'xml:space': 'preserve', style: 'white-space:pre' });
      L.lines.forEach((ln, i) => {
        let x = o.x + L.pad;
        if (o.align === 'center') x = o.x + (L.w - L.widths[i]) / 2; else if (o.align === 'right') x = o.x + L.w - L.pad - L.widths[i];
        const ts = S('tspan', { x, y: o.y + L.pad + L.ascent + i * L.lh });
        ts.textContent = ln || ' ';
        t.appendChild(ts);
      });
      g.appendChild(t);
      if (o.underline) L.lines.forEach((ln, i) => {
        let x = o.x + L.pad;
        if (o.align === 'center') x = o.x + (L.w - L.widths[i]) / 2; else if (o.align === 'right') x = o.x + L.w - L.pad - L.widths[i];
        const yy = o.y + L.pad + L.ascent + i * L.lh + L.size * 0.12;
        g.appendChild(S('line', { x1: x, y1: yy, x2: x + L.widths[i], y2: yy, stroke: o.color || '#000', 'stroke-width': Math.max(0.5, L.size * 0.06) }));
      });
      break;
    }
    case 'image': {
      const im = D.images.get(o.img);
      if (im) g.appendChild(S('image', { href: im.url, x: o.x, y: o.y, width: o.w, height: o.h, preserveAspectRatio: 'none' }));
      g.appendChild(S('rect', { x: o.x, y: o.y, width: o.w, height: o.h, fill: 'transparent', stroke: im ? 'none' : '#f33', 'pointer-events': 'all' }));
      break;
    }
    case 'stamp': {
      const L = O.stampLayout(o), c = o.color || '#c92a2a';
      g.appendChild(S('rect', { x: o.x + L.border / 2, y: o.y + L.border / 2, width: o.w - L.border, height: o.h - L.border, rx: L.radius, fill: o.fill || 'rgba(255,255,255,0.01)', stroke: c, 'stroke-width': L.border, 'pointer-events': 'all' }));
      g.appendChild(S('rect', { x: o.x + L.border * 2, y: o.y + L.border * 2, width: o.w - L.border * 4, height: o.h - L.border * 4, rx: Math.max(0, L.radius - L.border * 1.5), fill: 'none', stroke: c, 'stroke-width': L.border * 0.35 }));
      const t = S('text', { x: o.x + o.w / 2, y: L.textY, 'text-anchor': 'middle', 'font-family': 'Arial, Helvetica, sans-serif', 'font-weight': 'bold', 'font-size': L.fs, fill: c });
      t.textContent = o.text || ''; g.appendChild(t);
      if (o.sub) { const s = S('text', { x: o.x + o.w / 2, y: L.subY, 'text-anchor': 'middle', 'font-family': 'Arial, Helvetica, sans-serif', 'font-size': L.subFs, fill: c }); s.textContent = o.sub; g.appendChild(s); }
      break;
    }
    case 'mark': {
      g.appendChild(S('rect', { x: o.x, y: o.y, width: o.w, height: o.h, fill: 'transparent', 'pointer-events': 'all' }));
      if (o.kind === 'dot') g.appendChild(S('ellipse', { cx: o.x + o.w / 2, cy: o.y + o.h / 2, rx: Math.min(o.w, o.h) * 0.3, ry: Math.min(o.w, o.h) * 0.3, fill: o.color || '#000' }));
      else for (const pl of O.markPath(o)) g.appendChild(S('polyline', { points: pl.map(p => p.join(',')).join(' '), fill: 'none', stroke: o.color || '#000', 'stroke-width': O.markWidth(o), 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
      break;
    }
    case 'redact': {
      g.appendChild(S('rect', { x: o.x, y: o.y, width: o.w, height: o.h, fill: 'rgba(224,49,49,0.16)', stroke: '#e03131', 'stroke-width': 1.200, 'pointer-events': 'all' }));
      break;
    }
    case 'link': {
      g.appendChild(S('rect', { x: o.x, y: o.y, width: o.w, height: o.h, fill: 'rgba(28,126,214,0.10)', stroke: '#1c7ed6', 'stroke-width': 1, 'stroke-dasharray': '4 3', 'pointer-events': 'all' }));
      const title = S('title'); title.textContent = o.url ? 'Link: ' + o.url : 'Link to page ' + ((o.page || 0) + 1);
      g.appendChild(title);
      break;
    }
    case 'field': {
      const isBtn = o.ftype === 'checkbox' || o.ftype === 'radio';
      g.appendChild(S('rect', { x: o.x, y: o.y, width: o.w, height: o.h, rx: o.ftype === 'radio' ? Math.min(o.w, o.h) / 2 : 1.500, fill: 'rgba(77,171,247,0.18)', stroke: '#1c7ed6', 'stroke-width': 0.800, 'pointer-events': 'all' }));
      if (!isBtn) {
        const fs = Math.max(5, Math.min(9, o.h * 0.6));
        const t = S('text', { x: o.x + 3, y: o.y + o.h / 2 + fs * 0.35, 'font-size': fs, 'font-family': 'Arial, sans-serif', fill: '#1864ab' });
        t.textContent = (o.name || '') + (o.ftype === 'dropdown' ? ' ▾' : o.ftype === 'signature' ? ' (signature)' : '');
        g.appendChild(t);
      }
      break;
    }
  }
  return g;
}
O.draw = drawObj;

O.paint = function (rec) {
  const svg = rec.svg;
  svg.replaceChildren();
  const gObjs = S('g', { class: 'objs' });
  for (const o of rec.pg.objs) { try { gObjs.appendChild(drawObj(o)); } catch (e) { console.warn('draw', o, e); } }
  svg.appendChild(gObjs);
  const gSel = S('g', { class: 'selg' });
  svg.appendChild(gSel);
  rec.selG = gSel;
  const gPrev = S('g', { class: 'preview' });
  svg.appendChild(gPrev);
  rec.prevG = gPrev;
  if (O.selPage === rec.pg.id) paintSel(rec);
  rec.el.classList.toggle('has-objs', rec.pg.objs.length > 0);
};

const HANDLES = { nw: [0, 0], n: [0.5, 0], ne: [1, 0], e: [1, 0.5], se: [1, 1], s: [0.5, 1], sw: [0, 1], w: [0, 0.5] };
O.handlesFor = function (o) {
  if (o.angle) return [];
  if (o.type === 'line' || o.type === 'arrow') return ['p1', 'p2'];
  if (o.type === 'text') return ['e', 'w', 'se'];
  if (o.type === 'markup' || o.type === 'note') return [];
  return Object.keys(HANDLES);
};
function paintSel(rec) {
  const g = rec.selG;
  if (!g) return;
  g.replaceChildren();
  const k = 1 / PS.view.scale;
  for (const id of O.sel) {
    const o = rec.pg.objs.find(x => x.id === id);
    if (!o) continue;
    const b = O.bbox(o);
    const grp = S('g', o.angle ? { transform: 'rotate(' + o.angle + ' ' + (b.x + b.w / 2) + ' ' + (b.y + b.h / 2) + ')' } : null);
    grp.appendChild(S('rect', { class: 'sel-box', x: b.x - 2 * k, y: b.y - 2 * k, width: b.w + 4 * k, height: b.h + 4 * k, 'stroke-width': 1.2 * k, 'stroke-dasharray': (4 * k) + ' ' + (3 * k) }));
    if (O.sel.length === 1) {
      const hs = 8 * k;
      for (const h of O.handlesFor(o)) {
        let hx, hy;
        if (h === 'p1') { hx = o.x1; hy = o.y1; } else if (h === 'p2') { hx = o.x2; hy = o.y2; }
        else { hx = b.x + HANDLES[h][0] * b.w; hy = b.y + HANDLES[h][1] * b.h; }
        grp.appendChild(S('rect', { class: 'sel-h', 'data-h': h, 'data-id': o.id, x: hx - hs / 2, y: hy - hs / 2, width: hs, height: hs, rx: hs * 0.2, 'stroke-width': 1.2 * k, style: 'cursor:' + (h.length <= 2 && h[0] !== 'p' ? h + '-resize' : 'move') }));
      }
    }
    g.appendChild(grp);
  }
}
O.paintSel = paintSel;

/* ---------- selection ---------- */
O.select = function (pageId, ids, add) {
  const prev = O.selPage;
  if (add && O.selPage === pageId) { for (const id of ids) { const i = O.sel.indexOf(id); if (i >= 0) O.sel.splice(i, 1); else O.sel.push(id); } }
  else { O.selPage = pageId; O.sel = ids.slice(); }
  if (!O.sel.length) O.selPage = null;
  for (const pid of new Set([prev, pageId])) { const rec = pid && PS.view.recs.get(pid); if (rec && rec.selG) { rec.selG.replaceChildren(); if (O.selPage === pid) paintSel(rec); } }
  PS.emit('sel:changed');
};
O.clear = function () { if (O.sel.length) O.select(null, []); };
O.selected = function () {
  const pg = O.selPage && docs.pageById(O.selPage);
  if (!pg) return [];
  return O.sel.map(id => pg.objs.find(o => o.id === id)).filter(Boolean);
};
O.find = function (pageId, id) { const pg = docs.pageById(pageId); return pg ? pg.objs.find(o => o.id === id) : null; };

/* adds an object to a page with an undo point, and selects it */
O.add = function (pg, o, label, select) {
  o.id = o.id || PS.uid('o');
  docs.change(label || 'Add ' + o.type, () => { pg.objs.push(o); }, 'page', pg.id);
  if (select !== false) O.select(pg.id, [o.id]);
  return o;
};
O.remove = function () {
  const pg = O.selPage && docs.pageById(O.selPage);
  if (!pg || !O.sel.length) return;
  const ids = new Set(O.sel);
  docs.change('Delete', () => { pg.objs = pg.objs.filter(o => !ids.has(o.id)); }, 'page', pg.id);
  O.select(null, []);
};
O.order = function (toFront) {
  const pg = O.selPage && docs.pageById(O.selPage);
  if (!pg || !O.sel.length) return;
  const ids = new Set(O.sel);
  docs.change(toFront ? 'Bring to front' : 'Send to back', () => {
    const sel = pg.objs.filter(o => ids.has(o.id)), rest = pg.objs.filter(o => !ids.has(o.id));
    pg.objs = toFront ? rest.concat(sel) : sel.concat(rest);
  }, 'page', pg.id);
  const rec = PS.view.recs.get(pg.id); if (rec) paintSel(rec);
};
let clip = null;
O.copy = function () { const s = O.selected(); if (s.length) { clip = PS.clone(s); PS.status(s.length + ' object(s) copied'); } return s.length > 0; };
O.paste = function (pg) {
  if (!clip || !clip.length) return false;
  pg = pg || PS.view.currentPage();
  if (!pg) return false;
  const copies = PS.clone(clip).map(o => { o.id = PS.uid('o'); O.move(o, 12, 12); return o; });
  clip = PS.clone(copies);
  docs.change('Paste', () => { pg.objs.push(...copies); }, 'page', pg.id);
  O.select(pg.id, copies.map(o => o.id));
  return true;
};
O.hasClip = () => !!(clip && clip.length);

PS.on('view:zoom', () => { const rec = O.selPage && PS.view.recs.get(O.selPage); if (rec) paintSel(rec); });
PS.on('doc:changed', (c) => {
  if (c.kind !== 'all') return;
  if (O.selPage && !O.selected().length) { O.sel = []; O.selPage = null; PS.emit('sel:changed'); }
});
PS.on('fonts:changed', () => { for (const rec of PS.view.recs.values()) O.paint(rec); });
})();
