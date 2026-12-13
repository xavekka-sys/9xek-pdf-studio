/* 9XEK PDF Studio - builds the final PDF from the virtual pages with pdf-lib */
(function () {
'use strict';
const PS = window.PS, D = PS.doc, docs = PS.docs, O = PS.objects;
const SV = PS.save = {};

const CONTENT_TYPES = { text: 1, image: 1, whiteout: 1, mark: 1 };
const ANNOT_TYPES = { markup: 1, ink: 1, rect: 1, ellipse: 1, line: 1, arrow: 1, note: 1, stamp: 1 };

SV.load = async function (bytes) {
  const L = await PS.lib.pdflib();
  const doc = await L.PDFDocument.load(bytes, { updateMetadata: false, ignoreEncryption: true, parseSpeed: L.ParseSpeeds.Fastest, throwOnInvalidObject: false });
  SV.tidy(doc, L);
  return doc;
};
/* drops cross-reference streams left over from the file that was read (they are rebuilt on save) */
SV.tidy = function (doc, L) {
  const ctx = doc.context, N = (s) => L.PDFName.of(s);
  for (const [ref, obj] of ctx.enumerateIndirectObjects()) {
    if (!(obj instanceof L.PDFRawStream) || obj.dict.get(N('Type')) !== N('XRef')) continue;
    if (!ctx.trailerInfo.Info && obj.dict.get(N('Info')) instanceof L.PDFRef) ctx.trailerInfo.Info = obj.dict.get(N('Info'));
    ctx.delete(ref);
  }
};

/* removes objects that nothing points to any more (deleted pages and their images, fonts...) */
SV.gc = function (doc, L) {
  const ctx = doc.context, seen = new Set(), stack = [];
  const push = (o) => {
    if (!o) return;
    if (o instanceof L.PDFRef) { if (seen.has(o)) return; seen.add(o); const t = ctx.lookup(o); if (t) stack.push(t); }
    else if (o instanceof L.PDFDict || o instanceof L.PDFArray || o instanceof L.PDFStream) stack.push(o);
  };
  const ti = ctx.trailerInfo || {};
  for (const k of ['Root', 'Info', 'Encrypt', 'ID']) push(ti[k]);
  while (stack.length) {
    const o = stack.pop();
    if (o instanceof L.PDFStream) stack.push(o.dict);
    else if (o instanceof L.PDFDict) { for (const [, v] of o.entries()) push(v); }
    else if (o instanceof L.PDFArray) { for (let i = 0, n = o.size(); i < n; i++) push(o.get(i)); }
  }
  let removed = 0;
  for (const [ref] of ctx.enumerateIndirectObjects()) if (!seen.has(ref)) { ctx.delete(ref); removed++; }
  return removed;
};

function materialize(page, L) {
  // copy attributes inherited from parent page-tree nodes onto the page itself, so it can be moved safely
  for (const key of ['Resources', 'MediaBox', 'CropBox', 'Rotate']) {
    const name = L.PDFName.of(key);
    if (!page.node.get(name)) { const v = page.node.getInheritableAttribute(name); if (v) page.node.set(name, v); }
  }
}
function strip(page, L) {
  for (const key of ['Contents', 'Resources', 'Annots', 'Thumb', 'B', 'AA', 'StructParents']) page.node.delete(L.PDFName.of(key));
}

/* Puts the pages in their final order inside the base document (keeps its forms, bookmarks, metadata). */
async function assemble(pages, L) {
  const baseId = (D.primary && pages.some(p => p.src === D.primary)) ? D.primary : ((pages.find(p => p.src) || {}).src || null);
  const out = new Array(pages.length);
  let doc, dropped = false;
  if (!baseId) {
    doc = await L.PDFDocument.create();
    pages.forEach((pg, k) => { out[k] = doc.addPage([pg.box[2] - pg.box[0], pg.box[3] - pg.box[1]]); });
    return { doc, pdfPages: out, baseId, dropped };
  }
  doc = await SV.load(D.sources.get(baseId).bytes);
  const orig = doc.getPages();
  for (const p of orig) materialize(p, L);
  const used = new Set(), need = new Map(), plan = new Array(pages.length);
  pages.forEach((pg, k) => {
    if (!pg.src) return;
    if (pg.src === baseId && !used.has(pg.idx)) { used.add(pg.idx); plan[k] = orig[pg.idx]; }
    else { if (!need.has(pg.src)) need.set(pg.src, []); need.get(pg.src).push([k, pg.idx]); }
  });
  for (const [srcId, list] of need) {
    const srcDoc = await SV.load(D.sources.get(srcId).bytes);
    const copies = await doc.copyPages(srcDoc, list.map(x => x[1]));
    list.forEach((x, i) => { plan[x[0]] = copies[i]; });
    adoptFields(doc, copies, L);
  }
  // rebuild the page tree as one flat list in the new order
  const N = (x) => L.PDFName.of(x), pagesRef = doc.catalog.get(N('Pages')), root = doc.catalog.Pages(), refs = [];
  pages.forEach((pg, k) => {
    let page = plan[k];
    if (!pg.src) { page = L.PDFPage.create(doc); page.setSize(pg.box[2] - pg.box[0], pg.box[3] - pg.box[1]); }
    page.node.setParent(pagesRef);
    refs.push(page.ref);
  });
  root.set(N('Kids'), doc.context.obj(refs));
  root.set(N('Count'), L.PDFNumber.of(refs.length));
  doc.pageCount = undefined;
  doc.pageCache.invalidate();
  const final = doc.getPages();
  if (final.length !== pages.length) throw new Error('The page list could not be rebuilt');
  orig.forEach((p, i) => { if (!used.has(i)) { strip(p, L); dropped = true; } });
  if (orig.length !== pages.length || pages.some((pg, k) => pg.src !== baseId || pg.idx !== k)) dropped = true;   // old tree nodes are left over
  return { doc, pdfPages: final, baseId, dropped };
}
/* form fields that came in with pages from another file are added to this document's form */
function adoptFields(doc, copies, L) {
  try {
    const N = (s) => L.PDFName.of(s), ctx = doc.context;
    const roots = new Set();
    for (const page of copies) {
      const annots = page.node.Annots();
      if (!annots) continue;
      for (let i = 0; i < annots.size(); i++) {
        let ref = annots.get(i), d = ctx.lookup(ref);
        if (!(ref instanceof L.PDFRef) || !(d instanceof L.PDFDict)) continue;
        const st = d.get(N('Subtype'));
        if (!st || st !== N('Widget')) continue;
        let guard = 0;
        while (d.get(N('Parent')) instanceof L.PDFRef && guard++ < 20) { ref = d.get(N('Parent')); d = ctx.lookup(ref); if (!(d instanceof L.PDFDict)) break; }
        roots.add(ref);
      }
    }
    if (!roots.size) return;
    const acro = doc.catalog.getOrCreateAcroForm();
    const fields = acro.dict.lookup(N('Fields'), L.PDFArray);
    const have = new Set(); for (let i = 0; i < fields.size(); i++) have.add(fields.get(i));
    for (const r of roots) if (!have.has(r)) fields.push(r);
  } catch (e) { console.warn('adoptFields', e); }
}

/* ---------- drawing environment ---------- */
function makeEnv(doc, L) {
  const env = { doc, L, ctx: doc.context, fonts: new Map(), images: new Map(), charsets: new Map(), warnings: new Set(), fontkitReady: false, customUsed: [], noSubset: false };
  env.font = async function (key, bold, italic) {
    const id = key + '|' + (bold ? 'b' : '') + (italic ? 'i' : '');
    if (env.fonts.has(id)) return env.fonts.get(id);
    let f;
    if (PS.fonts.isCustom(key)) {
      if (!env.fontkitReady) { doc.registerFontkit(await PS.lib.fontkit()); env.fontkitReady = true; }
      const cid = key + '|';
      if (env.fonts.has(cid)) f = env.fonts.get(cid);
      else {
        const rec = PS.fonts.custom.get(key);
        const subset = !env.noSubset && rec.subsetOk !== false;
        f = await doc.embedFont(rec.bytes, { subset });
        f.__custom = true; env.fonts.set(cid, f);
        env.customUsed.push({ rec, subset });
      }
    } else f = await doc.embedFont(L.StandardFonts[PS.fonts.std(key, bold, italic)]);
    env.fonts.set(id, f);
    return f;
  };
  /* standard PDF fonts only know Western characters; anything else is replaced and reported */
  env.safe = function (font, str) {
    if (font.__custom) return str.replace(/\t/g, '    ');
    let set = env.charsets.get(font);
    if (!set) { set = new Set(font.getCharacterSet()); env.charsets.set(font, set); }
    let out = '';
    for (const ch of str.replace(/\t/g, '    ')) {
      if (set.has(ch.codePointAt(0))) out += ch;
      else { out += '?'; env.warnings.add('Some characters are not in the built-in PDF fonts and were replaced by "?". Pick a loaded or system font for that text.'); }
    }
    return out;
  };
  env.image = async function (id) {
    if (env.images.has(id)) return env.images.get(id);
    const rec = D.images.get(id);
    if (!rec) return null;
    const im = rec.mime === 'image/jpeg' ? await doc.embedJpg(rec.bytes) : await doc.embedPng(rec.bytes);
    env.images.set(id, im);
    return im;
  };
  return env;
}

/* Collects PDF operators for one target (page content, or the appearance of one annotation). */
class Painter {
  constructor(env, pg, node) {
    this.env = env; this.L = env.L; this.inv = docs.inverse(pg); this.ops = [];
    this.node = node;                      // page node when drawing straight onto a page
    this.res = { ExtGState: {}, Font: {}, XObject: {} }; this.n = 0;
    this.names = new Map();
    this.box = [Infinity, Infinity, -Infinity, -Infinity];
  }
  pt(x, y) { const p = PS.geom.apply(this.inv, x, y); const b = this.box; if (p[0] < b[0]) b[0] = p[0]; if (p[1] < b[1]) b[1] = p[1]; if (p[0] > b[2]) b[2] = p[0]; if (p[1] > b[3]) b[3] = p[1]; return p; }
  vec(x, y) { return PS.geom.applyVec(this.inv, x, y); }
  gs(spec) {
    const d = this.env.ctx.obj(spec);
    if (this.node) return this.node.newExtGState('GS', d);
    const k = 'GS' + (this.n++); this.res.ExtGState[k] = d; return this.L.PDFName.of(k);
  }
  fontName(font) {
    if (this.names.has(font.ref)) return this.names.get(font.ref);
    let name;
    if (this.node) name = this.node.newFontDictionary(font.name, font.ref);
    else { const k = 'F' + (this.n++); this.res.Font[k] = font.ref; name = this.L.PDFName.of(k); }
    this.names.set(font.ref, name);
    return name;
  }
  xobj(ref) {
    if (this.names.has(ref)) return this.names.get(ref);
    let name;
    if (this.node) name = this.node.newXObject('Im', ref);
    else { const k = 'Im' + (this.n++); this.res.XObject[k] = ref; name = this.L.PDFName.of(k); }
    this.names.set(ref, name);
    return name;
  }
  color(hex) { const c = PS.hexToRgb(hex); return this.L.rgb(c[0], c[1], c[2]); }
  begin(opacity, blend) {
    const L = this.L; this.ops.push(L.pushGraphicsState());
    if ((opacity != null && opacity < 1) || blend) {
      const spec = { Type: 'ExtGState' };
      if (opacity != null && opacity < 1) { spec.ca = opacity; spec.CA = opacity; }
      if (blend) spec.BM = blend;
      this.ops.push(L.setGraphicsState(this.gs(spec)));
    }
  }
  end() { this.ops.push(this.L.popGraphicsState()); }
  poly(points, close) {
    const L = this.L;
    points.forEach((p, i) => { const u = this.pt(p[0], p[1]); this.ops.push(i ? L.lineTo(u[0], u[1]) : L.moveTo(u[0], u[1])); });
    if (close) this.ops.push(L.closePath());
  }
  paint(fill, stroke, sw, extra) {
    const L = this.L;
    if (fill) this.ops.push(L.setFillingColor(this.color(fill)));
    if (stroke) {
      this.ops.push(L.setStrokingColor(this.color(stroke)), L.setLineWidth(sw || 1));
      if (extra && extra.round) this.ops.push(L.setLineCap(1), L.setLineJoin(1));
      if (extra && extra.dash) this.ops.push(L.setDashPattern(extra.dash, 0));
      const g = (sw || 1) / 2 + 1, b = this.box; b[0] -= g; b[1] -= g; b[2] += g; b[3] += g;
    }
    this.ops.push(fill && stroke ? L.fillAndStroke() : fill ? L.fill() : stroke ? L.stroke() : L.endPath());
  }
  rect(x, y, w, h) { this.poly([[x, y], [x + w, y], [x + w, y + h], [x, y + h]], true); }
  /* rounded rectangle / ellipse via Bezier corners, in view space with an optional rotation */
  round(x, y, w, h, r, rot) {
    const L = this.L, k = 0.5523, T = rot || ((px, py) => [px, py]);
    r = Math.min(r, w / 2, h / 2);
    const P = (px, py) => { const q = T(px, py); return this.pt(q[0], q[1]); };
    const mv = (px, py) => { const u = P(px, py); this.ops.push(L.moveTo(u[0], u[1])); };
    const ln = (px, py) => { const u = P(px, py); this.ops.push(L.lineTo(u[0], u[1])); };
    const cv = (a, b, c, d, e, f) => { const u = P(a, b), v = P(c, d), z = P(e, f); this.ops.push(L.appendBezierCurve(u[0], u[1], v[0], v[1], z[0], z[1])); };
    const rx = r, ry = r;
    mv(x + rx, y); ln(x + w - rx, y);
    cv(x + w - rx + rx * k, y, x + w, y + ry - ry * k, x + w, y + ry); ln(x + w, y + h - ry);
    cv(x + w, y + h - ry + ry * k, x + w - rx + rx * k, y + h, x + w - rx, y + h); ln(x + rx, y + h);
    cv(x + rx - rx * k, y + h, x, y + h - ry + ry * k, x, y + h - ry); ln(x, y + ry);
    cv(x, y + ry - ry * k, x + rx - rx * k, y, x + rx, y);
    this.ops.push(L.closePath());
  }
  ellipse(cx, cy, rx, ry) {
    const L = this.L, k = 0.5523;
    const P = (px, py) => this.pt(px, py);
    const cv = (a, b, c, d, e, f) => { const u = P(a, b), v = P(c, d), z = P(e, f); this.ops.push(L.appendBezierCurve(u[0], u[1], v[0], v[1], z[0], z[1])); };
    const s = P(cx + rx, cy); this.ops.push(L.moveTo(s[0], s[1]));
    cv(cx + rx, cy + ry * k, cx + rx * k, cy + ry, cx, cy + ry);
    cv(cx - rx * k, cy + ry, cx - rx, cy + ry * k, cx - rx, cy);
    cv(cx - rx, cy - ry * k, cx - rx * k, cy - ry, cx, cy - ry);
    cv(cx + rx * k, cy - ry, cx + rx, cy - ry * k, cx + rx, cy);
    this.ops.push(L.closePath());
  }
  /* text along a direction: (x, y) = start of the baseline in view space, dir = view-space unit vector */
  text(font, size, hex, str, x, y, dx, dy, mode) {
    const L = this.L, s = this.env.safe(font, str);
    if (!s) return;
    const u = this.pt(x, y), ex = this.vec(dx, dy), up = this.vec(dy, -dx);
    this.ops.push(L.beginText(), L.setFontAndSize(this.fontName(font), size));
    if (hex) this.ops.push(L.setFillingColor(this.color(hex)));
    if (mode != null) this.ops.push(L.setTextRenderingMode(mode));
    this.ops.push(L.setTextMatrix(ex[0], ex[1], up[0], up[1], u[0], u[1]), L.showText(font.encodeText(s)), L.endText());
    const w = font.widthOfTextAtSize(s, size); this.pt(x + dx * w, y + dy * w); this.pt(x + dy * size, y - dx * size);
  }
  rectUser() { const b = this.box; return isFinite(b[0]) ? [b[0], b[1], b[2], b[3]] : [0, 0, 0, 0]; }
}

/* rotation helper for objects with an angle (degrees clockwise in view space, about the box centre) */
function rotator(o) {
  const a = (o.angle || 0) * Math.PI / 180, b = O.bbox(o), cx = b.x + b.w / 2, cy = b.y + b.h / 2, c = Math.cos(a), s = Math.sin(a);
  return { c, s, map: (x, y) => [cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c] };
}

/* Emits the drawing operators for one object. */
async function paintObject(p, o) {
  const L = p.L, env = p.env;
  switch (o.type) {
    case 'rect': case 'whiteout': {
      p.begin(o.opacity);
      p.rect(o.x, o.y, o.w, o.h);
      p.paint(o.fill || (o.type === 'whiteout' ? '#ffffff' : null), o.type === 'whiteout' ? null : o.stroke, o.sw);
      p.end(); break;
    }
    case 'ellipse': p.begin(o.opacity); p.ellipse(o.x + o.w / 2, o.y + o.h / 2, o.w / 2, o.h / 2); p.paint(o.fill, o.stroke, o.sw); p.end(); break;
    case 'line': case 'arrow': {
      p.begin(o.opacity);
      let ex = o.x2, ey = o.y2, head = null;
      if (o.type === 'arrow') { head = O.arrowHead(o); ex = (head[1][0] + head[2][0]) / 2; ey = (head[1][1] + head[2][1]) / 2; }
      p.poly([[o.x1, o.y1], [ex, ey]]);
      p.paint(null, o.stroke, o.sw, { round: true, dash: o.dash ? [o.sw * 3, o.sw * 2.5] : null });
      if (head) { p.poly(head, true); p.paint(o.stroke, null); }
      if (o.label) {
        const f = await env.font('Helvetica'), size = 9, w = f.widthOfTextAtSize(env.safe(f, o.label), size);
        p.text(f, size, o.stroke, o.label, (o.x1 + o.x2) / 2 - w / 2, (o.y1 + o.y2) / 2 - 4, 1, 0);
      }
      p.end(); break;
    }
    case 'ink': {
      p.begin(o.opacity);
      for (const path of o.paths) {
        let last = null;
        for (const s of O.inkSegs(path)) {
          if (s[0] === 'M') { const u = p.pt(s[1], s[2]); p.ops.push(L.moveTo(u[0], u[1])); last = [s[1], s[2]]; }
          else if (s[0] === 'L') { const u = p.pt(s[1], s[2]); p.ops.push(L.lineTo(u[0], u[1])); last = [s[1], s[2]]; }
          else {
            const c1 = [last[0] + 2 / 3 * (s[1] - last[0]), last[1] + 2 / 3 * (s[2] - last[1])];
            const c2 = [s[3] + 2 / 3 * (s[1] - s[3]), s[4] + 2 / 3 * (s[2] - s[4])];
            const a = p.pt(c1[0], c1[1]), b = p.pt(c2[0], c2[1]), c = p.pt(s[3], s[4]);
            p.ops.push(L.appendBezierCurve(a[0], a[1], b[0], b[1], c[0], c[1])); last = [s[3], s[4]];
          }
        }
      }
      p.paint(null, o.stroke, o.sw || 1.5, { round: true });
      p.end(); break;
    }
    case 'markup': {
      if (o.kind === 'highlight') {
        p.begin(o.opacity, 'Multiply');
        for (const q of o.quads) p.rect(q[0], q[1], q[2], q[3]);
        p.paint(o.color, null);
      } else {
        p.begin(o.opacity);
        for (const q of o.quads) {
          const lw = Math.max(0.7, q[3] * 0.07);
          if (o.kind === 'squiggly') { p.poly(O.squiggle(q)); p.paint(null, o.color, lw * 0.8); }
          else { const yy = o.kind === 'strike' ? q[1] + q[3] * 0.55 : q[1] + q[3] - lw; p.poly([[q[0], yy], [q[0] + q[2], yy]]); p.paint(null, o.color, lw); }
        }
      }
      p.end(); break;
    }
    case 'note': {
      p.begin(1);
      const k = 1, x = o.x, y = o.y;
      p.poly([[x + 2 * k, y + 2 * k], [x + 18 * k, y + 2 * k], [x + 18 * k, y + 14 * k], [x + 9 * k, y + 14 * k], [x + 5 * k, y + 18 * k], [x + 5 * k, y + 14 * k], [x + 2 * k, y + 14 * k]], true);
      p.paint(o.color || '#ffd43b', '#7a5d00', 1);
      p.poly([[x + 5.5, y + 6], [x + 14.5, y + 6]]); p.paint(null, '#7a5d00', 1.2);
      p.poly([[x + 5.5, y + 9.5], [x + 11.5, y + 9.5]]); p.paint(null, '#7a5d00', 1.2);
      p.end(); break;
    }
    case 'text': {
      const Lo = PS.text.layout(o), font = await env.font(o.font, o.bold, o.italic), R = rotator(o);
      if (o.cover) { p.begin(1); p.rect(o.cover[0], o.cover[1], o.cover[2], o.cover[3]); p.paint(o.coverFill || '#ffffff', null); p.end(); }
      p.begin(o.opacity);
      if (o.bg || o.border) {
        p.poly([R.map(o.x, o.y), R.map(o.x + Lo.w, o.y), R.map(o.x + Lo.w, o.y + Lo.h), R.map(o.x, o.y + Lo.h)], true);
        p.paint(o.bg, o.border, o.bw || 1);
      }
      for (let i = 0; i < Lo.lines.length; i++) {
        const line = Lo.lines[i];
        if (!line) continue;
        const s = env.safe(font, line), w = font.widthOfTextAtSize(s, Lo.size);
        let x = o.x + Lo.pad;
        if (o.align === 'center') x = o.x + (Lo.w - w) / 2; else if (o.align === 'right') x = o.x + Lo.w - Lo.pad - w;
        const by = o.y + Lo.pad + Lo.ascent + i * Lo.lh, st = R.map(x, by);
        p.text(font, Lo.size, o.color || '#000000', line, st[0], st[1], R.c, R.s);
        if (o.underline) { const uy = by + Lo.size * 0.12; p.poly([R.map(x, uy), R.map(x + w, uy)]); p.paint(null, o.color || '#000000', Math.max(0.5, Lo.size * 0.06)); }
      }
      p.end(); break;
    }
    case 'image': {
      const im = await env.image(o.img);
      if (!im) break;
      const R = rotator(o), org = R.map(o.x, o.y + o.h), u = p.pt(org[0], org[1]);
      const ex = p.vec(R.c, R.s), up = p.vec(R.s, -R.c);
      for (const c of [[o.x, o.y], [o.x + o.w, o.y], [o.x + o.w, o.y + o.h]]) { const q = R.map(c[0], c[1]); p.pt(q[0], q[1]); }
      p.begin(o.opacity);
      p.ops.push(L.concatTransformationMatrix(ex[0] * o.w, ex[1] * o.w, up[0] * o.h, up[1] * o.h, u[0], u[1]), L.drawObject(p.xobj(im.ref)));
      p.end(); break;
    }
    case 'stamp': {
      const S2 = O.stampLayout(o), R = rotator(o), c = o.color || '#c92a2a';
      const bold = await env.font('Helvetica', true), reg = await env.font('Helvetica');
      p.begin(o.opacity);
      p.round(o.x + S2.border / 2, o.y + S2.border / 2, o.w - S2.border, o.h - S2.border, S2.radius, R.map); p.paint(null, c, S2.border);
      p.round(o.x + S2.border * 2, o.y + S2.border * 2, o.w - S2.border * 4, o.h - S2.border * 4, Math.max(0, S2.radius - S2.border * 1.5), R.map); p.paint(null, c, S2.border * 0.35);
      const tw = bold.widthOfTextAtSize(env.safe(bold, o.text || ''), S2.fs), st = R.map(o.x + o.w / 2 - tw / 2, S2.textY);
      p.text(bold, S2.fs, c, o.text || '', st[0], st[1], R.c, R.s);
      if (o.sub) { const sw = reg.widthOfTextAtSize(env.safe(reg, o.sub), S2.subFs), s2 = R.map(o.x + o.w / 2 - sw / 2, S2.subY); p.text(reg, S2.subFs, c, o.sub, s2[0], s2[1], R.c, R.s); }
      p.end(); break;
    }
    case 'mark': {
      const R = rotator(o);
      p.begin(o.opacity);
      if (o.kind === 'dot') { const r = Math.min(o.w, o.h) * 0.3; p.ellipse(o.x + o.w / 2, o.y + o.h / 2, r, r); p.paint(o.color || '#000000', null); }
      else for (const pl of O.markPath(o)) { p.poly(pl.map(q => R.map(q[0], q[1]))); p.paint(null, o.color || '#000000', O.markWidth(o), { round: true }); }
      p.end(); break;
    }
  }
}

/* ---------- annotations ---------- */
function pdfDate(d) {
  const z = (n) => String(n).padStart(2, '0');
  return 'D:' + d.getUTCFullYear() + z(d.getUTCMonth() + 1) + z(d.getUTCDate()) + z(d.getUTCHours()) + z(d.getUTCMinutes()) + z(d.getUTCSeconds()) + 'Z';
}
function addAnnot(page, dict) {
  const L = PS.save.L, ctx = page.doc.context;
  const ref = ctx.register(dict);
  let annots = page.node.Annots();
  if (!annots) { annots = ctx.obj([]); page.node.set(L.PDFName.of('Annots'), annots); }
  annots.push(ref);
  return ref;
}
async function annotObject(env, pg, page, o) {
  const L = env.L, ctx = env.ctx, N = (s) => L.PDFName.of(s);
  const p = new Painter(env, pg, null);
  await paintObject(p, o);
  const r = p.rectUser();
  const rgb = PS.hexToRgb(o.color || o.stroke || '#ffd43b');
  const spec = {
    Type: 'Annot', Rect: r, F: 4, P: page.ref, C: rgb,
    M: L.PDFString.of(pdfDate(new Date())), NM: L.PDFString.of(o.id),
    T: L.PDFHexString.fromText(PS.settings.get('author', 'Author')),
  };
  const contents = o.type === 'note' ? o.text : o.type === 'markup' ? (o.note || '') : o.type === 'stamp' ? o.text : (o.note || '');
  if (contents) spec.Contents = L.PDFHexString.fromText(contents);
  if (o.opacity != null && o.opacity < 1) spec.CA = o.opacity;
  const U = (x, y) => PS.geom.apply(p.inv, x, y);
  switch (o.type) {
    case 'markup': {
      spec.Subtype = { highlight: 'Highlight', underline: 'Underline', strike: 'StrikeOut', squiggly: 'Squiggly' }[o.kind];
      const qp = [];
      for (const q of o.quads) {
        const c = [U(q[0], q[1]), U(q[0] + q[2], q[1]), U(q[0], q[1] + q[3]), U(q[0] + q[2], q[1] + q[3])];
        // order: top-left, top-right, bottom-left, bottom-right (as seen with the text upright)
        c.sort((a, b) => b[1] - a[1] || a[0] - b[0]);
        const top = c.slice(0, 2).sort((a, b) => a[0] - b[0]), bot = c.slice(2).sort((a, b) => a[0] - b[0]);
        qp.push(top[0][0], top[0][1], top[1][0], top[1][1], bot[0][0], bot[0][1], bot[1][0], bot[1][1]);
      }
      spec.QuadPoints = qp;
      break;
    }
    case 'ink': {
      spec.Subtype = 'Ink';
      spec.InkList = o.paths.map(path => { const a = []; for (let i = 0; i < path.length; i += 2) { const u = U(path[i], path[i + 1]); a.push(u[0], u[1]); } return a; });
      spec.BS = { W: o.sw || 1.5, LC: 1 };
      break;
    }
    case 'rect': case 'ellipse':
      spec.Subtype = o.type === 'rect' ? 'Square' : 'Circle';
      spec.BS = { W: o.sw || 0 };
      if (o.fill) spec.IC = PS.hexToRgb(o.fill);
      if (!o.stroke) spec.C = [];
      break;
    case 'line': case 'arrow': {
      spec.Subtype = 'Line';
      const a = U(o.x1, o.y1), b = U(o.x2, o.y2);
      spec.L = [a[0], a[1], b[0], b[1]];
      spec.LE = ['None', o.type === 'arrow' ? 'ClosedArrow' : 'None'];
      spec.BS = { W: o.sw || 1 };
      spec.IC = rgb;
      if (o.label) spec.Contents = L.PDFHexString.fromText(o.label);
      break;
    }
    case 'note':
      spec.Subtype = 'Text'; spec.Name = 'Comment'; spec.Open = false; spec.F = 28;   // print + no zoom + no rotate
      break;
    case 'stamp':
      spec.Subtype = 'Stamp'; spec.Name = String(o.text || 'Stamp').replace(/[^A-Za-z0-9]/g, '') || 'Stamp';
      break;
  }
  const res = {};
  for (const k of ['ExtGState', 'Font', 'XObject']) if (Object.keys(p.res[k]).length) res[k] = p.res[k];
  const ap = ctx.formXObject(p.ops, { BBox: r, Resources: res });
  spec.AP = { N: ctx.register(ap) };
  const dict = ctx.obj(spec);
  void N;
  addAnnot(page, dict);
}
function linkObject(env, pg, page, o, pdfPages, pages) {
  const L = env.L, ctx = env.ctx, inv = docs.inverse(pg);
  const r = PS.geom.rectToUser(inv, o.x, o.y, o.w, o.h);
  const spec = { Type: 'Annot', Subtype: 'Link', Rect: [r[0], r[1], r[0] + r[2], r[1] + r[3]], Border: [0, 0, 0], F: 4, P: page.ref };
  if (o.url) spec.A = { Type: 'Action', S: 'URI', URI: L.PDFString.of(o.url) };
  else {
    let k = o.pageId ? pages.findIndex(x => x.id === o.pageId) : -1;
    if (k < 0) k = PS.clamp(o.page || 0, 0, pdfPages.length - 1);
    spec.Dest = [pdfPages[k].ref, 'Fit'];
  }
  addAnnot(page, ctx.obj(spec));
}

/* ---------- form fields ---------- */
function freeName(form, name, taken) {
  let n = name || 'Field', i = 2;
  while (form.getFieldMaybe(n) || taken.has(n)) n = (name || 'Field') + '_' + (i++);
  taken.add(n);
  return n;
}
function fieldObject(env, pg, page, o, st) {
  const L = env.L, form = env.doc.getForm(), inv = docs.inverse(pg);
  const r = PS.geom.rectToUser(inv, o.x, o.y, o.w, o.h);
  const box = { x: r[0], y: r[1], width: r[2], height: r[3], borderWidth: 0.75, borderColor: L.rgb(0.45, 0.45, 0.5), backgroundColor: L.rgb(1, 1, 1) };
  if (o.ftype === 'radio') {
    const g = o.group || 'Group1';
    let rg = st.radios.get(g);
    if (!rg) { rg = form.createRadioGroup(freeName(form, g, st.taken)); st.radios.set(g, rg); st.radioVals.set(g, new Set()); }
    let v = o.exportValue || 'Choice', i = 2;
    while (st.radioVals.get(g).has(v)) v = (o.exportValue || 'Choice') + (i++);
    st.radioVals.get(g).add(v);
    rg.addOptionToPage(v, page, box);
    if (o.required) rg.enableRequired();
    return;
  }
  const name = freeName(form, o.name, st.taken);
  if (o.ftype === 'checkbox') {
    const cb = form.createCheckBox(name); cb.addToPage(page, box);
    if (o.value) cb.check();
    if (o.required) cb.enableRequired();
  } else if (o.ftype === 'dropdown') {
    const dd = form.createDropdown(name);
    dd.addOptions((o.options || []).map(s => env.safe(st.font, s)));
    dd.addToPage(page, box);
    if (o.required) dd.enableRequired();
  } else {
    const tf = form.createTextField(name);
    if (o.ftype === 'multiline') tf.enableMultiline();
    if (o.value) tf.setText(env.safe(st.font, o.value));
    tf.addToPage(page, box);
    if (o.fontSize) tf.setFontSize(o.fontSize);
    if (o.required) tf.enableRequired();
  }
}
function applyFormValues(env) {
  const L = env.L, names = Object.keys(D.form);
  if (!names.length) return;
  let form;
  try { form = env.doc.getForm(); } catch (e) { return; }
  for (const name of names) {
    const v = D.form[name];
    const f = form.getFieldMaybe(name);
    if (!f) continue;
    try {
      if (f instanceof L.PDFTextField) {
        const max = f.getMaxLength();
        let s = v == null ? '' : String(v);
        if (max != null && s.length > max) s = s.slice(0, max);
        f.setText(s);
      } else if (f instanceof L.PDFCheckBox) { if (v && v !== 'Off') f.check(); else f.uncheck(); }
      else if (f instanceof L.PDFRadioGroup) {
        try { f.select(String(v)); }
        catch (_) {
          // fall back to setting the state names directly
          const N = (s) => L.PDFName.of(s);
          f.acroField.dict.set(N('V'), N(String(v)));
          for (const w of f.acroField.getWidgets()) { const on = w.getOnValue(); w.setAppearanceState(on && on.decodeText() === String(v) ? on : N('Off')); }
        }
      } else if (f instanceof L.PDFDropdown || f instanceof L.PDFOptionList) {
        const vals = [].concat(v == null ? [] : v).map(String).filter(s => s !== '');
        if (!vals.length) f.clear(); else { const opts = f.getOptions(); const ok = vals.filter(x => opts.includes(x)); if (ok.length) f.select(f instanceof L.PDFDropdown ? ok[0] : ok); else if (f instanceof L.PDFDropdown) { f.enableEditing(); f.select(vals[0]); } }
      }
    } catch (e) { console.warn('form value', name, e); env.warnings.add('The field "' + name + '" could not be filled exactly as typed.'); }
  }
}

/* ---------- bookmarks ---------- */
function writeOutline(env, items, target) {
  const L = env.L, ctx = env.ctx, N = (s) => L.PDFName.of(s);
  // entries whose page is gone (and that have no children or web link left) are dropped
  const usable = (it) => { const n = { it, t: target(it), kids: (it.kids || []).map(usable).filter(Boolean) }; return (n.t || n.it.url || n.kids.length) ? n : null; };
  const tree = (items || []).map(usable).filter(Boolean);
  if (!tree.length) { env.doc.catalog.delete(N('Outlines')); return; }
  const rootRef = ctx.nextRef();
  const build = (nodes, parentRef) => {
    const refs = nodes.map(() => ctx.nextRef());
    let total = 0;
    nodes.forEach((n, i) => {
      const d = ctx.obj({});
      d.set(N('Title'), L.PDFHexString.fromText(n.it.title || 'Untitled'));
      d.set(N('Parent'), parentRef);
      if (i > 0) d.set(N('Prev'), refs[i - 1]);
      if (i < nodes.length - 1) d.set(N('Next'), refs[i + 1]);
      if (n.t) d.set(N('Dest'), n.it.top != null ? ctx.obj([n.t.ref, 'XYZ', null, n.it.top, null]) : ctx.obj([n.t.ref, 'Fit']));
      else if (n.it.url) d.set(N('A'), ctx.obj({ Type: 'Action', S: 'URI', URI: L.PDFString.of(n.it.url) }));
      const flags = (n.it.italic ? 1 : 0) | (n.it.bold ? 2 : 0);
      if (flags) d.set(N('F'), L.PDFNumber.of(flags));
      if (n.kids.length) { const r = build(n.kids, refs[i]); d.set(N('First'), r.first); d.set(N('Last'), r.last); d.set(N('Count'), L.PDFNumber.of(r.count)); total += r.count; }
      ctx.assign(refs[i], d);
      total++;
    });
    return { first: refs[0], last: refs[refs.length - 1], count: total };
  };
  const r = build(tree, rootRef);
  ctx.assign(rootRef, ctx.obj({ Type: 'Outlines', First: r.first, Last: r.last, Count: r.count }));
  env.doc.catalog.set(N('Outlines'), rootRef);
}

/* ---------- certificate signatures: the field, the value dictionary with room for the signature, the visible mark ---------- */
const SIG_GAP = '**********';             // stands in for the byte offsets until the file has been written
SV.SIG_GAP = SIG_GAP;
function textBytes(s) {
  s = String(s);
  if (/^[\x20-\x7e]*$/.test(s)) return Uint8Array.from(s, c => c.charCodeAt(0));
  const out = new Uint8Array(2 + s.length * 2); out[0] = 0xFE; out[1] = 0xFF;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); out[2 + i * 2] = c >> 8; out[3 + i * 2] = c & 255; }
  return out;
}
const hexOf = (b) => Array.from(b, x => x.toString(16).padStart(2, '0')).join('');

/* breaks text into lines that fit a width */
function wrapText(env, font, text, size, width) {
  const out = [];
  for (const para of String(text).split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const tryLine = line ? line + ' ' + word : word;
      if (font.widthOfTextAtSize(env.safe(font, tryLine), size) <= width || !line) line = tryLine;
      else { out.push(line); line = word; }
      while (font.widthOfTextAtSize(env.safe(font, line), size) > width && line.length > 1) {      // one very long word
        let n = line.length - 1;
        while (n > 1 && font.widthOfTextAtSize(env.safe(font, line.slice(0, n)), size) > width) n--;
        out.push(line.slice(0, n)); line = line.slice(n);
      }
    }
    out.push(line);
  }
  return out;
}
/* draws text into a box at the largest size that fits (view space) */
function fitText(p, env, font, text, box, maxSize, color, centre) {
  let size = maxSize, lines = [];
  for (; size >= 3; size -= 0.5) {
    lines = wrapText(env, font, text, size, box.w);
    if (lines.length * size * 1.22 <= box.h + 0.01) break;
  }
  const lh = size * 1.22, total = lines.length * lh;
  let y = box.y + (centre ? Math.max(0, (box.h - total) / 2) : 0) + size * 0.92;
  for (const line of lines) {
    const w = font.widthOfTextAtSize(env.safe(font, line), size);
    if (line) p.text(font, size, color, line, box.x + (centre ? Math.max(0, (box.w - w) / 2) : 0), y, 1, 0);
    y += lh;
  }
}
/* where things go inside the box of a visible signature: name (or picture) on the left when there is room, details on the right */
SV.sigLayout = function (b) {
  const pad = Math.max(1.5, Math.min(5, b.h * 0.08)), wide = b.w >= b.h * 2 && b.w >= 110;
  return {
    left: wide ? { x: b.x + pad * 1.5, y: b.y + pad, w: b.w * 0.42 - pad * 3, h: b.h - pad * 2 } : null,
    right: wide ? { x: b.x + b.w * 0.42 + pad * 0.5, y: b.y + pad, w: b.w * 0.58 - pad * 1.5, h: b.h - pad * 2 } : { x: b.x + pad, y: b.y + pad, w: b.w - pad * 2, h: b.h - pad * 2 },
    nameSize: (box) => Math.min(24, box.h * 0.6), textSize: wide ? 8.5 : 9.5,
  };
};
async function sigAppearance(env, pg, sign) {
  const p = new Painter(env, pg, null), b = sign.box, look = sign.look || {};
  const reg = await env.font('Helvetica'), bold = await env.font('Helvetica', true);
  if (look.border !== false) { p.begin(1); p.rect(b.x + 0.4, b.y + 0.4, b.w - 0.8, b.h - 0.8); p.paint(null, '#7b8698', 0.6); p.end(); }
  const { left, right, nameSize, textSize } = SV.sigLayout(b);
  // a picture placed into a part of the box, kept in proportion (centre = in the middle, otherwise top-left)
  const picture = async (id, box, centre) => {
    const im = D.images.get(id), k = Math.min(box.w / im.w, box.h / im.h), w = im.w * k, h = im.h * k;
    await paintObject(p, { type: 'image', img: im.id, x: box.x + (centre ? (box.w - w) / 2 : 0), y: box.y + (centre ? (box.h - h) / 2 : 0), w, h, opacity: 1 });
  };
  if (left) {
    if (look.image && D.images.get(look.image)) await picture(look.image, left, true);
    else if (look.nameImage && D.images.get(look.nameImage)) await picture(look.nameImage, left, true);
    else { p.begin(1); fitText(p, env, bold, sign.name, left, nameSize(left), '#111827', true); p.end(); }
  }
  // text with letters the built-in PDF fonts lack arrives as a picture of the text (see sign.js)
  if (look.linesImage && D.images.get(look.linesImage)) await picture(look.linesImage, right, false);
  else { p.begin(1); fitText(p, env, reg, (look.lines || []).join('\n'), right, textSize, '#111827', false); p.end(); }
  const r = PS.geom.rectToUser(p.inv, b.x, b.y, b.w, b.h), rect = [r[0], r[1], r[0] + r[2], r[1] + r[3]];
  const res = {};
  for (const k of ['ExtGState', 'Font', 'XObject']) if (Object.keys(p.res[k]).length) res[k] = p.res[k];
  return { rect, ref: env.ctx.register(env.ctx.formXObject(p.ops, { BBox: rect, Resources: res })) };
}
/* sign: { name, date, reason, location, contact, subFilter, mdp (0 | 1 | 2 | 3), reserve (bytes kept free for the signature),
           box: { x, y, w, h } in view space or null for an invisible signature, look: { lines, image, border } } */
async function addSignature(env, pg, page, sign) {
  const L = env.L, ctx = env.ctx, doc = env.doc, N = (s) => L.PDFName.of(s);
  const acro = doc.catalog.getOrCreateAcroForm();
  let fields = acro.dict.lookup(N('Fields'));
  if (!(fields instanceof L.PDFArray)) { fields = ctx.obj([]); acro.dict.set(N('Fields'), fields); }
  const taken = new Set();
  for (let i = 0; i < fields.size(); i++) {
    const f = ctx.lookup(fields.get(i)), t = f instanceof L.PDFDict ? f.lookup(N('T')) : null;
    if (t && t.decodeText) { try { taken.add(t.decodeText()); } catch (_) {} }
  }
  let n = 1; while (taken.has('Signature' + n)) n++;

  const strings = { M: pdfDate(sign.date), Name: sign.name };
  if (sign.reason) strings.Reason = sign.reason;
  if (sign.location) strings.Location = sign.location;
  if (sign.contact) strings.ContactInfo = sign.contact;
  const sig = ctx.obj({ Type: 'Sig', Filter: 'Adobe.PPKLite', SubFilter: sign.subFilter });
  sig.set(N('ByteRange'), ctx.obj([0, N(SIG_GAP), N(SIG_GAP), N(SIG_GAP)]));
  sig.set(N('Contents'), L.PDFHexString.of('0'.repeat(sign.reserve * 2)));
  for (const k of Object.keys(strings)) sig.set(N(k), L.PDFHexString.of(hexOf(textBytes(strings[k]))));
  if (sign.mdp) sig.set(N('Reference'), ctx.obj([{ Type: 'SigRef', TransformMethod: 'DocMDP', DigestMethod: 'SHA256', TransformParams: { Type: 'TransformParams', P: sign.mdp, V: '1.2' } }]));
  const sigRef = ctx.register(sig);

  let rect = [0, 0, 0, 0], apRef;
  if (sign.box) { const a = await sigAppearance(env, pg, sign); rect = a.rect; apRef = a.ref; }
  else apRef = ctx.register(ctx.formXObject([], { BBox: [0, 0, 0, 0] }));
  const widget = ctx.obj({ Type: 'Annot', Subtype: 'Widget', FT: 'Sig', Rect: rect, F: 132, P: page.ref, V: sigRef, AP: { N: apRef } });
  widget.set(N('T'), L.PDFString.of('Signature' + n));
  const wRef = addAnnot(page, widget);
  fields.push(wRef);
  acro.dict.set(N('SigFlags'), L.PDFNumber.of(3));
  if (sign.mdp) doc.catalog.set(N('Perms'), ctx.obj({ DocMDP: sigRef }));
  return { sigRef, sig, strings, field: 'Signature' + n };
}
/* in a password-protected file every text value is encrypted, except the signature itself */
function encryptSigStrings(doc, L, made) {
  const sec = doc.context.security;
  if (!sec) return;
  const fn = sec.getEncryptFn(made.sigRef.objectNumber, made.sigRef.generationNumber);
  for (const k of Object.keys(made.strings)) made.sig.set(L.PDFName.of(k), L.PDFHexString.of(hexOf(fn(textBytes(made.strings[k])))));
}
/* Signatures already in a file stop being valid as soon as the file is rewritten, so they are taken out
   (leaving them in would show every reader a broken signature). Returns how many were removed. */
function dropSignatures(doc, L) {
  const N = (s) => L.PDFName.of(s), ctx = doc.context;
  const acro = doc.catalog.lookup(N('AcroForm'));
  if (!(acro instanceof L.PDFDict)) return 0;
  const fields = acro.lookup(N('Fields'));
  if (!(fields instanceof L.PDFArray)) return 0;
  const gone = new Set(), seen = new Set();
  let count = 0;
  const isSigned = (d, ft) => (d.get(N('FT')) || ft) === N('Sig') && !!d.get(N('V'));
  const visit = (arr, ft, top) => {
    for (let i = arr.size() - 1; i >= 0; i--) {
      const ref = arr.get(i), d = ctx.lookup(ref);
      if (!(d instanceof L.PDFDict) || seen.has(d)) continue;
      seen.add(d);
      const myFt = d.get(N('FT')) || ft, kids = d.lookup(N('Kids'));
      if (isSigned(d, ft)) {
        count++;
        const v = d.get(N('V'));
        if (v instanceof L.PDFRef) ctx.delete(v);
        gone.add(ref);
        if (kids instanceof L.PDFArray) for (let k = 0; k < kids.size(); k++) gone.add(kids.get(k));
        arr.remove(i);
        void top;
      } else if (kids instanceof L.PDFArray) visit(kids, myFt, false);
    }
  };
  visit(fields, null, true);
  if (!count) return 0;
  for (const page of doc.getPages()) {
    const annots = page.node.Annots();
    if (!annots) continue;
    for (let i = annots.size() - 1; i >= 0; i--) if (gone.has(annots.get(i))) annots.remove(i);
  }
  for (const r of gone) if (r instanceof L.PDFRef) ctx.delete(r);
  doc.catalog.delete(N('Perms'));
  acro.delete(N('SigFlags'));
  return count;
}
/* does the newest cross-reference section of a file use the compact (stream) form? An update must use the same form. */
function usesXrefStream(bytes) {
  const tail = new TextDecoder('latin1').decode(bytes.subarray(Math.max(0, bytes.length - 2048)));
  const m = /startxref\s+(\d+)\s*%%EOF\s*$/.exec(tail) || /startxref\s+(\d+)/.exec(tail.slice(tail.lastIndexOf('startxref')));
  if (!m) return false;
  const at = +m[1];
  return new TextDecoder('latin1').decode(bytes.subarray(at, at + 8)).trim().slice(0, 4) !== 'xref';
}
/* Adds a signature to the file as it was opened, without rewriting it: the new objects are appended,
   so everything that was there before (including earlier signatures) stays byte for byte the same.
   Returns the complete file, still with the empty space where the signature goes. */
SV.signAppend = async function (sign) {
  const L = SV.L = await PS.lib.pdflib();
  const src = D.sources.get(D.primary);
  if (!src || src.encrypted) throw new Error('This file cannot be extended in place');
  const doc = await L.PDFDocument.load(src.orig, { forIncrementalUpdate: true, updateMetadata: false, throwOnInvalidObject: false });
  const snap = doc.context.snapshot;
  if (!snap) throw new Error('This file cannot be extended in place');
  const pages = doc.getPages();
  if (pages.length !== D.pages.length) throw new Error('The page list does not match the file');
  const env = makeEnv(doc, L);
  const k = Math.max(0, sign.pageId ? docs.indexOf(sign.pageId) : 0);
  const made = await addSignature(env, D.pages[k], pages[k], sign);
  const add = await doc.saveIncremental(snap, { useObjectStreams: usesXrefStream(src.orig) });
  const out = new Uint8Array(src.orig.length + add.length);
  out.set(src.orig); out.set(add, src.orig.length);
  SV.lastWarnings = Array.from(env.warnings);
  SV.lastSign = { objectNumber: made.sigRef.objectNumber, field: made.field, mode: 'append' };
  return out;
};

/* ---------- the build ---------- */
/*
  opts.pageIds   only these pages (extract / split)
  opts.flatten   draw comments into the page instead of keeping them as annotations
  opts.flattenForm  turn form fields into plain page content
  opts.noSecurity   never encrypt (used for internal working copies)
  opts.skip      object types to leave out (e.g. { redact: 1 })
  opts.sign      add a certificate signature field with room for the signature (see addSignature); the caller fills it in
  Returns Uint8Array.
*/
SV.build = async function (opts) {
  opts = opts || {};
  const L = SV.L = await PS.lib.pdflib();
  const pages = opts.pageIds ? opts.pageIds.map(id => docs.pageById(id)).filter(Boolean) : D.pages;
  if (!pages.length) throw new Error('There are no pages to save');
  const { doc, pdfPages, baseId, dropped } = await assemble(pages, L);
  const env = makeEnv(doc, L);
  const fieldState = { radios: new Map(), radioVals: new Map(), taken: new Set(), font: null };
  const oldSigs = dropSignatures(doc, L);
  if (oldSigs && !opts.quiet) env.warnings.add('The digital signature' + (oldSigs > 1 ? 's' : '') + ' that ' + (oldSigs > 1 ? 'were' : 'was') + ' in this document cannot stay valid once the file is changed, so ' + (oldSigs > 1 ? 'they were' : 'it was') + ' left out of the new copy.');

  for (let k = 0; k < pages.length; k++) {
    const pg = pages[k], page = pdfPages[k];
    if (pg.src) {
      const total = docs.rot(pg);
      if (pg.rot) page.setRotation(L.degrees(total));
      if (pg.crop) { const c = pg.crop; page.setCropBox(c[0], c[1], c[2] - c[0], c[3] - c[1]); }
    }
    if (!pg.objs.length) continue;
    // comments keep their place in the stacking order: anything below a content object is drawn into the page
    let lastContent = -1;
    pg.objs.forEach((o, i) => { if (CONTENT_TYPES[o.type]) lastContent = i; });
    let painter = null;
    const flush = () => { if (painter && painter.ops.length) page.pushOperators(...painter.ops); painter = null; };
    const under = [];
    for (let i = 0; i < pg.objs.length; i++) {
      const o = pg.objs[i];
      if (opts.skip && opts.skip[o.type]) continue;
      if (o.type === 'redact') continue;
      if (o.type === 'link') { linkObject(env, pg, page, o, pdfPages, pages); continue; }
      if (o.type === 'field') {
        if (!fieldState.font) fieldState.font = await env.font('Helvetica');
        try { fieldObject(env, pg, page, o, fieldState); } catch (e) { console.warn(e); env.warnings.add('A form field could not be created: ' + e.message); }
        continue;
      }
      if (ANNOT_TYPES[o.type] && !opts.flatten && i > lastContent) { await annotObject(env, pg, page, o); continue; }
      if (o.under) { under.push(o); continue; }
      if (!painter) painter = new Painter(env, pg, page.node);
      await paintObject(painter, o);
      if (painter.ops.length > 4000) { flush(); }
    }
    flush();
    if (under.length) {
      // watermarks / backgrounds that go behind the page content
      page.node.normalize();
      const up = new Painter(env, pg, page.node);
      for (const o of under) await paintObject(up, o);
      const stream = L.PDFContentStream.of(env.ctx.obj({}), [L.pushGraphicsState(), ...up.ops, L.popGraphicsState()]);
      const ref = env.ctx.register(stream);
      const contents = page.node.Contents();
      if (contents instanceof L.PDFArray) contents.insert(0, ref); else page.node.set(L.PDFName.of('Contents'), env.ctx.obj([ref]));
    }
    if (opts.onProgress && k % 10 === 9) await opts.onProgress(k / pages.length);
  }

  applyFormValues(env);
  if (opts.flattenForm) { try { doc.getForm().flatten(); } catch (e) { env.warnings.add('The form could not be flattened: ' + e.message); } }

  // bookmarks: rebuilt when edited, when pages came from several files, or when only part of the document is saved
  if (D.outlineDirty || baseId !== D.primary || opts.pageIds || dropped) {
    const items = await docs.getOutline();
    writeOutline(env, items, (it) => {
      if (it.pageId) { const k = pages.findIndex(p => p.id === it.pageId); if (k >= 0) return pdfPages[k]; }
      if (it.src == null) return null;
      const k = pages.findIndex(p => p.src === it.src && p.idx === it.idx);
      return k >= 0 ? pdfPages[k] : null;
    });
  }

  if (D.metaDirty && D.meta && !opts.pageIds) {
    const m = D.meta;
    doc.setTitle(m.Title || ''); doc.setAuthor(m.Author || ''); doc.setSubject(m.Subject || '');
    doc.setKeywords(m.Keywords ? [m.Keywords] : []); doc.setCreator(m.Creator || '');
    doc.catalog.delete(L.PDFName.of('Metadata'));
  }
  if (!opts.pageIds) for (const a of D.attach || []) { try { await doc.attach(a.bytes, a.name, { mimeType: a.mime || 'application/octet-stream', creationDate: new Date(), modificationDate: new Date() }); } catch (e) { env.warnings.add('"' + a.name + '" could not be attached.'); } }
  doc.setProducer(PS.appName + ' ' + PS.version);
  doc.setModificationDate(new Date());

  if (dropped || opts.gc || oldSigs) SV.gc(doc, L);

  let made = null;
  if (opts.sign) {
    const k = Math.max(0, opts.sign.pageId ? pages.findIndex(p => p.id === opts.sign.pageId) : 0);
    made = await addSignature(env, pages[k], pdfPages[k], opts.sign);
    try { doc.catalog.getOrCreateAcroForm().dict.delete(L.PDFName.of('NeedAppearances')); } catch (_) {}
  }

  const sec = opts.noSecurity ? null : (opts.security !== undefined ? opts.security : D.security);
  if (sec && (sec.userPassword || sec.ownerPassword)) {
    const perms = sec.perms || {};
    doc.encrypt({
      userPassword: sec.userPassword || '', ownerPassword: sec.ownerPassword || sec.userPassword,
      permissions: {
        printing: perms.printing === false ? false : 'highResolution', modifying: perms.modifying !== false, copying: perms.copying !== false,
        annotating: perms.annotating !== false, fillingForms: perms.fillingForms !== false, contentAccessibility: true, documentAssembly: perms.modifying !== false,
      },
    });
    if (made) encryptSigStrings(doc, L, made);
  }
  SV.lastSign = made ? { objectNumber: made.sigRef.objectNumber, field: made.field, mode: 'rewrite' } : null;
  let bytes;
  try { bytes = await doc.save({ useObjectStreams: true, addDefaultPage: false }); }
  catch (e) {
    // some fonts cannot be reduced to the characters used: write them in full instead and build again
    const subsetted = env.customUsed.filter(u => u.subset);
    if (subsetted.length && !opts._retry) {
      for (const u of subsetted) u.rec.subsetOk = false;
      console.warn('font subsetting failed, embedding the full font', e);
      const again = await SV.build(Object.assign({}, opts, { _retry: true }));
      SV.lastWarnings = (SV.lastWarnings || []).concat(subsetted.map(u => 'The font "' + u.rec.label + '" was embedded in full (about ' + PS.fmtBytes(u.rec.bytes.length) + '), because it cannot be reduced to the characters used.'));
      return again;
    }
    // most often: a form value with characters the standard fonts cannot show
    console.warn('save with appearances failed, retrying', e);
    try { doc.getForm().acroForm.dict.set(L.PDFName.of('NeedAppearances'), L.PDFBool.True); } catch (_) {}
    bytes = await doc.save({ useObjectStreams: true, addDefaultPage: false, updateFieldAppearances: false });
    env.warnings.add('Some form fields contain characters the built-in fonts cannot draw; the viewer will render those fields itself.');
  }
  SV.lastWarnings = Array.from(env.warnings);
  return bytes;
};

/* number of redaction marks waiting to be applied */
SV.pendingRedactions = () => D.pages.reduce((n, p) => n + p.objs.filter(o => o.type === 'redact').length, 0);
SV.showWarnings = function () { for (const w of SV.lastWarnings || []) PS.toast(w, 'warn', 9000); SV.lastWarnings = []; };
})();
