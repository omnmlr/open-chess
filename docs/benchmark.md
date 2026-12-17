# Benchmark chess move generation

OpenChess ships a seeded, inspectable **public smoke suite**. It tests legal move
generation and forced immediate mate on short, fixed positions. It includes
castling rights, an en passant target, promotion, and a position in check.
A legal-move task accepts any legal move, not only a special rule example; the
regression tests separately exercise specific special moves.

## Manual hosted-chat workflow

1. Create a prompt pack and keep the original locally. Choose **unassisted** to
   supply just the FEN and instruction, or **legality-assisted** to additionally
   supply every legal UCI move in sorted order.
2. Present each task's position and instruction in a fresh session with the
   intended tool permissions and exact model configuration. For a clean
   unassisted trial, disable tools and history without exposing the suite
   source, local grading procedure, other responses, or an engine. In the
   legality-assisted mode, pass the accompanying legal move list as well.
3. Record one row per task, e.g. `{"id":"<copy the task id>","move":"e2e4"}`. A
   timed-out task can be recorded as `{"id":"<copy the task id>","status":"timeout"}`.
   Put the original pack and responses into the grader. Avoid providing model
   output as shell commands. UCI requires both squares and a lowercase piece
   letter for promotion.
4. Keep the report alongside the conditions: client and exact model revision,
   reasoning effort or budget, tools available, prompt version, representation,
   timeout, and observable usage. Leave unknowns unset; the report marks them
   as null. Compare only like-for-like conditions and suite digests.

Task IDs are opaque so motif names do not cue participants. The pack digest
covers its ordered tasks, mode, seed, and case limit. The
grader reconstructs the exact pack before use; changing even a prompt causes
rejection. Fixed-seed ordering prevents silent cherry-picking but does not
randomly synthesize positions. Keep the denominator: unattempted, timed out,
adapter error, invalid format, illegal move and legal non-mating move count
separately. The core grades legal moves and checks checkmate with chess.js; no
engine is called by benchmark code. Mate cases credit any legal immediate
mate rather than a single reference move.

## Local adapter interface

`makeBenchmark({mode, seed, limit})` produces the input pack.
`gradeBenchmark({pack, responses, conditions})` validates and produces the
record. Authorized local adapters can call
`runBenchmark({mode, seed, limit, conditions, chooseMove, timeoutMs})`.
The callback gets only one cloned case and an AbortSignal. Built-in tests use
an answer-map positive control and failure fixtures, not live model inference.
There is no automatic external API call, credential handling, or remote hosting.

A callback should cooperate with cancellation or supervise its subprocess.
A timeout signals cancellation and stops dispatching later tasks; it cannot
terminate an in-process adapter that ignores the signal or interrupt synchronous
blocking. Run unknown adapters in a separately configured process. Record
externally supplied usage as reported data, not provider attestation.

## What the result means

This is a public, small, possibly familiar sample, containing mirrored
positions. Its totals are descriptive, not independent statistical trials,
proof of undisclosed tool restrictions, skill ratings, or Elo estimates.
Use independent held-out tasks and full games under controlled conditions
before making broader comparisons. Do not label engine-assisted or full
OpenChess runs as unassisted; this runner does not yet standardize those
tracks or model-provider adapters. For callback-based complete games, use the
separate local tournament described below.

## Bounded local games

The separate `runTournament` API in `src/tournament.mjs` supports 2–6
authorized local callbacks and 1–4 standard-chess FEN starts. It creates both
color assignments per pair per start, in order derived from a seed. Its
manifest and digest include the starts, IDs, declared assistance modes,
participant metadata, pairings, and run limits. Seeds control game scheduling,
not a callback's model randomness. Start FENs are screened but not historical
proof of reachability; repetition history begins with that start.

A callback gets its initial/current FEN, side and public UCI history.
`unassisted` receives no candidates or engine judgment. `legality-assisted`
receives the sorted legal moves. `engine-assisted` also receives legal moves,
but the caller supplies its engine use and declares it in conditions; the
controller itself never evaluates a move with Stockfish. In-process callbacks
are trusted code, not a sandbox. If you compare models, isolate provider
sessions and configure or attest tool settings separately. Mixed-mode games
can show how two declared configurations interact, not standalone model skill.

Each turn accepts one UCI move. Illegal or malformed output loses by protocol
forfeit rather than receiving a retry, coach hint, or fallback move. Callback
errors and move timeouts are named separately. A timeout stops the remaining
scheduled games because a callback may ignore cancellation. A whole-run
deadline or ply cap leaves an unfinished game at `*`; it is not an official
draw and earns no points. Board scoring detects checkmate, stalemate, the
library's provably insufficient material cases, fivefold repetition and the
75-move rule (with checkmate priority). This is not a comprehensive adjudicator
for all possible dead positions; optional threefold and 50-move claims, human
clocks, and tournament tie-breaks are out of scope. Keep board finishes
separate from protocol forfeits when interpreting standings.

Each started game emits a replayable PGN, UCI moves and elapsed timings. The
test control completes opposite-color Fool's Mate games and checks repetition,
75-move precedence, timeout, and illegal response accounting; these are not
live AI matches, rating estimates or provider performance claims. A one-off
cross-check with external, unbundled python-chess 1.11.2 independently verified
all nine legal-move sets and replayed both terminal checkmate PGNs.

### Design references

- [ChessBench move generator at pinned source](https://github.com/sskarz/ChessBench/blob/71586a01dbcacdd7bfbc80214f8026003d6c338c/backend/src/players/llm_player.py#L295-L368)
  includes legal moves and retries, with random fallback after failed outputs.
  That is useful for continuous spectating, but OpenChess deliberately keeps
  measurement tracks separate and never hides an illegal submission.
- [LLMChessArena validation at pinned source](https://github.com/DeadPackets/LLMChessArena/blob/9c911c3ba4c3e721a1556d82396fc571ad07b61b/backend/app/services/chess_agent.py#L199-L228)
  sends the legal move list as feedback after invalid input. Reusing the
  explicit game state idea does not imply using that assisted retry path.
- [Ruoss et al., Amortized Planning with Large-Scale Transformers](https://arxiv.org/abs/2402.04494)
  published a separate, much larger ChessBench with annotated legal moves and
  values; it is not the source of our fixture cases or a hosted-LLM comparison.
- [Glicko-2](https://www.glicko.net/glicko/glicko2.pdf) explicitly represents
  rating uncertainty. OpenChess does not infer player-pool Elo from
  centipawn loss or a handful of public fixtures.

For a broader public diagnostic, use the [36-case sealed supplement](benchmark-supplement.md).
To run paired-play controls with real Stockfish or the deterministic legal
control, see the [offline tournament CLI](tournament.md). These controls do
not measure live assistant strength. Report full games and board finishes
separately from forfeits and ply-limited runs.
