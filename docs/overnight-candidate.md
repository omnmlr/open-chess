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
The main stateless service retains loopback-only outbound policy. A single
network operation is mutually exclusive with engine calls at its consumer
boundary and the helper independently serializes requests. Do not ask the host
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
enabling any hosted pilot. The managed development computer currently denies
Unix-domain listening; the handler's loopback fixture is not proof of socket
qualification. Do not bypass the restriction.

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
