#!/usr/bin/env bash
# Creates a local, self-signed code-signing identity "DevXDie Local Signing" in your login keychain.
#
# Why: macOS remembers privacy permissions (Accessibility, Screen Recording, Microphone, Speech Recognition) per
# signing identity. Without a stable identity every rebuild gets a new ad-hoc signature and macOS asks again.
# With it, you grant permissions once. The key never leaves this Mac (stored in ~/.devxdie/signing and the keychain).
#
# Run once:  bash scripts/make-signing-identity.sh
# The first build afterwards may show a keychain dialog: enter your login password and click "Always Allow".
set -euo pipefail
NAME="DevXDie Local Signing"
if security find-identity -p codesigning 2>/dev/null | grep -q "\"$NAME\""; then echo "already present: $NAME"; exit 0; fi
D="$HOME/.devxdie/signing"; mkdir -p "$D"; chmod 700 "$HOME/.devxdie" "$D"; cd "$D"
cat > cfg.cnf <<'EOF'
[req]
distinguished_name=dn
x509_extensions=ext
prompt=no
[dn]
CN=DevXDie Local Signing
[ext]
basicConstraints=critical,CA:false
keyUsage=critical,digitalSignature
extendedKeyUsage=critical,codeSigning
EOF
PASS="$(LC_ALL=C tr -dc 'A-Za-z0-9' </dev/urandom | head -c 24)"
/usr/bin/openssl req -x509 -newkey rsa:2048 -keyout key.pem -out cert.pem -days 3650 -nodes -config cfg.cnf 2>/dev/null
/usr/bin/openssl pkcs12 -export -out id.p12 -inkey key.pem -in cert.pem -passout "pass:$PASS" -name "$NAME" 2>/dev/null
security import id.p12 -k "$HOME/Library/Keychains/login.keychain-db" -P "$PASS" -T /usr/bin/codesign
rm -f key.pem id.p12; chmod 600 cert.pem
security find-identity -p codesigning | grep "\"$NAME\"" && echo "created: $NAME (rebuild with: npm run native:build)"
