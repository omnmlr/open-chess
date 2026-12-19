# OpenChess hostname cutover and rollback

**Activated for the invitation-only preview on 18 December 2026.** See the [execution record and ongoing checks](hostname-migration.md). The steps below describe the original one-time procedure from the IP-only baseline. Do not repeat issuance or apply on the active site. Section 6 only applies to a hostname reversal. For an application rollback use the [release handoff](../HANDOFF.md).

## Original preparation and prerequisites

Target `openchess.omnmlr.me`; existing IP `16.170.51.127`. This is a reversible private-preview cutover, not a public launch. Do not execute until Francis confirms domain control and authorizes hostname activation. No DNS changes, AWS API writes, certificate order, package install, additional infrastructure, wildcard or port change authorized by preparation alone.

Candidate `faaa4b485a837ff3fb3fd5d0a8412c2049b81a05` contains the hostname-compatibility patch; qualify that pinned build before cutover. `bin/openchess-consumer.mjs` accepts exact alternate HTTPS origins; src/consumer-http.mjs constructs explicit public host set; examples/consumer-hosting/Caddyfile preserves method/body/header restrictions; scripts/probe-consumer-connection.mjs performs bounded actual engine, replay, discovery and negative checks under TLS validation. The initial setup guides exposed only the IP. Keep the IP for compatibility and rollback, and retain preview-only/publicRelease=false. Do not alter historical evidence. Do not enable OAuth/account features or Google/OpenAI ownership-token paths without subsequent instructions.

## 0. Approval + read-only preflight
Once Francis confirms control, use the authoritative DNS service. In DreamHost DNS Settings add **A**, Host **openchess** (not the FQDN), value **16.170.51.127**, default 300-second TTL. This is an existing associated Elastic IP, verified read-only; allocate nothing. Confirm the DNS-only A record is exact, no AAAA or CNAME, no conflicting existing label or delegated subzone, appropriate CAA (including inherited restrictions), no parent DNS/mail/NS changes. A wildcard-synthesized record or a successful DNS lookup alone is not owner approval. After approval, query authoritative servers and two recursive resolvers, require NOERROR and only exact A; abort if DNSSEC SERVFAIL or propagation inconsistency. Record actual owner confirmation. Confirm this IP remains the existing static allocation, IPv4 ports 80/443 already open, backend 8787 loopback, no change to cost safeguards or instance size. Inspect systemctl state/timers, free disk/memory, quiet workload window (in-memory review jobs could be interrupted by the consumer restart; keep their encrypted checkpoints and do not touch SQLite files/helper).

Run the following as root on the existing authorized instance only. Never turn on xtrace; use absolute paths and umask 077. No changes if sentinel fails.

```bash
set -euo pipefail
test "${OWNER_APPROVED_HOSTNAME:-}" = openchess.omnmlr.me
test "${OWNER_APPROVED_IP:-}" = 16.170.51.127
test "$(sha256sum /etc/caddy/Caddyfile | cut -d' ' -f1)" = 41551baeaa70be8abc64faf6d9ac13b25af5d0682c1f70b35e285a7eeeac9483
for unit in caddy openchess-consumer openchess-public-history; do systemctl is-active --quiet "$unit"; done
! systemctl is-active --quiet openchess-cert-renew.service
test "$(git -C /srv/openchess-release-faaa4b4 rev-parse HEAD)" = faaa4b485a837ff3fb3fd5d0a8412c2049b81a05
test -x /opt/openchess-certbot/bin/certbot
test ! -e /etc/letsencrypt-openchess-host
test ! -e /var/lib/letsencrypt-openchess-host
test ! -e /var/log/letsencrypt-openchess-host
test ! -e /etc/caddy/openchess-host-tls
test ! -e /etc/systemd/system/openchess-consumer.service.d/99-hostname.conf
test ! -e /etc/openchess-hostname.env
test ! -e /etc/systemd/system/openchess-host-cert-renew.service
test ! -e /etc/systemd/system/openchess-host-cert-renew.timer
test ! -e /usr/local/sbin/openchess-host-cert-deploy
backup=$(mktemp -d /var/backups/openchess-hostname.XXXXXXXX)
cp -a /etc/caddy/Caddyfile "$backup/Caddyfile.before"
# record backup location in operator evidence, not in public README
printf '%s\n' "$backup"
```

Capture old direct verified TLS/MCP readiness and old cert metadata, digest of IP timer/service/hook, helper MainPID and relevant service resource limits without printing env secrets. Stop if preflight deviates. Leave existing IP renewal timer installed/enabled unchanged. Choose activation window when old timer isn't running/due soon; inspect `systemctl list-timers`. Reload Caddy via administrative socket (no process restart), coordinate manually with any concurrent operator. No blanket stop of watchdog or rollback of database.

## 1. Challenge-only route (Caddy)
Run the [offline renderer](../examples/consumer-hosting/hostname/render.sh) with the exact existing Caddyfile and a new output directory. It refuses any other baseline, keeps the old routes byte-for-byte, writes challenge/full candidates and the pinned consumer override with two exact origins, and makes no network or service calls.

```bash
bash examples/consumer-hosting/hostname/render.sh /etc/caddy/Caddyfile "$backup/staged"
```

The candidate appends only:

```caddyfile
http://openchess.omnmlr.me {
  handle /.well-known/acme-challenge/* {
    root * /var/www/openchess-acme
    file_server
  }
  respond 404
}
```

Run `caddy validate --config "$backup/staged/Caddyfile.challenge" --adapter caddyfile`. Also check caddy adapted JSON old routes and listeners identical to baseline; no TLS or proxy exposure changes at this phase. Install candidate atomically preserving original owner/mode using a temporary file in /etc/caddy and rename; then `systemctl reload caddy`. If validate/reload fails, restore saved baseline atomically, validate, reload; report actual old endpoint health.

Create only a random, short-lived harmless marker under existing /var/www/openchess-acme/.well-known/acme-challenge and request it over HTTP from an independent network using actual hostname and no redirects; exact contents, 200. Remove only own marker. Check HTTP other path 404 and existing IP still works. If marker fails remove hostname route; do not issue.

## 2. Isolated regular DNS hostname certificate
Use existing Certbot binary; do not run `renew` for this lineage under existing IP config. Existing global IP deploy hook rejects different RENEWED_LINEAGE; separate directories are necessary. Use an approved contact if supplied. This deployment used Certbot’s no-email registration to match the IP account. Monitor renewal status and actual served expiry independently. Run a staging dry-run first with the same dedicated directory configuration (no production certificate saved); no staging-key installation or production reload. Before doing so, inspect the effective Certbot options without printing credentials and stop if the global config supplies a server, IP profile or incompatible hook. Run one bounded invocation, no repeated failed orders.

```bash
cb=/opt/openchess-certbot/bin/certbot
host=openchess.omnmlr.me
contact=(--register-unsafely-without-email)
if [[ -n ${APPROVED_ACME_EMAIL:-} ]]; then contact=(--email "$APPROVED_ACME_EMAIL"); fi
install -d -m 0700 /etc/letsencrypt-openchess-host /var/lib/letsencrypt-openchess-host /var/log/letsencrypt-openchess-host
install -m 0600 /dev/null /etc/letsencrypt-openchess-host/cli.ini
common=(-c /etc/letsencrypt-openchess-host/cli.ini --non-interactive --no-directory-hooks --max-log-backups 3
  --config-dir /etc/letsencrypt-openchess-host --work-dir /var/lib/letsencrypt-openchess-host
  --logs-dir /var/log/letsencrypt-openchess-host)
order=(--agree-tos "${contact[@]}" --webroot -w /var/www/openchess-acme
  --preferred-challenges http --key-type ecdsa --cert-name "$host" -d "$host")
"$cb" certonly "${common[@]}" "${order[@]}" --dry-run
# Only after staging success, DNS still correct and the owner-confirmed cutover.
"$cb" certonly "${common[@]}" "${order[@]}"
lineage=/etc/letsencrypt-openchess-host/live/$host
openssl x509 -in "$lineage/cert.pem" -noout -checkhost "$host"
openssl x509 -in "$lineage/cert.pem" -noout -checkend 1209600
openssl verify -CApath /etc/ssl/certs -untrusted "$lineage/chain.pem" -verify_hostname "$host" "$lineage/cert.pem"
test "$(openssl x509 -in "$lineage/cert.pem" -pubkey -noout)" = "$(openssl pkey -in "$lineage/privkey.pem" -pubout)"
dst=/etc/caddy/openchess-host-tls
install -d -o root -g caddy -m 0750 "$dst"
gen=$(mktemp -d "$dst/gen.XXXXXXXX")
chown root:caddy "$gen"; chmod 0750 "$gen"
install -o root -g caddy -m 0644 "$lineage/fullchain.pem" "$gen/fullchain.pem"
install -o root -g caddy -m 0640 "$lineage/privkey.pem" "$gen/privkey.pem"
ln -s "${gen##*/}" "$dst/current" 
```

Dry-run behavior must not have written a staging certificate to production lineage; trust check before copying catches that. No ACME credential copying. Existing IP key and cert unchanged.

## 3. App dual origin then HTTPS site
The [guarded activation/rollback command](../examples/consumer-hosting/hostname/activate-routes.sh)
switches only the consumer to the already-staged hostname-compatible build,
preserves the 50,000-node maximum and appends two exact origins. It retains
the helper and its current SQLite archive, proves the old and new Host
bindings on loopback, and checks both old-IP and hostname TLS edges normally.
It refuses unrelated files, a changed baseline, or an expired DNS receipt,
and restores the baseline if a cutover check fails. Schedule a quiet window:
one consumer restart interrupts temporary in-memory work, not durable
career data. Keep any issued host continuations for later resumption.

Only after the external DNS and exact HTTP-01 challenge marker checks in
step 1 and the production certificate checks in step 2, record the verified
A value and run:

```bash
install -m 0600 /dev/null "$backup/dns-verified"
printf '%s\n' 'openchess.omnmlr.me 16.170.51.127' > "$backup/dns-verified"
bash examples/consumer-hosting/hostname/activate-routes.sh --apply openchess.omnmlr.me "$backup"
```

The receipt must be fresh within 30 minutes. The command does not query DNS
or place a certificate order; it verifies the prepared state, certificate,
configuration and local routes at execution time. Do not bypass a failed
check. Use the generated full candidate, which adds the following *without modifying the IP site*:

```caddyfile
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
```

Retain global auto_https off, default_sni IP, admin loopback. Validate then atomic replace and graceful reload. If failure restore previous baseline and roll back two-variable drop-in order as below. Do not expose wildcard, public health endpoint, OAuth paths, verification files or direct port 8787.

## 4. Real readiness (both routes)
On independent network with normal trust, `openssl s_client -connect 16.170.51.127:443 -servername openchess.omnmlr.me -verify_hostname openchess.omnmlr.me -verify_return_error -CApath /etc/ssl/certs </dev/null`; inspect exact SAN, notAfter and verify return code 0. Also normal curl https to DNS-resolved endpoint with no -k, no redirect; GET /mcp 405 with Allow POST; /healthz and other paths 404; old IP verified separately. Execute repo's exact generic probe from trusted installed pinned dependencies:
```bash
node scripts/probe-consumer-connection.mjs --authorized-test https://openchess.omnmlr.me/mcp > hostname-probe.json
# Allow shared rate budgets to replenish before second probe, do not retry on 429.
sleep 65
node scripts/probe-consumer-connection.mjs --authorized-test https://16.170.51.127/mcp > ip-probe.json
```
Require status passed, negotiated versions/descriptors match, actual Stockfish legal mate, fallback, explicit replay and negative authorization/origin checks. Compare both tool inventory fingerprints. Also verify existing explicit Origin allowlist unchanged: absent Origin remains normal for server-to-server MCP, arbitrary Origin forbidden, explicitly allowed origins accepted only if already configured. Host allowlist and Origin allowlist are separate. Ensure the deployed runtime publishes per-request Host-bound ui.domain (exact candidate afa8551 used primary-only domain metadata; qualify the later patch before changing primary), and verify each endpoint’s returned UI resource domain independently. Capture TLS and generic MCP receipt only, no player data. Check backend bind/helper PID/caps/old renewal timer/guard unchanged. Real named-client connector checks require owner-approved test accounts; no generic probe may qualify consumer UI.

## 5. Isolated renewal design
Install the reviewed [hostname-only deploy hook](../examples/consumer-hosting/hostname/deploy-certificate.sh) root-owned mode 0700 at `/usr/local/sbin/openchess-host-cert-deploy`, and the matching [service](../examples/consumer-hosting/hostname/openchess-host-cert-renew.service) and [timer](../examples/consumer-hosting/hostname/openchess-host-cert-renew.timer) in `/etc/systemd/system`. Keep the existing IP service/hook untouched. Only after validating and actually activating the full hostname Caddyfile, install its generated `approved-config.sha256` mode 0600 in `/etc/caddy/openchess-host-tls`. The hook rejects any other lineage, domain, or config, stages a validated cert/key in a new generation, atomically switches one symlink, and restores the prior generation if Caddy reload or trusted SNI validation fails. It does not mutate the IP certificate files.

Before enabling the new timer, run `"$cb" renew "${common[@]}" --cert-name "$host" --dry-run` without the deploy hook, verify unit syntax and schedules distinct from the IP timer, then enable only the hostname timer. Inspect the next elapse and current cert expiry. Test the hostname-specific deploy hook with the production certificate only after the full route is qualified (a Certbot dry-run does not exercise deploy hooks by default). A successful timer invocation does not prove that issuance or renewal took place; require a new served fingerprint/expiry when due. Alerts should be on actual failure/near expiry, not routine successful no-ops.

## 6. Rollback
If the guarded command reports a failed or incomplete rollback, use its explicit `--rollback openchess.omnmlr.me "$backup"` mode or the equivalent exact procedure below. At any failure stop accepting new hostname by restoring full saved baseline Caddyfile (not a regenerated approximation), verify checksum matches 41551bae... exactly, validate and reload. If app override applied, remove only /etc/systemd/system/openchess-consumer.service.d/99-hostname.conf and /etc/openchess-hostname.env created by this run; daemon-reload then restart only consumer in quiet window. Disable --now only hostname timer if enabled; stop only hostname renewal service if needed, remove only newly created unit/hook files after recording diagnostics. Preserve hostname ACME lineage/cert files securely for later retry; do not revoke or delete IP cert. Verify old IP via normal TLS and generic MCP probe, helper unchanged, original IP timer and budgets remain intact. The DNS record can remain without a qualified hostname route until owner approves removal; do not alter independently. No restoring historical database snapshots, no deleting SQLite/player history, no resource/port changes, no touching SpiderzAI.

**Preparation evidence:** the pinned build passed the exact dual-host MCP resource test on isolated ARM on the existing instance; only consumer HTTP host metadata changed, no helper/schema/asset change. The actual installed Caddy validated the existing, challenge and full variants with a temporary synthetic test certificate; the original IP routes/listeners were preserved. Systemd validated the dedicated renewal service and timer. The hook fixture used real OpenSSL certificate/hostname/key checks with simulated reload to verify rollback. A separate offline route-transaction fixture demonstrated wrong-host and missing-DNS-proof refusal, rollback on a failed new TLS route, and explicit rollback after a successful mocked apply. The old IP certificate remained trusted and valid to December 24, 2026; its December 18 scheduled check succeeded without reissuing an unexpired certificate. The cutover steps here are reviewed procedure, not evidence of executing activation. No undelegated DNS query/cert order or external request for the new hostname performed.


## Address inventory and sources

- The [original address patch](../examples/consumer-hosting/hostname/setup-address.patch) was applied after external qualification. Do not reapply it. It covered six address occurrences across README (1), INSTALL (1), assistant guide (2), setup card (1), setup manifest (1). Keep the invitation notice and preview state. Redirect dated handoffs to the authoritative setup guide without changing the original observations. Tests of the IP as an alternate and historical receipts retain the old address.
- [DreamHost’s custom DNS instructions](https://help.dreamhost.com/hc/en-us/articles/360035516812-Adding-custom-DNS-records) and [default TTL](https://help.dreamhost.com/hc/en-us/articles/218672058-Configuring-DNS-for-your-domains).
- [Let’s Encrypt HTTP-01 and port 80](https://letsencrypt.org/docs/challenge-types/), [IPv6 validation](https://letsencrypt.org/docs/ipv6-support/) and [issuance rate limits](https://letsencrypt.org/docs/rate-limits/).
- [Certbot options and deploy hooks](https://eff-certbot.readthedocs.io/en/stable/man/certbot.html), [Caddy CLI validation and graceful reload](https://caddyserver.com/docs/command-line).
