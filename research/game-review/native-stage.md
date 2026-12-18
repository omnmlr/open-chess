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
