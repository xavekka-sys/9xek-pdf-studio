TEST digital IDs for the automated checks of 9XEK PDF Studio.

These are throw-away identities made by tools/make-certs.sh. Their private keys are in this folder
and their password is in PASSWORD.txt, so they prove nothing about who signed: never use them
to sign a real document, and never tell a PDF reader to trust them outside testing.

  test-rsa.pfx        self-signed, RSA 2048, current .pfx format (AES-256)
  test-rsa-3des.pfx   the same identity in the older .pfx format (3DES / SHA-1)
  test-ec.pfx         self-signed, elliptic curve P-256
  test-chain.pfx      RSA 3072 signer with its issuing authority and root authority
  test-ec384.pfx, test-ec521.pfx, test-rsa4096.pfx   self-signed, other key sizes
  *.pem               the certificates only (no keys), for the checking tools

Run  bash tools/make-certs.sh  to make a fresh set (delete PASSWORD.txt first for a new password).
