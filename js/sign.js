/* 9XEK PDF Studio - certificate-based digital signatures: digital IDs (.pfx / .p12), signing, checking */
(function () {
'use strict';
const PS = window.PS, D = PS.doc, docs = PS.docs;
const SG = PS.sign = { identity: null };
const subtle = (window.crypto && window.crypto.subtle) || null;

/* ---------- bytes ---------- */
const bin2bytes = (s) => { const b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 255; return b; };
const bytes2bin = (b) => { let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return s; };
const toHex = (b) => { let s = ''; for (let i = 0; i < b.length; i++) s += (b[i] < 16 ? '0' : '') + b[i].toString(16); return s; };
function concat(parts) {
  let n = 0; for (const p of parts) n += p.length;
  const out = new Uint8Array(n); let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}
const same = (a, b) => { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; };
const cmpBytes = (a, b) => { const n = Math.min(a.length, b.length); for (let i = 0; i < n; i++) if (a[i] !== b[i]) return a[i] - b[i]; return a.length - b.length; };
const ascii = (b, at, n) => String.fromCharCode.apply(null, b.subarray(at, Math.min(b.length, at + n)));
function indexOfSeq(hay, needle, from) {
  for (let i = hay.indexOf(needle[0], from || 0); i >= 0; i = hay.indexOf(needle[0], i + 1)) {
    let k = 1; while (k < needle.length && hay[i + k] === needle[k]) k++;
    if (k === needle.length) return i;
  }
  return -1;
}
function lastIndexOfSeq(hay, needle, from) {
  for (let i = hay.lastIndexOf(needle[0], from == null ? hay.length : from); i >= 0; i = i ? hay.lastIndexOf(needle[0], i - 1) : -1) {
    let k = 1; while (k < needle.length && hay[i + k] === needle[k]) k++;
    if (k === needle.length) return i;
  }
  return -1;
}
const codes = (s) => Array.from(s, c => c.charCodeAt(0));

/* ---------- DER (the binary format certificates and signatures are written in): a small reader and writer ---------- */
function derNode(buf, pos, end) {
  const start = pos, b0 = buf[pos++];
  let tag = b0 & 0x1f;
  if (tag === 0x1f) { tag = 0; let c; do { c = buf[pos++]; tag = tag * 128 + (c & 0x7f); } while (c & 0x80); }
  const l = buf[pos++];
  let len;
  if (l === undefined) throw new Error('unexpected end of data');
  if (l < 0x80) len = l;
  else if (l === 0x80) len = -1;
  else { const n = l & 0x7f; if (n > 5) throw new Error('length too large'); len = 0; for (let i = 0; i < n; i++) len = len * 256 + buf[pos++]; }
  const node = { buf, cls: b0 >> 6, cons: !!(b0 & 0x20), tag, start, body: pos, bodyEnd: 0, end: 0, kids: null };
  if (len < 0) {           // indefinite length: children run up to an end marker (two zero bytes)
    node.kids = [];
    let p = pos;
    for (;;) {
      if (p + 1 >= end) throw new Error('unexpected end of data');
      if (buf[p] === 0 && buf[p + 1] === 0) { node.bodyEnd = p; node.end = p + 2; break; }
      const k = derNode(buf, p, end); node.kids.push(k); p = k.end;
    }
  } else {
    node.bodyEnd = node.end = pos + len;
    if (node.end > end) throw new Error('unexpected end of data');
  }
  return node;
}
function kids(n) {
  if (n.kids) return n.kids;
  const out = []; let p = n.body;
  while (p < n.bodyEnd) { const k = derNode(n.buf, p, n.bodyEnd); out.push(k); p = k.end; }
  return (n.kids = out);
}
const parse = (bytes) => derNode(bytes, 0, bytes.length);
const raw = (n) => n.buf.subarray(n.start, n.end);
const body = (n) => (n.cons && n.cls === 0 && n.tag === 4) ? concat(kids(n).map(body)) : n.buf.subarray(n.body, n.bodyEnd);
const isU = (n, tag) => n && n.cls === 0 && n.tag === tag;
const isC = (n, tag) => n && n.cls === 2 && n.tag === tag;
function oidOf(n) {
  const b = n.buf.subarray(n.body, n.bodyEnd), parts = [];
  let v = 0, first = true;
  for (let i = 0; i < b.length; i++) {
    v = v * 128 + (b[i] & 0x7f);
    if (b[i] & 0x80) continue;
    if (first) { const a = v < 40 ? 0 : v < 80 ? 1 : 2; parts.push(a, v - a * 40); first = false; } else parts.push(v);
    v = 0;
  }
  return parts.join('.');
}
function intOf(n) { const b = n.buf.subarray(n.body, n.bodyEnd); let v = 0; for (let i = 0; i < b.length; i++) v = v * 256 + b[i]; return v; }
function timeOf(n) {
  const s = ascii(n.buf, n.body, n.bodyEnd - n.body);
  const m = n.tag === 23 ? /^(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?Z?/.exec(s) : /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?/.exec(s);
  if (!m) return null;
  let y = +m[1]; if (n.tag === 23) y += y < 50 ? 2000 : 1900;
  return new Date(Date.UTC(y, +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)));
}
function tlv(tag, parts) {
  const c = concat(parts), L = c.length;
  let head;
  if (L < 128) head = [tag, L];
  else { const lb = []; for (let n = L; n; n = Math.floor(n / 256)) lb.unshift(n & 255); head = [tag, 0x80 | lb.length].concat(lb); }
  return concat([Uint8Array.from(head), c]);
}
const SEQ = (...p) => tlv(0x30, p), SET = (...p) => tlv(0x31, p), OCT = (b) => tlv(0x04, [b]), NULL = () => Uint8Array.of(5, 0), CTX = (n, ...p) => tlv(0xA0 | n, p);
function OID(str) {
  const p = str.split('.').map(Number), out = [p[0] * 40 + p[1]];
  for (let i = 2; i < p.length; i++) {
    let v = p[i]; const st = [v & 0x7f];
    for (v = Math.floor(v / 128); v; v = Math.floor(v / 128)) st.unshift((v & 0x7f) | 0x80);
    out.push(...st);
  }
  return tlv(0x06, [Uint8Array.from(out)]);
}
function INT(bytes) {           // unsigned big-endian number
  let i = 0; while (i < bytes.length - 1 && bytes[i] === 0) i++;
  let b = bytes.subarray(i);
  if (b[0] & 0x80) b = concat([Uint8Array.of(0), b]);
  return tlv(0x02, [b]);
}
function TIME(d) {
  const z = (n) => String(n).padStart(2, '0'), y = d.getUTCFullYear();
  const rest = z(d.getUTCMonth() + 1) + z(d.getUTCDate()) + z(d.getUTCHours()) + z(d.getUTCMinutes()) + z(d.getUTCSeconds()) + 'Z';
  return y < 2050 ? tlv(0x17, [Uint8Array.from(codes(z(y % 100) + rest))]) : tlv(0x18, [Uint8Array.from(codes(y + rest))]);
}

/* ---------- names and numbers used in certificates ---------- */
const O = {
  data: '1.2.840.113549.1.7.1', signedData: '1.2.840.113549.1.7.2', contentType: '1.2.840.113549.1.9.3', messageDigest: '1.2.840.113549.1.9.4',
  signingTime: '1.2.840.113549.1.9.5', signingCertV2: '1.2.840.113549.1.9.16.2.47', signingCertV1: '1.2.840.113549.1.9.16.2.12', timeStampToken: '1.2.840.113549.1.9.16.2.14', tstInfo: '1.2.840.113549.1.9.16.1.4',
  rsa: '1.2.840.113549.1.1.1', rsaPss: '1.2.840.113549.1.1.10', ec: '1.2.840.10045.2.1', sha256: '2.16.840.1.101.3.4.2.1', ecdsaSha256: '1.2.840.10045.4.3.2',
};
const HASH = { '1.3.14.3.2.26': 'SHA-1', '2.16.840.1.101.3.4.2.1': 'SHA-256', '2.16.840.1.101.3.4.2.2': 'SHA-384', '2.16.840.1.101.3.4.2.3': 'SHA-512' };
const SIGALG = {          // signature algorithm -> [family, hash it fixes (or null: use the digest algorithm)]
  '1.2.840.113549.1.1.1': ['RSA', null], '1.2.840.113549.1.1.5': ['RSA', 'SHA-1'], '1.2.840.113549.1.1.11': ['RSA', 'SHA-256'], '1.2.840.113549.1.1.12': ['RSA', 'SHA-384'], '1.2.840.113549.1.1.13': ['RSA', 'SHA-512'],
  '1.2.840.113549.1.1.10': ['PSS', null],
  '1.2.840.10045.2.1': ['EC', null], '1.2.840.10045.4.1': ['EC', 'SHA-1'], '1.2.840.10045.4.3.2': ['EC', 'SHA-256'], '1.2.840.10045.4.3.3': ['EC', 'SHA-384'], '1.2.840.10045.4.3.4': ['EC', 'SHA-512'],
};
const CURVES = { '1.2.840.10045.3.1.7': { name: 'P-256', size: 32 }, '1.3.132.0.34': { name: 'P-384', size: 48 }, '1.3.132.0.35': { name: 'P-521', size: 66 } };
const RDN = { '2.5.4.3': 'CN', '2.5.4.10': 'O', '2.5.4.11': 'OU', '2.5.4.6': 'C', '2.5.4.7': 'L', '2.5.4.8': 'ST', '2.5.4.5': 'SERIALNUMBER', '2.5.4.12': 'T', '2.5.4.4': 'SN', '2.5.4.42': 'G', '1.2.840.113549.1.9.1': 'E', '0.9.2342.19200300.100.1.25': 'DC' };

function strOf(n) {
  const b = n.buf.subarray(n.body, n.bodyEnd);
  try {
    if (n.tag === 12) return new TextDecoder('utf-8').decode(b);
    if (n.tag === 30) return new TextDecoder('utf-16be').decode(b);
  } catch (_) {}
  return ascii(b, 0, b.length);
}
function nameOf(n) {
  const out = [];
  for (const rdn of kids(n)) for (const av of kids(rdn)) { const p = kids(av); const id = oidOf(p[0]); out.push({ oid: id, key: RDN[id] || id, value: strOf(p[1]) }); }
  return out;
}
const pick = (name, key) => { const a = name.find(x => x.key === key); return a ? a.value : ''; };
const nameText = (name) => name.map(a => a.key + '=' + a.value).reverse().join(', ');

/* Reads the fields of an X.509 certificate that matter here. */
SG.parseCert = function (der) {
  const c = parse(der), top = kids(c), t = kids(top[0]);
  const i = isC(t[0], 0) ? 1 : 0;
  const serial = t[i], issuer = t[i + 2], validity = kids(t[i + 3]), subject = t[i + 4], spki = t[i + 5];
  const alg = kids(kids(spki)[0]);
  const info = {
    der: der.slice(c.start, c.end), serialRaw: raw(serial), serial: toHex(body(serial)).replace(/^00/, ''), issuerRaw: raw(issuer), subjectRaw: raw(subject),
    issuer: nameOf(issuer), subject: nameOf(subject), notBefore: timeOf(validity[0]), notAfter: timeOf(validity[1]),
    spki: raw(spki), keyAlg: oidOf(alg[0]), keyParam: isU(alg[1], 6) ? oidOf(alg[1]) : null, keyUsage: null, ca: false, ski: null,
    tbs: raw(top[0]), sigAlg: oidOf(kids(top[1])[0]), sigAlgNode: kids(top[1])[1] || null, sigValue: body(top[2]).subarray(1),
  };
  info.selfIssued = same(info.issuerRaw, info.subjectRaw);
  info.cn = pick(info.subject, 'CN') || pick(info.subject, 'O') || pick(info.subject, 'E') || 'Unnamed';
  info.issuerCn = pick(info.issuer, 'CN') || pick(info.issuer, 'O') || 'Unknown issuer';
  info.subjectText = nameText(info.subject); info.issuerText = nameText(info.issuer);
  if (info.keyAlg === O.rsa) {
    const bits = body(kids(spki)[1]), key = kids(derNode(bits, 1, bits.length));
    let n = body(key[0]); if (n[0] === 0) n = n.subarray(1);
    info.modulus = n; info.keyLabel = 'RSA ' + n.length * 8;
  } else if (info.keyAlg === O.ec) info.keyLabel = 'ECDSA ' + ((CURVES[info.keyParam] || {}).name || 'curve ' + info.keyParam);
  else info.keyLabel = info.keyAlg === O.rsaPss ? 'RSA-PSS' : 'key type ' + info.keyAlg;
  for (const x of t.slice(i + 6)) {
    if (!isC(x, 3)) continue;
    for (const e of kids(kids(x)[0])) {
      const p = kids(e), id = oidOf(p[0]), val = body(p[p.length - 1]);
      try {
        const v = parse(val);
        if (id === '2.5.29.15') { const b = body(v); info.keyUsage = b.length > 1 ? b[1] : 0; }
        else if (id === '2.5.29.19') { const k = kids(v); info.ca = !!(k[0] && isU(k[0], 1) && body(k[0])[0]); }
        else if (id === '2.5.29.14') info.ski = body(v);
      } catch (_) {}
    }
  }
  return info;
};

/* ---------- hashing and checking signatures ---------- */
async function digest(name, bytes) {
  if (subtle) return new Uint8Array(await subtle.digest(name, bytes));
  const forge = await PS.lib.forge();
  const md = forge.md[{ 'SHA-1': 'sha1', 'SHA-256': 'sha256', 'SHA-384': 'sha384', 'SHA-512': 'sha512' }[name]].create();
  for (let i = 0; i < bytes.length; i += 0x10000) md.update(bytes2bin(bytes.subarray(i, i + 0x10000)));
  return bin2bytes(md.digest().getBytes());
}
SG.digest = digest;
function derSigToRaw(sig, size) {
  const k = kids(parse(sig)), out = new Uint8Array(size * 2);
  [0, 1].forEach((j) => { let v = body(k[j]); while (v.length > size && v[0] === 0) v = v.subarray(1); if (v.length > size) throw new Error('bad signature value'); out.set(v, size * (j + 1) - v.length); });
  return out;
}
const rawSigToDer = (sig) => { const h = sig.length / 2; return SEQ(INT(sig.subarray(0, h)), INT(sig.subarray(h))); };
/* Returns true / false, or throws with a reason when this kind of signature cannot be checked here. */
async function verifySig(cert, algOid, algNode, hash, data, sig) {
  const kind = SIGALG[algOid];
  if (!kind) throw new Error('signature type ' + algOid + ' is not supported');
  const h = kind[1] || hash;
  if (kind[0] === 'EC' || cert.keyAlg === O.ec) {
    const curve = CURVES[cert.keyParam];
    if (!curve) throw new Error('this elliptic curve is not supported');
    if (!subtle) throw new Error('elliptic-curve signatures can only be checked on a secure page (https) or in the Windows app');
    const key = await subtle.importKey('spki', cert.spki, { name: 'ECDSA', namedCurve: curve.name }, false, ['verify']);
    return subtle.verify({ name: 'ECDSA', hash: h }, key, derSigToRaw(sig, curve.size), data);
  }
  if (kind[0] === 'PSS') {
    if (!subtle) throw new Error('this signature type can only be checked on a secure page (https) or in the Windows app');
    let ph = 'SHA-1', salt = 20;
    if (algNode) for (const p of kids(algNode)) { if (isC(p, 0)) ph = HASH[oidOf(kids(kids(p)[0])[0])] || ph; else if (isC(p, 2)) salt = intOf(kids(p)[0]); }
    const key = await subtle.importKey('spki', cert.spki, { name: 'RSA-PSS', hash: ph }, false, ['verify']);
    return subtle.verify({ name: 'RSA-PSS', saltLength: salt }, key, sig, data);
  }
  if (subtle) {
    const key = await subtle.importKey('spki', cert.spki, { name: 'RSASSA-PKCS1-v1_5', hash: h }, false, ['verify']);
    return subtle.verify({ name: 'RSASSA-PKCS1-v1_5' }, key, sig, data);
  }
  const forge = await PS.lib.forge();
  const pub = forge.pki.publicKeyFromAsn1(forge.asn1.fromDer(forge.util.createBuffer(bytes2bin(cert.spki))));
  try { return pub.verify(bytes2bin(await digest(h, data)), bytes2bin(sig)); } catch (_) { return false; }
}

/* Is a certificate still as its issuer signed it? true / false, or null when the issuer is not at hand or the method is unknown. */
async function certIntact(cert, chain) {
  const issuer = cert.selfIssued ? cert : chain.find(c => same(c.subjectRaw, cert.issuerRaw));
  if (!issuer) return null;
  try { return await verifySig(issuer, cert.sigAlg, cert.sigAlgNode, null, cert.tbs, cert.sigValue); } catch (_) { return null; }
}

/* ---------- digital IDs ---------- */
/* Opens a .pfx / .p12 file. Returns { cert, chain, keyLabel, sign(bytes), sigAlg, sigSize }. */
SG.loadPfx = async function (bytes, password) {
  const forge = await PS.lib.forge();
  let asn;
  try { asn = forge.asn1.fromDer(forge.util.createBuffer(bytes2bin(bytes))); } catch (e) { throw new Error('This is not a digital ID file (.pfx or .p12).'); }
  const tries = [password || ''];
  if (!password) tries.push(null);
  else if (/[^\x00-\x7f]/.test(password)) tries.push(forge.util.encodeUtf8(password));
  const keep = forge.pki.certificateFromAsn1;
  let p12 = null, lastErr = null;
  forge.pki.certificateFromAsn1 = () => { throw new Error('keep the certificate as it is'); };   // so every certificate stays byte for byte as stored
  try { for (const pw of tries) { try { p12 = forge.pkcs12.pkcs12FromAsn1(asn, false, pw); break; } catch (e) { lastErr = e; } } }
  finally { forge.pki.certificateFromAsn1 = keep; }
  if (!p12) {
    const m = String((lastErr && lastErr.message) || '');
    throw new Error(/MAC|password|decrypt/i.test(m) ? 'That password is not correct for this digital ID.' : 'This digital ID file could not be read (' + m + ').');
  }
  const keys = [], certs = [];
  for (const sc of p12.safeContents) for (const bag of sc.safeBags) {
    const at = bag.attributes || {}, id = at.localKeyId ? at.localKeyId[0] : null;
    if (bag.type === forge.pki.oids.certBag && bag.asn1) {
      try { const c = SG.parseCert(bin2bytes(forge.asn1.toDer(bag.asn1).getBytes())); c.localKeyId = id; certs.push(c); } catch (e) { console.warn('certificate skipped', e); }
    } else if (bag.type === forge.pki.oids.pkcs8ShroudedKeyBag || bag.type === forge.pki.oids.keyBag) {
      keys.push({ rsa: bag.key || null, pkcs8: bag.asn1 ? bin2bytes(forge.asn1.toDer(bag.asn1).getBytes()) : null, localKeyId: id });
    }
  }
  if (!certs.length) throw new Error('This file contains no certificate.');
  if (!keys.length) throw new Error('This file holds a certificate but no private key, so it cannot sign. Export the digital ID again and include the private key.');
  const key = keys[0];
  const id = { cert: null, chain: [], keyLabel: '', sign: null, sigAlg: null, sigSize: 0 };
  if (key.rsa) {
    id.sigSize = Math.ceil(key.rsa.n.bitLength() / 8);
    id.sigAlg = SEQ(OID(O.rsa), NULL());
    id.sign = async (data) => { const md = forge.md.sha256.create(); md.update(bytes2bin(data)); return bin2bytes(key.rsa.sign(md)); };
    let n = key.rsa.n.toString(16); if (n.length % 2) n = '0' + n;
    id.cert = certs.find(c => c.modulus && toHex(c.modulus) === n) || null;
  } else {
    const alg = kids(kids(parse(key.pkcs8))[1]), algOid = oidOf(alg[0]);
    const curve = algOid === O.ec && isU(alg[1], 6) ? CURVES[oidOf(alg[1])] : null;
    if (!curve) throw new Error('This digital ID uses a kind of key this app cannot sign with. RSA keys and elliptic-curve keys (P-256, P-384, P-521) work.');
    if (!subtle) throw new Error('Elliptic-curve digital IDs need a secure page (https, localhost or the Windows app).');
    const ck = await subtle.importKey('pkcs8', key.pkcs8, { name: 'ECDSA', namedCurve: curve.name }, false, ['sign']);
    id.sigSize = curve.size * 2 + 12;
    id.sigAlg = SEQ(OID(O.ecdsaSha256));
    id.sign = async (data) => rawSigToDer(new Uint8Array(await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, ck, data)));
    // the certificate that belongs to this key is the one that accepts a signature made with it
    const probe = crypto.getRandomValues(new Uint8Array(32)), sig = await id.sign(probe);
    const order = certs.filter(c => c.localKeyId && c.localKeyId === key.localKeyId).concat(certs.filter(c => !(c.localKeyId && c.localKeyId === key.localKeyId)));
    for (const c of order) { try { if (c.keyAlg === O.ec && await verifySig(c, O.ecdsaSha256, null, 'SHA-256', probe, sig)) { id.cert = c; break; } } catch (_) {} }
  }
  if (!id.cert) throw new Error('The private key in this file does not belong to any certificate in it.');
  id.keyLabel = id.cert.keyLabel;
  // the certificate, then whoever issued it, and so on
  id.chain = [id.cert];
  for (let cur = id.cert; !cur.selfIssued;) {
    const up = certs.find(c => !id.chain.includes(c) && same(c.subjectRaw, cur.issuerRaw));
    if (!up) break;
    id.chain.push(up); cur = up;
  }
  for (const c of certs) if (!id.chain.includes(c)) id.chain.push(c);
  return id;
};
/* things worth telling the user about a certificate before they sign with it */
SG.certNotes = function (cert, when) {
  const notes = [], now = when || new Date();
  if (cert.notAfter && now > cert.notAfter) notes.push('This certificate expired on ' + cert.notAfter.toLocaleDateString() + '. Readers will report that.');
  if (cert.notBefore && now < cert.notBefore) notes.push('This certificate is not valid before ' + cert.notBefore.toLocaleDateString() + '.');
  if (cert.keyUsage != null && !(cert.keyUsage & 0xC0)) notes.push('This certificate is not marked for signing documents; some readers will object.');
  if (cert.selfIssued) notes.push('Self-signed: readers show the signer as "not verified" until they are told to trust this certificate.');
  return notes;
};

/* Makes a new self-signed digital ID. Returns the .pfx file as bytes. */
SG.createId = async function (o) {
  const forge = await PS.lib.forge();
  const bits = o.bits || 2048;
  const keys = await new Promise((res, rej) => forge.pki.rsa.generateKeyPair({ bits, e: 0x10001 }, (err, k) => err ? rej(err) : res(k)));
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  const sn = crypto.getRandomValues(new Uint8Array(16)); sn[0] = (sn[0] & 0x7f) | 0x01;
  cert.serialNumber = toHex(sn);
  cert.validity.notBefore = new Date(Date.now() - 5 * 60000);
  cert.validity.notAfter = new Date(cert.validity.notBefore.getTime()); cert.validity.notAfter.setFullYear(cert.validity.notAfter.getFullYear() + (o.years || 5));
  const U8 = forge.asn1.Type.UTF8, attrs = [];
  if (o.country) attrs.push({ name: 'countryName', value: String(o.country).toUpperCase().slice(0, 2) });
  if (o.org) attrs.push({ name: 'organizationName', value: o.org, valueTagClass: U8 });
  if (o.unit) attrs.push({ name: 'organizationalUnitName', value: o.unit, valueTagClass: U8 });
  attrs.push({ name: 'commonName', value: o.name, valueTagClass: U8 });
  if (o.email) attrs.push({ name: 'emailAddress', value: o.email, valueTagClass: forge.asn1.Type.IA5STRING });
  cert.setSubject(attrs); cert.setIssuer(attrs);
  cert.setExtensions([{ name: 'basicConstraints', cA: false }, { name: 'keyUsage', critical: true, digitalSignature: true, nonRepudiation: true }, { name: 'subjectKeyIdentifier' }]);
  cert.sign(keys.privateKey, forge.md.sha256.create());
  const p12 = forge.pkcs12.toPkcs12Asn1(keys.privateKey, [cert], o.password, { algorithm: '3des', friendlyName: o.name, generateLocalKeyId: true });
  return bin2bytes(forge.asn1.toDer(p12).getBytes());
};

/* ---------- making the signature ---------- */
async function buildCms(id, docHash, signingTime) {
  const attrs = [
    SEQ(OID(O.contentType), SET(OID(O.data))),
    SEQ(OID(O.messageDigest), SET(OCT(docHash))),
    SEQ(OID(O.signingCertV2), SET(SEQ(SEQ(SEQ(OCT(await digest('SHA-256', id.cert.der))))))),
  ];
  if (signingTime) attrs.push(SEQ(OID(O.signingTime), SET(TIME(signingTime))));
  attrs.sort(cmpBytes);
  const sig = await id.sign(tlv(0x31, attrs));
  const sha = SEQ(OID(O.sha256), NULL());
  const signer = SEQ(INT(Uint8Array.of(1)), SEQ(id.cert.issuerRaw, id.cert.serialRaw), sha, tlv(0xA0, attrs), id.sigAlg, OCT(sig));
  const signed = SEQ(INT(Uint8Array.of(1)), SET(sha), SEQ(OID(O.data)), tlv(0xA0, id.chain.map(c => c.der)), SET(signer));
  return SEQ(OID(O.signedData), CTX(0, signed));
}
SG.reserveFor = (id) => id.chain.reduce((n, c) => n + c.der.length, 0) + id.sigSize + 2048;
/* Fills in the signature in a file written with an empty signature space (see save.js). Changes `bytes` in place. */
SG.seal = async function (bytes, id, o) {
  o = o || {};
  const gap = lastIndexOfSeq(bytes, codes('/' + PS.save.SIG_GAP));
  if (gap < 0) throw new Error('The place for the signature was not found in the file');
  const brStart = bytes.lastIndexOf(0x5B, gap), brEnd = bytes.indexOf(0x5D, gap) + 1;          // [ ... ]
  const objStart = lastIndexOfSeq(bytes, codes(' obj'), brStart), objEnd = indexOfSeq(bytes, codes('endobj'), brEnd);
  const key = indexOfSeq(bytes, codes('/Contents <'), objStart);
  if (brStart < 0 || brEnd <= 0 || objStart < 0 || key < 0 || (objEnd > 0 && key > objEnd)) throw new Error('The place for the signature was not found in the file');
  const cStart = key + 10, cEnd = bytes.indexOf(0x3E, cStart) + 1;
  const range = '[0 ' + cStart + ' ' + cEnd + ' ' + (bytes.length - cEnd);
  if (range.length + 1 > brEnd - brStart) throw new Error('The file is too large for the space kept for the byte range');
  bytes.set(codes(range.padEnd(brEnd - brStart - 1, ' ') + ']'), brStart);
  const hash = await digest('SHA-256', concat([bytes.subarray(0, cStart), bytes.subarray(cEnd)]));
  const cms = await buildCms(id, hash, o.pades ? null : (o.date || new Date()));
  const room = cEnd - cStart - 2;
  if (cms.length * 2 > room) throw new Error('The signature is larger than the space kept for it');
  bytes.set(codes(toHex(cms)), cStart + 1);
  return bytes;
};

/* ---------- reading signatures that are already in a file ---------- */
/* Finds every signature by its byte range, straight from the file as stored. */
SG.scan = function (bytes) {
  const out = [], needle = codes('/ByteRange');
  for (let at = indexOfSeq(bytes, needle, 0); at >= 0; at = indexOfSeq(bytes, needle, at + 10)) {
    const m = /^\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/.exec(ascii(bytes, at + 10, 96));
    if (!m) continue;
    const r = [+m[1], +m[2], +m[3], +m[4]];
    if (r[0] !== 0 || r[2] <= r[1] + 2 || r[2] + r[3] > bytes.length || bytes[r[1]] !== 0x3C || bytes[r[2] - 1] !== 0x3E) continue;
    if (out.some(s => s.range.join() === r.join())) continue;
    out.push({ range: r });
  }
  return out.sort((a, b) => (a.range[2] + a.range[3]) - (b.range[2] + b.range[3]));
};
function contentsOf(bytes, s) {
  const hex = ascii(bytes, s.range[1] + 1, s.range[2] - s.range[1] - 2).replace(/\s+/g, '');
  const n = hex.length >> 1, out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
  return out;
}
/* Checks one signature found by SG.scan against the file. */
SG.check = async function (bytes, s) {
  const res = { kind: 'signature', integrity: 'unknown', why: '', coversAll: s.range[2] + s.range[3] === bytes.length, after: bytes.length - (s.range[2] + s.range[3]), signer: null, chain: [], time: null, timestamp: null, hash: '', algo: '' };
  try {
    const cms = contentsOf(bytes, s);
    if (cms[0] !== 0x30) throw new Error('this is an older signature format this app cannot check');
    const ci = kids(parse(cms));
    if (oidOf(ci[0]) !== O.signedData) throw new Error('this signature format is not supported');
    const sd = kids(kids(ci[1])[0]), encap = kids(sd[2]);
    let certs = [], signers = [];
    for (const n of sd.slice(3)) { if (isC(n, 0)) certs = kids(n).filter(c => isU(c, 16)); else if (isU(n, 17)) signers = kids(n); }
    res.chain = certs.map(c => { try { return SG.parseCert(raw(c)); } catch (_) { return null; } }).filter(Boolean);
    if (!signers.length) throw new Error('the signature holds no signer');
    const si = kids(signers[0]);
    // who signed
    const sid = si[1];
    if (isU(sid, 16)) { const p = kids(sid); res.signer = res.chain.find(c => same(c.issuerRaw, raw(p[0])) && same(c.serialRaw, raw(p[1]))) || null; }
    else if (isC(sid, 0)) res.signer = res.chain.find(c => c.ski && same(c.ski, sid.buf.subarray(sid.body, sid.bodyEnd))) || null;
    if (!res.signer && res.chain.length === 1) res.signer = res.chain[0];
    if (!res.signer) throw new Error('the signer\'s certificate is not inside the signature');
    const hashName = HASH[oidOf(kids(si[2])[0])];
    if (!hashName) throw new Error('the hash method of this signature is not supported');
    res.hash = hashName;
    let k = 3, attrs = null;
    if (isC(si[k], 0)) attrs = si[k++];
    const algNode = kids(si[k++]), sig = body(si[k++]), unsigned = isC(si[k], 1) ? si[k] : null;
    const algOid = oidOf(algNode[0]);
    res.algo = (SIGALG[algOid] || [algOid])[0];
    // what was signed: the file around the signature, or (older and timestamp formats) a small record that names the file's hash
    const data = concat([bytes.subarray(0, s.range[1]), bytes.subarray(s.range[2], s.range[2] + s.range[3])]);
    const ctype = oidOf(encap[0]), inner = encap[1] ? body(kids(encap[1])[0]) : null;
    let content = data, docOk = true;
    if (inner) {
      content = inner;
      if (ctype === O.tstInfo) {
        res.kind = 'timestamp';
        const t = kids(parse(inner)), imp = kids(t[2]), th = HASH[oidOf(kids(imp[0])[0])];
        res.timestamp = t.map(x => (isU(x, 24) ? timeOf(x) : null)).find(Boolean) || null;
        if (!th) throw new Error('the hash method of this timestamp is not supported');
        docOk = same(await digest(th, data), body(imp[1]));
      } else docOk = same(await digest('SHA-1', data), inner);
    }
    let sigOk, certOk = true;
    if (attrs) {
      let md = null;
      for (const a of kids(attrs)) {
        const p = kids(a), id = oidOf(p[0]), v = kids(p[1])[0];
        if (id === O.messageDigest) md = body(v); else if (id === O.signingTime) res.time = timeOf(v);
        else if (id === O.signingCertV2 || id === O.signingCertV1) {
          // the signature names its certificate by hash: a swapped or altered certificate does not fit
          try {
            const e = kids(kids(kids(v)[0])[0]), hasAlg = id === O.signingCertV2 && isU(e[0], 16);
            const h = id === O.signingCertV1 ? 'SHA-1' : hasAlg ? HASH[oidOf(kids(e[0])[0])] : 'SHA-256';
            if (h && !same(await digest(h, res.signer.der), body(e[hasAlg ? 1 : 0]))) certOk = false;
          } catch (_) {}
        }
      }
      if (!md) throw new Error('the signature does not name the document it covers');
      if (!same(await digest(hashName, content), md)) docOk = false;
      const tbs = raw(attrs).slice(); tbs[0] = 0x31;
      sigOk = await verifySig(res.signer, algOid, algNode[1] || null, hashName, tbs, sig);
    } else sigOk = await verifySig(res.signer, algOid, algNode[1] || null, hashName, content, sig);
    if (unsigned) {
      try {
        for (const a of kids(unsigned)) {
          const p = kids(a);
          if (oidOf(p[0]) !== O.timeStampToken) continue;
          const tsd = kids(kids(kids(kids(p[1])[0])[1])[0]), tst = kids(parse(body(kids(kids(tsd[2])[1])[0])));
          res.timestamp = tst.map(x => (isU(x, 24) ? timeOf(x) : null)).find(Boolean) || null;
        }
      } catch (_) {}
    }
    if (sigOk && certOk && (await certIntact(res.signer, res.chain)) === false) certOk = false;
    if (!sigOk) { res.integrity = 'invalid'; res.why = 'the signature does not match the signer\'s certificate'; }
    else if (!certOk) { res.integrity = 'invalid'; res.why = 'the certificate inside the signature has been altered or swapped'; }
    else if (!docOk) { res.integrity = 'invalid'; res.why = 'the document was changed after it was signed'; }
    else res.integrity = 'valid';
  } catch (e) { res.integrity = 'unknown'; res.why = String((e && e.message) || e); }
  return res;
};

function pdfDateOf(s) {
  const m = /^D:(\d{4})(\d\d)?(\d\d)?(\d\d)?(\d\d)?(\d\d)?\s*([Zz+\-])?(\d\d)?'?(\d\d)?/.exec(s || '');
  if (!m) return null;
  let t = Date.UTC(+m[1], +(m[2] || 1) - 1, +(m[3] || 1), +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
  if (m[7] === '+' || m[7] === '-') t -= (m[7] === '+' ? 1 : -1) * ((+(m[8] || 0)) * 60 + (+(m[9] || 0))) * 60000;
  return new Date(t);
}
/* what the document says about each signature field (name, place on the page, reason...) */
async function readFields(src) {
  const L = await PS.lib.pdflib(), doc = await PS.save.load(src.bytes), ctx = doc.context, N = (s) => L.PDFName.of(s);
  const out = [], acro = doc.catalog.lookup(N('AcroForm'));
  if (!(acro instanceof L.PDFDict)) return out;
  const perms = doc.catalog.lookup(N('Perms')), certRef = perms instanceof L.PDFDict ? perms.get(N('DocMDP')) : null;
  const pageOf = new Map();
  doc.getPages().forEach((pg, i) => { const an = pg.node.Annots(); if (an) for (let k = 0; k < an.size(); k++) pageOf.set(an.get(k), i); });
  const text = (d, key) => { try { const x = d.lookup(N(key)); return x && x.decodeText ? x.decodeText() : ''; } catch (_) { return ''; } };
  const seen = new Set();
  const walk = (arr, ft, prefix) => {
    for (let i = 0; i < arr.size(); i++) {
      const ref = arr.get(i), d = ctx.lookup(ref);
      if (!(d instanceof L.PDFDict) || seen.has(d)) continue;
      seen.add(d);
      const myFt = d.get(N('FT')) || ft, name = (prefix ? prefix + '.' : '') + text(d, 'T'), ks = d.lookup(N('Kids'));
      if (myFt !== N('Sig')) { if (ks instanceof L.PDFArray) walk(ks, myFt, name); continue; }
      let wRef = ref, w = d;
      if (ks instanceof L.PDFArray && ks.size()) { wRef = ks.get(0); w = ctx.lookup(wRef); }
      const e = { field: name, page: pageOf.has(wRef) ? pageOf.get(wRef) : -1, rect: null, signed: false };
      try { const r = w.lookup(N('Rect')); if (r instanceof L.PDFArray) { const q = r.asRectangle(); e.rect = [q.x, q.y, q.x + q.width, q.y + q.height]; } } catch (_) {}
      const v = d.lookup(N('V'));
      if (v instanceof L.PDFDict) {
        e.signed = true;
        try { const br = v.lookup(N('ByteRange')); e.range = [0, 1, 2, 3].map(j => br.lookup(j).asNumber()); } catch (_) {}
        e.name = text(v, 'Name'); e.reason = text(v, 'Reason'); e.location = text(v, 'Location'); e.contact = text(v, 'ContactInfo');
        e.date = pdfDateOf(text(v, 'M')); e.subFilter = text(v, 'SubFilter');
        e.certifies = !!certRef && d.get(N('V')) === certRef;
        try { const tp = v.lookup(N('Reference')).lookup(0).lookup(N('TransformParams')); e.mdp = tp.lookup(N('P')).asNumber(); } catch (_) {}
      }
      out.push(e);
    }
  };
  const fields = acro.lookup(N('Fields'));
  if (fields instanceof L.PDFArray) walk(fields, null, '');
  return out;
}
/* Everything about the signatures of one opened file (worked out once, then remembered). */
SG.inspect = function (src) {
  if (!src.sigInfo) src.sigInfo = (async () => {
    const bytes = src.orig || src.bytes, list = SG.scan(bytes);
    if (!list.length) return { list: [] };
    for (const s of list) s.result = await SG.check(bytes, s);
    let fields = [];
    try { fields = await readFields(src); } catch (e) { console.warn('signature fields could not be read', e); }
    for (const s of list) s.field = fields.find(f => f.range && f.range.join() === s.range.join()) || null;
    return { list, noChanges: fields.some(f => f.certifies && f.mdp === 1) };
  })();
  return src.sigInfo;
};
SG.current = function () { const src = D.primary && D.sources.get(D.primary); return src ? SG.inspect(src) : Promise.resolve({ list: [] }); };
/* can the open document be signed by adding to the file as it is on disk? (keeps earlier signatures valid) */
SG.canAppend = function () { const src = D.primary && D.sources.get(D.primary); return !!src && !src.encrypted && !D.security && docs.pristine(); };

/* ---------- signing the open document ---------- */
function localStamp(d) {
  const z = (n) => String(n).padStart(2, '0'), off = -d.getTimezoneOffset(), a = Math.abs(off);
  return d.getFullYear() + '.' + z(d.getMonth() + 1) + '.' + z(d.getDate()) + ' ' + z(d.getHours()) + ':' + z(d.getMinutes()) + ':' + z(d.getSeconds()) + ' ' + (off < 0 ? '-' : '+') + z(Math.floor(a / 60)) + "'" + z(a % 60) + "'";
}
/* The built-in PDF fonts only have Western letters. Text with other letters (a name in Devanagari, Greek, Chinese...)
   is drawn with the fonts of this computer into a picture, and the picture goes into the signature box. */
const plainLatin = (s) => /^[\x20-\x7e\xa0-\xff\u20ac\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\u017d\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\u017e\u0178\n]*$/.test(s);
async function textPicture(text, box, maxSize, bold, centre) {
  const K = 4, c = document.createElement('canvas'), g = c.getContext('2d');
  c.width = Math.max(8, Math.round(box.w * K)); c.height = Math.max(8, Math.round(box.h * K));
  const font = (size) => (bold ? '700 ' : '400 ') + size * K + 'px "Segoe UI", "Nirmala UI", "Noto Sans", Arial, sans-serif';
  let size = maxSize, lines = [];
  for (; size >= 3; size -= 0.5) {
    g.font = font(size); lines = [];
    for (const para of text.split('\n')) {
      let line = '';
      for (const word of para.split(/\s+/).filter(Boolean)) {
        const t = line ? line + ' ' + word : word;
        if (g.measureText(t).width <= c.width || !line) line = t; else { lines.push(line); line = word; }
      }
      lines.push(line);
    }
    if (lines.length * size * 1.25 <= box.h + 0.01 && lines.every(l => g.measureText(l).width <= c.width + 1)) break;
  }
  g.font = font(size); g.fillStyle = '#111827'; g.textBaseline = 'alphabetic';
  const lh = size * 1.25 * K;
  let y = (centre ? Math.max(0, (c.height - lines.length * lh) / 2) : 0) + size * 0.95 * K;
  for (const l of lines) { g.fillText(l, centre ? Math.max(0, (c.width - g.measureText(l).width) / 2) : 0, y); y += lh; }
  return (await docs.addImage(PS.dataUrlToBytes(c.toDataURL('image/png')), 'image/png')).id;
}
/* o: { identity, pageId, box, reason, location, contact, pades, mdp, image }  ->  { bytes, mode, check } */
SG.produce = async function (o) {
  const id = o.identity, date = new Date(), name = id.cert.cn;
  const lines = ['Digitally signed by ' + name, 'Date: ' + localStamp(date)];
  if (o.reason) lines.push('Reason: ' + o.reason);
  if (o.location) lines.push('Location: ' + o.location);
  const look = { lines, image: o.image || null };
  if (o.box) {
    const lay = PS.save.sigLayout(o.box);
    if (lay.left && !look.image && !plainLatin(name)) look.nameImage = await textPicture(name, lay.left, lay.nameSize(lay.left), true, true);
    if (!plainLatin(lines.join('\n'))) look.linesImage = await textPicture(lines.join('\n'), lay.right, lay.textSize, false, false);
  }
  const sign = {
    pageId: o.pageId || null, box: o.box || null, look, name, date,
    reason: o.reason || '', location: o.location || '', contact: o.contact || '',
    subFilter: o.pades ? 'ETSI.CAdES.detached' : 'adbe.pkcs7.detached', mdp: o.mdp || 0, reserve: SG.reserveFor(id),
  };
  const src = D.primary && D.sources.get(D.primary), had = src ? SG.scan(src.orig || src.bytes).length : 0;
  let bytes = null, mode = 'rewrite';
  if (SG.canAppend()) {
    try { bytes = await PS.save.signAppend(sign); mode = 'append'; }
    catch (e) {
      console.warn('the file could not be extended in place', e);
      if (had) throw new Error('This signed file could not be extended without rewriting it, and rewriting would break the signature already in it. Nothing was changed. (' + ((e && e.message) || e) + ')');
    }
  }
  if (!bytes) bytes = await PS.save.build({ sign, onProgress: o.onProgress });
  await SG.seal(bytes, id, { pades: !!o.pades, date });
  const list = SG.scan(bytes), mine = list[list.length - 1];
  const check = mine ? await SG.check(bytes, mine) : null;
  if (!check || check.integrity !== 'valid' || !check.coversAll) throw new Error('The new signature did not pass its check, so nothing was saved' + (check && check.why ? ' (' + check.why + ')' : '') + '.');
  return { bytes, mode, check, removed: mode === 'rewrite' ? had : 0 };
};

/* ---------- dialogs ---------- */
const E = PS.el;
function idCard(id) {
  const c = id.cert, notes = SG.certNotes(c);
  return E('div', { class: 'sg-card' }, [
    E('div', { class: 'sg-name' }, [PS.icon('cert', 18), E('b', { text: c.cn })]),
    E('div', { class: 'sg-line', text: 'Issued by ' + (c.selfIssued ? 'itself (self-signed)' : c.issuerCn) + ' · ' + id.keyLabel }),
    E('div', { class: 'sg-line', text: 'Valid ' + (c.notBefore ? c.notBefore.toLocaleDateString() : '?') + ' to ' + (c.notAfter ? c.notAfter.toLocaleDateString() : '?') + (id.chain.length > 1 ? ' · ' + id.chain.length + ' certificates in the file' : '') }),
    ...notes.map(n => E('div', { class: 'sg-note', text: n })),
  ]);
}
SG.createDialog = async function () {
  const v = await PS.formDialog('Create a digital ID', [
    { key: 'name', label: 'Your name', value: PS.settings.get('author', '') === 'Author' ? '' : PS.settings.get('author', '') },
    { key: 'org', label: 'Organisation (optional)' },
    { key: 'email', label: 'Email (optional)', type: 'email' },
    { key: 'country', label: 'Country code (optional)', placeholder: 'two letters, e.g. IN' },
    { key: 'years', label: 'Valid for', type: 'select', options: [['1', '1 year'], ['2', '2 years'], ['5', '5 years'], ['10', '10 years']], value: '5' },
    { key: 'bits', label: 'Key', type: 'select', options: [['2048', 'RSA 2048 (standard)'], ['3072', 'RSA 3072 (stronger, slower)']], value: '2048' },
    { key: 'password', label: 'Password for the file', type: 'password' },
    { key: 'again', label: 'Repeat the password', type: 'password' },
  ], {
    width: 520, ok: 'Create and save',
    intro: 'This makes a self-signed digital ID and saves it as a .pfx file that you keep. Anyone who has the file and its password can sign as you, so store it safely. Readers show a self-signed signer as "not verified" until they choose to trust your certificate; for signatures that are trusted automatically, get a digital ID from a certificate authority.',
    validate: (x) => !x.name.trim() ? 'Type your name' : (x.country && !/^[A-Za-z]{2}$/.test(x.country.trim())) ? 'The country code is two letters, for example IN' : x.password.length < 6 ? 'Use a password of at least 6 characters' : x.password !== x.again ? 'The two passwords are not the same' : null,
  });
  if (!v) return null;
  const pfx = await PS.busy('Making the digital ID…', () => SG.createId({ name: v.name.trim(), org: v.org.trim(), email: v.email.trim(), country: v.country.trim(), years: +v.years, bits: +v.bits, password: v.password }));
  const id = await SG.loadPfx(pfx, v.password);
  const r = await PS.saveFile(pfx, v.name.trim().replace(/[^\w.\- ]+/g, '_') + '.pfx', { mime: 'application/x-pkcs12', desc: 'Digital ID', saveAs: true });
  if (!r) PS.toast('The digital ID was not saved to a file. It can be used until you close the app, then it is gone.', 'warn', 9000);
  else PS.toast('Digital ID saved as ' + r.name + '. Keep the file and its password safe.', 'info', 7000);
  return id;
};

SG.dialog = async function () {
  if (!D.open) return;
  PS.tools.finishEdit();
  if (PS.save.pendingRedactions()) { PS.toast('Apply or remove the redaction marks first. A signed file cannot be redacted afterwards without breaking the signature.', 'warn', 8000); return; }
  const info = await SG.current().catch(() => ({ list: [] }));
  const had = info.list.length, append = SG.canAppend();
  if (had && info.noChanges && !(await PS.confirm('This document does not allow changes', 'An earlier signer certified this document with "no changes allowed". Readers will report a signature added now as a forbidden change. Continue anyway?', 'Continue'))) return;

  let pending = null, dlg = null;
  const idBox = E('div', { class: 'sg-id' });
  const unlock = async () => {
    const pw = idBox.querySelector('input[type=password]');
    try { SG.identity = await SG.loadPfx(pending.bytes, pw ? pw.value : ''); pending = null; drawId(); }
    catch (e) { PS.toast(e.message, 'error'); if (pw) { pw.focus(); pw.select(); } }
  };
  const choose = async () => {
    const f = await PS.pickFiles({ accept: '.pfx,.p12,application/x-pkcs12' });
    if (!f.length) return;
    pending = f[0]; drawId();
  };
  function drawId() {
    idBox.replaceChildren();
    if (SG.identity) {
      idBox.append(idCard(SG.identity), E('button', { class: 'btn small', text: 'Use another digital ID', onclick: () => { SG.identity = null; pending = null; drawId(); } }));
    } else if (pending) {
      const pw = E('input', { type: 'password', placeholder: 'Password of this digital ID', autocomplete: 'off' });
      idBox.append(E('div', { class: 'sg-line', text: pending.name }),
        E('div', { class: 'sign-row' }, [pw, E('button', { class: 'btn primary', text: 'Unlock', onclick: unlock }), E('button', { class: 'btn', text: 'Other file…', onclick: () => choose().catch(PS.fail) })]));
      setTimeout(() => pw.focus(), 40);
    } else {
      idBox.append(E('p', { class: 'form-note', text: 'A digital ID is a .pfx or .p12 file that holds your certificate and its private key. It stays on this computer; only the certificate is put into the PDF.' }),
        E('div', { class: 'sign-row' }, [
          E('button', { class: 'btn primary', text: 'Choose a .pfx / .p12 file…', onclick: () => choose().catch(PS.fail) }),
          E('button', { class: 'btn', text: 'Create a new digital ID…', onclick: async () => { try { const id = await SG.createDialog(); if (id) { SG.identity = id; drawId(); } } catch (e) { PS.fail(e); } } }),
        ]));
    }
    if (dlg) relabel();
  }
  const saved = PS.settings.get('signatures', []);
  const form = PS.form([
    { type: 'heading', label: 'Details shown with the signature (optional)' },
    { key: 'reason', label: 'Reason', placeholder: 'for example: I approve this document', value: PS.settings.get('sigReason', '') },
    { key: 'location', label: 'Location', placeholder: 'for example: Mumbai', value: PS.settings.get('sigLocation', '') },
    { key: 'contact', label: 'Contact', placeholder: 'email or phone', value: PS.settings.get('sigContact', '') },
    { type: 'heading', label: 'Appearance and rules' },
    { key: 'visible', label: 'On the page', type: 'select', options: [['1', 'Visible: I will draw a box on the page'], ['0', 'Invisible: nothing is drawn on the page']], value: PS.settings.get('sigVisible', '1') },
    { key: 'picture', label: 'Show my saved hand-drawn signature in the box', type: 'checkbox', value: saved.length > 0 && PS.settings.get('sigPicture', true), showIf: (v) => v.visible === '1' && saved.length > 0 },
    { key: 'mdp', label: 'After signing', type: 'select', value: '0', options: had
      ? [['0', 'Others may still sign, fill in forms and comment']]
      : [['0', 'Others may still sign, fill in forms and comment'], ['1', 'Certify: no changes allowed'], ['2', 'Certify: only form filling and signing allowed'], ['3', 'Certify: comments, form filling and signing allowed']] },
    { key: 'format', label: 'Format', type: 'select', value: PS.settings.get('sigFormat', 'pkcs7'), options: [['pkcs7', 'Standard (PKCS#7): widest compatibility'], ['pades', 'PAdES (CAdES): European standard']] },
  ]);
  const notes = [];
  if (had && append) notes.push('This document is already signed. Your signature is added without touching what is there, so the earlier signature' + (had > 1 ? 's stay' : ' stays') + ' valid.');
  if (had && !append) notes.push('This document is already signed, but it has been changed here' + (D.security ? ' or is password-protected' : '') + '. Signing now rewrites the file, and the earlier signature' + (had > 1 ? 's are' : ' is') + ' removed.');
  notes.push('The signed copy is saved as a new file. Any later change to that file breaks the signature.');
  const body = E('div', { class: 'sg-dialog' }, [E('div', { class: 'form-heading', text: 'Digital ID' }), idBox, form.el, ...notes.map(n => E('p', { class: 'form-note', text: n }))]);
  const relabel = () => { if (dlg && dlg.primaryBtn) dlg.primaryBtn.textContent = !SG.identity && pending ? 'Unlock' : form.get().visible === '1' ? 'Next: place the signature' : 'Sign and save'; };
  form.el.addEventListener('change', relabel);
  drawId();
  const v = await PS.dialog({
    title: 'Sign with a certificate', content: body, width: 580, sticky: true, noFocus: true, onOpen: (api) => { dlg = api; relabel(); },
    buttons: [{ label: 'Cancel', value: null }, { label: 'Sign and save', primary: true, onClick: async () => {
      if (!SG.identity && pending) { await unlock(); return false; }
      if (!SG.identity) { PS.toast('Choose or create a digital ID first', 'warn'); return false; }
      return form.get();
    } }],
  });
  if (!v) return;
  PS.settings.set('sigReason', v.reason); PS.settings.set('sigLocation', v.location); PS.settings.set('sigContact', v.contact);
  PS.settings.set('sigVisible', v.visible); PS.settings.set('sigFormat', v.format); PS.settings.set('sigPicture', !!v.picture);
  const opts = { identity: SG.identity, reason: v.reason.trim(), location: v.location.trim(), contact: v.contact.trim(), pades: v.format === 'pades', mdp: +v.mdp || 0, picture: v.visible === '1' && v.picture && saved.length ? saved[0] : null };
  if (v.visible !== '1') return SG.finish(opts, null, null);
  if (PS.ui.mode === 'pages') PS.ui.setMode('view');
  PS.tools.set('certbox', { done: (pg, box) => SG.finish(opts, pg, box) });
};
SG.finish = async function (opts, pg, box) {
  const sec = D.security, o = Object.assign({}, opts, { pageId: pg ? pg.id : null, box });
  if (box && opts.picture) { try { o.image = (await docs.addImage(PS.dataUrlToBytes(opts.picture), 'image/png')).id; } catch (e) { console.warn(e); } }
  const out = await PS.busy('Signing…', () => SG.produce(Object.assign(o, { onProgress: (f) => PS.tick(f, 'Writing pages…') })));
  PS.save.showWarnings();
  const r = await PS.saveFile(out.bytes, PS.baseName(D.name).replace(/-signed$/, '') + '-signed.pdf', { saveAs: true, desc: 'PDF document' });
  if (!r) { PS.toast('Not saved: signing was cancelled, and the document here is unchanged.', 'warn', 6000); return null; }
  D.dirty = false;
  SG.quiet = true;
  try { await docs.open(out.bytes, r.name, r.handle, sec && sec.userPassword ? { password: sec.userPassword, noPrompt: true } : undefined); } finally { SG.quiet = false; }
  if (PS.ui.openSide) PS.ui.openSide('signs');
  PS.toast('Signed by ' + opts.identity.cert.cn + ' and saved as ' + r.name + '. The signature passed its check.' + (out.removed ? ' The earlier signature was removed because the document had been changed.' : ''), 'info', 8000);
  return out;
};
PS.secure.certSign = () => SG.dialog().catch(PS.fail);

/* ---------- the Signatures panel ---------- */
function verdict(s) {
  const r = s.result, what = r.kind === 'timestamp' ? 'timestamp' : 'signature';
  if (r.integrity === 'invalid') return { cls: 'bad', icon: 'x', text: 'NOT valid: ' + r.why + '.' };
  if (r.integrity === 'unknown') return { cls: 'unk', icon: 'help', text: 'Could not be checked: ' + r.why + '.' };
  if (r.coversAll) return { cls: 'ok', icon: 'check', text: 'Valid. The document has not changed since this ' + what + ' was made.' };
  return { cls: 'ok', icon: 'check', text: 'Valid for the version that was signed. More was added to the file afterwards (' + PS.fmtBytes(r.after) + '), for example a later signature.' };
}
SG.describe = function (s) {
  const r = s.result, f = s.field || {}, c = r.signer, v = verdict(s), lines = [];
  const when = r.time || f.date || null;
  lines.push(v.text);
  if (when) lines.push('Signed on ' + when.toLocaleString() + ' (the signer\'s own clock).');
  if (r.timestamp) lines.push((r.kind === 'timestamp' ? 'Timestamp: ' : 'Carries a timestamp: ') + r.timestamp.toLocaleString() + '.');
  if (f.reason) lines.push('Reason: ' + f.reason);
  if (f.location) lines.push('Location: ' + f.location);
  if (f.contact) lines.push('Contact: ' + f.contact);
  if (f.certifies) lines.push('Certifies the document: ' + ({ 1: 'no changes allowed', 2: 'only form filling and signing allowed', 3: 'comments, form filling and signing allowed' }[f.mdp] || 'changes limited') + '.');
  if (c) {
    lines.push('Certificate: ' + c.subjectText);
    lines.push('Issued by: ' + (c.selfIssued ? 'itself (self-signed)' : c.issuerText));
    lines.push('Certificate valid ' + (c.notBefore ? c.notBefore.toLocaleDateString() : '?') + ' to ' + (c.notAfter ? c.notAfter.toLocaleDateString() : '?') + ' · ' + c.keyLabel + ' · ' + r.hash);
    const at = when || new Date();
    if (c.notAfter && at > c.notAfter) lines.push('The certificate had expired when this was signed.');
    if (c.notBefore && at < c.notBefore) lines.push('The certificate was not valid yet when this was signed.');
  }
  return { verdict: v, title: (r.kind === 'timestamp' ? 'Timestamp' : 'Signed by ' + (c ? c.cn : (f.name || 'unknown signer'))), lines };
};
SG.panel = {};
SG.panel.render = async function (host) {
  host.replaceChildren(E('div', { class: 'side-empty', text: 'Checking signatures…' }));
  const token = SG.panel.token = (SG.panel.token || 0) + 1;
  const info = await SG.current();
  if (token !== SG.panel.token) return;
  host.replaceChildren();
  host.appendChild(E('div', { class: 'side-bar' }, [
    E('span', { class: 'side-count', text: info.list.length + ' signature' + (info.list.length === 1 ? '' : 's') }),
    E('button', { class: 'btn small', onclick: () => SG.dialog().catch(PS.fail) }, [PS.icon('cert', 14), 'Sign…']),
  ]));
  if (!info.list.length) { host.appendChild(E('div', { class: 'side-empty', text: 'This document has no digital signatures. Use Sign to add one with your digital ID (.pfx or .p12 file).' })); return; }
  if (!docs.pristine()) host.appendChild(E('div', { class: 'sg-warn', text: 'You have changed this document here. The signatures below belong to the file as it was opened; saving the changed document leaves them out.' }));
  info.list.forEach((s, i) => {
    const d = SG.describe(s), f = s.field;
    const row = E('div', { class: 'sg-row ' + d.verdict.cls }, [
      E('div', { class: 'sg-head' }, [PS.icon(d.verdict.icon, 16), E('b', { text: d.title })]),
      ...d.lines.slice(0, 4).map(l => E('div', { class: 'sg-line', text: l })),
      E('div', { class: 'sg-actions' }, [
        E('button', { class: 'btn small', text: 'Details', onclick: (e) => { e.stopPropagation(); SG.details(s, i); } }),
        s.result.signer ? E('button', { class: 'btn small', text: 'Save certificate', title: 'Save the signer\'s certificate as a .cer file', onclick: (e) => { e.stopPropagation(); PS.saveFile(s.result.signer.der, s.result.signer.cn.replace(/[^\w.\- ]+/g, '_') + '.cer', { mime: 'application/pkix-cert', desc: 'Certificate', saveAs: true }).catch(PS.fail); } }) : null,
      ]),
    ]);
    if (f && f.page >= 0 && f.rect && f.rect[2] - f.rect[0] > 1) {
      row.classList.add('go'); row.title = 'Show on page ' + (f.page + 1);
      row.addEventListener('click', () => { if (PS.ui.mode === 'pages') PS.ui.setMode('view'); const pg = D.pages[f.page]; PS.view.goto(f.page, pg ? PS.geom.rectToView(docs.matrix(pg), f.rect).y : 0); });
    }
    host.appendChild(row);
  });
  host.appendChild(E('div', { class: 'side-empty', text: 'What is checked: that the document is unchanged and that the signature fits the certificate inside it. Not checked: whether that certificate comes from an authority you trust, and whether it has been revoked.' }));
};
SG.details = function (s, i) {
  const d = SG.describe(s), r = s.result;
  const rows = d.lines.slice();
  if (s.field && s.field.field) rows.push('Field: ' + s.field.field + (s.field.page >= 0 ? ' on page ' + (s.field.page + 1) : '') + (s.field.subFilter ? ' · format ' + s.field.subFilter : ''));
  rows.push('Covers bytes 0–' + s.range[1] + ' and ' + s.range[2] + '–' + (s.range[2] + s.range[3]) + ' of the file.');
  if (r.chain.length > 1) rows.push('Certificates inside the signature: ' + r.chain.map(c => c.cn).join(' ← '));
  if (r.signer) rows.push('Certificate serial number: ' + r.signer.serial);
  rows.push('This app does not check whether the certificate comes from a trusted authority or has been revoked.');
  return PS.dialog({ title: d.title, width: 560, content: E('div', { class: 'sg-details ' + d.verdict.cls }, rows.map((l, k) => E('p', { class: k ? 'sg-line' : 'sg-verdict', text: l }))) });
};
/* signature fields on the page: one that holds a signature shows only what the signer put there, and opens its details on a click */
const signedFields = new Map();
SG.markWidget = function (el, name) {
  const hit = signedFields.get(name);
  el.classList.toggle('signed', !!hit);
  if (!hit) return;
  el.title = SG.describe(hit.s).title + ' — click for details';
  el.onclick = () => SG.details(hit.s, hit.i);
};
function refreshWidgets(info) {
  signedFields.clear();
  (info ? info.list : []).forEach((s, i) => { if (s.field && s.field.field) signedFields.set(s.field.field, { s, i }); });
  for (const el of PS.$$('.fld-sig')) SG.markWidget(el, el.dataset.field);
}
PS.on('doc:changed', (c) => { if (c.kind === 'all') SG.current().then(refreshWidgets).catch(() => {}); });
PS.on('doc:opened', () => {
  const src = D.primary && D.sources.get(D.primary), quiet = SG.quiet;
  signedFields.clear();
  if (!src) return;
  SG.inspect(src).then((info) => {
    if (D.primary !== src.id) return;
    refreshWidgets(info);
    if (!info.list.length) return;
    PS.emit('signs:changed');
    if (quiet) return;
    const bad = info.list.filter(s => s.result.integrity === 'invalid').length, unk = info.list.filter(s => s.result.integrity === 'unknown').length;
    const who = Array.from(new Set(info.list.map(s => s.result.signer && s.result.kind !== 'timestamp' ? s.result.signer.cn : null).filter(Boolean))).join(', ');
    if (bad) PS.toast('This document has a digital signature that is NOT valid. Open the Signatures panel for details.', 'error', 9000);
    else if (unk) PS.toast('This document is digitally signed' + (who ? ' by ' + who : '') + ', but a signature could not be checked. See the Signatures panel.', 'warn', 8000);
    else PS.toast('Digitally signed' + (who ? ' by ' + who : '') + '. The document has not been changed since. See the Signatures panel.', 'info', 7000);
  }).catch(e => console.warn('signature check', e));
});
})();
