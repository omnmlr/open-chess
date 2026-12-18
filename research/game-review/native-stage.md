# Native private stage: public game → premium review

December 18, 2026, candidate GitHub commit `f26ff0fb18abd339ee3a83057dd79904b2ac47da`, tree `8b83a16f37821500f5117624faca695497a9f03c`.

This was a temporary, loopback-only process on the existing isolated OpenChess
AWS pilot, running the real production-class ARM CPU, Node 22.24.0 and
Stockfish 19. It used the exact Git tree, unchanged lockfile and installed
dependencies, a separate temporary Unix socket with mode 0660, and a fresh
test-only secret and private archive path. It did not use the existing archive,
account history, public reverse proxy or production configuration. The test
process had a 400 MiB memory ceiling, 60% CPU quota, one engine slot, five
engine admissions per minute and 30 requests per minute; cleanup removed the
temporary runtime and both existing production services and Caddy remained
active. No new infrastructure or spending was authorized or incurred by
creating the test.

## Evidence

| Step | Observed result |
| --- | --- |
| MCP catalog | 60 tools, ordinary analysis and lookup do not attach custom UI; explicit visual does |
| Public lookup | Documented Lichess public export for [EwHRkfas](https://lichess.org/EwHRkfas), exactly 30 legal half-moves, actual Unix helper |
| Background review | 8 → 16 → 24 → 30 half-moves automatically, 34.826 seconds end-to-end including lookup and polling |
| Engine | Stockfish 19, 6,000 requested nodes per search, 15 plies reviewed for each side, 12 scored White and 14 scored Black choices |
| Retained evidence | 30 distinct move details; retrieved selected ply |
| Optional visual | Real returned receipt produced move-quality visual data |
| Export | Annotated PGN independently parsed with chess.js, all 30 plies; selected position has a legal Lichess analysis link |
| Memory | Cgroup peak 419,430,400 bytes (400 MiB), 923 max-bound events, no OOM events or OOM kills |
| Cleanup | Review and lookup cancelled after inspection; private runtime removed |

Special Great/Brilliant confirmation was disabled for this particular throughput
and integration test; those labels have separately verified native controls.
This single short game at one search budget is not a capacity forecast, universal
performance guarantee, consumer-host render qualification or estimated game-rating
validation. The cap was reached repeatedly, which warrants further resource
measurement before broader availability. Do not increase the hosting spend or
weaken resource bounds to make a test pass.

The first staging attempt did not start its loopback consumer within the readiness
window. The same pinned tree and caps were rerun with startup logging and a
longer readiness check; the second test completed. The cause of the first failure
was not established because its temporary logs were removed during cleanup.

Reproduce with `scripts/check-transformation-stage.mjs` against a distinct
loopback-only stage on an operator-authorized host with a private helper,
`OPENCHESS_PUBLIC_HISTORY_ARCHIVE=1`, `OPENCHESS_PUBLIC_HISTORY_ENGINE=1` and
`OPENCHESS_CONSUMER_EXTENSIONS=1`. The script refuses a non-loopback target and
does not modify an external provider account or use private games.

## Three-job mixed workload and interactive contention

Exact candidate `b70f10698f3b44812e184352a715cd0640724119` (tree
`bf43c580e9a98b37b6923ee282b88b370ddac810`) ran the checked-in
`scripts/benchmark-background-review-capacity.mjs` against a fresh private
stage under the same 400 MiB / 60% CPU / five-engine-admission settings. The
cases were deliberately selected short completed games, not a representative
production distribution. Special move verification was enabled. No upstream
provider or user data was required.

| Outcome | Measured |
| --- | --- |
| Background tasks | 7/7, 4/4 and 21/21 plies, all complete |
| Completion times | 7.294 s, 14.184 s, 36.007 s |
| Foreground mate attempt | Busy at 99 ms and 15 ms while engine occupied; successful in 1.337 s when a reserved admission became available |
| Initial cgroup memory | 133,500,928 B (108,056,576 B anonymous; 20,033,536 B file) |
| Sampled peaks | Current 418,779,136 B; anonymous 237,334,528 B; file 186,458,112 B; inactive file 64,245,760 B; separate maxima, not necessarily simultaneous |
| Total cap events | 673 max-bound events, 6 socket throttling, zero OOM/kill/group-kill |
| Exact peak | 419,430,400 B (400 MiB); existing stable consumer, helper and Caddy remained active |

File-cache accounting contributes materially to pressure; this does not prove
that every event was harmless. One engine slot keeps background tasks in a queue,
not simultaneously searching. A reserved admission avoids consuming all
per-minute searches, but does not preempt an already-running page; the
foreground user must occasionally retry. No throughput guarantee, pricing
change, capacity expansion or public deployment resulted. Next experiment:
compare smaller adaptive page sizes and foreground contention under the same
memory/CPU cap, with a distinct comparable run and real quality/latency evidence.

## Controlled page-size comparison

At exact candidate `7c259288dc0d59943f6acaba1a02efd1cee7658d` (tree
`465f1e92a57b5c762bd90fbcbfab2b3425d0ad33`), the identical three
short completed-game fixture workload and foreground query ran at page sizes
4 then 8 in separate, sequential private stages with fresh process state.
Engine budget 6,000 nodes, special verification enabled, 400 MiB/60% cap,
one engine slot and five engine admissions/minute remained unchanged.

| Requested page size | All three full reviews | Foreground | Max-bound events | OOM |
| --- | ---: | --- | ---: | ---: |
| 4 | 81.471 s | First probe success, 1.090 s | 227 | 0 |
| 8 | 41.628 s | First probe busy (97 ms), second success (981 ms) | 7 | 0 |

Both successfully reviewed 32 legal half-moves. Peak memory reached the
same 400 MiB cap. Sampled maximum anonymous memory was 234,983,424 B
(page 4) versus 233,385,984 B (page 8); maximum file memory was 184,926,208
versus 179,138,560 B. The second condition could benefit from previously
cached code/engine pages; this one ordered pair does not establish a causal
memory reduction. The larger page uses fewer per-minute admissions but
can occupy the engine longer per call; the smaller page exposes more
foreground opportunities at a substantial total-duration cost. Keep the
balanced four-ply default for interactive work, permit larger pages for
bulk review, and reduce page size only after a bounded failure without
changing the engine/node metric. Do not infer a public concurrency SLA
from three selected short games.

## Actual long Chess.com review after a consumer process restart

At exact candidate `cdfe0979dd86398fc3f4b72d9fc36ce19e2ea134` (tree
`0e5c211703a6ee4d496655a1b117087e15fc6c0d`), the private native stage ran
`scripts/qualify-long-public-review-resume.mjs`. It selected the single
documented public Chess.com Published-Data API example from the October 2009
archive for the public `erik` account, [daily/28103371](https://www.chess.com/game/daily/28103371).
No Chess.com research corpus or credentials were accessed.

- Actual provider lookup followed by native review produced 16 of 178
  reviewed half-moves in 19.010 seconds, and then safely paused the job.
- The consumer process was terminated; a new private consumer process used
  the same operator-controlled stage-only secret. Old in-memory job token was
  unavailable, as expected. The authenticated continuation started with
  exactly 16 already-reviewed plies and advanced only missing plies to 178.
- Both players had all 89 plies reviewed. Of their nonforced choices,
  76 White and 80 Black were scoreable under this bounded engine metric.
- 178 retained annotated plies independently round-tripped through chess.js;
  selected ply 160 had actual retained evidence. No original private headers
  were exported. Special Brilliant/Great verification was explicitly disabled
  for this capacity-oriented run.
- The resumed work took 534.093 seconds under the existing one-engine,
  five-admission-per-minute, 6,000-node limit. Later pages often returned
  fewer than eight plies due to bounded engine-page time; the queue committed
  verified progress rather than redoing those plies. Progress including
  actual reviewed counts was returned throughout.
- Stage hit the unchanged 400 MiB cap (2,078 max-bound events; zero OOM,
  kills or socket throttles). Total native service runtime ~10 min.
  Existing stable consumer, helper and Caddy remained active.

This is actual native provider-to-review/restart evidence and an honest
long-game latency observation, not a public release, named assistant test
or throughput guarantee. The temporary checkpoint file and helper state
were removed after the acceptance run, and no existing profile or data
was modified.

## Actual ARM native public avatar enrichment, no additional review

On Dec 18, 2026 the existing isolated pilot hosted a temporary private stage
of exact candidate `dd449650cc39f0286e0bf3391f0bb306f4ab7eb8`
(tree `f5789d73cb4611418501219b185dfe48e6f7f907`). The new pinned
`jpeg-js` package installed through the checked-in npm lockfile with lifecycle
scripts disabled; no new cloud resource was created. Native helper and consumer
were separate unprivileged services with a private mode-0660 Unix socket,
combined cgroup 400 MiB/60% CPU, helper 192 MiB/40% CPU/24 tasks, main
384 MiB and one engine slot. The ordinary pilot services remained active.

`scripts/qualify-personalized-public-review.mjs` performed one ordinary
retrieval of the documented public daily game `daily/28103371`, four actual
Stockfish 19 reviewed half-moves, then the requested on-demand matchup
visual. After the configured provider cooldown, the same-game explicit
avatar lookup returned a real current public 48×48 black-player JPEG
thumbnail (1,497 bytes) while the white player's photo was unavailable.
The source identities, 1,306/2,061 **post-game** ratings, 0–1 result and
3 days/move were verified. The existing visual receipt plus matching public
game token added the photo without repeating engine analysis. Explicit
anonymization removed names and photo; named share mode and default local
anonymous behavior passed.

| Observation | Measured |
| --- | --- |
| Ordinary public lookup | 3.323 s |
| Explicit photo lookup (after cooldown) | 3.075 s |
| Reviewed plies | 4/178, intentionally partial |
| Main memory peak | 378,257,408 bytes |
| Helper memory peak | 76,365,824 bytes |
| Combined memory peak | 419,250,176 bytes |
| Memory max-bound events, OOM, kills | All zero in this single run |
| Temporary runtime | 56.890 s main service; private helper and state removed |

These results verify actual authorized public provider and native ARM JPEG
processing under existing resource limits. They are not a guarantee of
provider availability, broad concurrency, image rights for public
redistribution, or named consumer-host rendering. No raw photo was committed
or public endpoint changed. The independent browser evidence separately
covers named/anonymous PNGs and full/partial review scope.

## Matched long-game review after replay-root optimization

The same documented 178-ply public Chess.com game and exact restart
harness were run on the same existing ARM pilot, with candidate
`dc70c877fd6d666cd2cc26cb97321cb4976bcb2d` (tree
`6d0edb97503e3e55bde4eaafd120c3733a7f88b2`). The private stage used the
same 6,000-node search cap, five admissions/minute, one engine, 400 MiB
memory and 60% CPU; special-move verification was disabled as in the
baseline. No cloud capacity or spending limit changed. A fresh private
archive and authenticated continuation were used; the stable endpoint was
not touched.

| Metric | Baseline | Optimized |
| --- | ---: | ---: |
| Lookup and first 16 plies | 19.010 s | 14.112 s |
| Resume 16 → 178 plies after actual consumer restart | 534.093 s | 213.404 s |
| Scored choices (White/Black) | 76 / 80 | 76 / 80 |
| Legally round-tripped annotated plies | 178 | 178 |
| Cgroup peak | 400 MiB | 400 MiB |
| Memory max-bound events | 2,078 | 2,186 |
| OOM, kill and socket-throttle events | 0 | 0 |

Resume was **2.50× faster** in this single matched hosted observation, and
all eight-ply pages completed except the final two plies. Admission limits
still required explicit `waiting-engine` status; no skipped plies, quota
increase or re-analysis of the committed checkpoint. Cold consumer startup
needed about 22 seconds at the same CPU cap on the old learning-bank path;
a too-short 20-second health probe initially failed before the provider
review. An extended readiness probe made both actual starts successful.
Separate later cold-proof optimization remains to be qualified on ARM.
The stage finished in 4 min 38.46 s including starts, install and cleanup;
Caddy, existing consumer and history helper all remained active.

This is a controlled same-game latency observation, not a hosted SLA or
production deployment. CPU contention, provider timing, admissions and
cache state mean the measured ratio need not generalize. Independent local
native replay-equivalence evidence is in `replay-reuse.md`.

## Real ARM Unix history transport with migrated synthetic archive

Exact candidate `cec830cbb0e2e40b12ce0d34b5ee2989d25565a9` (tree
`012ceaf026a62fd4eeac7fa259e400002f9ed238`) ran the committed private
`scripts/qualify-archive-unix-stage.mjs` on the existing ARM pilot. The
native Unix socket used actual mode 0660 and the real MCP HTTP client,
server, history bridge, versioned archive and style admission. Provider
responses exclusively came from a local, explicitly synthetic pre-fix
SQLite fixture, not real accounts or public HTTP traffic. The existing
live-source Lichess traversal evidence is separate.

- On opening the legacy archive, 100 retained rows remained readable,
  complete was false and zero were confirmed under corrected traversal.
  A separate formerly complete 15-game archive also became incomplete.
- Explicit style focus sampled 24 games/48 roots, with no automatic UI.
  A second archive was refused by the real socket admission and received
  a typed 10-second retry through actual MCP; ordinary report returned
  all 15 retained games, then style successfully retried once the interval
  expired.
- Actual MCP resume reconciled the old 100-row archive to 111 eligible
  fixture games, with a committed terminal page and complete traversal.
  Two local synthetic provider page calls, no live provider path invoked.
- Both formerly sandbox-skipped Unix socket tests ran and passed, no
  skips. Combined process peak 77,606,912 bytes under existing 400 MiB /
  60% CPU cap; zero max-bound, OOM, kill or socket throttle events. Stage
  finished in 25.889s including installation and teardown; existing
  stable Caddy, consumer and history helper all remained active.

[Native receipt](evidence/native-unix-archive-stage.json). This is actual
ARM and Unix-domain transport qualification with a simulated data source,
not live provider or named consumer-app behavior, and not an endpoint
upgrade. No new resources or spending.

## Native ARM decision-time and shared cross-focus admission

The recovered candidate `19b68545461de91ecb4901c7bd237d1a22b70752`
(tree `ad8498c3f0cc15ef70decdb5f5c4c2bdff543f54`) ran all six
`test/career-decision-time.test.mjs` cases on the existing private ARM
pilot, under the same 400 MiB memory / 60% CPU / 48-task cap. All six ran
and passed, with no skips, including actual local MCP/helper timing,
CLI, and the real Unix-socket typed cross-focus retry previously blocked
in the development sandbox. No provider requests or user data were involved.
Native tests took 15.846s and the complete isolated stage 19.609s; the
existing stable consumer, public history helper and Caddy all remained
active. This qualifies actual ARM execution with controlled legal fixtures,
not a named consumer account or hosted performance guarantee. Minor later
text-only context qualification did not change the computation or gate.

## Bounded career background controller and historical candidate follow-up

On December 18, exact candidate `1f450294e879293ad6e3da92962419f3ca1042ad`
(tree `04921ed3887f56a195e56deb135a868cbb531cac`) was checked on the
existing temporary ARM staging path under 400 MiB / 60% CPU / 48-task
bounds. The existing t4g.micro was in standard CPU-credit mode. First
run passed 10/13, including real Unix helper and decision-time checks;
three native engine tests skipped because their default test path was not
the installed ARM executable. The follow-up explicitly pointed at
`/usr/local/bin/stockfish` and selected those three skipped tests: **3/3
actual native passed**, no failures/skips, in 62.61 seconds of test time
(66.374 s entire command). This covered automatic bounded analysis, real
durable restart, foreground access and stale revision protection, the
two-client lost database commit reply, and historical fivefold/75-move
candidate comparison. The stable services were active before and after
both invocations; stage paths removed on exit. No provider data calls,
instance creation, DNS, production upgrade, public launch or extra
service expenditure. [Scoped receipt](evidence/native-career-background-stage.json).

## Latest isolated ARM interaction and assessment qualification

On December 18, exact commit `c8053a568df8b10cf2c70d61d4af4a6f096c6d68`
(tree `11d84c17e4e1f8edc95d1f761c732e193c05f704`) ran **7/7 passing
targeted native tests, no skips**, on the existing temporary ARM stage
using the installed Stockfish binary and 400 MiB / 60% CPU / 48-task
limits. SSM command `0956a5a3-1f1b-45e5-80fd-296820fcf620` succeeded;
test elapsed 29.598 s, entire command 34.262 s.

These include three actual Unix-domain transport/admission tests that the
managed local environment could not execute, foreground contention and
text-only status checks, real Stockfish personal practice to the exact
recommended assessment band, and saved-account expired-reset isolation.
Existing Caddy, public history helper and stable consumer all remained
active before and afterward. The transient test stage was removed by its
cleanup trap. The current endpoint and pilot data were not upgraded.

The earlier comprehensive local regression passed 665/672 with no
failures. Four of its seven environmental skips (pinned native Maia tests
and the exact offline desktop package manifest MCP test) were separately
run using the restored verified local model and trusted offline npm
cache: all passed. The three Unix socket cases above all ran on the
real native ARM environment. Test categories are complementary across
closely related candidate commits; this is not a claim that all tests ran
in one environment or that a commercial consumer account was tested.
