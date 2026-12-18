#!/bin/bash
# Offline deployment-hook test. Uses only synthetic certificates and mocked reload.
set -euo pipefail
src=examples/consumer-hosting/hostname/deploy-certificate.sh
test -f "$src"
work=$(mktemp -d /tmp/oc-renewal-fixture.XXXXXX)
trap 'rm -rf "$work"' EXIT
mkdir -p "$work"/{trust,lineage,dst/gen.previous,bin}
host=openchess.example.invalid
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -days 5 -subj /CN=OpenChess-Migration-Fixture-CA -keyout "$work/ca-key.pem" -out "$work/trust/ca.pem" 2>/dev/null
openssl rehash "$work/trust"
issue(){
 local dir=$1
 openssl req -new -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -subj "/CN=$host" -keyout "$dir/privkey.pem" -out "$work/request.pem" 2>/dev/null
 printf 'subjectAltName=DNS:%s\nkeyUsage=digitalSignature\nextendedKeyUsage=serverAuth\n' "$host" > "$work/extensions"
 openssl x509 -req -in "$work/request.pem" -CA "$work/trust/ca.pem" -CAkey "$work/ca-key.pem" -CAcreateserial -days 4 -extfile "$work/extensions" -out "$dir/cert.pem" 2>/dev/null
 cp "$work/trust/ca.pem" "$dir/chain.pem"; cat "$dir/cert.pem" "$dir/chain.pem" > "$dir/fullchain.pem"
}
issue "$work/dst/gen.previous"
issue "$work/lineage"
ln -s gen.previous "$work/dst/current"
printf '%s\n' 'fixture Caddyfile, never bound' > "$work/Caddyfile"
sha256sum "$work/Caddyfile" | cut -d' ' -f1 > "$work/dst/approved-config.sha256"
export OC_TEST_ROOT="$work" PATH="$work/bin:$PATH"
cat > "$work/bin/caddy" <<'SH'
#!/bin/bash
set -eu
case "$1" in
  validate) test -s "$OC_TEST_ROOT/dst/current/fullchain.pem" && test -s "$OC_TEST_ROOT/dst/current/privkey.pem";;
  reload) printf '%s\n' "$(readlink "$OC_TEST_ROOT/dst/current")" >> "$OC_TEST_ROOT/reloads";;
  *) exit 1;;
esac
SH
cat > "$work/bin/systemctl" <<'SH'
#!/bin/bash
test "$*" = 'is-active --quiet openchess-cert-renew.service' || exit 2
test -f "$OC_TEST_ROOT/old-renew-busy"
SH
cat > "$work/bin/timeout" <<'SH'
#!/bin/bash
set -eu
case "$*" in *'openssl s_client -connect 127.0.0.1:443 -servername openchess.example.invalid -verify_hostname openchess.example.invalid -verify_return_error'*) ;; *) exit 2;; esac
if test -f "$OC_TEST_ROOT/reload-served-old"; then cat "$OC_TEST_ROOT/old-visible"; else cat "$OC_TEST_ROOT/dst/current/fullchain.pem"; fi
SH
cat > "$work/bin/chown" <<'SH'
#!/bin/bash
test "$1" = root:caddy
SH
cat > "$work/bin/install" <<'SH'
#!/bin/bash
test "$1" = -o && test "$2" = root && test "$3" = -g && test "$4" = caddy
shift 4
exec /usr/bin/install "$@"
SH
chmod 0700 "$work"/bin/*
python - "$src" "$work" <<'PY'
import pathlib,sys
src=pathlib.Path(sys.argv[1]); w=pathlib.Path(sys.argv[2]); s=src.read_text()
mapping={
'host=openchess.omnmlr.me':'host=openchess.example.invalid',
'lineage=/etc/letsencrypt-openchess-host/live/$host':f'lineage={w}/lineage',
'dst=/etc/caddy/openchess-host-tls':f'dst={w}/dst',
'cfg=/etc/caddy/Caddyfile':f'cfg={w}/Caddyfile',
'/run/lock/openchess-host-cert-deploy.lock':f'{w}/hook.lock',
'/etc/ssl/certs':f'{w}/trust',
'/usr/bin/caddy':f'{w}/bin/caddy',
'$EUID = 0':f'$EUID = {__import__("os").geteuid()}'
}
for old,new in mapping.items():
 assert old in s,old
 s=s.replace(old,new)
(w/'hook.sh').write_text(s)
PY
export RENEWED_LINEAGE="$work/lineage" RENEWED_DOMAINS="$host"
bad(){
 if bash "$work/hook.sh" > "$work/fail-receipt" 2>&1; then echo 'Expected rejection' >&2; exit 1; fi
}
RENEWED_DOMAINS=wrong.example.invalid bad
test "$(readlink "$work/dst/current")" = gen.previous
touch "$work/old-renew-busy"; bad; rm "$work/old-renew-busy"
test "$(readlink "$work/dst/current")" = gen.previous
printf '%s\n' 'different config' >> "$work/Caddyfile"; bad
head -n1 "$work/Caddyfile" > "$work/correct"; mv "$work/correct" "$work/Caddyfile"
cp "$work/dst/gen.previous/fullchain.pem" "$work/old-visible"
touch "$work/reload-served-old"; bad; rm "$work/reload-served-old"
test "$(readlink "$work/dst/current")" = gen.previous
test "$(tail -n1 "$work/reloads")" = gen.previous
cp "$work/lineage/privkey.pem" "$work/correct-key"
cp "$work/dst/gen.previous/privkey.pem" "$work/lineage/privkey.pem"; bad
mv "$work/correct-key" "$work/lineage/privkey.pem"
test "$(readlink "$work/dst/current")" = gen.previous
bash "$work/hook.sh"
test "$(readlink "$work/dst/current")" != gen.previous
cmp "$work/lineage/fullchain.pem" "$work/dst/current/fullchain.pem"
test "$(stat -c '%a' "$work/dst/current/privkey.pem")" = 640
test "$(stat -c '%a' "$work/dst/current/fullchain.pem")" = 644
printf '%s\n' 'Renewal fixture passed: lineage, old-renew concurrency, config digest, key mismatch, stale served TLS rollback, valid atomic switch. Real openssl chain/hostname/key/fingerprint; simulated Caddy reload and served TLS response only.'
