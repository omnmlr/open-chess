#!/bin/bash
# Offline simulation of apply/rollback. Never runs real systemctl, Caddy,
# curl, git, ACME or a route change. Pass a copy of the exact baseline file.
set -euo pipefail
[[ $# = 1 ]]
here=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
input=$(realpath -- "$1")
root=$(mktemp -d /tmp/openchess-route-test.XXXXXXXX)
trap 'rm -rf -- "$root"' EXIT
backup="$root/openchess-hostname.fixture"
mkdir -m 0700 -- "$backup" "$root/bin" "$root/caddy" "$root/runtime" "$root/old"
cp -- "$input" "$backup/Caddyfile.before"
printf '%s\n' "$root/old" > "$root/runtime.active"
cp -- "$here/render.sh" "$root/render.sh"
bash "$root/render.sh" "$backup/Caddyfile.before" "$backup/staged"
install -m 0600 /dev/null "$backup/dns-verified"
printf '%s\n' 'openchess.omnmlr.me 16.170.51.127' > "$backup/dns-verified"
cp -- "$backup/staged/Caddyfile.challenge" "$root/caddy/Caddyfile"
export OC_TEST_ROOT="$root" PATH="$root/bin:$PATH"
cat > "$root/bin/systemctl" <<'SH'
#!/bin/bash
case "$*" in
  'is-active --quiet openchess-cert-renew.service'|'is-active --quiet openchess-host-cert-renew.service'|'is-enabled --quiet openchess-host-cert-renew.timer') exit 1;;
  'is-active --quiet openchess-consumer.service'|'is-active --quiet openchess-public-history.service'|daemon-reload) exit 0;;
  'restart openchess-consumer.service')
    if test -f "$OC_TEST_ROOT/dropin"; then echo "$OC_TEST_ROOT/runtime" > "$OC_TEST_ROOT/runtime.active";
    elif test -f "$OC_TEST_ROOT/fail-rollback-restart"; then rm "$OC_TEST_ROOT/fail-rollback-restart"; exit 1;
    else echo "$OC_TEST_ROOT/old" > "$OC_TEST_ROOT/runtime.active"; fi;;
  'show openchess-consumer.service -p MainPID --value') echo 1244;;
  'show openchess-consumer.service -p WorkingDirectory --value')
    if test -f "$OC_TEST_ROOT/dropin"; then echo "$OC_TEST_ROOT/runtime"; else echo "$OC_TEST_ROOT/old"; fi;;
  'show openchess-public-history.service -p MainPID --value') echo 1243;;
  *) echo "Unexpected mocked systemctl call: $*" >&2; exit 5;;
esac
SH
cat > "$root/bin/curl" <<'SH'
#!/bin/bash
case "$*" in
  *'https://openchess.omnmlr.me/mcp')
    if test -f "$OC_TEST_ROOT/fail-public-host"; then printf '403:0'; else printf '405:0'; fi;;
  *'https://16.170.51.127/mcp') printf '405:0';;
  *'http://127.0.0.1:8787/mcp') printf '405';;
  *) echo "Unexpected mocked curl call: $*" >&2; exit 5;;
esac
SH
cat > "$root/bin/caddy" <<'SH'
#!/bin/bash
case "$1" in
  validate) exit 0;;
  reload)
    if test -f "$OC_TEST_ROOT/fail-baseline-reload" &&
      cmp -s "$OC_TEST_ROOT/caddy/Caddyfile" "$OC_TEST_ROOT/openchess-hostname.fixture/Caddyfile.before";
    then rm "$OC_TEST_ROOT/fail-baseline-reload"; exit 1; fi
    sha256sum "$OC_TEST_ROOT/caddy/Caddyfile" | cut -d' ' -f1 > "$OC_TEST_ROOT/live-proxy";;
  *) exit 5;;
esac
SH
cat > "$root/bin/openssl" <<'SH'
#!/bin/bash
case "$*" in
  'verify '*|*'-checkhost '*|*'-checkend '*) exit 0;;
  *'-fingerprint -sha256') printf 'mock same fixture fingerprint';;
  *'-pubkey -noout'|*'-pubout') printf 'mock same fixture public key';;
  *) exit 5;;
esac
SH
cat > "$root/bin/readlink" <<'SH'
#!/bin/bash
test "$*" = '-- /proc/1244/cwd'
cat "$OC_TEST_ROOT/runtime.active"
SH
cat > "$root/bin/git" <<'SH'
#!/bin/bash
test "$*" = "-C $OC_TEST_ROOT/runtime rev-parse HEAD"
echo faaa4b485a837ff3fb3fd5d0a8412c2049b81a05
SH
cat > "$root/bin/install" <<'SH'
#!/bin/bash
test "$1" = -o && test "$2" = root && test "$3" = -g && test "$4" = root
shift 4
exec /usr/bin/install "$@"
SH
chmod 0700 "$root"/bin/*
python3 - "$here/activate-routes.sh" "$root" <<'PY'
from pathlib import Path
import os,re,sys
p=Path(sys.argv[1]); r=Path(sys.argv[2]); s=p.read_text()
subs={
    "/srv/openchess-release-faaa4b4":str(r/"runtime"),
    "/srv/openchess-release-c9be331":str(r/"old"),
    "/etc/caddy":str(r/"caddy"),
    "/etc/openchess-hostname.env":str(r/"environment"),
    "/etc/systemd/system/openchess-consumer.service.d/99-hostname.conf":str(r/"dropin"),
    "/usr/bin/caddy":str(r/"bin/caddy"),
    "/run/lock/openchess-host-cert-deploy.lock":str(r/"guard.lock"),
    "/var/backups/openchess-hostname":str(r/"openchess-hostname"),
    "$EUID = 0":f"$EUID = {os.geteuid()}",
    "= 0:700":f"= {os.geteuid()}:700",
    "= 0:600":f"= {os.geteuid()}:600",
}
for old,new in subs.items():
    assert old in s,old
    s=s.replace(old,new)
(r/"activate.sh").write_text(s)
PY
run(){ bash "$root/activate.sh" "$1" openchess.omnmlr.me "$backup"; }
no_change(){
 cmp "$root/caddy/Caddyfile" "$1"
 test ! -e "$root/environment"
 test ! -e "$root/dropin"
}
if bash "$root/activate.sh" --apply wrong.example.invalid "$backup"; then exit 1; fi
no_change "$backup/staged/Caddyfile.challenge"
printf '%s\n' 'invalid DNS proof' > "$backup/dns-verified"
if run --apply; then exit 1; fi
no_change "$backup/staged/Caddyfile.challenge"
printf '%s\n' 'openchess.omnmlr.me 16.170.51.127' > "$backup/dns-verified"
touch "$root/fail-public-host"
if run --apply; then exit 1; fi
no_change "$backup/staged/Caddyfile.before"
rm "$root/fail-public-host"
cp -- "$backup/staged/Caddyfile.challenge" "$root/caddy/Caddyfile"
run --apply
cmp "$root/caddy/Caddyfile" "$backup/staged/Caddyfile.full"
cmp "$root/environment" "$backup/staged/openchess-hostname.env"
cmp "$root/dropin" "$backup/staged/99-hostname.conf"
touch "$root/fail-baseline-reload"
if run --rollback; then exit 1; fi
cmp "$root/caddy/Caddyfile" "$backup/staged/Caddyfile.before"
test "$(cat "$root/live-proxy")" = "$(sha256sum "$backup/staged/Caddyfile.full" | cut -d' ' -f1)"
run --rollback
no_change "$backup/staged/Caddyfile.before"
test "$(cat "$root/live-proxy")" = "$(sha256sum "$backup/staged/Caddyfile.before" | cut -d' ' -f1)"
cp -- "$backup/staged/Caddyfile.challenge" "$root/caddy/Caddyfile"
run --apply
touch "$root/fail-rollback-restart"
if run --rollback; then exit 1; fi
test ! -e "$root/dropin"
test "$(cat "$root/runtime.active")" = "$root/runtime"
run --rollback
no_change "$backup/staged/Caddyfile.before"
test "$(cat "$root/runtime.active")" = "$root/old"
printf '%s\n' 'Route fixture passed: refused wrong hostname/missing DNS proof, rolled back failed hostname, completed apply and explicit rollback, and retry after both proxy reload and consumer restart failures. No actual service or DNS access.'
