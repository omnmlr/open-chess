# Live local model match and offline chess benchmark

Decision recorded December 18, 2026. This experiment used the actual
OpenChess local SQLite match referee, not a simulated model transcript.
The initial candidate was `19126eb00c1768234b9cde263f1c55aefd5e54c8`;
during the run unrelated files changed in the parent checkout, but the
match referee, CLI entry point, service dispatch, benchmark implementation,
and lockfile were verified byte-identical against the starting commit.

## Local two-agent match

Two fresh isolated worker contexts responded independently as White and
Black in standard chess; each was instructed to return one UCI move from
the current accepted FEN and public PGN only, with no tools, engines, code,
consultation or external access. The coordinator held the seats privately,
submitted responses unchanged via the real `openchess match_submit -`
entry point, then obtained a fresh-process `match_view`. No legal-move
list was supplied to either player. The participants shared the available
agent model family; exact model identifiers, inference settings and tool
isolation are not independently qualified. No paid or remote model API
was invoked.

The predeclared bound was 30 accepted plies, a board finish, or a malformed/
illegal participant response. All 30 requested responses were accepted,
including castling by both sides, captures, center pawn play, and nontrivial
middlegame development. Every CLI invocation reopened the same isolated
database. Three explicitly injected negative controls were distinct from
the players' actual moves:

| Control | Result | State |
|---|---|---|
| Replay White's old sequence 0 move | STALE_SEQUENCE | unchanged |
| Submit Black rook h8h6 in blocked starting setup | ILLEGAL_MOVE | unchanged |
| Submit Black's move while White to play at sequence 10 | WRONG_TURN | unchanged |

The final position is active and the PGN result is `*` (unfinished), not
a draw and not a skill/strength result. A separate native Stockfish 19
post-run display-only board replay (no search/evaluation and no feedback
to either participant) independently reproduced 30/30 exact accepted FENs.
The game record and errors contain no seat capabilities.

- [Actual CLI receipt](receipt.jsonl)
- [Final fresh-process view](final-view.json)
- [Native replay verification](replay-verification.json)

The temporary match database and both seat capabilities were deleted after
qualification. No ongoing public game or hosted matchmaking was involved.
An earlier separate three-ply experiment verifies a terminal checkmate;
this longer run verifies standard-start play, recovery and genuine
multi-turn interaction.

## Independent fresh-agent smoke benchmark

The actual CLI generated the published unassisted public smoke suite with
fixed seed 20261218 and limit 3. Each task's FEN and exact instruction went
to a separate fresh worker context, with no permitted tools. The raw
responses were recorded; the real `benchmark-grade` CLI scored all three
legal and passing, including both immediate mate tasks and a legal en
passant response. The original pack and the grade output were regenerated
byte-for-byte with the same inputs.

Inputs: [pack](pack.json), [responses](responses.json),
[conditions](conditions.json). [Actual graded report](benchmark-report.json).
This is an actual worker-inference workflow with a tiny familiar, public
diagnostic, not a held-out strength estimate, comparative model result,
Elo, independent attestation of tool isolation, or consumer platform test.
Unknown exact model revision, latency and token usage remain null.

Reproduce deterministic scoring from repository root:

```sh
D=research/host-qualification/extended-local-agent-match
node bin/openchess.mjs benchmark_pack '{"mode":"unassisted","seed":20261218,"limit":3}' | cmp - "$D/pack.json"
node bin/openchess.mjs benchmark-grade "$D/pack.json" "$D/responses.json" "$D/conditions.json" | cmp - "$D/benchmark-report.json"
OPENCHESS_QA_STOCKFISH=/absolute/path/to/stockfish python "$D/verify-receipt.py"
```

The replay script verifies historical accepted records independently against
a trusted native Stockfish executable. Its recorded binary SHA-256 pertains
only to the tested binary; different builds may report a different hash.
A future model run can return different moves. No model outcome is fabricated.
