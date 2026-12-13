/* 9XEK PDF Studio - in-page checks for certificate signatures.
   Load the app from a web server, then in the console:  await PSSignTest.run()
   Every check drives the real app code. The signed files it makes are kept in PSSignTest.files
   so that other programs (OpenSSL, pyHanko) can check them independently: see tools/check-signed.mjs. */
(function () {
'use strict';
const PS = window.PS, D = PS.doc, docs = PS.docs, O = PS.objects, SG = PS.sign;
const T = window.PSSignTest = { results: [], saved: {}, files: {}, notes: {} };

const orig = { saveFile: PS.saveFile, pickFiles: PS.pickFiles, confirm: PS.confirm, toast: PS.toast };
let picks = [], confirms = 0;
function stub() {
  PS.saveFile = async (bytes, name) => { T.saved[name] = bytes instanceof Uint8Array ? bytes.slice() : new Uint8Array(await new Response(bytes).arrayBuffer()); T.lastSaved = name; return { name, handle: null }; };
  PS.pickFiles = async () => picks.splice(0, picks.length);
  PS.confirm = async () => { confirms++; return true; };
  T.toasts = [];
  PS.toast = (m, t) => { T.toasts.push((t || 'info') + ': ' + m); };
}
function unstub() { Object.assign(PS, orig); }

const fetchBytes = async (u) => { const r = await fetch(u + '?' + Date.now()); if (!r.ok) throw new Error('missing ' + u); return new Uint8Array(await r.arrayBuffer()); };
async function openBytes(bytes, name, opts) { D.dirty = false; await docs.open(bytes.slice(), name, null, opts); await PS.sleep(60); }
async function openSample(name) { await openBytes(await fetchBytes('samples/' + name), name); }
async function reopen(bytes, password) {
  const pdfjs = await PS.lib.pdfjs();
  const task = pdfjs.getDocument(Object.assign({ data: bytes.slice(), password }, PS.pdfjsOpts));
  return { pdf: await task.promise, close: () => task.destroy() };
}
function ok(c, what) { if (!c) throw new Error('failed: ' + what); }
function eq(a, b, what) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(what + ': expected ' + JSON.stringify(b) + ', got ' + JSON.stringify(a)); }
const wait = async (fn, what, ms) => { const t0 = Date.now(); for (;;) { const v = fn(); if (v) return v; if (Date.now() - t0 > (ms || 15000)) throw new Error('timed out waiting for ' + what); await PS.sleep(40); } };
const sameBytes = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
const randomPw = () => 'pw-' + Array.from(crypto.getRandomValues(new Uint8Array(6)), b => b.toString(16).padStart(2, '0')).join('');
async function checkAll(bytes) { const list = SG.scan(bytes); for (const s of list) s.result = await SG.check(bytes, s); return list; }
async function sigWidgets(pdf, n) { return (await (await pdf.getPage(n)).getAnnotations({ intent: 'display' })).filter(a => a.subtype === 'Widget' && a.fieldType === 'Sig'); }

const ids = {};
let certPw = '', signedOnce = null;
async function loadIds() {
  if (ids.rsa) return;
  certPw = new TextDecoder().decode(await fetchBytes('samples/certs/PASSWORD.txt')).trim();
  for (const k of ['rsa', 'rsa-3des', 'ec', 'chain']) ids[k] = await SG.loadPfx(await fetchBytes('samples/certs/test-' + k + '.pfx'), certPw);
}

const tests = {
  async 'digital ID: create one, save it as .pfx, open it again; a wrong password is refused'() {
    const pw = randomPw();
    const pfx = await SG.createId({ name: 'Test Person Ω', org: '9XEK Test', email: 'person@test.invalid', country: 'in', years: 2, bits: 2048, password: pw });
    const id = await SG.loadPfx(pfx, pw);
    eq(id.cert.cn, 'Test Person Ω', 'name in the certificate');
    ok(id.cert.selfIssued && id.keyLabel === 'RSA 2048' && (id.cert.keyUsage & 0xC0) === 0xC0 && !id.cert.ca, 'self-signed RSA 2048 certificate marked for signing');
    const years = (id.cert.notAfter - id.cert.notBefore) / (365.25 * 864e5);
    ok(Math.abs(years - 2) < 0.02, 'valid for 2 years, got ' + years.toFixed(3));
    let refused = '';
    try { await SG.loadPfx(pfx, pw + 'x'); } catch (e) { refused = e.message; }
    ok(/password is not correct/.test(refused), 'wrong password refused: "' + refused + '"');
    let junk = '';
    try { await SG.loadPfx(new TextEncoder().encode('this is not a digital ID'), 'x'); } catch (e) { junk = e.message; }
    ok(/not a digital ID/.test(junk), 'a file that is not a digital ID is refused: "' + junk + '"');
    ids.made = id; T.files['made-in-app.pfx'] = pfx; T.notes['made-in-app.pfx.password'] = pw;
    // and it signs
    await openSample('sample.pdf');
    const out = await SG.produce({ identity: id, pageId: D.pages[0].id, box: { x: 60, y: 740, w: 240, h: 60 }, reason: 'Signed with an ID made in the app' });
    eq([out.check.integrity, out.check.coversAll, out.check.signer.cn], ['valid', true, 'Test Person Ω'], 'signature made with the new ID');
    ok(!(PS.save.lastWarnings || []).some(w => /replaced by/.test(w)), 'no letter of the name was replaced by "?" (it is drawn as a picture instead)');
    T.files['signed-with-made-id.pdf'] = out.bytes.slice();
    return pfx.length + ' byte .pfx, ' + id.cert.subjectText + '; signs';
  },
  async 'digital IDs from OpenSSL open: RSA, older 3DES file format, elliptic curve, and a three-certificate chain'() {
    await loadIds();
    eq([ids.rsa.cert.cn, ids.rsa.keyLabel, ids.rsa.chain.length], ['Test Signer RSA', 'RSA 2048', 1], 'RSA');
    eq([ids['rsa-3des'].cert.cn, ids['rsa-3des'].keyLabel], ['Test Signer RSA', 'RSA 2048'], 'RSA, 3DES file');
    eq([ids.ec.cert.cn, ids.ec.keyLabel], ['Test Signer EC', 'ECDSA P-256'], 'elliptic curve');
    eq(ids.chain.chain.map(c => c.cn), ['Test Signer Chain', '9XEK Test Issuing CA', '9XEK Test Root CA'], 'chain order');
    eq([ids.chain.keyLabel, ids.chain.cert.selfIssued, ids.chain.chain[1].ca], ['RSA 3072', false, true], 'chain details');
    return 'RSA 2048, RSA 2048 (3DES file), ECDSA P-256, RSA 3072 with issuer and root';
  },
  async 'sign an unchanged file: the signature is appended and the original bytes stay exactly as they were'() {
    await loadIds();
    const before = await fetchBytes('samples/sample.pdf');
    await openBytes(before, 'sample.pdf');
    ok(SG.canAppend(), 'file can be extended in place');
    const out = await SG.produce({ identity: ids.rsa, reason: 'I approve this document', location: 'Test bench' });
    eq(out.mode, 'append', 'how the file was written');
    ok(out.bytes.length > before.length && sameBytes(out.bytes.subarray(0, before.length), before), 'the first ' + before.length + ' bytes are the original file');
    const list = await checkAll(out.bytes);
    eq(list.length, 1, 'signatures found');
    const r = list[0].result;
    eq([r.integrity, r.coversAll, r.signer.cn, r.hash, r.algo], ['valid', true, 'Test Signer RSA', 'SHA-256', 'RSA'], 'check result');
    ok(r.time && Math.abs(Date.now() - r.time.getTime()) < 120000, 'signing time recorded');
    const p = await reopen(out.bytes);
    try { eq(p.pdf.numPages, 4, 'pages'); eq((await sigWidgets(p.pdf, 1)).length, 1, 'signature field on page 1'); } finally { await p.close(); }
    signedOnce = out.bytes.slice(); T.files['signed-invisible-rsa.pdf'] = signedOnce;
    return (out.bytes.length - before.length) + ' bytes added to ' + before.length + '; valid, covers the whole file';
  },
  async 'visible signature on a rotated page of an edited document (file is rewritten)'() {
    await loadIds();
    await openSample('sample.pdf');
    O.add(D.pages[0], { type: 'text', x: 70, y: 700, w: null, text: 'Added before signing', font: 'Helvetica', size: 12, color: '#000000' }, 't', false);
    ok(!SG.canAppend(), 'an edited document is not extended in place');
    eq([docs.rot(D.pages[3]), Math.round(docs.size(D.pages[3]).w)], [90, 842], 'page 4 is stored turned by 90 degrees');
    const pg = D.pages[3], size = docs.size(pg), box = { x: size.w - 290, y: 40, w: 250, h: 70 };
    const out = await SG.produce({ identity: ids.rsa, pageId: pg.id, box, reason: 'Checked and approved', location: 'Mumbai' });
    eq(out.mode, 'rewrite', 'how the file was written');
    const list = await checkAll(out.bytes);
    eq([list.length, list[0].result.integrity, list[0].result.coversAll], [1, 'valid', true], 'check result');
    const p = await reopen(out.bytes);
    try {
      ok((await (await p.pdf.getPage(1)).getTextContent()).items.map(i => i.str).join(' ').includes('Added before signing'), 'the edit is in the signed file');
      const w = await sigWidgets(p.pdf, 4);
      eq(w.length, 1, 'signature field on page 4');
      const page = await p.pdf.getPage(4), vp = page.getViewport({ scale: 1 });
      const q1 = vp.convertToViewportPoint(w[0].rect[0], w[0].rect[1]), q2 = vp.convertToViewportPoint(w[0].rect[2], w[0].rect[3]);
      const x0 = Math.min(q1[0], q2[0]), y0 = Math.min(q1[1], q2[1]), ww = Math.abs(q2[0] - q1[0]), hh = Math.abs(q2[1] - q1[1]);
      ok(Math.abs(x0 - box.x) < 1 && Math.abs(y0 - box.y) < 1 && Math.abs(ww - box.w) < 1 && Math.abs(hh - box.h) < 1, 'the field is where the box was drawn: ' + [x0, y0, ww, hh].map(Math.round));
      const c = document.createElement('canvas'); c.width = vp.width; c.height = vp.height;
      await page.render({ canvas: c, viewport: vp, background: '#ffffff' }).promise;
      const d = c.getContext('2d').getImageData(Math.round(box.x) + 2, Math.round(box.y) + 2, box.w - 4, box.h - 4).data;
      let dark = 0, rows = new Set();
      for (let i = 0; i < d.length; i += 4) if (d[i] < 110) { dark++; rows.add(Math.floor(i / 4 / (box.w - 4))); }
      ok(dark > 400 && rows.size > 25, 'name and details are drawn inside the box (' + dark + ' dark pixels over ' + rows.size + ' rows)');
      T.notes['visible-box'] = JSON.stringify({ page: 4, box, dark });
    } finally { await p.close(); }
    T.files['signed-visible-rewrite.pdf'] = out.bytes.slice();
    return 'valid; box ' + box.w + '×' + box.h + ' pt on the rotated page';
  },
  async 'a filled-in form, signed with a picture of a handwritten signature in the box'() {
    await loadIds();
    await openSample('form.pdf');
    docs.change('Fill in', () => { D.form.FullName = 'Asha Rao'; });
    const c = document.createElement('canvas'); c.width = 600; c.height = 200;
    const g = c.getContext('2d'); g.strokeStyle = '#1c3faa'; g.lineWidth = 9; g.lineCap = 'round'; g.beginPath(); g.moveTo(30, 150);
    g.bezierCurveTo(140, -40, 200, 260, 300, 80); g.bezierCurveTo(380, -20, 430, 220, 570, 60); g.stroke();
    const im = await docs.addImage(PS.dataUrlToBytes(c.toDataURL('image/png')), 'image/png');
    const box = { x: 60, y: 520, w: 270, h: 70 };
    const out = await SG.produce({ identity: ids.rsa, pageId: D.pages[0].id, box, image: im.id, reason: 'Form completed' });
    eq([out.mode, out.check.integrity, out.check.coversAll], ['rewrite', 'valid', true], 'result');
    const p = await reopen(out.bytes);
    try {
      let fo = await p.pdf.getFieldObjects(); if (fo instanceof Map) fo = Object.fromEntries(fo);
      eq((fo.FullName.find(x => x.value !== undefined) || {}).value, 'Asha Rao', 'the answer typed into the form');
      eq((await sigWidgets(p.pdf, 1)).length, 1, 'signature field');
      const page = await p.pdf.getPage(1), vp = page.getViewport({ scale: 1 }), cv = document.createElement('canvas'); cv.width = vp.width; cv.height = vp.height;
      await page.render({ canvas: cv, viewport: vp, background: '#ffffff' }).promise;
      const half = Math.round(box.w * 0.42), d = cv.getContext('2d').getImageData(box.x + 2, box.y + 2, half, box.h - 4).data, d2 = cv.getContext('2d').getImageData(box.x + half + 4, box.y + 2, box.w - half - 8, box.h - 4).data;
      let blue = 0, dark = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i + 2] > 120 && d[i] < 90 && d[i + 2] - d[i] > 60) blue++;
      for (let i = 0; i < d2.length; i += 4) if (d2[i] < 110 && d2[i + 2] < 110) dark++;
      ok(blue > 80 && dark > 150, 'the drawn signature is on the left (' + blue + ' blue pixels) and the details on the right (' + dark + ' dark pixels)');
    } finally { await p.close(); }
    T.files['signed-form-with-picture.pdf'] = out.bytes.slice();
    return 'valid; the form answer and the picture are in the signed file';
  },
  async 'a second signature (elliptic curve, visible) leaves the first one valid'() {
    await loadIds();
    ok(signedOnce, 'needs the file from the earlier check');
    await openBytes(signedOnce, 'signed.pdf');
    const info = await SG.current();
    eq([info.list.length, info.list[0].result.integrity, info.list[0].field && info.list[0].field.reason], [1, 'valid', 'I approve this document'], 'what the app reads from the signed file');
    const out = await SG.produce({ identity: ids.ec, pageId: D.pages[0].id, box: { x: 330, y: 730, w: 220, h: 60 }, reason: 'Second signer' });
    eq(out.mode, 'append', 'how the file was written');
    ok(sameBytes(out.bytes.subarray(0, signedOnce.length), signedOnce), 'the first signed file is untouched inside the new one');
    const list = await checkAll(out.bytes);
    eq(list.map(s => [s.result.integrity, s.result.coversAll, s.result.signer.cn, s.result.algo]), [['valid', false, 'Test Signer RSA', 'RSA'], ['valid', true, 'Test Signer EC', 'EC']], 'both signatures');
    T.files['signed-twice.pdf'] = out.bytes.slice();
    return 'RSA signature still valid for its version; ECDSA signature covers the whole file';
  },
  async 'appending works on a file from another program (older cross-reference table) and on a "fast web view" file'() {
    await loadIds();
    const kinds = (b) => { const s = new TextDecoder('latin1').decode(b), out = []; for (const m of s.matchAll(/startxref\s+(\d+)/g)) out.push(s.substr(+m[1], 4) === 'xref' ? 'table' : 'stream'); return out; };
    // written by MuPDF, with a classic cross-reference table
    const other = await fetchBytes('samples/other-writer.pdf');
    eq(kinds(other), ['table'], 'the sample uses the older table');
    await openBytes(other, 'other-writer.pdf');
    const a = await SG.produce({ identity: ids.rsa, pageId: D.pages[0].id, box: { x: 76, y: 720, w: 220, h: 47 }, reason: 'Agreed' });
    eq([a.mode, kinds(a.bytes).join(), sameBytes(a.bytes.subarray(0, other.length), other)], ['append', 'table,table', true], 'first signature');
    await openBytes(a.bytes, 'other-writer-signed.pdf');
    const a2 = await SG.produce({ identity: ids.ec, reason: 'Countersigned' });
    eq([a2.mode, kinds(a2.bytes).join()], ['append', 'table,table,table'], 'second signature');
    eq((await checkAll(a2.bytes)).map(s => [s.result.integrity, s.result.coversAll]), [['valid', false], ['valid', true]], 'both signatures');
    const p = await reopen(a2.bytes);
    try { eq([p.pdf.numPages, (await sigWidgets(p.pdf, 1)).length], [2, 2], 'pages and signature fields read by the viewer'); } finally { await p.close(); }
    T.files['signed-other-writer-twice.pdf'] = a2.bytes.slice();
    // a file saved for fast web view (linearized)
    const lin = await PS.secure.linearize(await fetchBytes('samples/sample.pdf'));
    ok(new TextDecoder('latin1').decode(lin.subarray(0, 1024)).includes('/Linearized'), 'the file is linearized');
    await openBytes(lin, 'web.pdf');
    const b = await SG.produce({ identity: ids.chain, pageId: D.pages[1].id, box: { x: 300, y: 700, w: 240, h: 66 }, reason: 'Approved for the web' });
    eq([b.mode, sameBytes(b.bytes.subarray(0, lin.length), lin), b.check.integrity, b.check.coversAll], ['append', true, 'valid', true], 'fast web view file');
    T.files['signed-fast-web-view.pdf'] = b.bytes.slice();
    return 'MuPDF file signed twice (' + kinds(a2.bytes).join(' > ') + '); fast-web-view file signed (' + kinds(b.bytes).join(' > ') + ')';
  },
  async 'other key sizes sign too: elliptic curve P-384 and P-521, RSA 4096'() {
    const out = [];
    await loadIds();
    for (const [k, label] of [['ec384', 'ECDSA P-384'], ['ec521', 'ECDSA P-521'], ['rsa4096', 'RSA 4096']]) {
      const id = await SG.loadPfx(await fetchBytes('samples/certs/test-' + k + '.pfx'), certPw);
      eq([id.keyLabel, id.cert.cn], [label, 'Test Signer ' + k], 'digital ID ' + k);
      await openSample('other-writer.pdf');
      const r = await SG.produce({ identity: id, pageId: D.pages[1].id, box: { x: 76, y: 720, w: 220, h: 47 }, reason: label });
      eq([r.mode, r.check.integrity, r.check.coversAll, r.check.signer.keyLabel], ['append', 'valid', true, label], 'signature with ' + label);
      T.files['signed-' + k + '.pdf'] = r.bytes.slice();
      out.push(label);
    }
    return out.join(', ') + ': signed and valid';
  },
  async 'tampering is detected: a changed page, a changed signature, and bytes added at the end'() {
    ok(signedOnce, 'needs the file from the earlier check');
    const s0 = SG.scan(signedOnce)[0];
    const a = signedOnce.slice(); a[Math.floor(s0.range[1] / 2)] ^= 0x01;
    const ra = (await checkAll(a))[0].result;
    eq([ra.integrity, ra.why], ['invalid', 'the document was changed after it was signed'], 'one bit changed inside a page');
    // the stored signature: its length is in its first bytes; the signature value is at its end, the certificate near its start
    const hexAt = (k) => s0.range[1] + 1 + 2 * k, head = parseInt(String.fromCharCode(...signedOnce.subarray(hexAt(2), hexAt(4))), 16) + 4;
    const flip = (k) => { const x = signedOnce.slice(), at = hexAt(k); x[at] = x[at] === 0x30 ? 0x31 : 0x30; return x; };
    const rb = (await checkAll(flip(head - 30)))[0].result;
    eq([rb.integrity, rb.why], ['invalid', 'the signature does not match the signer\'s certificate'], 'one digit of the signature value changed');
    // one digit inside the certificate's own signature (the last part of the certificate)
    const cert = (await checkAll(signedOnce))[0].result.signer.der, cmsHex = String.fromCharCode(...signedOnce.subarray(hexAt(0), hexAt(head)));
    const certAt = cmsHex.indexOf(Array.from(cert, v => v.toString(16).padStart(2, '0')).join('')) / 2;
    ok(certAt > 0, 'certificate located inside the signature');
    const rd = (await checkAll(flip(certAt + cert.length - 20)))[0].result;
    eq([rd.integrity, rd.why], ['invalid', 'the certificate inside the signature has been altered or swapped'], 'one digit of the certificate changed');
    const c = new Uint8Array(signedOnce.length + 20); c.set(signedOnce); c.set(new TextEncoder().encode('\n% added afterwards\n'), signedOnce.length);
    const rc = (await checkAll(c))[0].result;
    eq([rc.integrity, rc.coversAll, rc.after], ['valid', false, 20], 'bytes added after the signature are reported');
    return 'changed page: invalid; changed signature value: invalid; changed certificate: invalid; appended bytes: reported as added later';
  },
  async 'certify "no changes allowed" in PAdES format with a certificate chain'() {
    await loadIds();
    await openSample('sample.pdf');
    const out = await SG.produce({ identity: ids.chain, mdp: 1, pades: true, reason: 'Final version' });
    const list = await checkAll(out.bytes), r = list[0].result;
    eq([r.integrity, r.coversAll, r.signer.cn, r.chain.map(c => c.cn).join(' < '), r.time], ['valid', true, 'Test Signer Chain', 'Test Signer Chain < 9XEK Test Issuing CA < 9XEK Test Root CA', null], 'check result');
    await openBytes(out.bytes, 'certified.pdf');
    const info = await SG.current(), f = info.list[0].field;
    eq([f.subFilter, f.certifies, f.mdp, info.noChanges, f.name], ['ETSI.CAdES.detached', true, 1, true, 'Test Signer Chain'], 'what the document says');
    T.files['signed-certified-pades-chain.pdf'] = out.bytes.slice();
    return 'valid; 3 certificates inside; document marked "no changes allowed"';
  },
  async 'sign a password-protected document; it opens with the password and the signature is still valid'() {
    await loadIds();
    await openSample('sample.pdf');
    const pw = randomPw();
    docs.change('Protect', () => { D.security = { userPassword: pw, ownerPassword: pw, perms: {} }; });
    const out = await SG.produce({ identity: ids.rsa, pageId: D.pages[1].id, box: { x: 60, y: 60, w: 230, h: 64 }, reason: 'Confidential – approved', location: 'Zürich' });
    eq(out.mode, 'rewrite', 'how the file was written');
    let refused = false; try { const x = await reopen(out.bytes); await x.close(); } catch (e) { refused = true; }
    ok(refused, 'does not open without the password');
    const p = await reopen(out.bytes, pw);
    try { eq((await sigWidgets(p.pdf, 2)).length, 1, 'signature field on page 2'); } finally { await p.close(); }
    await openBytes(out.bytes, 'protected-signed.pdf', { password: pw, noPrompt: true });
    const info = await SG.current(), s = info.list[0];
    eq([info.list.length, s.result.integrity, s.result.coversAll], [1, 'valid', true], 'signature after opening with the password');
    eq([s.field && s.field.reason, s.field && s.field.location, s.field && s.field.name], ['Confidential – approved', 'Zürich', 'Test Signer RSA'], 'details are readable after unlocking');
    T.files['signed-encrypted.pdf'] = out.bytes.slice(); T.notes['signed-encrypted.pdf.password'] = pw;
    return 'AES-256 protected and signed; valid after opening with the password';
  },
  async 'the dialog: choose a .pfx, type its password, sign invisibly; the signed copy opens with the Signatures panel'() {
    await loadIds();
    await openSample('sample.pdf');
    SG.identity = null;
    picks = [{ name: 'test-rsa.pfx', bytes: await fetchBytes('samples/certs/test-rsa.pfx') }];
    const done = SG.dialog();
    const modal = await wait(() => document.querySelector('.modal .sg-dialog'), 'the dialog');
    Array.from(modal.querySelectorAll('button')).find(b => /Choose a \.pfx/.test(b.textContent)).click();
    const pwIn = await wait(() => modal.querySelector('input[type=password]'), 'the password box');
    const primary = Array.from(document.querySelectorAll('.modal .modal-foot .btn.primary')).pop();
    eq(primary.textContent, 'Unlock', 'main button while the ID is locked');
    pwIn.value = 'not the password'; primary.click();
    await wait(() => T.toasts.some(t => /password is not correct/.test(t)), 'the wrong-password message');
    ok(!modal.querySelector('.sg-card'), 'ID stays locked after a wrong password');
    pwIn.value = certPw; primary.click();
    await wait(() => modal.querySelector('.sg-card'), 'the unlocked ID');
    ok(/Test Signer RSA/.test(modal.querySelector('.sg-card').textContent) && /Self-signed/.test(modal.querySelector('.sg-card').textContent), 'the ID card shows the name and that it is self-signed');
    const sel = Array.from(modal.querySelectorAll('select')).find(s => Array.from(s.options).some(o => /Invisible/.test(o.textContent)));
    sel.value = '0'; sel.dispatchEvent(new Event('change', { bubbles: true }));
    eq(primary.textContent, 'Sign and save', 'main button for an invisible signature');
    primary.click();
    await done;
    await wait(() => T.lastSaved === 'sample-signed.pdf' && D.name === 'sample-signed.pdf', 'the signed copy to be saved and opened');
    eq(PS.ui.side, 'signs', 'left panel');
    const row = await wait(() => document.querySelector('#sidepanel .sg-row'), 'the Signatures panel');
    ok(row.classList.contains('ok') && /Signed by Test Signer RSA/.test(row.textContent) && /Valid\. The document has not changed/.test(row.textContent), 'panel text: ' + row.textContent.slice(0, 120));
    ok(!D.dirty, 'the opened signed copy has no unsaved changes');
    return 'saved as ' + T.lastSaved + '; panel shows a valid signature';
  },
  async 'the dialog: a visible signature placed by dragging a box with the mouse'() {
    ok(SG.identity, 'the ID unlocked in the previous check is still in use');
    const done = SG.dialog();
    const modal = await wait(() => document.querySelector('.modal .sg-dialog'), 'the dialog');
    ok(/already signed/.test(modal.textContent) && /stays valid/.test(modal.textContent), 'the dialog says the earlier signature stays valid');
    const sel = Array.from(modal.querySelectorAll('select')).find(s => Array.from(s.options).some(o => /Invisible/.test(o.textContent)));
    sel.value = '1'; sel.dispatchEvent(new Event('change', { bubbles: true }));
    const primary = Array.from(document.querySelectorAll('.modal .modal-foot .btn.primary')).pop();
    eq(primary.textContent, 'Next: place the signature', 'main button for a visible signature');
    primary.click();
    await done;
    eq(PS.tools.cur, 'certbox', 'tool after the dialog');
    T.lastSaved = null;
    const rec = PS.view.recs.get(D.pages[0].id);
    const pageEl = rec.el || rec.page || document.querySelector('#viewer .page');
    pageEl.scrollIntoView({ block: 'start' }); await PS.sleep(150);
    const r = pageEl.getBoundingClientRect(), x1 = r.left + r.width * 0.55, y1 = r.top + 120, x2 = r.left + r.width * 0.92, y2 = r.top + 190;
    const ev = (type, x, y) => new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, buttons: type === 'pointerup' ? 0 : 1, pointerId: 1, pointerType: 'mouse', isPrimary: true });
    const target = document.elementFromPoint(x1, y1) || pageEl;
    target.dispatchEvent(ev('pointerdown', x1, y1));
    for (let i = 1; i <= 6; i++) { window.dispatchEvent(ev('pointermove', x1 + (x2 - x1) * i / 6, y1 + (y2 - y1) * i / 6)); await PS.sleep(15); }
    window.dispatchEvent(ev('pointerup', x2, y2));
    // the name stays the same here, so wait until the newly saved bytes are the open document
    await wait(() => T.lastSaved && D.sources.get(D.primary).orig.length === T.saved[T.lastSaved].length, 'the signed copy to be saved and opened', 30000);
    T.files['signed-by-dialog.pdf'] = T.saved[T.lastSaved];
    eq(PS.save.lastSign.mode, 'append', 'how the file was written');
    const info = await SG.current();
    eq(info.list.map(s => [s.result.integrity, s.result.coversAll]), [['valid', false], ['valid', true]], 'both signatures after the second signing');
    const f = info.list[1].field, wPt = (x2 - x1) / PS.view.scale, hPt = (y2 - y1) / PS.view.scale;
    ok(f && f.page === 0 && Math.abs((f.rect[2] - f.rect[0]) - wPt) < 2 && Math.abs((f.rect[3] - f.rect[1]) - hPt) < 2, 'the field has the size of the dragged box: ' + JSON.stringify(f && f.rect.map(Math.round)) + ' vs ' + Math.round(wPt) + '×' + Math.round(hPt));
    return 'box ' + Math.round(wPt) + '×' + Math.round(hPt) + ' pt dragged on page 1; saved as ' + T.lastSaved;
  },
  async 'saving a signed file: unchanged it is copied exactly; after a change the user is asked and the signature is left out'() {
    ok(signedOnce, 'needs the file from the earlier check');
    await openBytes(signedOnce, 'contract.pdf');
    confirms = 0;
    ok(await PS.ui.save(true), 'saved');
    ok(sameBytes(T.saved['contract.pdf'], signedOnce) && confirms === 0, 'the copy is byte for byte the signed file, and nothing was asked');
    O.add(D.pages[0], { type: 'text', x: 70, y: 720, w: null, text: 'Changed after signing', font: 'Helvetica', size: 12, color: '#000000' }, 't', false);
    ok(await PS.ui.save(true), 'saved again');
    eq(confirms, 1, 'the user was asked once');
    const out = T.saved['contract.pdf'];
    eq(SG.scan(out).length, 0, 'signatures left in the changed copy');
    ok((PS.save.lastWarnings || []).length === 0 && T.toasts.some(t => /cannot stay valid once the file is changed/.test(t)), 'the user is told the signature was left out');
    const p = await reopen(out);
    try {
      eq((await sigWidgets(p.pdf, 1)).length, 0, 'signature fields left');
      ok((await (await p.pdf.getPage(1)).getTextContent()).items.map(i => i.str).join(' ').includes('Changed after signing'), 'the change is saved');
    } finally { await p.close(); }
    D.dirty = false;
    return 'unchanged: identical bytes; changed: saved without the signature after a warning';
  },
  async 'signatures made by another program (pyHanko) are read and checked'() {
    let bytes;
    try { bytes = await fetchBytes('samples/signed-by-pyhanko.pdf'); } catch (e) { throw new Error('samples/signed-by-pyhanko.pdf is missing (make it with tools/check-signed.mjs --make-fixture)'); }
    await openBytes(bytes, 'signed-by-pyhanko.pdf');
    const info = await SG.current();
    const got = info.list.map(s => [s.result.integrity, s.result.signer && s.result.signer.cn, s.result.algo, s.result.hash, s.field && s.field.subFilter, s.result.coversAll]);
    eq(got, [['valid', 'Test Signer Chain', 'RSA', 'SHA-384', 'adbe.pkcs7.detached', false], ['valid', 'Test Signer EC', 'EC', 'SHA-256', 'ETSI.CAdES.detached', false], ['valid', 'Test Signer RSA', 'PSS', 'SHA-256', 'adbe.pkcs7.detached', true]], 'what the app reads');
    eq(info.list[0].field && info.list[0].field.reason, 'Signed by pyHanko for the checks', 'reason text');
    const bad = bytes.slice(); bad[200] ^= 0x20;
    const rb = (await checkAll(bad)).map(s => s.result.integrity);
    eq(rb, ['invalid', 'invalid', 'invalid'], 'after changing one byte of the file');
    // and the app can add its own signature after them without breaking them
    await loadIds();
    const out = await SG.produce({ identity: ids.rsa, reason: 'Added by the app' });
    eq(out.mode, 'append', 'how the file was written');
    eq((await checkAll(out.bytes)).map(s => s.result.integrity), ['valid', 'valid', 'valid', 'valid'], 'all four signatures after the app adds one');
    T.files['pyhanko-then-app.pdf'] = out.bytes.slice();
    return 'RSA SHA-384, ECDSA (PAdES) and RSA-PSS signatures from pyHanko: valid; one changed byte: all invalid; the app added a fourth without breaking them';
  },
};

T.run = async function (only) {
  stub();
  T.results = [];
  for (const name of Object.keys(tests)) {
    if (only && !name.includes(only)) continue;
    const t0 = performance.now();
    try { const info = await tests[name](); T.results.push({ name, pass: true, info: info || '', ms: Math.round(performance.now() - t0) }); }
    catch (e) { console.error(name, e); T.results.push({ name, pass: false, info: String((e && e.message) || e), ms: Math.round(performance.now() - t0) }); }
    picks = [];
    PS.closeAllDialogs();
    if (PS.tools.cur !== 'select') PS.tools.set('select');
  }
  unstub();
  D.dirty = false;
  return T.results;
};
T.summary = () => T.results.map(r => (r.pass ? 'PASS  ' : 'FAIL  ') + r.name + '  —  ' + r.info + '  (' + r.ms + ' ms)').join('\n');
/* the files made by the run, for checks by other programs */
T.export = () => JSON.stringify({ summary: T.results.filter(r => r.pass).length + ' of ' + T.results.length + ' passed\n' + T.summary(), files: Object.fromEntries(Object.entries(T.files).map(([k, v]) => [k, PS.bytesToB64(v)])), notes: T.notes });
})();
