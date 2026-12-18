#!/bin/bash
# Apply or roll back the already-DNS-qualified route, not DNS or ACME issuance.
# Deliberately no implicit action, no AWS or database commands.
set -euo pipefail
umask 077
host=openchess.omnmlr.me
ip=16.170.51.127
runtime=/srv/openchess-release-faaa4b4
runtime_sha=faaa4b485a837ff3fb3fd5d0a8412c2049b81a05
old_runtime=/srv/openchess-release-c9be331
cfg=/etc/caddy/Caddyfile
tls=/etc/caddy/openchess-host-tls/current
api=openchess-consumer.service
helper=openchess-public-history.service
envfile=/etc/openchess-hostname.env
dropin=/etc/systemd/system/openchess-consumer.service.d/99-hostname.conf
own_timer=openchess-host-cert-renew.timer
own_renewal=openchess-host-cert-renew.service
old_timer=openchess-cert-renew.service
die(){ printf '%s\n' "$*" >&2; exit 1; }
[[ $# = 3 && ( $1 = --apply || $1 = --rollback ) && $2 = "$host" ]] ||
  die "Usage only after confirmed domain control: bash activate-routes.sh --apply|--rollback $host /var/backups/openchess-hostname.RUN"
[[ $EUID = 0 ]] || die 'Root access is required on the already approved host.'
[[ $3 =~ ^/var/backups/openchess-hostname\.[a-zA-Z0-9]+$ && -d $3 && ! -L $3 ]] ||
  die 'Use the exact private backup directory created by the runbook.'
backup=$3
[[ -f $cfg && ! -L $cfg ]]
[[ $(stat -c '%u:%a' "$backup") = 0:700 && -d $backup/staged && ! -L $backup/staged ]]
here=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
exec 9>/run/lock/openchess-host-cert-deploy.lock
flock -n 9 || die 'Existing hostname operation is busy.'
! systemctl is-active --quiet "$old_timer" || die 'Existing IP certificate renewal is active; wait before changing Caddy.'
scratch=$(mktemp -d "$backup/.validate.XXXXXXXX")
trap 'rm -rf -- "$scratch"' EXIT
bash "$here/render.sh" "$backup/Caddyfile.before" "$scratch/expected"
for f in Caddyfile.before Caddyfile.challenge Caddyfile.full openchess-hostname.env 99-hostname.conf; do
  [[ -f $backup/staged/$f && ! -L $backup/staged/$f ]]
  cmp -- "$scratch/expected/$f" "$backup/staged/$f"
done
same_cfg(){ cmp -s -- "$cfg" "$scratch/expected/$1"; }
replace_cfg(){
  local file=$1 tmp
  tmp=$(mktemp /etc/caddy/.openchess-hostname.XXXXXXXX)
  cp --preserve=mode,ownership -- "$cfg" "$tmp"
  cat -- "$scratch/expected/$file" > "$tmp"
  /usr/bin/caddy validate --config "$tmp" --adapter caddyfile || { rm -f -- "$tmp"; return 1; }
  mv -Tf -- "$tmp" "$cfg"
  /usr/bin/caddy reload --force --config "$cfg" --adapter caddyfile
}
check_ip(){
  [[ $(curl --noproxy '*' -sS --max-time 8 -o /dev/null -w '%{http_code}:%{ssl_verify_result}' "https://$ip/mcp") = 405:0 ]]
}
check_host(){
  [[ $(curl --noproxy '*' --resolve "$host:443:127.0.0.1" -sS --max-time 8 -o /dev/null -w '%{http_code}:%{ssl_verify_result}' "https://$host/mcp") = 405:0 ]]
}
wait_backend(){
  local target=$1
  for _ in $(seq 1 15); do
    if [[ $(curl --noproxy '*' -s --max-time 1 -o /dev/null -w '%{http_code}' -H "Host: $target" http://127.0.0.1:8787/mcp) = 405 ]]; then return 0; fi
    sleep 1
  done
  return 1
}
running_cwd(){
  local pid
  pid=$(systemctl show "$api" -p MainPID --value) || return 1
  [[ $pid =~ ^[1-9][0-9]*$ ]] || return 1
  readlink -- "/proc/$pid/cwd"
}
rollback(){
  local started_helper
  started_helper=$(systemctl show "$helper" -p MainPID --value) || return 1
  [[ $started_helper =~ ^[1-9][0-9]*$ ]] || return 1
  if ! (same_cfg Caddyfile.before || same_cfg Caddyfile.challenge || same_cfg Caddyfile.full); then
    echo 'Unknown current Caddyfile; preserve it and inspect rather than overwriting.' >&2
    return 1
  fi
  # Disable only our separate timer if it was ever installed, never the IP timer.
  if systemctl is-enabled --quiet "$own_timer"; then systemctl disable --now "$own_timer" || return 1; fi
  if systemctl is-active --quiet "$own_renewal"; then systemctl stop "$own_renewal" || return 1; fi
  # Always reload: a prior failed attempt may have replaced the file without updating live Caddy.
  replace_cfg Caddyfile.before || return 1
  if [[ -e $dropin || -L $dropin ]]; then
    [[ -f $dropin && ! -L $dropin ]] && cmp -- "$dropin" "$scratch/expected/99-hostname.conf" || return 1
    rm -- "$dropin" || return 1
  fi
  if [[ -e $envfile || -L $envfile ]]; then
    [[ -f $envfile && ! -L $envfile ]] && cmp -- "$envfile" "$scratch/expected/openchess-hostname.env" || return 1
    rm -- "$envfile" || return 1
  fi
  # A prior restart may have failed after removing the drop-in. Check the
  # actually running process, not merely the manager's configured directory.
  systemctl daemon-reload || return 1
  [[ $(systemctl show "$api" -p WorkingDirectory --value) = "$old_runtime" ]] || return 1
  if [[ $(running_cwd || true) != "$old_runtime" ]]; then systemctl restart "$api" || return 1; fi
  systemctl is-active --quiet "$api" && [[ $(running_cwd) = "$old_runtime" ]] || return 1
  systemctl is-active --quiet "$helper" && [[ $(systemctl show "$helper" -p MainPID --value) = "$started_helper" ]] &&
    wait_backend "$ip" && check_ip || return 1
  echo 'Old IP route restored and trusted. No database rollback or DNS change.'
}
if [[ $1 = --rollback ]]; then rollback; exit; fi
[[ -f $backup/dns-verified && ! -L $backup/dns-verified && $(stat -c '%u:%a' "$backup/dns-verified") = 0:600 ]]
[[ $(cat -- "$backup/dns-verified") = "$host $ip" ]]
dns_age=$(( $(date +%s) - $(stat -c '%Y' "$backup/dns-verified") ))
(( 0 <= dns_age && dns_age <= 1800 )) || die 'Recheck authorized external DNS and HTTP-01 proof before applying.'
same_cfg Caddyfile.challenge || die 'Apply requires the exact already-qualified HTTP challenge route.'
[[ ! -e $envfile && ! -L $envfile && ! -e $dropin && ! -L $dropin ]]
[[ $(systemctl show "$api" -p WorkingDirectory --value) = "$old_runtime" ]]
[[ $(git -C "$runtime" rev-parse HEAD) = "$runtime_sha" ]]
hp=$(systemctl show "$helper" -p MainPID --value)
[[ $hp =~ ^[1-9][0-9]*$ ]]
systemctl is-active --quiet "$helper"
check_ip
# Check the installed production chain and exact key before any service change.
openssl verify -CApath /etc/ssl/certs -untrusted /etc/letsencrypt-openchess-host/live/$host/chain.pem -verify_hostname "$host" /etc/letsencrypt-openchess-host/live/$host/cert.pem
openssl x509 -in "$tls/fullchain.pem" -noout -checkhost "$host"
openssl x509 -in "$tls/fullchain.pem" -noout -checkend 1209600
[[ $(openssl x509 -in "$tls/fullchain.pem" -noout -fingerprint -sha256) = $(openssl x509 -in "/etc/letsencrypt-openchess-host/live/$host/cert.pem" -noout -fingerprint -sha256) ]]
[[ $(openssl x509 -in "$tls/fullchain.pem" -pubkey -noout) = $(openssl pkey -in "$tls/privkey.pem" -pubout) ]]
/usr/bin/caddy validate --config "$scratch/expected/Caddyfile.full" --adapter caddyfile
failed(){
  local rc=$?
  trap - EXIT
  if (( rc != 0 )); then
    if ! rollback; then echo 'Automatic route rollback needs operator attention.' >&2; fi
  fi
  rm -rf -- "$scratch"
  exit "$rc"
}
trap failed EXIT
trap 'exit 130' INT
trap 'exit 143' TERM HUP
install -o root -g root -m 0600 "$scratch/expected/openchess-hostname.env" "$envfile"
install -o root -g root -m 0644 "$scratch/expected/99-hostname.conf" "$dropin"
systemctl daemon-reload
systemctl restart "$api"
systemctl is-active --quiet "$api"
[[ $(systemctl show "$api" -p WorkingDirectory --value) = "$runtime" && $(running_cwd) = "$runtime" ]]
[[ $(systemctl show "$helper" -p MainPID --value) = "$hp" ]]
# Type=exec does not imply the HTTP server has bound. Wait briefly for both
# exact app Host variants on loopback; never print process environment.
wait_backend "$host"
wait_backend "$ip"
check_ip
replace_cfg Caddyfile.full
check_host
check_ip
[[ $(systemctl show "$helper" -p MainPID --value) = "$hp" ]]
echo 'Both routes passed verified local TLS; run external MCP probes before changing any setup address.'
