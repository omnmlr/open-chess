#!/bin/bash
# Hostname-only Certbot deploy hook. Install only after authorized cutover.
# Does not use DNS, issue a certificate, read private player data or touch the IP lineage.
set -euo pipefail
umask 077
host=openchess.omnmlr.me
lineage=/etc/letsencrypt-openchess-host/live/$host
dst=/etc/caddy/openchess-host-tls
cfg=/etc/caddy/Caddyfile
guard=$dst/approved-config.sha256
[[ $EUID = 0 && ${RENEWED_LINEAGE:-} = "$lineage" && ${RENEWED_DOMAINS:-} = "$host" ]]
[[ -d $dst && -f $guard && ! -L $guard && -L $dst/current ]]
exec 9>/run/lock/openchess-host-cert-deploy.lock
flock -n 9
check_guard(){
  local expected
  read -r expected < "$guard"
  [[ $expected =~ ^[a-f0-9]{64}$ && $(sha256sum "$cfg" | cut -d' ' -f1) = "$expected" ]]
  ! systemctl is-active --quiet openchess-cert-renew.service
}
previous=$(readlink -- "$dst/current")
[[ $previous =~ ^gen\.[a-zA-Z0-9]+$ && -d $dst/$previous && ! -L $dst/$previous ]]
check_guard
openssl verify -CApath /etc/ssl/certs -untrusted "$lineage/chain.pem" -verify_hostname "$host" "$lineage/cert.pem"
openssl x509 -in "$lineage/cert.pem" -noout -checkend 172800
[[ "$(openssl x509 -in "$lineage/cert.pem" -pubkey -noout)" = "$(openssl pkey -in "$lineage/privkey.pem" -pubout)" ]]
gen=$(mktemp -d "$dst/gen.XXXXXXXX")
stage=$(mktemp -d "$dst/.qualification.XXXXXXXX")
switched=0
complete=0
switch_pair(){
  ln -s -- "$1" "$stage/link.$1"
  mv -Tf -- "$stage/link.$1" "$dst/current"
}
cleanup(){
  local rc=$?
  trap - EXIT
  if (( switched && ! complete )); then
    if ! (switch_pair "$previous" && /usr/bin/caddy validate --config "$cfg" --adapter caddyfile && /usr/bin/caddy reload --force --config "$cfg" --adapter caddyfile); then
      echo 'Hostname renewal rollback needs operator attention; both generations retained.' >&2
      exit 1
    fi
  fi
  rm -rf -- "$stage"
  if (( ! complete )); then rm -rf -- "$gen"; fi
  exit "$rc"
}
trap cleanup EXIT
chown root:caddy "$gen"
chmod 0750 "$gen"
install -o root -g caddy -m 0644 "$lineage/fullchain.pem" "$gen/fullchain.pem"
install -o root -g caddy -m 0640 "$lineage/privkey.pem" "$gen/privkey.pem"
check_guard
switched=1
switch_pair "${gen##*/}"
/usr/bin/caddy validate --config "$cfg" --adapter caddyfile
check_guard
/usr/bin/caddy reload --force --config "$cfg" --adapter caddyfile
timeout 12 openssl s_client -connect 127.0.0.1:443 -servername "$host" -verify_hostname "$host" -verify_return_error -CApath /etc/ssl/certs -showcerts </dev/null > "$stage/tls" 2> "$stage/errors"
[[ "$(openssl x509 -in "$stage/tls" -noout -fingerprint -sha256)" = "$(openssl x509 -in "$lineage/cert.pem" -noout -fingerprint -sha256)" ]]
complete=1
echo 'Hostname certificate served with normal trust; IP renewal files untouched.'
