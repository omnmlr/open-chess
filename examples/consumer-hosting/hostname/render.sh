#!/bin/bash
# Offline preparation only. No DNS, systemd, certificate issuance or live edits.
set -euo pipefail
umask 077
[[ $# = 2 ]] || { echo 'Usage: bash render.sh CURRENT_CADDYFILE NEW_OUTPUT_DIRECTORY' >&2; exit 2; }
baseline=$1
output=$2
expected=41551baeaa70be8abc64faf6d9ac13b25af5d0682c1f70b35e285a7eeeac9483
[[ -f $baseline && ! -L $baseline && ! -e $output && ! -L $output ]]
[[ "$(sha256sum -- "$baseline" | cut -d' ' -f1)" = "$expected" ]] ||
  { echo 'Live baseline differs; inspect and requalify instead of replacing it.' >&2; exit 1; }
mkdir -- "$output"
cp -- "$baseline" "$output/Caddyfile.before"
cp -- "$baseline" "$output/Caddyfile.challenge"
cat >> "$output/Caddyfile.challenge" <<'CADDY'

http://openchess.omnmlr.me {
  handle /.well-known/acme-challenge/* {
    root * /var/www/openchess-acme
    file_server
  }
  respond 404
}
CADDY
cp -- "$output/Caddyfile.challenge" "$output/Caddyfile.full"
cat >> "$output/Caddyfile.full" <<'CADDY'

https://openchess.omnmlr.me {
  tls /etc/caddy/openchess-host-tls/current/fullchain.pem /etc/caddy/openchess-host-tls/current/privkey.pem
  @mcp {
    path /mcp
    method POST
  }
  handle @mcp {
    request_body {
      max_size 32KB
    }
    reverse_proxy 127.0.0.1:8787 {
      header_up Host {host}
      header_up -X-Forwarded-For
      header_up -Cookie
      header_up -Authorization
      transport http {
        dial_timeout 1s
        response_header_timeout 14s
      }
    }
  }
  handle /mcp {
    header Allow POST
    respond 405
  }
  respond 404
}
CADDY
cat > "$output/openchess-hostname.env" <<'ENV'
OPENCHESS_CONSUMER_ORIGIN=https://openchess.omnmlr.me
OPENCHESS_CONSUMER_ALTERNATE_ORIGINS=https://16.170.51.127
ENV
cat > "$output/99-hostname.conf" <<'UNIT'
[Service]
WorkingDirectory=/srv/openchess-release-faaa4b4
EnvironmentFile=/etc/openchess-hostname.env
ExecStart=
ExecStart=/usr/bin/env OPENCHESS_CONSUMER_DEEP_NODES=50000 /usr/local/bin/node /srv/openchess-release-faaa4b4/bin/openchess-consumer.mjs
UNIT
sha256sum -- "$output/Caddyfile.full" | cut -d' ' -f1 > "$output/approved-config.sha256"
printf '%s\n' 'Prepared local artifacts only. Do not activate before domain-owner confirmation.'
