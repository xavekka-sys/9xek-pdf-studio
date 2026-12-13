"""Checks the digital signatures in PDF files with pyHanko, independently of the app's own code.

pyHanko is a separate open-source PDF signing library. It checks more than OpenSSL can: that the signature
covers the file properly, what was changed after signing, and the "no changes allowed" certification.

    python tools/check-signed.py check  --trust root.pem[,more.pem] [--password pw] file.pdf [more.pdf ...]
    python tools/check-signed.py make   --certs samples/certs  --out samples/signed-by-pyhanko.pdf  samples/sample.pdf

"make" signs a file three times with the test digital IDs (RSA, elliptic curve, RSA-PSS), so the app's own
checker can be tried on signatures it did not make.

Needs:  pip install pyhanko
"""
import argparse
import io
import sys

from asn1crypto import pem, x509
from pyhanko.pdf_utils.incremental_writer import IncrementalPdfFileWriter
from pyhanko.pdf_utils.reader import PdfFileReader
from pyhanko.sign import fields, signers
from pyhanko.sign.validation import validate_pdf_signature
from pyhanko_certvalidator import ValidationContext


def load_certs(paths):
    out = []
    for p in paths:
        data = open(p, 'rb').read()
        if pem.detect(data):
            for _, _, der in pem.unarmor(data, multiple=True):
                out.append(x509.Certificate.load(der))
        else:
            out.append(x509.Certificate.load(data))
    return out


def check(args):
    roots = load_certs(args.trust.split(','))
    bad = total = 0
    for name in args.files:
        with open(name, 'rb') as fh:
            reader = PdfFileReader(fh, strict=False)
            if reader.encrypted:
                reader.decrypt(args.password or '')
            sigs = reader.embedded_signatures
            print('\n%s  (%d signature%s)' % (name.replace('\\', '/').split('/')[-1], len(sigs), '' if len(sigs) == 1 else 's'))
            if not sigs:
                bad += 1
                print('  FAIL  no signature found')
            for i, sig in enumerate(sigs):
                total += 1
                vc = ValidationContext(trust_roots=roots, allow_fetching=False)
                try:
                    st = validate_pdf_signature(sig, vc)
                except Exception as e:  # noqa: BLE001
                    bad += 1
                    print('  FAIL  signature %d (%s): %s: %s' % (i + 1, sig.field_name, type(e).__name__, e))
                    continue
                ok = bool(st.bottom_line)
                bad += 0 if ok else 1
                who = st.signing_cert.subject.native.get('common_name', '?')
                parts = [
                    'unchanged' if st.intact else 'CHANGED',
                    'signature fits the certificate' if st.valid else 'signature DOES NOT fit',
                    'signer trusted' if st.trusted else 'signer NOT trusted',
                    'covers ' + st.coverage.name,
                    'changes since: ' + (st.modification_level.name if st.modification_level is not None else '?'),
                    'format ' + sig.sig_object.get('/SubFilter', '?'),
                    st.md_algorithm,
                ]
                if st.docmdp_ok is not None:
                    parts.append('certification rules ' + ('kept' if st.docmdp_ok else 'BROKEN'))
                print('  %s  signature %d (%s) by %s: %s' % ('PASS' if ok else 'FAIL', i + 1, sig.field_name, who, '; '.join(parts)))
    print('\n%d of %d signatures passed the pyHanko check' % (total - bad, total))
    return 1 if bad else 0


def make(args):
    pw = open(args.certs + '/PASSWORD.txt', 'rb').read().strip()
    plan = [
        ('test-chain.pfx', 'ByChain', fields.SigSeedSubFilter.ADOBE_PKCS7_DETACHED, 'sha384', False),
        ('test-ec.pfx', 'ByEC', fields.SigSeedSubFilter.PADES, 'sha256', False),
        ('test-rsa.pfx', 'ByPSS', fields.SigSeedSubFilter.ADOBE_PKCS7_DETACHED, 'sha256', True),
    ]
    data = open(args.files[0], 'rb').read()
    for pfx, field, sub, md, pss in plan:
        signer = signers.SimpleSigner.load_pkcs12(pfx_file=args.certs + '/' + pfx, passphrase=pw, prefer_pss=pss)
        w = IncrementalPdfFileWriter(io.BytesIO(data), strict=False)
        meta = signers.PdfSignatureMetadata(field_name=field, subfilter=sub, md_algorithm=md, reason='Signed by pyHanko for the checks', location='Test bench')
        out = io.BytesIO()
        signers.sign_pdf(w, meta, signer=signer, output=out)
        data = out.getvalue()
    open(args.out, 'wb').write(data)
    print('wrote %s (%d bytes, %d signatures)' % (args.out, len(data), len(plan)))
    return 0


if __name__ == '__main__':
    try:
        sys.stdout.reconfigure(encoding='utf-8')      # names may contain letters the Windows console code page lacks
    except Exception:  # noqa: BLE001
        pass
    ap = argparse.ArgumentParser()
    ap.add_argument('mode', choices=['check', 'make'])
    ap.add_argument('--trust', default='')
    ap.add_argument('--password', default='')
    ap.add_argument('--certs', default='samples/certs')
    ap.add_argument('--out', default='samples/signed-by-pyhanko.pdf')
    ap.add_argument('files', nargs='+')
    a = ap.parse_args()
    sys.exit(check(a) if a.mode == 'check' else make(a))
