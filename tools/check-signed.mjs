// Checks the digital signatures inside PDF files with OpenSSL, independently of the app's own code.
// For every signature it cuts the signed bytes and the signature out of the file and asks
// `openssl cms -verify` whether they belong together and whether the signer chains to a trusted certificate.
// As a control it then changes one byte of the signed content and expects OpenSSL to refuse it.
//
//   node tools/check-signed.mjs --trust root.pem[,more.pem] file.pdf [more.pdf ...]
//   node tools/check-signed.mjs --trust none file.pdf   (checks the signature only, not whether the signer is trusted)
//   node tools/check-signed.mjs --from result.json      (the JSON written by tests/run-sign.js: checks every file in it)
//   add  --keep folder  to leave each signature (.der) and the bytes it signs (.content) in a folder
//
// Needs OpenSSL 3 on the PATH (it comes with Git for Windows).
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); if (i < 0) return null; const v = args[i + 1]; args.splice(i, 2); return v; };
const from = opt('--from');
const keep = opt('--keep');      // a folder to leave each signature and the bytes it signs in (for checks by other programs)
if (keep) fs.mkdirSync(keep, { recursive: true });
let trust = (opt('--trust') || '').split(',').filter(Boolean);
let files = args.slice();

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pdfstudio-sig-'));
// OpenSSL reads a configuration file at start; give it a minimal one so a missing system-wide file does not matter
fs.writeFileSync(path.join(tmp, 'openssl.cnf'), '[req]\ndistinguished_name=dn\n[dn]\n');
const env = Object.assign({}, process.env, { OPENSSL_CONF: path.join(tmp, 'openssl.cnf') });
const openssl = (a) => spawnSync('openssl', a, { env, encoding: 'utf8' });

if (from) {
  const j = JSON.parse(fs.readFileSync(from, 'utf8'));
  const dir = from.replace(/\.json$/i, '') + '-files';
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, b64] of Object.entries(j.files)) fs.writeFileSync(path.join(dir, name), Buffer.from(b64, 'base64'));
  files = Object.keys(j.files).filter(n => n.endsWith('.pdf')).map(n => path.join(dir, n));
  const certs = path.join(root, 'samples', 'certs');
  // the self-signed test certificates and the root of the test chain (the intermediate comes with the signature)
  trust = fs.readdirSync(certs).filter(n => /^test-.*\.pem$/.test(n) && n !== 'test-intermediate.pem').map(n => path.join(certs, n));
  // the certificate of the digital ID the app made itself: read it out of the .pfx with OpenSSL
  if (j.files['made-in-app.pfx']) {
    const pw = path.join(tmp, 'pw.txt'), pem = path.join(dir, 'made-in-app.pem');
    fs.writeFileSync(pw, j.notes['made-in-app.pfx.password']);
    const r = openssl(['pkcs12', '-in', path.join(dir, 'made-in-app.pfx'), '-nokeys', '-passin', 'file:' + pw, '-out', pem]);
    if (r.status === 0) { trust.push(pem); console.log('OpenSSL opened the digital ID made by the app: ' + openssl(['x509', '-in', pem, '-noout', '-subject', '-ext', 'keyUsage']).stdout.trim().replace(/\s*\n\s*/g, ' | ')); }
    else console.log('FAIL  OpenSSL could not open the digital ID made by the app: ' + r.stderr.trim().split('\n').pop());
  }
}
const noTrust = trust.length === 1 && trust[0] === 'none';      // --trust none: check the signature only, not who the signer chains to
if (noTrust) trust = [];
if (!files.length || (!trust.length && !noTrust)) { console.error('usage: node tools/check-signed.mjs --trust root.pem[,more.pem] file.pdf [...]   or   --from result.json'); process.exit(2); }
const bundle = path.join(tmp, 'trust.pem');
fs.writeFileSync(bundle, trust.map(f => fs.readFileSync(f, 'utf8').trim()).join('\n') + '\n');
try { console.log(execFileSync('openssl', ['version'], { env, encoding: 'utf8' }).trim()); } catch (e) { console.error('OpenSSL was not found on the PATH'); process.exit(2); }

let bad = 0, total = 0;
for (const file of files) {
  const pdf = fs.readFileSync(file), text = pdf.toString('latin1');
  const found = [];
  for (const m of text.matchAll(/\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/g)) found.push(m.slice(1, 5).map(Number));
  console.log('\n' + path.basename(file) + '  (' + pdf.length + ' bytes, ' + found.length + ' signature' + (found.length === 1 ? '' : 's') + ')');
  if (!found.length) { bad++; console.log('  FAIL  no signature found'); continue; }
  found.forEach((r, i) => {
    total++;
    const content = Buffer.concat([pdf.subarray(r[0], r[0] + r[1]), pdf.subarray(r[2], r[2] + r[3])]);
    let der = Buffer.from(text.slice(r[1] + 1, r[2] - 1).replace(/\s+/g, ''), 'hex');
    // cut off the zero padding after the signature (its real length is written in its first bytes)
    const n = der[1] < 0x80 ? 2 + der[1] : 2 + (der[1] & 0x7f) + [...der.subarray(2, 2 + (der[1] & 0x7f))].reduce((a, b) => a * 256 + b, 0);
    der = der.subarray(0, n);
    const sig = path.join(tmp, 'sig.der'), cont = path.join(tmp, 'content.bin'), badCont = path.join(tmp, 'changed.bin');
    fs.writeFileSync(sig, der); fs.writeFileSync(cont, content);
    if (keep) { const base = path.join(keep, path.basename(file, '.pdf') + '.sig' + (i + 1)); fs.writeFileSync(base + '.der', der); fs.writeFileSync(base + '.content', content); }
    const changed = Buffer.from(content); changed[Math.floor(changed.length / 2)] ^= 1; fs.writeFileSync(badCont, changed);
    const verify = (c) => openssl(['cms', '-verify', '-binary', '-inform', 'DER', '-in', sig, '-content', c, '-purpose', 'any', '-out', path.join(tmp, 'out.bin')].concat(noTrust ? ['-noverify'] : ['-CAfile', bundle]));
    const good = verify(cont), tampered = verify(badCont);
    const who = openssl(['pkcs7', '-inform', 'DER', '-in', sig, '-print_certs', '-noout']).stdout.split('\n').filter(l => l.startsWith('subject=')).map(l => (/CN\s*=\s*([^,\/]+)/.exec(l) || [0, l])[1].trim());
    const whole = r[2] + r[3] === pdf.length;
    const okGood = good.status === 0 && /Verification successful/i.test(good.stderr + good.stdout), okBad = tampered.status !== 0;
    if (!okGood || !okBad) bad++;
    console.log('  ' + (okGood && okBad ? 'PASS' : 'FAIL') + '  signature ' + (i + 1) + ': ' + (okGood ? 'OpenSSL accepts it' : 'OpenSSL REFUSES it (' + (good.stderr.trim().split('\n').pop() || 'no message') + ')')
      + '; with one bit of the content changed OpenSSL ' + (okBad ? 'refuses it' : 'STILL ACCEPTS it')
      + ' | certificates inside: ' + who.join(' < ') + ' | ' + der.length + ' byte signature, covers ' + (whole ? 'the whole file' : 'the first ' + (r[2] + r[3]) + ' of ' + pdf.length + ' bytes'));
  });
}
fs.rmSync(tmp, { recursive: true, force: true });
console.log('\n' + (total - bad) + ' of ' + total + ' signatures passed the OpenSSL check');
process.exit(bad ? 1 : 0);
