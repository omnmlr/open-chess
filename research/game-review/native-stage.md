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
