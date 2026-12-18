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

The enhanced tool families include guided learning (28 steps and a guided
game), fresh diagnostic/practice, 42 verified practice drills plus exact
personal missed-mate practice, daily/seven-day plans, supplied completed-PGN
career insights, paginated same-root Stockfish review, MultiPV, adaptive
offline training, transposition-aware opening preparation and exact local
K+P/R/Q versus K endgame reference. The user-facing local CLI/stdio tools
also work independently of the opt-in consumer component. Never classify live competitive games as permitted study.
The host must explicitly send `permitted:true` for review/analysis/import.

## Separately gated public history retrieval

A hosted public-history helper is an **opt-in staging design**, not enabled
on the stable pilot. It binds a private Unix socket and accepts only a public
Lichess/Chess.com handle, known pool(s), a bounded time window and sample.
Its public MCP tool returns aggregated evidence, not a generic fetch proxy or raw game data.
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

The optional `OPENCHESS_PUBLIC_HISTORY_ENGINE=1` in both the consumer and
helper allows a user-authorized public job to retain a **private, temporary
public-game snapshot** (3 MiB max, four jobs, ten-minute expiry, cancellation
deletes it). This is off by default. `engineSample:true` requests this
snapshot; the normal status response remains aggregate-only and indicates
availability. The assistant then calls `analyze_public_history_positions`
with the exact job token, or `start_public_personal_practice` if the user wants
a familiar, exactly gradable missed-mate exercise. The consumer verifies and
replays the source data internally; no raw PGNs or source private credentials
are returned by the private socket to the public MCP response. The main
consumer uses its existing shared engine admission, max four games / twelve
own moves, 4,000 nodes/search and 9.5-second budget. The network helper never
launches an engine and remains data-only.

A previous staging attempt at `b81cedb495f1f852ba21e65628df963e723a2687` ran the
engine in the helper and exhausted its temporary 350 MiB aggregate cgroup:
the kernel killed only that private staging Stockfish process. Public service
and Caddy stayed active, no persistent staging files or ports remained. This
prompted the shared-engine architecture above, not an increase in AWS spend.
Use `node scripts/overnight-host-smoke.mjs --port 18787 --public-sample`
and add `--engine-sample` on a private staging candidate that supports the
short-lived evidence route; never expose the helper itself publicly. The corrected architecture was tested on the same native ARM64 AWS host at
commit `561d6e10b9dfc2e1558a421dcd271ed0818372ed`: a real public Lichess job
returned four completed games and 115 observed clock intervals, then the
private snapshot yielded 12 actual Stockfish-measured own moves across all
four games in 5.525 seconds. The final report remained 48,216 JSON bytes
(measured through the lightweight client); a beginner lesson returned in 14
ms and a real local KQK lookup classified all 23 legal moves in 114 ms.
Both stable services remained active. Aggregate candidate cgroup peak was
356,610,048 bytes (~340 MiB) under the unchanged 350 MiB cap, CPU quota 60%;
the test consumed 16.23 CPU seconds with 263 throttled periods. This is a
small isolated single-user acceptance, not evidence of production capacity
or a named consumer app. Keep the public endpoint on its stable revision
until the owner approves activation.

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


### Bounded recent-game sample (historical qualification)

At this earlier checkpoint `latestLimit:100` requested a bounded provider
sample across time controls, or explicit classes and per-pool limits.
Current Lichess behavior is qualified as an unfiltered raw creation-ordered
prefix with local eligibility filtering and possible underfill, not a claim
of globally newest eligible games or exhaustive balanced pools. See the
[current source qualification](../research/game-review/lichess-full-history-live.md). Engine snapshots are separately limited to 40
requested records, with only up to 12 measured moves. On the existing AWS
ARM64 host, the actual private bridge at `f9b9ff384f6fa73d5651fd6f35ea9bb4ec7424d0`
returned 100 legal Lichess games (61 rapid, 39 blitz), 3,281 observed clock
intervals and a 63,945-byte JSON report in 10.672s observed polling time.
Aggregate cgroup peak was 124,116,992 bytes. Earlier attempts timed out on
the 4s status budget during replay; the status-only 10.5s deadline passed
under the original infrastructure limits. Ordinary light-tool deadlines
remain unchanged. No engine positions were sampled in this larger report.
