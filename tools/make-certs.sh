#!/usr/bin/env bash
# Makes the TEST certificates in samples/certs (used only by the automated checks).
# They are throw-away identities: never sign a real document with them.
# Run from the project folder in Git Bash:  bash tools/make-certs.sh
# Needs OpenSSL 3 (it comes with Git for Windows).
set -euo pipefail
export MSYS_NO_PATHCONV=1
out="samples/certs"
pw="$(cat "$out/PASSWORD.txt" 2>/dev/null || true)"
if [ -z "$pw" ]; then
  mkdir -p "$out"
  pw="test-$(openssl rand -hex 4)"
  printf '%s' "$pw" > "$out/PASSWORD.txt"
fi
tmp="$(cygpath -m "$(mktemp -d)")"
trap 'rm -rf "$tmp"' EXIT
q() { "$@" >"$tmp/log" 2>&1 || { cat "$tmp/log"; exit 1; }; }
# a minimal OpenSSL configuration of our own, so a missing or unusual system-wide one does not matter
printf '[req]\ndistinguished_name=dn\nprompt=no\n[dn]\n' > "$tmp/openssl.cnf"
export OPENSSL_CONF="$tmp/openssl.cnf"

# 1. self-signed RSA 2048 identity
q openssl req -x509 -newkey rsa:2048 -nodes -keyout "$tmp/rsa.key" -out "$out/test-rsa.pem" -days 3650 -sha256 \
  -subj "/C=IN/O=9XEK Test/CN=Test Signer RSA/emailAddress=rsa@test.invalid" \
  -addext "keyUsage=critical,digitalSignature,nonRepudiation" -addext "basicConstraints=CA:FALSE"
q openssl pkcs12 -export -inkey "$tmp/rsa.key" -in "$out/test-rsa.pem" -name "Test Signer RSA" -out "$out/test-rsa.pfx" -passout "pass:$pw"
# the same identity in the older file format (3DES / SHA-1), as written by older Windows versions
q openssl pkcs12 -export -inkey "$tmp/rsa.key" -in "$out/test-rsa.pem" -name "Test Signer RSA" -out "$out/test-rsa-3des.pfx" -passout "pass:$pw" \
  -keypbe PBE-SHA1-3DES -certpbe PBE-SHA1-3DES -macalg sha1

# 2. self-signed elliptic-curve (P-256) identity
q openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -keyout "$tmp/ec.key" -out "$out/test-ec.pem" -days 3650 -sha256 \
  -subj "/C=IN/O=9XEK Test/CN=Test Signer EC" -addext "keyUsage=critical,digitalSignature,nonRepudiation" -addext "basicConstraints=CA:FALSE"
q openssl pkcs12 -export -inkey "$tmp/ec.key" -in "$out/test-ec.pem" -name "Test Signer EC" -out "$out/test-ec.pfx" -passout "pass:$pw"

# 3. a chain: root authority -> intermediate authority -> signer (RSA 3072 signer)
q openssl req -x509 -newkey rsa:2048 -nodes -keyout "$tmp/root.key" -out "$out/test-root.pem" -days 3650 -sha256 \
  -subj "/C=IN/O=9XEK Test/CN=9XEK Test Root CA" -addext "basicConstraints=critical,CA:TRUE" -addext "keyUsage=critical,keyCertSign,cRLSign"
q openssl req -newkey rsa:2048 -nodes -keyout "$tmp/int.key" -out "$tmp/int.csr" -subj "/C=IN/O=9XEK Test/CN=9XEK Test Issuing CA"
printf 'basicConstraints=critical,CA:TRUE,pathlen:0\nkeyUsage=critical,keyCertSign,cRLSign\nsubjectKeyIdentifier=hash\nauthorityKeyIdentifier=keyid\n' > "$tmp/int.ext"
q openssl x509 -req -in "$tmp/int.csr" -CA "$out/test-root.pem" -CAkey "$tmp/root.key" -CAserial "$tmp/root.srl" -CAcreateserial -out "$tmp/int.pem" -days 3650 -sha256 -extfile "$tmp/int.ext"
q openssl req -newkey rsa:3072 -nodes -keyout "$tmp/leaf.key" -out "$tmp/leaf.csr" -subj "/C=IN/O=9XEK Test/OU=Checks/CN=Test Signer Chain"
printf 'basicConstraints=CA:FALSE\nkeyUsage=critical,digitalSignature,nonRepudiation\nsubjectKeyIdentifier=hash\nauthorityKeyIdentifier=keyid\n' > "$tmp/leaf.ext"
q openssl x509 -req -in "$tmp/leaf.csr" -CA "$tmp/int.pem" -CAkey "$tmp/int.key" -CAserial "$tmp/int.srl" -CAcreateserial -out "$tmp/leaf.pem" -days 3650 -sha256 -extfile "$tmp/leaf.ext"
cat "$tmp/int.pem" "$out/test-root.pem" > "$tmp/chain.pem"
q openssl pkcs12 -export -inkey "$tmp/leaf.key" -in "$tmp/leaf.pem" -certfile "$tmp/chain.pem" -name "Test Signer Chain" -out "$out/test-chain.pfx" -passout "pass:$pw"
cp "$tmp/int.pem" "$out/test-intermediate.pem"

# 4. other key sizes: elliptic curve P-384 and P-521, and RSA 4096 (all self-signed)
for pair in secp384r1:ec384 secp521r1:ec521; do
  curve="${pair%%:*}"; name="${pair##*:}"
  q openssl req -x509 -newkey ec -pkeyopt "ec_paramgen_curve:$curve" -nodes -keyout "$tmp/$name.key" -out "$out/test-$name.pem" -days 3650 -sha256 \
    -subj "/C=IN/O=9XEK Test/CN=Test Signer $name" -addext "keyUsage=critical,digitalSignature,nonRepudiation" -addext "basicConstraints=CA:FALSE"
  q openssl pkcs12 -export -inkey "$tmp/$name.key" -in "$out/test-$name.pem" -name "Test Signer $name" -out "$out/test-$name.pfx" -passout "pass:$pw"
done
q openssl req -x509 -newkey rsa:4096 -nodes -keyout "$tmp/rsa4096.key" -out "$out/test-rsa4096.pem" -days 3650 -sha256 \
  -subj "/C=IN/O=9XEK Test/CN=Test Signer rsa4096" -addext "keyUsage=critical,digitalSignature,nonRepudiation" -addext "basicConstraints=CA:FALSE"
q openssl pkcs12 -export -inkey "$tmp/rsa4096.key" -in "$out/test-rsa4096.pem" -name "Test Signer rsa4096" -out "$out/test-rsa4096.pfx" -passout "pass:$pw"

ls -1 "$out"
echo "done; the password for every .pfx here is in $out/PASSWORD.txt"
