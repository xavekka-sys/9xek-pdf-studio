// Runs inside the Windows app (see the --test-script option in host/Program.cs).
// Checks the parts only the exe has: opening the file given on the command line, saving back to it,
// refusing files the user did not pick, and system fonts.
(async () => {
  const out = { steps: [] };
  const step = (name, ok, info) => out.steps.push((ok ? 'PASS ' : 'FAIL ') + name + (info ? ' — ' + info : ''));
  try {
    for (let i = 0; i < 100 && !(window.PS && PS.doc && PS.doc.open); i++) await new Promise(r => setTimeout(r, 200));
    step('runs as the Windows app', PS.native === true, 'origin ' + location.origin);
    step('host reports the command-line file', !!(PS.host.info && PS.host.info.files.length === 1), JSON.stringify(PS.host.info));
    step('document opened from the command line', PS.doc.open && PS.doc.pages.length === 4, PS.doc.name + ', ' + PS.doc.pages.length + ' pages, handle ' + JSON.stringify(PS.doc.handle));

    // rendering inside WebView2
    for (let i = 0; i < 50 && ![...PS.view.recs.values()].some(r => r.canvas); i++) await new Promise(r => setTimeout(r, 200));
    step('first page rendered', [...PS.view.recs.values()].some(r => r.canvas && r.textDivs.length > 5));

    // a file the user never picked must be refused
    let refused = false;
    try { await PS.host.read('C:\\Windows\\win.ini'); } catch (e) { refused = /not opened by the user/.test(e.message); }
    step('reading a file the user did not open is refused', refused);
    let refusedW = false;
    try { await PS.host.call('write', { path: 'C:\\Windows\\Temp\\x.pdf' }, new Blob(['x'])); } catch (e) { refusedW = /did not choose/.test(e.message); }
    step('writing to a file the user did not choose is refused', refusedW);

    // system fonts through the host
    const fonts = (await (await PS.host.call('fonts')).json()).fonts;
    step('system fonts listed', fonts.length > 20, fonts.length + ' fonts');
    const pick = fonts.find(f => /^Segoe UI$/i.test(f.name)) || fonts.find(f => /^Arial$/i.test(f.name)) || fonts[0];
    const bytes = new Uint8Array(await (await PS.host.call('font', { file: pick.file })).arrayBuffer());
    const key = await PS.fonts.add(bytes, pick.name);
    step('system font loaded', bytes.length > 10000, pick.name + ', ' + bytes.length + ' bytes');

    // edit and save back to the same file (no dialog: the path came from the command line)
    PS.objects.add(PS.doc.pages[0], { type: 'text', x: 60, y: 430, w: null, text: 'Saved by the Windows app: Ελληνικά, Ünïcödé, ₹500', font: key, size: 13, color: '#0b7285' }, 'test', false);
    PS.objects.add(PS.doc.pages[0], { type: 'markup', kind: 'highlight', quads: [[56, 132, 300, 16]], color: '#ffe066', opacity: 0.55 }, 'test', false);
    const saved = await PS.ui.save(false);
    step('saved back to the opened file', saved === true && PS.doc.dirty === false, PS.doc.name);
    step('no font warnings (the system font has the characters)', !(PS.save.lastWarnings || []).length);

    // OCR engine inside the exe (worker + wasm served from the exe's embedded files)
    try {
      const w = await PS.convert.makeOcrWorker('eng');
      const c = document.createElement('canvas'); c.width = 640; c.height = 120;
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 640, 120); g.fillStyle = '#000'; g.font = '48px Arial'; g.fillText('Embedded OCR works', 20, 76);
      const r = await w.recognize(c, {}, { text: true });
      await w.terminate();
      step('OCR engine runs inside the exe', /Embedded OCR works/i.test(r.data.text), JSON.stringify(r.data.text.trim()));
    } catch (e) { step('OCR engine runs inside the exe', false, String(e && e.message || e)); }

    // certificate signing inside the exe: make a digital ID, sign the saved file without rewriting it, write it back
    try {
      const pw = 'pw-' + Array.from(crypto.getRandomValues(new Uint8Array(6)), b => b.toString(16).padStart(2, '0')).join('');
      const pfx = await PS.sign.createId({ name: 'Host Test Signer', org: '9XEK Test', years: 1, bits: 2048, password: pw });
      const id = await PS.sign.loadPfx(pfx, pw);
      step('digital ID made inside the exe', id.cert.cn === 'Host Test Signer' && id.keyLabel === 'RSA 2048', id.cert.subjectText);
      const path = PS.doc.handle.path;
      await PS.docs.open(await PS.host.read(path), PS.doc.name, { path });
      const before = PS.doc.sources.get(PS.doc.primary).orig.length;
      const signed = await PS.sign.produce({ identity: id, pageId: PS.doc.pages[0].id, box: { x: 330, y: 760, w: 230, h: 60 }, reason: 'Signed inside the Windows app' });
      step('document signed inside the exe', signed.mode === 'append' && signed.check.integrity === 'valid' && signed.check.coversAll, signed.mode + ', ' + before + ' -> ' + signed.bytes.length + ' bytes');
      await PS.host.call('write', { path }, new Blob([signed.bytes]));
      const back = await PS.host.read(path), list = PS.sign.scan(back), res = await PS.sign.check(back, list[list.length - 1]);
      step('signed file written and read back through the host', back.length === signed.bytes.length && res.integrity === 'valid' && res.signer.cn === 'Host Test Signer', back.length + ' bytes, signature ' + res.integrity);
      // elliptic-curve digital IDs need the browser's own cryptography, which only exists on a secure page
      step('browser cryptography available in the exe (needed for elliptic-curve IDs)', !!(window.crypto && crypto.subtle) && window.isSecureContext === true);
    } catch (e) { step('certificate signing inside the exe', false, String(e && e.message || e)); }
  } catch (e) { step('unexpected error', false, String(e && e.stack || e)); }
  window.__hostTestResult = out.steps.join('\n');
})();
