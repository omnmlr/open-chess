# OpenChess hostname cutover

On 18 December 2026 the invitation-only pilot moved to
`https://openchess.omnmlr.me/mcp`. Follow the [installation guide](../INSTALL.md)
for the current address and [account test](../INSTALL.md#verify-with-stockfish).
This record covers the earlier 0.1.0 service. A successful MCP probe does not establish
ChatGPT or Claude installation, board rendering, capacity or uptime.

## State before activation

DNS had propagated. The server held a private Caddy backup, challenge and
full configurations, renewal scripts and a tested consumer checkout.
The live Caddyfile still matched the saved IP-only baseline. No hostname
challenge route, Certbot lineage, consumer override or hostname timer was
active. The staged scripts matched the merged preparation commit `3d51d95`.
The IP route still initialized MCP on the instance before activation.

The earlier `a29b5fa` promotion exited 1 at 12:01 UTC. Its reviewed successor
completed successfully at 12:04 UTC. Both promotion phase records showed
`promoted`, and the running consumer had already advanced to `c9be331`.
There was no evidence tying that earlier exit to the reported installation
failure. The journal did not identify the precise failing command.

## DNS, TLS and routing

- Google Public DNS attributed matching A answers to all three DreamHost
  authorities. Cloudflare agreed on the sole IPv4 address `16.170.51.127`
  with a 60-second TTL. No conflicting AAAA, CNAME, delegation or restrictive
  CAA appeared. Direct DNS to the nameservers from EC2 was blocked by the
  existing outbound policy. No firewall or DNS change was made.
- An external HTTP request retrieved the exact random challenge marker.
  HTTP `/mcp` returned 404. The marker was removed. Certbot staging and
  production HTTP-01 both succeeded using the separate hostname directories.
  The initial Let's Encrypt YE2 certificate matched the hostname and key,
  chained to a trusted root and expires 18 March 2027 at 17:04:41 UTC.
- At 18:04 UTC the guarded activation switched only the consumer to
  `faaa4b485a837ff3fb3fd5d0a8412c2049b81a05`. This binds UI metadata to
  the exact approved request host. The history helper kept its PID and
  archive. The saved IP site, loopback admin and backend, anonymous header
  stripping, POST restriction, 32 KB request limit and timeouts remain.
  A synthetic unknown backend Host returned 403.
- The existing IPv4 ingress permits TCP 80 and 443 only. The 256 Kbit/s
  traffic cap had zero recorded drops at inspection. The single engine,
  50,000-node ceiling, memory limits and both automatic budget stop actions
  were retained. A single check does not establish capacity for a group.

## External evidence

The [sanitized probe receipt](../research/consumer-compatibility/hostname-public-receipt.json)
comes from a separate Cloud workspace using the public DNS hostname and
its normal managed HTTPS proxy, with certificate verification enabled.
The origin chain, SAN and served fingerprint were independently checked
on EC2 via SNI. The proxy terminates client TLS, so the external probe
does not directly inspect the origin leaf.

| Check | Observation |
| --- | --- |
| HTTP | GET /mcp returned 405 with Allow POST. Health, root and OAuth discovery paths returned 404. |
| Discovery | Both 2025-11-25 and 2025-03-26 negotiated successfully. Initialization returned 200, notification 202 and tools/list 200. Both exposed the same 65 descriptors. |
| Engine | The official MCP SDK independently discovered the tools after the certificate reload. Stockfish 19 returned Qh5# and Mate +1 for the installation fixture. chess.js confirmed checkmate. |
| Safety | An unapproved Origin returned 403, invalid protocol 400 and incompatible Accept 406. The tool refused analysis without permitted use. |
| Replay and reconnect | Legal replay, text fallback, hostname-bound UI resource, completed-game review and four reconstructed training plies passed. |
| Concurrency | The original acceptance script misclassified a temporary busy response. A repeat with explicit busy handling produced one verified mate and one bounded busy refusal. No service limits changed. |

For a repeat on an authorized network, run the following with pinned
dependencies. Use Node 24 with `--use-env-proxy --use-system-ca` where
the network requires its managed proxy. Stop on HTTP 429 and respect
Retry-After. Space separate runs by at least 65 seconds.

```sh
node scripts/probe-consumer-connection.mjs --authorized-test https://openchess.omnmlr.me/mcp
sleep 65
node scripts/check-consumer-https.mjs --authorized-test https://openchess.omnmlr.me/mcp
```

## Temporary IP and consumer clients

The external proxy presented a certificate for a different name on the
numeric IP before activation. Both curl and Node rejected it before HTTP.
The IP still passed normal TLS, the same tool fingerprint, Stockfish and
IP-bound replay checks from EC2 after activation. No migration change was
live when the failure was reproduced. This identifies one network-specific
failure mode. The exact cause inside ChatGPT remains unknown without an
account retest or provider diagnostics. Access logging remains off.

ChatGPT Plugins and Claude Connectors required sign-in. Prior owner tests
concern the earlier pilot. Verify creation, tool discovery and a real
`analyze_offline_position` call separately in each authorized account.
Record the time and exact step of any error without private chat content.
[OpenAI](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt)
documents Plugins → + → Add custom MCP server.
[Claude](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp)
documents one custom connector on Free. Neither account was changed.

[Grok](https://docs.grok.com/grok/connectors) documents New Connector →
Custom, but the OpenChess flow remains unverified. The [Gemini help page](https://support.google.com/gemini/answer/17209137)
rate-limited this check. Prior interface access does not verify a tool call.
No additional consumer compatibility is claimed.

## Renewal and rollback

The persistent `openchess-host-cert-renew.timer` checks at 03:25 and
15:25 UTC with up to three minutes of jitter. Certbot uses its own
hostname-only directories and no registered contact email. A simulated
renewal, guarded deployment of the real certificate, served fingerprint
check and normal service invocation passed. No future reissuance was
observed. The original IP timer, service and hook hashes were unchanged.

Check both timers with `systemctl list-timers 'openchess*'`, inspect
`journalctl -u openchess-host-cert-renew.service` and compare the served
certificate with the hostname lineage after renewal. Investigate a failed
unit, mismatched fingerprint or less than 14 days remaining. The deployment
hook checks the approved Caddy digest. Review any future routing change
and update that guard only after validating the new configuration.

The [original hostname rollback procedure](hostname-cutover-runbook.md#6-rollback)
applies only to the original hostname change. For an application rollback, use
[the release handoff](../HANDOFF.md) and leave both routes in place. For a
separately authorized hostname reversal, use the original root-only backup. After confirming
the selected backup and a quiet window, run
`bash "$backup/scripts/activate-routes.sh" --rollback openchess.omnmlr.me "$backup"`.
Verify the IP route and timer, helper and caps. Suspend domain onboarding
until requalified. Preserve the ACME lineage, player archive and DNS.
