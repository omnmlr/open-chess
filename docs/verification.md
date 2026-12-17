# Verification

Run `npm ci --ignore-scripts && npm test` on Node 22.16+ or 24. To include the
real-engine tests, set `OPENCHESS_TEST_STOCKFISH` to an absolute path to a trusted
local copy of Stockfish. The executable is not distributed in this repository.
The CI matrix runs the fixture and protocol suite; the real-engine cases are
explicitly skipped on workers without Stockfish.

Repeatable user-facing checks:

- **Learn:** import the synthetic completed game in `test/journey.test.mjs`,
  review sparse tactical evidence, generate an answer-hidden exercise, submit
  a legal answer, inspect the updated record, produce a local lesson PGN, and
  reopen the SQLite backup in a new process.
- **Analyze:** a real Stockfish 19 process verifies an expected mating line and
  reviews a three-ply imported game across two successive pages. PGN rules tests
  cover claimable versus automatic repetition and malformed or truncated moves.
- **Play:** two separate official MCP SDK clients share an opted-in local match;
  a stale submit is refused, checkmate ends it, and a fresh CLI reads the PGN
  without retrieving either private seat. No live platform match is involved.
- **Benchmark:** generate and separately grade an answer-free packet. Run
  `node examples/local-tournament.mjs` for paired, color-swapped complete
  games with deterministic fixture callbacks. Neither fixture is a model.
- **History:** unauthenticated HTTPS requests to the two official providers
  retrieved and legally replayed two completed public example games each.
  The normal regression suite is offline and does not hammer these endpoints.

See [coach.md](coach.md) for the scope and planned human learning evaluation,
[compatibility.md](compatibility.md) for named client boundaries, and
[platforms.md](platforms.md) for manual Lichess study import and authorization.
This evidence does not establish real-user rating improvement, remote bot
play, hosted-client integration, or frontier model performance.

## Phase II evidence

- [Coaching and durable assessment](evidence-training.md) moved from
  insertion-order history to scoped and indexed selection; tested with a
  10,001-game archive, replayed submissions, and a Phase I SQLite migration.
- [Professional analysis](professional-analysis.md) uses real Stockfish 19
  for matched candidate searches, with legal variation replay, clocks and
  resource receipts reported separately. The offline opening index preserves
  transpositions; the optional tablebase lookup was exercised only with a
  public synthetic position, not private study data.
- [Curriculum bank](curriculum-bank.md): separate local practice and assessment
  groups. Independent Syzygy rereading agreed on all 38 legal root-move
  outcomes for four constructed endgames. No human learning trial.
- [Sealed benchmarking](sealed-benchmark.md): two separate fixture arms and
  a small real prompt-only assistant sample, not an attested model rating.
- [OpenCode discovery](compatibility.md) used the official v2.5.1 binary
  without a model turn. The [desktop bundle](desktop-plugin.md) has a
  separately exercised stdio entry, not an actual ChatGPT Desktop install.
- [Private Lichess study](private-lichess-study.md) used a real local
  loopback callback with mocked provider responses and scripted reconciliation.
  No live account write was performed.
