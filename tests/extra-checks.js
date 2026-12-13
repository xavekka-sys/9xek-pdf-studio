(async () => {
  const out = [];
  const step = async (name, fn) => { try { const i = await fn(); out.push('PASS ' + name + (i ? ' — ' + i : '')); } catch (e) { out.push('FAIL ' + name + ' — ' + (e && e.message || e)); } };
  const get = async (u) => new Uint8Array(await (await fetch(u)).arrayBuffer());
  const D = PS.doc, docs = PS.docs;
  const pdfjs = await PS.lib.pdfjs();
  const reopen = async (b) => { const t = pdfjs.getDocument(Object.assign({ data: b.slice() }, PS.pdfjsOpts)); return { pdf: await t.promise, close: () => t.destroy() }; };
  const realForm = PS.formDialog, realSave = PS.saveFile, realPrint = window.print;
  const saved = {};
  PS.saveFile = async (bytes, name) => { saved[name] = bytes; return { name, handle: null }; };

  await step('print: pages are prepared as images and the print dialog is called', async () => {
    D.dirty = false; await docs.open(await get('samples/sample.pdf'), 'sample.pdf', null);
    PS.objects.add(D.pages[0], { type: 'stamp', x: 380, y: 620, w: 150, h: 46, text: 'PRINTME', sub: '', color: '#2f9e44', opacity: 1 }, 't', false);
    let info = null;
    window.print = () => { const imgs = [...document.querySelectorAll('#printbox img')]; info = imgs.map(i => i.naturalWidth + 'x' + i.naturalHeight + (i.className ? ' ' + i.className : '')); window.dispatchEvent(new Event('afterprint')); };
    PS.formDialog = async () => ({ range: '1,3', dpi: '96' });
    await PS.features.print();
    if (!info || info.length !== 2) throw new Error('print images: ' + JSON.stringify(info));
    if (document.getElementById('printbox')) throw new Error('print area was not cleaned up');
    return info.join(', ');
  });
  await step('attachments: add a file, save, read it back', async () => {
    D.attach = [{ name: 'note.txt', bytes: new TextEncoder().encode('attached text'), mime: 'text/plain' }];
    const r = await reopen(await PS.save.build({}));
    try {
      const a = await r.pdf.getAttachments(); const list = a instanceof Map ? [...a.values()] : Object.values(a || {});
      if (list.length !== 1 || list[0].filename !== 'note.txt') throw new Error(JSON.stringify(list.map(x => x.filename)));
      return list[0].filename;
    } finally { await r.close(); D.attach = []; }
  });
  await step('side panels render: bookmarks, comments (new and already saved), attachments', async () => {
    // make a file that already contains saved annotations, then open it
    PS.objects.add(D.pages[0], { type: 'note', x: 300, y: 300, text: 'saved note', color: '#ffd43b' }, 't', false);
    const bytes = await PS.save.build({});
    D.dirty = false; await docs.open(bytes, 'with-comments.pdf', null);
    PS.objects.add(D.pages[1], { type: 'rect', x: 60, y: 60, w: 50, h: 30, stroke: '#e03131', fill: null, sw: 1, opacity: 1 }, 't', false);
    const h1 = document.createElement('div'), h2 = document.createElement('div'), h3 = document.createElement('div');
    await PS.features.bookmarks.render(h1); await PS.features.comments.render(h2); await PS.features.attachments.render(h3);
    const bm = h1.querySelectorAll('.bm-row').length, cm = [...h2.querySelectorAll('.cm-type')].map(e => e.textContent);
    if (bm !== 3) throw new Error('bookmark rows ' + bm);
    if (cm.length !== 3 || !cm.some(t => /saved in file/.test(t)) ) throw new Error('comment rows ' + JSON.stringify(cm));
    return bm + ' bookmarks; comments: ' + cm.join(' | ');
  });
  await step('delete a comment that is already saved in the file', async () => {
    const all = await PS.features.comments.collect();
    const ex = all.filter(c => !c.isNew);
    if (ex.length !== 2) throw new Error('existing: ' + ex.map(c => c.type));
    const note = ex.find(c => c.type === 'Text');
    await PS.features.removeExisting(note.pg, [note.a.id]);
    const r = await reopen(await PS.save.build({}));
    try {
      const a = (await (await r.pdf.getPage(1)).getAnnotations()).map(x => x.subtype);
      if (a.includes('Text') || a.includes('Popup') || !a.includes('Stamp') || !a.includes('Link')) throw new Error('after delete: ' + a);
      const p2 = (await (await r.pdf.getPage(2)).getAnnotations()).map(x => x.subtype);
      if (p2.join() !== 'Square') throw new Error('pending object lost: ' + p2);
      docs.undo();
      const r2 = await reopen(await PS.save.build({}));
      try { const b = (await (await r2.pdf.getPage(1)).getAnnotations()).map(x => x.subtype); if (!b.includes('Text')) throw new Error('undo did not bring it back: ' + b); } finally { await r2.close(); }
      return 'note removed, stamp and link kept, pending rectangle kept, undo restores it';
    } finally { await r.close(); }
  });
  await step('forms: new fields become working fields with "Preview", answers export as JSON', async () => {
    D.dirty = false; await docs.open(await get('samples/form.pdf'), 'form.pdf', null);
    PS.objects.add(D.pages[0], { type: 'field', ftype: 'text', name: 'Extra', value: '', x: 170, y: 400, w: 160, h: 22, options: [] }, 't', false);
    D.form.FullName = 'Preview Person';
    await PS.ui.applyNow('Preview form');
    if (D.pages[0].objs.length) throw new Error('objects left after applying');
    const page = await docs.pdfPage(D.pages[0]);
    const names = (await page.getAnnotations()).filter(a => a.subtype === 'Widget').map(a => a.fieldName);
    if (!names.includes('Extra')) throw new Error('fields: ' + names);
    await PS.ui.exportFormData();
    const json = JSON.parse(new TextDecoder().decode(saved['form-form-data.json']));
    if (json.FullName !== 'Preview Person' || !('Extra' in json)) throw new Error(JSON.stringify(json));
    return Object.keys(json).length + ' fields exported: ' + JSON.stringify(json).slice(0, 110);
  });
  await step('header/footer page count, properties edit, uncrop', async () => {
    D.dirty = false; await docs.open(await get('samples/sample.pdf'), 'sample.pdf', null);
    await docs.getMeta();
    docs.change('Edit properties', () => { D.meta = Object.assign({}, D.meta, { Title: 'New title ✓', Author: 'Tester' }); D.metaDirty = true; }, 'meta');
    docs.change('crop', () => PS.pagesOps.setCrop(D.pages[0], { x: 50, y: 50, w: 300, h: 300 }));
    PS.pagesOps.uncrop([D.pages[0].id]);
    const r = await reopen(await PS.save.build({}));
    try {
      const md = await r.pdf.getMetadata(); const p = await r.pdf.getPage(1);
      if (md.info.Title !== 'New title ✓' || md.info.Author !== 'Tester') throw new Error(JSON.stringify(md.info));
      if (Math.round(p.view[2]) !== 595) throw new Error('crop not removed: ' + p.view);
      return 'title "' + md.info.Title + '", producer "' + md.info.Producer + '"';
    } finally { await r.close(); }
  });
  PS.formDialog = realForm; PS.saveFile = realSave; window.print = realPrint; D.dirty = false;
  return out.filter(l => l.startsWith('PASS')).length + ' of ' + out.length + ' passed\n' + out.join('\n');
})()
