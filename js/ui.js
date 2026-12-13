/* 9XEK PDF Studio - user interface: toolbars, sidebar, welcome screen, shortcuts, open/save */
(function () {
'use strict';
const PS = window.PS, D = PS.doc, docs = PS.docs, O = PS.objects, V = PS.view, Tl = PS.tools, F = PS.features, PO = PS.pagesOps, Org = PS.organizer;
const UI = PS.ui = { mode: 'view', side: PS.settings.get('side', 'thumbs'), sideOpen: PS.settings.get('sideOpen', true), propsOpen: PS.settings.get('propsOpen', true) };

const MODES = [['view', 'View'], ['edit', 'Edit'], ['comment', 'Comment'], ['sign', 'Fill & Sign'], ['forms', 'Forms'], ['pages', 'Pages'], ['protect', 'Protect'], ['convert', 'Convert']];
const T = (tool, icon, label, title) => ({ tool, icon, label, title });
const R = (icon, label, run, title, opts) => Object.assign({ icon, label, run, title }, opts);
const targets = () => Org.targetIds();
const needSel = () => { const ids = targets(); if (!ids.length) PS.toast('Select one or more pages first (click a page; Ctrl or Shift for several)', 'warn'); return ids; };

const BARS = {
  view: () => [
    T('select', 'cursor', 'Select', 'Select text and objects (V)'), T('hand', 'hand', 'Pan', 'Drag to move around (H)'), '|',
    R('rotccw', 'Rotate left', () => PO.rotate(targets(), -90), 'Rotate this page left'), R('rotcw', 'Rotate right', () => PO.rotate(targets(), 90), 'Rotate this page right'), '|',
    R('fitwidth', 'Fit width', () => V.setZoomMode('fitw')), R('fitpage', 'Fit page', () => V.setZoomMode('fitp')), R('zoomin', 'Actual size', () => V.setZoomMode('actual'), 'Show at 100%'), '|',
    R(F.speaking ? 'stop' : 'speak', F.speaking ? 'Stop reading' : 'Read aloud', () => F.readAloud(), 'Read this page (or the selected text) aloud'),
    R('fullscreen', 'Full screen', () => { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen().catch(() => {}); }, 'Full screen (F11)'),
    R('info', 'Properties', () => F.properties(), 'Document properties'),
  ],
  edit: () => [
    T('select', 'cursor', 'Select'), T('text', 'text', 'Add text', 'Add new text (T)'), T('edittext', 'edittext', 'Edit text', 'Change text that is already on the page'),
    R('image', 'Image', () => F.addImage(), 'Add a picture'), T('link', 'link', 'Link', 'Add a clickable link'), '|',
    T('rect', 'rect', 'Rectangle'), T('ellipse', 'ellipse', 'Ellipse'), T('line', 'line', 'Line'), T('arrow', 'arrow', 'Arrow'), T('whiteout', 'whiteout', 'Whiteout', 'Cover content with a blank box'), '|',
    T('crop', 'crop', 'Crop', 'Crop pages'), R('watermark', 'Watermark', () => F.watermark()), R('background', 'Background', () => F.background()),
    R('header', 'Header & footer', () => F.headerFooter()), R('hash', 'Page numbers', () => F.headerFooter('numbers')), R('key', 'Bates numbers', () => F.headerFooter('bates')),
  ],
  comment: () => [
    T('select', 'cursor', 'Select'), T('highlight', 'highlight', 'Highlight', 'Highlight text'), T('underline', 'underline', 'Underline'), T('strike', 'strike', 'Strikethrough'), T('squiggly', 'squiggly', 'Squiggly'),
    T('hlarea', 'background', 'Area', 'Highlight an area (for scans)'), '|',
    R('note', 'Note', () => Tl.place({ w: 20, h: 20, label: 'Add note', hint: 'Click where the note should go.', make: (x, y) => ({ type: 'note', x, y, text: '', color: Tl.defaults.note.color, date: new Date().toISOString() }), after: (pg, o) => Tl.noteDialog(pg, o) }), 'Add a sticky note'),
    T('text', 'text', 'Text', 'Type a comment on the page'), T('ink', 'pen', 'Draw', 'Draw freehand'),
    T('rect', 'rect', 'Rectangle'), T('ellipse', 'ellipse', 'Ellipse'), T('line', 'line', 'Line'), T('arrow', 'arrow', 'Arrow'),
    R('stamp', 'Stamp', (e) => F.stampMenu(e.currentTarget), 'Add a stamp', { menu: true }), '|',
    T('measure', 'ruler', 'Measure', 'Measure a distance'),
  ],
  sign: () => [
    T('select', 'cursor', 'Fill', 'Click a form field to fill it in'), T('text', 'text', 'Type', 'Type anywhere on the page'),
    R('tick', 'Tick', () => F.placeMark('check'), 'Place tick marks'), R('cross', 'Cross', () => F.placeMark('cross'), 'Place crosses'), R('dot', 'Dot', () => F.placeMark('dot'), 'Place dots'),
    R('calendar', 'Date', () => F.placeDate(), 'Place today\'s date'), '|',
    R('sign', 'Signature', () => F.signDialog(), 'Draw, type or upload your signature'), '|',
    R('cert', 'Certificate sign', () => PS.secure.certSign && PS.secure.certSign(), 'Sign with a digital certificate (.pfx / .p12)', { hide: !PS.secure.certSign }),
    R('flatten', 'Flatten', () => PS.secure.flattenDialog(), 'Make answers and signatures a permanent part of the pages'),
  ],
  forms: () => [
    T('select', 'cursor', 'Select'), T('field-text', 'fieldtext', 'Text field'), T('field-multiline', 'note', 'Text area'), T('field-checkbox', 'checkbox', 'Check box'),
    T('field-radio', 'radio', 'Radio button'), T('field-dropdown', 'dropdown', 'Dropdown'), '|',
    R('eye', 'Preview', () => UI.applyNow('Preview form'), 'Turn the new fields into working fields so you can try them'),
    R('export', 'Export data', () => UI.exportFormData(), 'Save the answers as a JSON file'),
    R('eraser', 'Clear answers', () => { if (!Object.keys(D.form).length) return PS.toast('No answers have been typed in this session', 'warn'); docs.change('Clear answers', () => { D.form = {}; }); PS.emit('form:changed'); for (const r of V.recs.values()) V.invalidate(r.pg.id); }, 'Undo everything typed into the form in this session'),
    R('flatten', 'Flatten', () => PS.secure.flattenDialog()),
  ],
  pages: () => [
    R('check', 'Select all', () => Org.selectAll(), 'Select all pages (Ctrl+A)'), R('hash', 'Select range', () => Org.selectRange(), 'Select pages by number'), '|',
    R('rotccw', 'Rotate left', () => { const i = needSel(); if (i.length) PO.rotate(i, -90); }), R('rotcw', 'Rotate right', () => { const i = needSel(); if (i.length) PO.rotate(i, 90); }),
    R('duplicate', 'Duplicate', () => { const i = needSel(); if (i.length) PO.duplicate(i); }), R('trash', 'Delete', () => { const i = needSel(); if (i.length) PO.remove(i); }, 'Delete the selected pages (Del)'),
    R('extract', 'Extract', () => { const i = needSel(); if (i.length) PO.extract(i).catch(PS.fail); }, 'Save the selected pages as a new PDF'), '|',
    R('newdoc', 'Blank page', () => PO.insertBlank(Math.max(0, ...targets().map(id => docs.indexOf(id) + 1), 0) || D.pages.length), 'Insert a blank page'),
    R('merge', 'Insert files', () => { const ids = targets(); PO.insertFiles(ids.length ? docs.indexOf(ids[ids.length - 1]) + 1 : D.pages.length).catch(PS.fail); }, 'Insert PDFs, images or text files'),
    R('split', 'Split', () => PO.splitDialog().catch(PS.fail), 'Split into several files'), R('reverse', 'Reverse', () => PO.reverse(), 'Reverse the page order'),
    R('crop', 'Remove crop', () => { const i = needSel(); if (i.length) PO.uncrop(i); }, 'Undo a crop made in this session'), '|',
    { custom: () => {
      const r = PS.el('input', { type: 'range', min: 90, max: 320, step: 10, value: Org.size, title: 'Thumbnail size', class: 'tb-range' });
      r.addEventListener('change', () => { Org.size = +r.value; PS.settings.set('orgSize', Org.size); Org.render(); });
      return PS.el('label', { class: 'tb-custom' }, [PS.icon('zoomin', 16), r]);
    } },
  ],
  protect: () => [
    T('select', 'cursor', 'Select'), T('redact', 'redact', 'Mark for redaction', 'Drag over what must be removed'),
    R('search', 'Find & mark', () => PS.secure.findAndRedact().catch(PS.fail), 'Find text and mark it for redaction'),
    R('check', 'Apply redactions' + (PS.save.pendingRedactions() ? ' (' + PS.save.pendingRedactions() + ')' : ''), () => PS.secure.applyRedactions().catch(PS.fail), 'Remove everything under the marks for good', { accent: PS.save.pendingRedactions() > 0 }), '|',
    R(D.security ? 'lock' : 'unlock', D.security ? 'Password: on' : 'Password', () => PS.secure.protectDialog(), 'Encrypt with a password and set permissions'),
    R('clean', 'Remove hidden info', () => PS.secure.sanitizeDialog().catch(PS.fail), 'Remove properties, scripts, attachments and more'),
    R('flatten', 'Flatten', () => PS.secure.flattenDialog()),
    R('cert', 'Certificate sign', () => PS.secure.certSign && PS.secure.certSign(), 'Sign with a digital certificate (.pfx / .p12)', { hide: !PS.secure.certSign }),
  ],
  convert: () => [
    R('imgfile', 'To images', () => PS.convert.exportDialog('png').catch(PS.fail), 'Export pages as PNG or JPEG'),
    R('word', 'To Word', () => PS.convert.exportDialog('docx').catch(PS.fail)), R('excel', 'To Excel', () => PS.convert.exportDialog('xlsx').catch(PS.fail)),
    R('txt', 'To text', () => PS.convert.exportDialog('txt').catch(PS.fail)), R('web', 'To HTML', () => PS.convert.exportDialog('html').catch(PS.fail)), '|',
    R('ocr', 'Recognize text', () => PS.convert.ocrDialog().catch(PS.fail), 'Make scanned pages searchable (OCR)'),
    R('compress', 'Reduce size', () => PS.convert.compressDialog().catch(PS.fail), 'Compress the images in the file'),
    R('compare', 'Compare', () => PS.convert.compareDialog().catch(PS.fail), 'Compare with another PDF'),
    R('merge', 'Combine files', () => PO.insertFiles(D.pages.length).catch(PS.fail), 'Add PDFs, images or text files to the end'),
    R('web', 'Fast web view', () => UI.saveLinearized().catch(PS.fail), 'Save a copy optimised for opening over the internet'),
  ],
};

/* ---------- top bar ---------- */
function ibtn(icon, title, run, cls) { return PS.el('button', { class: 'ib ' + (cls || ''), title, onclick: (e) => Promise.resolve().then(() => run(e)).catch(PS.fail) }, [PS.icon(icon)]); }
function buildTop() {
  const fb = PS.$('#filebar');
  fb.replaceChildren(
    ibtn('open', 'Open a PDF (Ctrl+O)', () => UI.open()),
    UI.btnSave = ibtn('save', 'Save (Ctrl+S)', () => UI.save(false)),
    ibtn('saveas', 'Save as… (Ctrl+Shift+S)', () => UI.save(true), 'need-doc'),
    ibtn('print', 'Print (Ctrl+P)', () => F.print(), 'need-doc'),
    PS.el('span', { class: 'vsep' }),
    UI.btnUndo = ibtn('undo', 'Undo (Ctrl+Z)', () => docs.undo()),
    UI.btnRedo = ibtn('redo', 'Redo (Ctrl+Y)', () => docs.redo()),
  );
  PS.$('#rightbar').replaceChildren(
    ibtn('panel', 'Show or hide the left panel (F4)', () => UI.toggleSide(), 'need-doc'),
    ibtn('panelr', 'Show or hide the properties panel', () => UI.toggleProps(), 'need-doc'),
    UI.btnTheme = ibtn('sun', 'Light / dark theme', () => UI.setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark')),
    ibtn('more', 'More', (e) => PS.menu(e.currentTarget, [
      { label: 'New blank document', icon: 'newdoc', run: () => docs.newBlank() },
      { label: 'Create from images or files…', icon: 'merge', run: () => PO.combine() },
      { label: 'Open…', icon: 'open', key: 'Ctrl+O', run: () => UI.open() },
      '-',
      { label: 'Document properties…', icon: 'info', disabled: !D.open, run: () => F.properties() },
      { label: 'Your name for comments…', icon: 'comment', run: async () => { const n = await PS.prompt('Your name', 'Shown as the author of comments you add', PS.settings.get('author', '')); if (n != null) PS.settings.set('author', n.trim() || 'Author'); } },
      { label: 'Close document', icon: 'x', disabled: !D.open, run: () => docs.close() },
      '-',
      { label: 'Keyboard shortcuts', icon: 'help', run: () => UI.help() },
      { label: 'About ' + PS.appName, icon: 'info', run: () => UI.about() },
    ])),
  );
  const si = PS.$('#searchinput');
  si.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); if (PS.search.query !== si.value) PS.search.run(si.value); else if (e.shiftKey) PS.search.prev(); else PS.search.next(); }
    else if (e.key === 'Escape') { si.value = ''; PS.search.clear(); si.blur(); }
  });
  si.addEventListener('input', PS.debounce(() => { if (D.open) PS.search.run(si.value.trim().length >= 2 ? si.value : ''); }, 350));
  PS.$('#searchprev').onclick = () => PS.search.prev();
  PS.$('#searchnext').onclick = () => PS.search.next();
  PS.on('search:changed', () => { const s = PS.search; PS.$('#searchcount').textContent = s.query ? (s.matches.length ? (s.at + 1) + ' / ' + s.matches.length : '0 found') : ''; });
  PS.fillIcons();
}

/* ---------- modes + toolbar ---------- */
function buildModes() {
  const nav = PS.$('#modes');
  nav.replaceChildren(...MODES.map(([id, label]) => PS.el('button', { class: 'mode' + (id === UI.mode ? ' on' : ''), text: label, dataset: { m: id }, onclick: () => UI.setMode(id) })));
}
UI.setMode = function (mode) {
  if (!D.open && mode !== 'view') return;
  const was = UI.mode;
  UI.mode = mode;
  for (const b of PS.$('#modes').children) b.classList.toggle('on', b.dataset.m === mode);
  if (mode === 'pages') { Tl.set('select'); Org.show(true); }
  else {
    if (was === 'pages') {
      const ids = Org.ids(); Org.show(false);
      if (ids.length) { const i = docs.indexOf(ids[0]); if (i >= 0) setTimeout(() => V.goto(i), 0); }
    }
    const def = { protect: 'select', comment: 'select', edit: 'select', forms: 'select', sign: 'select', view: 'select', convert: 'select' }[mode];
    if (was !== mode) Tl.set(def);
  }
  if (mode === 'pages') O.clear();
  applyPanels();
  buildBar();
};
function buildBar() {
  const bar = PS.$('#toolbar');
  bar.replaceChildren();
  if (!D.open) return;
  for (const it of BARS[UI.mode]()) {
    if (it === '|') { bar.appendChild(PS.el('span', { class: 'vsep' })); continue; }
    if (it.hide) continue;
    if (it.custom) { bar.appendChild(it.custom()); continue; }
    const on = it.tool && Tl.cur === it.tool;
    const b = PS.el('button', { class: 'tb' + (on ? ' on' : '') + (it.accent ? ' accent' : ''), title: it.title || it.label, onclick: (e) => {
      e.currentTarget.blur();
      if (it.tool) Tl.set(Tl.cur === it.tool && it.tool !== 'select' ? 'select' : it.tool);
      else Promise.resolve().then(() => it.run(e)).catch(PS.fail);
    } }, [PS.icon(it.icon), PS.el('span', { text: it.label })]);
    if (it.tool) b.dataset.tool = it.tool;
    bar.appendChild(b);
  }
}
UI.refreshBar = buildBar;

/* ---------- sidebar ---------- */
const SIDES = [['thumbs', 'thumbs', 'Pages'], ['bookmarks', 'bookmark', 'Bookmarks'], ['comments', 'comment', 'Comments'], ['files', 'attach', 'Attachments'], ['signs', 'cert', 'Signatures']];
let thumbGrid = null;
function buildSide() {
  const tabs = PS.$('#sidetabs');
  tabs.replaceChildren(...SIDES.map(([id, icon, label]) => PS.el('button', { class: 'ib' + (id === UI.side ? ' on' : ''), title: label, dataset: { s: id }, onclick: () => { if (UI.side === id && UI.sideOpen) return UI.toggleSide(); UI.side = id; UI.sideOpen = true; PS.settings.set('side', id); applyPanels(); renderSide(); } }, [PS.icon(icon)])));
}
function renderSide() {
  for (const b of PS.$('#sidetabs').children) b.classList.toggle('on', b.dataset.s === UI.side && UI.sideOpen);
  const host = PS.$('#sidepanel');
  if (!D.open || !UI.sideOpen) { host.replaceChildren(); thumbGrid = null; return; }
  if (UI.side === 'thumbs') {
    if (!thumbGrid || thumbGrid.host.parentNode !== host) {
      host.replaceChildren(PS.el('div', { class: 'side-title', text: 'Pages' }));
      const inner = PS.el('div', { class: 'thumb-list' });
      host.appendChild(inner);
      thumbGrid = PO.Grid(inner, { width: 132, vertical: true, current: true, root: host, onClick: (i) => { if (UI.mode === 'pages') UI.setMode('view'); V.goto(i); } });
    }
    thumbGrid.render();
    markCurrentThumb(true);
  } else {
    thumbGrid = null;
    host.replaceChildren(PS.el('div', { class: 'side-title', text: SIDES.find(s => s[0] === UI.side)[2] }));
    const inner = PS.el('div', { class: 'side-body' });
    host.appendChild(inner);
    const fn = UI.side === 'bookmarks' ? F.bookmarks.render : UI.side === 'comments' ? F.comments.render : UI.side === 'signs' ? PS.sign.panel.render : F.attachments.render;
    Promise.resolve(fn(inner)).catch(PS.fail);
  }
}
function markCurrentThumb(scroll) {
  if (!thumbGrid) return;
  let cur = null;
  for (const c of thumbGrid.host.children) { const on = +c.dataset.i === V.cur; c.classList.toggle('cur', on); if (on) cur = c; }
  if (cur && scroll) cur.scrollIntoView({ block: 'nearest' });
}
const renderSideSoon = PS.debounce(renderSide, 150);
function applyPanels() {
  const main = PS.$('#main');
  main.classList.toggle('no-side', !UI.sideOpen || !D.open);
  main.classList.toggle('no-props', !UI.propsOpen || !D.open || UI.mode === 'pages');
  document.body.classList.toggle('has-doc', D.open);
}
UI.openSide = (id) => { UI.side = id; UI.sideOpen = true; PS.settings.set('side', id); PS.settings.set('sideOpen', true); applyPanels(); renderSide(); };
UI.toggleSide = () => { UI.sideOpen = !UI.sideOpen; PS.settings.set('sideOpen', UI.sideOpen); applyPanels(); renderSide(); };
UI.toggleProps = () => { UI.propsOpen = !UI.propsOpen; PS.settings.set('propsOpen', UI.propsOpen); applyPanels(); PS.props.render(); };

/* ---------- status bar ---------- */
function buildStatus() {
  const pn = PS.$('#pagenav');
  const inp = PS.el('input', { type: 'text', class: 'pg-in', title: 'Go to page' });
  const tot = PS.el('span', { class: 'pg-tot' });
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { const n = parseInt(inp.value, 10); if (n >= 1) { if (UI.mode === 'pages') UI.setMode('view'); V.goto(n - 1); } inp.blur(); } });
  inp.addEventListener('focus', () => inp.select());
  pn.replaceChildren(ibtn('first', 'First page (Home)', () => V.goto(0)), ibtn('left', 'Previous page', () => V.goto(V.cur - 1)), inp, tot, ibtn('right', 'Next page', () => V.goto(V.cur + 1)), ibtn('last', 'Last page (End)', () => V.goto(D.pages.length - 1)));
  const zs = PS.el('select', { class: 'zoom-sel', title: 'Zoom' });
  const zn = PS.$('#zoomnav');
  zn.replaceChildren(ibtn('zoomout', 'Zoom out (Ctrl+-)', () => V.zoomBy(1 / 1.2)), zs, ibtn('zoomin', 'Zoom in (Ctrl++)', () => V.zoomBy(1.2)));
  const fill = () => {
    zs.replaceChildren();
    const cur = Math.round(V.scale * 72 / 96 * 100);
    zs.appendChild(PS.el('option', { value: 'cur', text: cur + '%' }));
    for (const [v, l] of [['fitw', 'Fit width'], ['fitp', 'Fit page'], ['50', '50%'], ['75', '75%'], ['100', '100%'], ['125', '125%'], ['150', '150%'], ['200', '200%'], ['300', '300%'], ['400', '400%']]) zs.appendChild(PS.el('option', { value: v, text: l }));
    zs.value = 'cur';
  };
  zs.addEventListener('change', () => { const v = zs.value; if (v === 'fitw' || v === 'fitp') V.setZoomMode(v); else if (v !== 'cur') V.setScale(+v / 100 * 96 / 72); zs.blur(); });
  PS.on('view:zoom', fill);
  const upd = () => { if (document.activeElement !== inp) inp.value = D.pages.length ? V.cur + 1 : ''; tot.textContent = '/ ' + D.pages.length; markCurrentThumb(true); };
  PS.on('view:page', upd); PS.on('view:rebuilt', upd);
  fill();
}

/* ---------- welcome ---------- */
function buildWelcome() {
  const card = (icon, title, text, run) => PS.el('button', { class: 'w-card', onclick: () => Promise.resolve().then(run).catch(PS.fail) }, [PS.icon(icon, 26), PS.el('b', { text: title }), PS.el('span', { text: text })]);
  const feats = [['edittext', 'Edit', 'Add and change text, pictures, links'], ['highlight', 'Comment', 'Highlight, notes, drawings, stamps'], ['sign', 'Fill & sign', 'Fill forms, add your signature'],
    ['pages', 'Organise', 'Reorder, rotate, split, merge'], ['redact', 'Protect', 'Redact, encrypt, clean'], ['ocr', 'Convert', 'OCR, Word, Excel, images']];
  PS.$('#welcome').replaceChildren(PS.el('div', { class: 'w-box' }, [
    PS.el('div', { class: 'w-hero' }, [
      PS.el('h1', null, [PS.el('b', { text: '9XEK' }), ' PDF Studio']),
      PS.el('p', { text: 'View, edit, sign, organise, protect and convert PDF files. Everything runs on this computer: your files are not uploaded anywhere.' }),
    ]),
    PS.el('div', { class: 'w-drop', id: 'wdrop' }, [PS.icon('open', 34), PS.el('b', { text: 'Drop a PDF here' }), PS.el('span', { text: 'or' }), PS.el('button', { class: 'btn primary big', text: 'Open a PDF', onclick: () => UI.open().catch(PS.fail) })]),
    PS.el('div', { class: 'w-cards' }, [
      card('merge', 'Combine files', 'Merge PDFs, images and text files into one PDF', () => PO.combine()),
      card('imgfile', 'Images to PDF', 'Turn photos or scans into a PDF', () => PO.combine()),
      card('newdoc', 'Blank document', 'Start with an empty A4 page', () => docs.newBlank()),
    ]),
    PS.el('div', { class: 'w-feats' }, feats.map(([i, t, d]) => PS.el('div', { class: 'w-feat' }, [PS.icon(i, 20), PS.el('div', null, [PS.el('b', { text: t }), PS.el('span', { text: d })])]))),
    PS.el('div', { class: 'w-foot', text: PS.appName + ' ' + PS.version + (PS.native ? ' · Windows app' : ' · runs in your browser') }),
  ]));
}

/* ---------- open / save ---------- */
UI.open = async function () {
  if (!PS.native && window.showOpenFilePicker) {
    let hs;
    try { hs = await window.showOpenFilePicker({ types: [{ description: 'PDF document', accept: { 'application/pdf': ['.pdf'] } }] }); }
    catch (e) { if (e && e.name === 'AbortError') return; hs = null; }
    if (hs && hs[0]) { const file = await hs[0].getFile(); return docs.open(await PS.readFile(file), file.name, hs[0]); }
  }
  const f = await PS.pickFiles({ accept: '.pdf,application/pdf' });
  if (!f.length) return;
  return docs.open(f[0].bytes, f[0].name, f[0].path ? { path: f[0].path } : null);
};
UI.save = async function (saveAs) {
  if (!D.open) return false;
  Tl.finishEdit();
  if (PS.save.pendingRedactions()) {
    const c = await PS.dialog({ title: 'Redaction marks are not applied yet', content: 'There are ' + PS.save.pendingRedactions() + ' redaction mark(s). If you save now, the marked content stays in the file and the marks are not saved.', buttons: [{ label: 'Cancel', value: null }, { label: 'Save without redacting', value: 'skip' }, { label: 'Apply redactions first', value: 'apply', primary: true }] });
    if (!c) return false;
    if (c === 'apply' && !(await PS.secure.applyRedactions())) return false;
  }
  // a digitally signed file: saving it unchanged copies it as it is; saving changes cannot keep the signatures
  const signed = PS.sign ? (await PS.sign.current().catch(() => ({ list: [] }))).list.length : 0;
  const asIs = signed && docs.pristine();
  const sigWord = signed > 1 ? 'signatures' : 'signature';
  if (signed && !asIs && !(await PS.confirm('The digital ' + sigWord + ' will not survive', 'This document is digitally signed. A signature only stays valid while the file is exactly as it was signed, so the changed copy is saved without ' + (signed > 1 ? 'the ' + signed + ' signatures' : 'the signature') + '. The file you opened is not touched unless you save over it.', 'Save without the ' + sigWord))) return false;
  const bytes = asIs ? D.sources.get(D.primary).orig : await PS.busy('Saving…', () => PS.save.build({ onProgress: (f) => PS.tick(f, 'Writing pages…') }));
  if (!asIs) PS.save.showWarnings();
  let name = D.name || 'document.pdf';
  if (!/\.pdf$/i.test(name)) name += '.pdf';
  const r = await PS.saveFile(bytes, name, { handle: D.handle, saveAs: saveAs || !D.handle, desc: 'PDF document' });
  if (!r) return false;
  D.name = r.name; D.handle = r.handle; D.dirty = false;
  PS.emit('undo:changed'); updateTitle();
  PS.toast('Saved ' + r.name + ' (' + PS.fmtBytes(bytes.length) + ')' + (D.security ? ' with password protection' : ''));
  return true;
};
UI.saveLinearized = async function () {
  const bytes = await PS.busy('Optimising for fast web view…', async () => PS.secure.linearize(await PS.save.build({})));
  const r = await PS.saveFile(bytes, PS.baseName(D.name) + '-web.pdf', { saveAs: true, desc: 'PDF document' });
  if (r) PS.toast('Saved ' + r.name + ' (' + PS.fmtBytes(bytes.length) + ')');
};
/* bakes everything added so far into the working copy (undoable) */
UI.applyNow = async function (label) {
  const n = D.pages.reduce((s, p) => s + p.objs.filter(o => o.type !== 'redact').length, 0);
  if (!n && !Object.keys(D.form).length) { PS.toast('There is nothing new to apply yet', 'warn'); return; }
  await PS.busy('Applying…', async () => {
    const marks = D.pages.map(p => p.objs.filter(o => o.type === 'redact'));
    const bytes = await PS.save.build({ noSecurity: true });
    await docs.replaceWith(bytes, label || 'Apply changes');
    D.pages.forEach((p, i) => { if (marks[i]) p.objs.push(...marks[i]); });
    docs.touch('all');
  });
  PS.save.showWarnings();
  PS.toast('Done. The new form fields now work; use Undo to go back to editing them.', 'info', 6000);
};
UI.exportFormData = async function () {
  const data = {};
  const src = D.primary && D.sources.get(D.primary);
  try {
    let fo = src ? await src.pdf.getFieldObjects() : null;
    if (fo instanceof Map) fo = Object.fromEntries(fo);
    if (fo) for (const name of Object.keys(fo)) { const f = fo[name].find(x => x.value !== undefined); if (f && f.type !== 'button') data[name] = f.value == null ? '' : f.value; }
  } catch (_) {}
  Object.assign(data, D.form);
  if (!Object.keys(data).length) { PS.toast('This document has no form fields with data', 'warn'); return; }
  const r = await PS.saveFile(new TextEncoder().encode(JSON.stringify(data, null, 2)), PS.baseName(D.name) + '-form-data.json', { mime: 'application/json', desc: 'JSON file', saveAs: true });
  if (r) PS.toast('Saved ' + r.name);
};
function updateTitle() {
  const t = D.open ? (D.dirty ? '● ' : '') + D.name : '';
  const el = PS.$('#docname'); el.textContent = t; el.title = D.open ? D.name + (D.dirty ? ' (not saved)' : '') : '';
  document.title = (D.open ? D.name + (D.dirty ? ' *' : '') + ' – ' : '') + PS.appName;
  PS.host.setTitle(document.title);
}
function updateButtons() {
  if (UI.btnUndo) { UI.btnUndo.disabled = !D.undo.length; UI.btnUndo.title = D.undo.length ? 'Undo: ' + D.undo[D.undo.length - 1].label + ' (Ctrl+Z)' : 'Undo (Ctrl+Z)'; }
  if (UI.btnRedo) UI.btnRedo.disabled = !D.redo.length;
  if (UI.btnSave) UI.btnSave.disabled = !D.open;
  for (const b of PS.$$('.need-doc')) b.disabled = !D.open;
  for (const b of PS.$('#modes').children) b.disabled = !D.open && b.dataset.m !== 'view';
  updateTitle();
}
UI.canClose = () => !(D.open && D.dirty);

/* ---------- theme, help, about ---------- */
UI.setTheme = function (t) {
  document.documentElement.dataset.theme = t; PS.settings.set('theme', t);
  if (UI.btnTheme) UI.btnTheme.replaceChildren(PS.icon(t === 'dark' ? 'sun' : 'moon'));
};
UI.help = function () {
  const rows = [['Ctrl+O', 'Open'], ['Ctrl+S', 'Save'], ['Ctrl+Shift+S', 'Save as'], ['Ctrl+P', 'Print'], ['Ctrl+Z / Ctrl+Y', 'Undo / redo'], ['Ctrl+F', 'Find'], ['Enter / Shift+Enter', 'Next / previous match'],
    ['Ctrl + wheel, Ctrl +/-', 'Zoom'], ['Ctrl+0 / Ctrl+1', 'Fit width / actual size'], ['PgUp / PgDn', 'Previous / next page'], ['Home / End', 'First / last page'],
    ['V, H, T', 'Select, pan, add text'], ['Esc', 'Back to Select'], ['Del', 'Delete selected object or pages'], ['Ctrl+C / V / D', 'Copy, paste, duplicate object'], ['Arrow keys', 'Nudge selected object (Shift = 10 pt)'], ['Shift while drawing', 'Straight lines; keep proportions'], ['Alt + drag', 'Pan while using Select'], ['F4', 'Left panel']];
  PS.dialog({ title: 'Keyboard shortcuts', width: 480, content: PS.el('div', { class: 'keys' }, rows.map(([k, d]) => PS.el('div', null, [PS.el('kbd', { text: k }), PS.el('span', { text: d })]))) });
};
UI.about = function () {
  PS.dialog({ title: 'About', width: 500, content: PS.el('div', { class: 'about' }, [
    PS.el('h2', null, [PS.el('b', { text: '9XEK' }), ' PDF Studio ', PS.el('small', { text: PS.version })]),
    PS.el('p', { text: 'A PDF editor that works entirely on your computer. It is an independent project and is not affiliated with or endorsed by Adobe; "Acrobat" and "PDF" names belong to their owners.' }),
    PS.el('p', { text: 'Built with open-source software: PDF.js (Mozilla, Apache-2.0), pdf-lib (MIT), fontkit (MIT), Tesseract.js (Apache-2.0), JSZip (MIT), node-forge (BSD), qpdf (Apache-2.0).' }),
  ]) });
};

/* ---------- keyboard ---------- */
function typing(e) { const t = e.target; return t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)); }
function onKey(e) {
  if (PS.$('.modal-back')) return;
  const ctrl = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
  if (ctrl && k === 'o') { e.preventDefault(); UI.open().catch(PS.fail); return; }
  if (!D.open) return;
  if (ctrl && k === 's') { e.preventDefault(); UI.save(e.shiftKey).catch(PS.fail); return; }
  if (ctrl && k === 'p') { e.preventDefault(); F.print().catch(PS.fail); return; }
  if (ctrl && k === 'f') { e.preventDefault(); const s = PS.$('#searchinput'); s.focus(); s.select(); return; }
  if (e.key === 'F4') { e.preventDefault(); UI.toggleSide(); return; }
  if (typing(e)) return;
  if (ctrl && k === 'z') { e.preventDefault(); if (e.shiftKey) docs.redo(); else docs.undo(); return; }
  if (ctrl && k === 'y') { e.preventDefault(); docs.redo(); return; }
  if (ctrl && (k === '=' || k === '+')) { e.preventDefault(); V.zoomBy(1.2); return; }
  if (ctrl && k === '-') { e.preventDefault(); V.zoomBy(1 / 1.2); return; }
  if (ctrl && k === '0') { e.preventDefault(); V.setZoomMode('fitw'); return; }
  if (ctrl && k === '1') { e.preventDefault(); V.setZoomMode('actual'); return; }
  if (UI.mode === 'pages') {
    if (ctrl && k === 'a') { e.preventDefault(); Org.selectAll(); }
    else if (e.key === 'Delete') { const ids = Org.ids(); if (ids.length) PO.remove(ids); }
    else if (e.key === 'Escape' && Org.grid) { Org.grid.sel.clear(); Org.grid.paintSel(); }
    return;
  }
  if (ctrl && k === 'c') { if (O.sel.length) { e.preventDefault(); O.copy(); } return; }
  if (ctrl && k === 'x') { if (O.sel.length) { e.preventDefault(); O.copy(); O.remove(); } return; }
  if (ctrl && k === 'd') { if (O.sel.length) { e.preventDefault(); O.copy(); O.paste(docs.pageById(O.selPage)); } return; }
  if (ctrl) return;
  if (e.key === 'Escape') { if (Tl.cur !== 'select') Tl.set('select'); else O.clear(); window.getSelection().removeAllRanges(); return; }
  if (e.key === 'Delete' || e.key === 'Backspace') { if (O.sel.length) { e.preventDefault(); O.remove(); } return; }
  if (e.key.startsWith('Arrow') && O.sel.length) {
    e.preventDefault();
    const d = e.shiftKey ? 10 : 1, dx = e.key === 'ArrowLeft' ? -d : e.key === 'ArrowRight' ? d : 0, dy = e.key === 'ArrowUp' ? -d : e.key === 'ArrowDown' ? d : 0;
    const pg = docs.pageById(O.selPage);
    if (!UI._nudge || Date.now() - UI._nudge > 800) docs.pushUndo('Move');
    UI._nudge = Date.now();
    for (const o of O.selected()) O.move(o, dx, dy);
    docs.touch('page', pg.id);
    const rec = V.recs.get(pg.id); if (rec) O.paintSel(rec);
    return;
  }
  if (e.key === 'PageDown') { e.preventDefault(); V.goto(V.cur + 1); return; }
  if (e.key === 'PageUp') { e.preventDefault(); V.goto(V.cur - 1); return; }
  if (e.key === 'Home') { e.preventDefault(); V.goto(0); return; }
  if (e.key === 'End') { e.preventDefault(); V.goto(D.pages.length - 1); return; }
  if (k === 'v') Tl.set('select'); else if (k === 'h') Tl.set('hand');
  else if (k === 't' && (UI.mode === 'edit' || UI.mode === 'comment' || UI.mode === 'sign')) { e.preventDefault(); Tl.set('text'); }
}

/* ---------- drag & drop, paste ---------- */
function setupDrop() {
  let depth = 0;
  const hasFiles = (e) => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
  window.addEventListener('dragenter', (e) => { if (hasFiles(e)) { depth++; document.body.classList.add('dropping'); } });
  window.addEventListener('dragleave', (e) => { if (hasFiles(e)) { depth = Math.max(0, depth - 1); if (!depth) document.body.classList.remove('dropping'); } });
  window.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
  window.addEventListener('drop', async (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault(); depth = 0; document.body.classList.remove('dropping');
    try {
      const files = [];
      for (const f of Array.from(e.dataTransfer.files)) files.push({ name: f.name, bytes: await PS.readFile(f), type: f.type });
      if (!files.length) return;
      const pdfs = files.filter(f => /\.pdf$/i.test(f.name));
      if (!D.open) {
        if (pdfs.length === 1 && files.length === 1) return docs.open(files[0].bytes, files[0].name, null);
        const first = pdfs[0];
        if (first) { if (await docs.open(first.bytes, 'Combined.pdf', null)) { const rest = files.filter(f => f !== first); if (rest.length) await PO.insertFiles(D.pages.length, rest); } }
        else { await docs.newBlank(); await PO.insertFiles(1, files); D.pages.shift(); D.name = PS.baseName(files[0].name) + '.pdf'; D.undo = []; docs.touch('all'); PS.emit('doc:opened'); }
        return;
      }
      const imgs = files.filter(f => /^image\//.test(f.type));
      if (imgs.length === files.length && UI.mode !== 'pages') {
        const hit = V.hit(e.clientX, e.clientY);
        for (const f of imgs) {
          const im = await docs.addImage(f.bytes, f.type), pg = hit ? hit.rec.pg : V.currentPage(), size = docs.size(pg);
          const k = Math.min(1, (size.w * 0.5) / im.w, (size.h * 0.5) / im.h), w = im.w * k, h = im.h * k;
          O.add(pg, { type: 'image', img: im.id, x: hit ? hit.x - w / 2 : (size.w - w) / 2, y: hit ? hit.y - h / 2 : (size.h - h) / 2, w, h, opacity: 1 }, 'Add image');
        }
        Tl.set('select');
        return;
      }
      const c = pdfs.length === 1 && files.length === 1
        ? await PS.dialog({ title: 'What should happen with ' + files[0].name + '?', content: 'You can open it instead of the current document, or add its pages to the end of the current document.', buttons: [{ label: 'Cancel', value: null }, { label: 'Open it', value: 'open' }, { label: 'Add its pages', value: 'add', primary: true }] })
        : 'add';
      if (c === 'open') await docs.open(files[0].bytes, files[0].name, null);
      else if (c === 'add') await PO.insertFiles(D.pages.length, files);
    } catch (err) { PS.fail(err); }
  });
  window.addEventListener('paste', async (e) => {
    if (!D.open || typing(e) || PS.$('.modal-back')) return;
    const file = Array.from((e.clipboardData && e.clipboardData.files) || []).find(f => /^image\//.test(f.type));
    try {
      if (file) { e.preventDefault(); await F.addImageBytes(await PS.readFile(file), file.type); }
      else if (O.hasClip() && UI.mode !== 'pages') { e.preventDefault(); O.paste(); }
    } catch (err) { PS.fail(err); }
  });
}

/* ---------- built-in self test (open the page with ?selftest=1) ---------- */
UI.selfTest = async function () {
  const lines = UI.selfLines = [];
  const step = async (name, fn) => { try { const info = await fn(); lines.push('PASS ' + name + (info ? ' — ' + info : '')); } catch (e) { console.error(e); lines.push('FAIL ' + name + ' — ' + (e && e.message || e)); } };
  let pdfjs, bytes;
  const reopen = async (b, password) => { const t = pdfjs.getDocument(Object.assign({ data: b.slice(), password }, PS.pdfjsOpts)); return { pdf: await t.promise, close: () => t.destroy() }; };
  await step('PDF engine starts', async () => { pdfjs = await PS.lib.pdfjs(); return 'pdf.js ' + pdfjs.version + (PS.inlined ? ', single-file edition' : '') + ', ' + location.protocol; });
  await step('create, edit, save and read back', async () => {
    await docs.newBlank();
    O.add(D.pages[0], { type: 'text', x: 60, y: 60, w: null, text: 'Self test 123', font: 'Times', size: 14, color: '#000000' }, 't', false);
    O.add(D.pages[0], { type: 'markup', kind: 'highlight', quads: [[60, 60, 100, 18]], color: '#ffe066', opacity: 0.5 }, 't', false);
    bytes = await PS.save.build({});
    const r = await reopen(bytes);
    try {
      const page = await r.pdf.getPage(1);
      const t = (await page.getTextContent()).items.map(i => i.str).join(' ');
      const a = (await page.getAnnotations()).map(x => x.subtype);
      if (!t.includes('Self test 123') || a[0] !== 'Highlight') throw new Error('read back "' + t + '", ' + a);
      const c = document.createElement('canvas'), vp = page.getViewport({ scale: 1 }); c.width = vp.width; c.height = vp.height;
      await page.render({ canvas: c, viewport: vp, background: '#ffffff' }).promise;
      const d = c.getContext('2d').getImageData(60, 60, 110, 20).data; let dark = 0, yellow = 0;
      for (let i = 0; i < d.length; i += 4) { if (d[i] < 90) dark++; else if (d[i] > 200 && d[i + 2] < 220) yellow++; }
      if (!dark || !yellow) throw new Error('page did not render as expected (' + dark + ' dark, ' + yellow + ' yellow pixels)');
      return bytes.length + ' bytes, text and highlight drawn (' + dark + ' text pixels, built-in font data ' + (PS.inlined ? 'embedded' : 'loaded') + ')';
    } finally { await r.close(); }
  });
  await step('password protection', async () => {
    const enc = await PS.save.build({ security: { userPassword: 'pw-1234', ownerPassword: 'pw-1234', perms: {} } });
    let refused = false; try { const x = await reopen(enc); await x.close(); } catch (e) { refused = true; }
    const r = await reopen(enc, 'pw-1234'); await r.close();
    if (!refused) throw new Error('opened without a password');
    return 'refused without password, opens with it';
  });
  await step('text recognition (OCR) engine', async () => {
    const w = await PS.convert.makeOcrWorker('eng');
    const c = document.createElement('canvas'); c.width = 640; c.height = 120;
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 640, 120); g.fillStyle = '#000'; g.font = '48px Arial'; g.fillText('Offline OCR works', 20, 76);
    const r = await w.recognize(c, {}, { text: true }); await w.terminate();
    if (!/Offline OCR works/i.test(r.data.text)) throw new Error('read "' + r.data.text.trim() + '"');
    return 'read "' + r.data.text.trim() + '"';
  });
  await step('ZIP and Word export library', async () => { const JSZip = await PS.lib.jszip(); const z = new JSZip(); z.file('a.txt', 'x'); return (await z.generateAsync({ type: 'uint8array' })).length + ' byte zip'; });
  await step('certificate signature', async () => {
    const pw = 'st-' + Array.from(crypto.getRandomValues(new Uint8Array(6)), b => b.toString(16)).join('');
    const id = await PS.sign.loadPfx(await PS.sign.createId({ name: 'Self Test', years: 1, bits: 2048, password: pw }), pw);
    const out = await PS.sign.produce({ identity: id, pageId: D.pages[0].id, box: { x: 60, y: 120, w: 240, h: 60 }, reason: 'Self test' });
    const good = await PS.sign.check(out.bytes, PS.sign.scan(out.bytes)[0]);
    const changed = out.bytes.slice(); changed[100] ^= 1;
    const bad = await PS.sign.check(changed, PS.sign.scan(changed)[0]);
    if (good.integrity !== 'valid' || !good.coversAll || bad.integrity !== 'invalid') throw new Error('check gave ' + good.integrity + ' / ' + bad.integrity + ' ' + good.why);
    return 'new RSA 2048 digital ID made, document signed and checked; a changed copy is rejected' + ((window.crypto && crypto.subtle) ? '' : ' (no browser cryptography on this page: elliptic-curve IDs unavailable)');
  });
  await step('fast web view (qpdf)', async () => { const lin = await PS.secure.linearize(bytes); if (!new TextDecoder('latin1').decode(lin.slice(0, 1024)).includes('/Linearized')) throw new Error('not linearized'); return lin.length + ' bytes'; });
  D.dirty = false;
  const ok = lines.every(l => l.startsWith('PASS'));
  document.title = (ok ? 'SELFTEST PASS' : 'SELFTEST FAIL');
  const pre = PS.el('pre', { id: 'selftest', text: lines.join('\n'), style: { position: 'fixed', left: '10px', bottom: '40px', zIndex: 999, background: '#000', color: ok ? '#8f8' : '#f88', padding: '10px', maxWidth: '90vw', whiteSpace: 'pre-wrap', font: '12px Consolas, monospace', userSelect: 'text' } });
  document.body.appendChild(pre);
  return lines;
};

/* ---------- start ---------- */
UI.init = async function () {
  UI.setTheme(PS.settings.get('theme', 'dark'));
  await PS.host.init();
  buildTop(); buildModes(); buildSide(); buildStatus(); buildWelcome();
  V.init(); Tl.init();
  setupDrop();
  document.addEventListener('keydown', onKey);
  PS.on('doc:opened', () => { UI.mode = 'view'; Org.show(false); for (const b of PS.$('#modes').children) b.classList.toggle('on', b.dataset.m === 'view'); PS.$('#searchinput').value = ''; PS.search.clear(); applyPanels(); buildBar(); renderSide(); updateButtons(); });
  PS.on('doc:closed', () => { Org.show(false); applyPanels(); buildBar(); renderSide(); updateButtons(); });
  PS.on('doc:changed', (c) => { if (c.kind === 'all' || UI.side !== 'thumbs') renderSideSoon(); if (UI.mode === 'protect' || c.kind !== 'page') buildBar(); applyPanels(); });
  PS.on('outline:changed', () => { if (UI.side === 'bookmarks') renderSide(); });
  PS.on('signs:changed', () => { if (UI.side === 'signs') renderSide(); });
  PS.on('undo:changed', updateButtons);
  PS.on('tool:changed', () => { for (const b of PS.$$('#toolbar .tb')) if (b.dataset.tool) b.classList.toggle('on', b.dataset.tool === Tl.cur); });
  PS.on('speak:changed', buildBar);
  window.addEventListener('beforeunload', (e) => { if (!PS.native && D.open && D.dirty) { e.preventDefault(); e.returnValue = ''; } });
  applyPanels(); updateButtons();
  PS.lib.pdfjs().catch(e => PS.fail(e, 'Could not start the PDF engine'));
  setTimeout(() => PS.lib.pdflib().catch(() => {}), 1500);
  // open a file given on the command line (Windows app) or with ?file=URL
  try {
    const args = PS.host.info && PS.host.info.files;
    const q = new URLSearchParams(location.search).get('file');
    if (args && args.length) { const p = args[0]; await docs.open(await PS.host.read(p), p.split(/[\\/]/).pop(), { path: p }); }
    else if (q) { const r = await fetch(q); if (!r.ok) throw new Error('Could not load ' + q); await docs.open(new Uint8Array(await r.arrayBuffer()), decodeURIComponent(q.split('/').pop().split('?')[0]) || 'document.pdf', null); }
  } catch (e) { PS.fail(e); }
  document.body.classList.add('ready');
  if (new URLSearchParams(location.search).has('selftest')) UI.selfTest().catch(e => { document.title = 'SELFTEST FAIL'; console.error(e); });
};
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => UI.init().catch(PS.fail)); else UI.init().catch(PS.fail);
})();
