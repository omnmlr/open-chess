# Overnight consumer candidate: operator guide

This is development staging, not a public assistant-directory release.
The existing stable anonymous HTTPS pilot remains pinned to its verified
revision. The candidate is independently installable locally, so a failure
does not disturb the running pilot. Do not claim named-client compatibility
until a real customer client discovers and invokes an actual tool.

## Local staging

Install locked dependencies with `npm ci --ignore-scripts` using Node 22.16+
and a trusted native Stockfish executable. For the overnight capability flag:

```sh
OPENCHESS_STOCKFISH=/absolute/path/to/stockfish \
  OPENCHESS_CONSUMER_EXTENSIONS=1 \
  node bin/openchess-consumer.mjs
```

The server remains loopback-only. No added account or upstream access is
enabled by the flag. The default without this flag is the existing anonymous
tool set. The optional learning continuation is encrypted and bounded;
configure a random operator secret of at least 32 bytes through a protected
environment file if anonymous continuation must survive a restart. Do not
share that secret or treat the continuation as an authenticated identity.

The enhanced tool families include guided learning, diagnostic/practice
continuation, tactical and scheduled plans, supplied completed-PGN career
insights, paginated same-root Stockfish game review, MultiPV and adaptive
offline training. Never classify live competitive games as permitted study.
The host must explicitly send `permitted:true` for review/analysis/import.

## Separately gated public history retrieval

A hosted public-history helper is an **opt-in staging design**, not enabled
on the stable pilot. It binds a private Unix socket and accepts only a public
Lichess/Chess.com handle, known pool(s), a bounded time window and sample.
It returns aggregated evidence, not a generic fetch proxy or raw game data.
The main stateless service retains loopback-only outbound policy. The main consumer admits job-start requests with a network budget; the helper independently serializes the actual asynchronous work. A returned running job is not a completed report. Keep engine workloads bounded separately. Do not ask the host
to inject private credentials, access tokens or arbitrary URLs.

To qualify locally on a Unix-capable environment, create an owner-private
runtime directory and set `OPENCHESS_PUBLIC_HISTORY_SOCKET` to a socket in
that directory. Run `node bin/openchess-public-history.mjs` in the helper
process, then start the consumer with the same explicit socket setting and
the extension flag. The helper endpoint must not be publicly exposed.
On Linux the supplied example service uses a separate unprivileged account
and app-readable group; keep the AWS egress controls and deny instance
metadata. Verify actual permissions, socket connection, provider cancellation,
timeout, memory limits, absence of logged PGNs and shutdown recovery before
enabling any hosted pilot. The managed development computer denies Unix-domain listening; do not bypass
that restriction. A temporary no-public-port candidate **on the existing AWS
pilot machine** qualified the actual bridge separately: remote branch commit
`d287e2208529a0356cd79fa7389482dcb86ca355`, exact lockfile, native ARM64 Stockfish,
350 MiB aggregate memory cap, 60% CPU quota, instance metadata denied. A real MCP
SDK client called a beginner lesson (96 ms), MultiPV (1,095 ms), full four-ply
review (1,196 ms), then a public Lichess job (100 ms initial; four completed
games, two rapid/two blitz, 140 observed clock intervals, 38,401-byte result at
first poll after five seconds). This is actual upstream data and an actual Unix
socket; it is not a named consumer chat-client test, production isolation audit
or public activation. The temporary service and directory were removed; stable
consumer and Caddy remained active. No new AWS resource was provisioned.

The optional `OPENCHESS_PUBLIC_HISTORY_ENGINE=1` in both candidate consumer and
helper advertises and enables an explicit `engineSample:true` request (maximum
4 games/12 own moves, 4,000 requested nodes, 20-second engine budget). Keep this
**off** until the helper receives an engine-appropriate memory/CPU limit and
combined-host measurements. The standard 128 MiB helper preset is data-only.
Use the separate loopback acceptance command
`node scripts/overnight-host-smoke.mjs --port 18787 --public-sample`,
adding `--engine-sample` only on an explicitly engine-capable private staging
helper. This never creates a public route.

For larger batches the existing local archive remains the appropriate path;
the public pilot is bounded by the 32 KiB MCP input, 96 KiB structured result,
request/concurrency budget and small engine pages. Only assert full coverage
after combining the verified consecutive pages for the same game fingerprint.

## Accounts

Keep any authenticated profile route separate from the anonymous service and
its proxy, which deliberately strips Authorization and Cookie headers. An
opaque learning token is not proof of ownership. No production account route
until real authentication, secure storage, ownership, backup and deletion
checks and updated privacy terms are complete.

## Approval

Do not announce, publish packages or directory listings, or alter the stable
pilot before independent review and the owner's explicit launch decision.
