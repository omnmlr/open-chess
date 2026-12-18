# Premium game review: evidence before presentation

The premium reviewer is a standalone, conversation-first completed-game
workflow. The assistant decides how to explain the evidence; review itself
does not require a dashboard, UI resource, external AI API or chess account.
Use only completed games and permitted offline study. The `permitted:true`
gate is an explicit caller assertion, not independent authentication of game
status.

## Review a game

For a new review, pass exactly one legal completed standard PGN (up to
64 KiB internally, subject to the host's request-size limit), optional
`pageSize` 1–8 (default 4), and permission. A review compares every requested
played move against the actual returned Stockfish choice from the same full
historical root. It reuses one bounded process per page with
`ucinewgame/isready` between independent searches. Both sides are included.
A stop reason or partial page is explicit; it must never be presented as a
full game.

Use the **opaque private continuation** returned by the previous page to
continue. The same PGN need not be resubmitted. The continuation carries a
compact canonical legal game, recorded clocks, and cumulative internally
verified review observations encrypted/authenticated with AES-256-GCM.
It removes original identity headers, prose comments, and untrusted
evaluation claims. It is not proof of identity or an account. Keep it private:
anyone with the token can retrieve the encoded sanitized game and analysis
through the same service. It expires seven days after its issuing page.
A process restart preserves resumability only if the operator retains the same
configured stable secret and compatible review metric version. No raw game
or review history is stored server-side by this module. A different game,
cursor, engine identity or search profile is rejected rather than mixing
coverage. A middle-page inspection cannot become complete by reaching the end.

Example library integration:

```js
import {createPremiumGameReviewer} from '../src/premium-game-review.mjs';
const reviewer = createPremiumGameReviewer({secret: configuredSecret});
const first = await reviewer.reviewPage({pgn, permitted:true, pageSize:8},
  {enginePath, nodes:8000, timeoutMs:10000, signal});
const next = await reviewer.reviewPage({continuation:first.continuation, permitted:true},
  {enginePath, nodes:8000, timeoutMs:10000, signal});
```

Only the process operator selects the engine binary, node limit, wall limit,
key or injected test functions. User input is not a command, filesystem path,
engine selector or arbitrary external URL. The host should not display the
continuation token in its ordinary explanation.

## Practice a reviewed mistake

If a player explicitly asks to rehearse a reviewed exact missed mate in one
or a preventable immediate mate, the service can start the existing learning
workflow without accepting an answer key from the assistant. Use the same
reviewer key and the player's latest private review continuation:

```js
const reviewReceipt = reviewer.createPracticeReceipt({
  continuation: next.continuation, ply: selectedPly, permitted: true,
});
const exercise = learning.startReviewPractice({reviewReceipt, minutes: 5});
const attempt = learning.act({session: exercise.session, action: 'move', move: userMove});
```

The capability is in-process only: a JSON copy cannot start a practice
session. The reviewer and teaching service re-enumerate all legal answers,
reject positions where historical and standalone proofs differ, and keep
solutions sealed in the existing learning continuation until normal hints or
feedback reveal them. Any legal immediate mating solution or any legal move
avoiding all immediate opponent mates is accepted for its respective goal.
The defensive exercise does not establish that the position is otherwise
winning or drawing. Existing bounded session retention and optional timing
apply. This is familiar practice from previously reviewed material, never a
fresh independent skill assessment. General engine alternatives remain
ungraded comparison evidence where no exact answer contract is established.

## What the evidence means

- **Move quality:** OpenChess's independently defined metrics use same-root
  Stockfish WDL expected points and deterministic tactical facts,
  not official Chess.com or Lichess classification, accuracy, or human odds.
  Both sides have scored-choice coverage, unclassified counts, forced moves,
  RMS expected-score preservation and linear expected-score preservation.
  A returned choice measured against itself has zero relative deviation; its
  absolute WDL can remain uncertain. A bounded or reversed distinct
  comparison is not silently converted into a score.
- **Exact frames:** An optional engine receipt retains exact rank-one
  frames for the actual returned move. If a final comparison is unresolved
  or bounded, derivative scoring may use the deepest common exact achieved
  depth (at least five unless mate). The returned final engine bounds/PV
  remain separate. In an exactly enumerated immediate mating case, a solved
  mate's actual exact WDL may be paired with the other actual returned move's
  deepest retained exact finite-depth estimate, explicitly recording the
  two different achieved depths. No favorable earlier iteration is selected
  merely to avoid an inverted comparison.
- **Great / brilliant:** An ordinary Stockfish best choice is not special.
  A stronger label needs an exact unique immediate-defense proof with
  sufficient engine evidence, or all legal candidates verified through
  serial reset searches at the same requested node budget, followed by
  a higher-budget check of the best and prior strongest alternative whenever
  possible. A candidate set must exactly equal the legal UCI moves, not
  merely share a count. Up to one promising option per page is considered,
  with at most 48 legal candidates and 300,000 requested nodes for the
  candidate enumeration. A separate higher-budget check has at most two
  candidate roots and a bounded wall budget. A brilliant designation
  additionally requires an observed voluntary material offer accepted in a
  verified legal continuation, with at least two nominal material points
  lost across that shown continuation. An exact unique immediate-defense
  proof is separate. Missing/unstable/deferred verification preserves ordinary
  classification; a material offer alone is merely a candidate. These
  operational labels are not the product of a proprietary classifier or
  psychological measures of player difficulty. They are intentionally
  conservative and can miss other impressive moves.
- **Tactics:** exact missed mate-in-one and preventable immediate mate
  from legal enumeration; fork, absolute king pin, skewer, discovered check,
  double check, and nominal material changes are confirmed legal-line
  geometric facts. An observed fork is not proof of forced profit, and an
  alternative motif is not automatically a missed tactic.
- **Phases and opening:** packaged opening index recognizes the latest named
  standard-start position within an initial 32-ply prefix. Opening/middle/endgame
  statistics use a simple phase heuristic and actual reviewed coverage.
  They do not prove that a particular opening caused a result.
- **Clocks:** only recorded post-move PGN clocks under supported single-stage
  controls. Adjacent same-player observations estimate time expenditure;
  first move and gaps remain unknown. In-trouble vs other score-loss
  observations show sample counts, not a diagnosis of internal thought.
- **Evaluation graph:** white-perspective estimates of the actual played root
  move; missing exact scores remain null. Large graphs are evenly decimated for
  transport and retain reviewed/shown counts; each page exposes raw evidence.
- **Game rating:** unavailable until a defensible, independently evaluated
  rating model exists for the relevant pool and coverage. Accuracy is not Elo.

## Follow-up and output

`exportGame({pgn?, continuation?, permitted:true, atPly?})` produces a legally
round-tripped standardized PGN and exact FEN. Only previously authenticated
reviewed plies receive generated annotation comments; there is no synthetic
annotation on unreviewed positions. Original name and other identifying
headers and arbitrary comments are discarded. Recorded clocks and legally
validated replay are preserved. The result includes a standalone Lichess
analysis URL at the requested position, not the prior repetition ledger.
Opening that link discloses the supplied position to Lichess. The official
[Lichess PGN import](https://lichess.org/paste) explicitly creates a public
record; for personal private data use an authorized
[private Lichess study](https://lichess.org/study) instead. The library
does **not** upload or open any external chess site.

The main review result contains `moveEvidence` for the latest page, cumulative
`quality` and `reviewCoverage`, `criticalMoments`, `opening`, `phases`,
`clocks`, `motifs`, `evaluationGraph`, and a private `continuation`.
The assistant should summarize those findings naturally and offer replay,
a specific alternative, a graph/card or practice only where useful or
requested. Do not automatically render a dashboard.

## Verification

Run `OPENCHESS_TEST_STOCKFISH=/absolute/path/to/verified/stockfish node --test
test/premium-game-review.test.mjs test/review-exact-frames.test.mjs
test/review-tactical-geometry.test.mjs test/review-metrics.test.mjs`.
The current pinned official Stockfish 19 implementation was exercised with:

- A four-ply Fool's Mate PGN, two separate two-ply pages with a new service
  object between calls: all four decisions scored, White `f3` inaccuracy and
  `g4` blunder with 0.401 expected-point drop, exact legal checkmate reply
  `Qh4#`, complete black/white counts, observed clocks, anonymized PGN
  round-trip. No unsupported game-rating number.
- Composed three-piece `8/5P2/7k/8/8/6K1/8/8 b - - 0 1`: the local Syzygy
  reference has one draw-preserving move among five. Native Stockfish
  review returned `Kg7` as great: all four alternatives measured at 12k
  nodes, 0.4925 gap, repeated 0.497 gap at 24k nodes.
- The pinned CC0 Lichess puzzle [00Cwz](https://lichess.org/training/00Cwz)
  (source provenance `data/learning/lichess-mates-v1.json`), a reconstructed
  completed legal continuation `Rb1+ Rxb1 Nc2#`, not an assertion about a
  source player's game. Native Stockfish classified `Rb1+` as brilliant
  after checking all 37 legal roots at 6k nodes in one reset process,
  measured 0.365 expected-point gap, observed 500cp material offer through
  checkmate, and repeated the 0.365 gap at 12k on the prior top two. Original
  confirmation consumed 222,000 requested nodes (~903ms on the test cloud
  Linux host); higher-budget check consumed 24,000 requested nodes (~302ms).
  These are small proof cases, not universal classification or client SLA.
- Tampered, expired, wrong-secret, changed-PGN, cursor mismatch, changed-node
  profile, unfinished-game and disallowed inputs rejected. Middle-page
  coverage remains incomplete. Legacy advanced engine routes and score
  bounds remain unchanged by default.

For a full historical-game native convenience benchmark:
`OPENCHESS_TEST_STOCKFISH=/absolute/path/to/verified/stockfish node
scripts/benchmark-premium-review.mjs`. This does not establish population
quality, rating calibration, or a named consumer AI integration.

Measured locally with Stockfish 19 on the four historical factual scores
already pinned in the teaching catalog (182 half-moves each budget). All eight
full reviews completed and all exported games replayed identically; service
objects were recreated for every page with the same fixture key.

| Requested nodes/search | Scored non-forced choices | Exact absolute WDL | Forced | Worst page wall time | Largest result | Largest continuation |
|---:|---:|---:|---:|---:|---:|---:|
| 6,000 | 165 / 180 | 163 | 2 | 3.676 s | 45,165 B | 1,695 chars |
| 12,000 | 162 / 180 | 161 | 2 | 2.345 s | 39,211 B | 1,674 chars |

At 6,000 nodes the four games together required 28.258 seconds of host wall
time; at 12,000, 24.858 seconds. These elapsed times include optional special
verification and changing host load/work, so they do not show that doubling
nodes is faster. Similarly, higher requested nodes did not monotonically
improve scoreable coverage. All eight complete copies preserved full legal
replay; unscored choices were not imputed. See the actual per-game
[execution receipts](../research/game-review/premium-review-benchmark.json)
for source provenance, coverage, category counts and engine budgets. This
historical convenience set does not establish live concurrent-user capacity,
classification ground truth or any human-strength calibration.


## Background review through the consumer MCP

The transformed candidate exposes `start_chess_game_review` and
`get_chess_game_review_status` for a whole completed game. It processes
successive verified pages automatically in a local, bounded memory queue
using the same operator-owned engine admission, with a token reserved for
foreground interactive work when possible. Status reports actual half-moves
reviewed and total, quality and critical moments seen so far, and whether
the engine is waiting, paused, failed or complete. It does not create a
hosted player profile. Use `control_chess_game_review` to pause, resume or
cancel; cancel removes temporary input/result. Jobs are capped at three,
an active run at sixty minutes, paused/terminal inactivity at twenty minutes
and retained per-ply detailed evidence at 1.5 MB per job. Completed/failed result slots may be reclaimed earlier when needed; a saved continuation can reconstitute the review. Cancelling frees its slot immediately. An expired detail
can be investigated again from the exact legal FEN/PGN. A process restart
loses in-memory jobs; the latest private page continuation survives only
with a stable server key. Check actual coverage before claiming full review.

The direct `review_chess_game_page` remains available for user-directed
bounded pages. Public game retrieval uses a separate fixed-provider
asynchronous helper, `find_completed_chess_game`, and exact private
lookup token. `export_reviewed_chess_game` reconstructs verified PGN/selected
position without a new engine search or publication. Only an explicit
practice request calls `practice_reviewed_chess_mistake`, and optional
visuals are requested through `show_chess_visual` using encrypted evidence.
No ordinary analysis attaches a custom UI. The game rating is unavailable
unless qualified, not extrapolated from accuracy.
