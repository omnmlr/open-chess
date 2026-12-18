# Preserve the game history, not its repeated replay cost

## Problem and change

The premium page verifier retained multiple exact rank-one UCI frames, and each
frame rebuilt the original game prefix in JavaScript before checking its legal
PV. Preparing an eight-root page also replayed each prefix separately **after**
the full game had already been validated. The cost grew with both the position
in the game and the number of retained exact frames, independently of the
configured Stockfish node budget.

The internal replay now forks a validated board's canonical six-field FEN and
its **complete historical position occurrence ledger** into an independent
forward-only variation state. It does not use an untrusted FEN as a substitute
for game history. One forward traversal still checks every supplied move,
including any unselected suffix, before any engine search starts. Capture each
selected root while traversing that game. Each search still sends the exact
original start FEN and full chronological UCI history to Stockfish, uses the
same nodes, resets `ucinewgame/isready`, and ends the request-local process.
Every distinct returned UCI PV still has its moves validated. Identical parsed
frame references can share verification within a single search. Tactical
postprocessing uses one rolling history and independent speculative forks.

The fork is forward-only; it does not reproduce an old `chess.js` undo stack.
The rules' explicit repetition ledger, not the library's history stack, governs
automatic fivefold repetition. It preserves legal en passant, castling rights,
both clocks, and automatic termination without changing engine search quality,
request admission, CPU quotas, concurrency, deadlines, page bounds, or saved
continuations. No replay state is shared across games, requests or users.

## Method

Compare baseline `b7ef8bb` with implementation `7634316`, using the same native
Stockfish 19 binary and 8,000 requested nodes per search, one engine thread,
16 MiB hash, retained exact-depth evidence, and 30-second page timeout in both
variants. The supplied completed game is a previously captured, explicitly
selected, 178-ply public Chess.com game, already retrieved through the official
public data API; no new network fetch or bulk dataset. A deterministic 178-ply
authored legal walk supplies an independent self-contained fixture. It is not
a human game or a measure of chess skill. Alternating A/B trial order reduces
systematic warm-up effects. Compare *every* non-timing output field with a
SHA-256 digest of the serialized receipt. A partial page, mismatched engine
node count, score, PV/SAN, achieved-depth/WDL/bound, chess evidence, or other
non-timing field fails the qualification. Raw-engine comparisons include all
retained exact frames; consumer-page comparisons include analysis, tactics,
positions, and all public page fields.

Wall time includes the actual engine child process and local processing. Node
CPU time is measured with `process.cpuUsage()` and excludes child CPU; it
therefore identifies saved JavaScript work, not total engine cost. Report medians
and trial ranges rather than extrapolating to AWS. The shared machine, native
binary architecture and load differ from the ARM deployment's CPU quota and
admission scheduling. These are local measured results, **not an AWS capacity
or latency guarantee**.

## Measurements

All 44 native engine runs completed; within each of six workloads, **every
non-timing field and reported node count matched exactly** across baseline and
candidate, including the raw retained-depth PV evidence. Four alternating
trials each on the captured game and three each on the authored fixture:

| Fixture / workload | Plies | Searches | Reported nodes | Baseline median wall | Candidate median wall | Wall speedup | Node CPU speedup |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Captured consumer page | 1–8 | 15 | 120,098 | 841 ms | 745 ms | 1.13× | 1.35× |
| Captured consumer page | 161–168 | 16 | 128,081 | 5,275 ms | 856 ms | 6.16× | 12.76× |
| Captured consumer page | 171–178 | 10 | 68,469 | 4,746 ms | 650 ms | 7.30× | 14.53× |
| Captured raw exact frames | 171–178 | 10 | 68,469 | 4,482 ms | 580 ms | 7.73× | 25.30× |
| Authored consumer page | 161–168 | 16 | 113,202 | 4,869 ms | 822 ms | 5.92× | 11.17× |
| Authored raw exact frames | 161–168 | 16 | 113,202 | 4,312 ms | 656 ms | 6.58× | 21.27× |

The first page sees a smaller improvement, as expected for short prefixes.
For captured plies 161–168, baseline wall range was 5,033–5,792 ms versus
723–989 ms after reuse. For plies 171–178, the respective ranges were
4,596–5,003 ms and 595–1,349 ms. Retained-depth verification had been the major
avoidable late-game cost. The evidence-preserving optimisation reduced the
work in the JavaScript verifier; it does not reduce the per-search node
budget or assert a change to the underlying engine's skill. Admission waiting,
hosted concurrency, deeper nodes, and CPU throttling still influence real
end-to-end latency. Full raw trial timings, digests, native binary digest and
fixture fingerprints are in [the receipt](replay-reuse-receipt.json).

## Reproduce

With the repository already installed, create a separate working tree at the
baseline commit (install its pinned dependencies), then:

```sh
node research/game-review/benchmark-replay-reuse.mjs \
  --baseline=/absolute/path/to/b7ef8bb-checkout \
  --candidate=/absolute/path/to/candidate-checkout \
  --engine=/absolute/path/to/stockfish \
  --repeats=3
```

By default the script creates its authored fixture. To test a completed game
you already have permission to analyze, pass `--pgn=/absolute/path/to/game.pgn`.
The private PGN never appears in the receipt, only its move-sequence/result
fingerprint. `--from=161,171`, `--mode=page|raw|both`, `--nodes=8000` and
`--timeout=30000` optionally select matched runs. Pass a real native engine;
scripted UCI fixtures validate protocol/legality, not performance.

```sh
OPENCHESS_TEST_STOCKFISH=/absolute/path/to/stockfish node --test \
  test/engine.test.mjs test/consumer-engine-sequence.test.mjs \
  test/consumer-advanced-analysis.test.mjs test/premium-game-review.test.mjs
```

The focused native suite passed 41/41 tests, including independent fork state,
castling/en passant, unchanged fifty-/seventy-five-move clocks, historical
fivefold PV truncation with exact original UCI command, illegal unchecked
suffix rejection, known mating positions, native sequence/independent process
agreement, explanations, cancellation and completed comparison boundaries.
