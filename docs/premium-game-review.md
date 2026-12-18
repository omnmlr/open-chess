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

If a player explicitly asks to rehearse a reviewed exact missed mate in one,
a preventable immediate mate, qualifying checking knight fork or checking king skewer, the service can start the existing learning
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
winning or drawing. For a scored missed checking knight fork, the review must
identify a different best-choice candidate with a fork motif and an expected-score
loss exceeding five points on OpenChess's finite engine metric. On request,
the learning bridge checks **all** legal root moves; an accepted checking knight
fork must leave its original opposing rook or queen legally capturable by the
knight on the next turn after *every* legal answer to the check. At least one
nominal material point (100 centipawn units) must remain gained after all immediate
legal recaptures. Automatic draws and immediate opposing checkmates are excluded
in that checked sequence. The same full accepted answer set must hold at the
historical and standalone positions, contain the engine candidate, and exclude
the recorded move. This is a precise bounded tactical exercise, not a proof of
the best move or eventual win. A review may offer to check whether a fork exercise
exists without claiming its answer is already proven.

For a checking king skewer, every legal checking bishop, rook or queen root
is enumerated. Every legal answer to the check must leave the original
non-pawn target behind the king capturable by that same slider, with at
least one nominal material point surviving every immediate legal recapture.
Automatic draws and opposing immediate mate are excluded; the actual
chronological history and standalone answer sets must agree, contain
the measured better candidate, and exclude the played move. Geometry alone
is not a proven exercise. The bounded proof does not establish a deeper
engine optimum, claimable draw adjudication or eventual game result.

An authored control with `1. h3 Qc6` from the position `8/4k3/3q4/8/8/4N3/6PP/7K w - - 0 1`
produced Stockfish 19's `Nf5+` candidate and a recorded `Nxd6` queen capture in its
selected line. Native `go perft 1` independently confirmed all seven legal check
replies, the capture after each, and the two immediate king recaptures. The minimum
gain across those branches is six nominal points. The visually identical fork
without a surviving pawn reaches an automatic insufficient-material draw and is
not graded as this material-gain exercise. Adding a black knight on g7 also
rejects the apparent fork: `...Nxf5` is a legal check answer. These are authored
controls, not general tactical-recall or consumer-model benchmarks.

An independent follow-up confirmed all five native tests and authored distinct
rejection controls: with a black rook on a2, `Nf5+ Kd7 Nxd6 Ra1#` is a legal
counter-mate, so the visually apparent fork is not graded. A 15-ply historical
cycle reached the same standalone fork board with four prior occurrences of
the post-fork position; the fork is rejected under history because its next
occurrence is an automatic fivefold draw. Stockfish 19 independently checked
17 legal root/prefix states. The 147-halfmove control still permits the finite
criterion, while 148 and 149 reject due to automatic 75-move termination.
This reinforces the bounded criterion without claiming deeper engine optimality
or excluding discretionary draw claims.

Existing bounded session retention and optional timing
apply. This is familiar practice from previously reviewed material, never a
fresh independent skill assessment. General engine alternatives remain
ungraded comparison evidence where no exact answer contract is established.

Reproduce the actual local MCP workflow, native perft and same-board learning
history tests with `OPENCHESS_TEST_STOCKFISH=/absolute/path/to/stockfish node
--test test/review-fork-practice.test.mjs`. This qualifies the protocol and engine
implementation, not a live named consumer assistant.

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
  alternative motif is not automatically a missed tactic. For explanatory
  comparisons, replay up to six plies of the actual selected lines, using the
  same retained exact scoring frame's lines when it supplied the metric.
  Detect tactics on either player's turn (including relative pin, value
  skewer and discovered attack geometry). Track the original attacker and
  targets across legal moves, captures, promotion, castling and en passant.
  If the same attacker captures an original target later in that exact line,
  report the SAN, target square, material change and immediate legal recapture
  options. A pinned pseudo-attack or an unrelated new occupant is not evidence
  of realized profit. The bounded event list prioritizes shown target captures.
- **Concrete comparisons:** `explanationEvidence` shows the selected played-root and
  alternative SAN/UCI prefixes, search depths, capture/check sequences and
  immediate recaptures, nominal material at an identical ply horizon, and
  exact scored gap when available. Only the first move of the played-root
  line was recorded in the completed game; subsequent moves in that line,
  and the entire alternative, are hypothetical selected engine continuations.
  It also shows first-move changes in king
  ring attack geometry (with newly attacking squares), nearby pawn shields,
  passed/isolated/doubled pawn squares, open/semi-open rook files and bishop
  pairs. A pawn changing squares is not necessarily a newly created weakness;
  moving a king changes its ring rather than establishing a safety score.
  `tacticalContrast`, when present, requires an observed scored gap, material
  difference at the matched horizon and an actual target capture in that
  horizon. This supports a grounded discussion, not a proof of forced gain,
  causal evaluation attribution or the player's internal thinking.
- **Advantage handling:** counts exact comparable non-forced choices with a
  best expected score of at least 0.75, and separates preserved (still ≥0.75),
  reduced and relinquished advantages (played <0.60, loss ≥0.15). Also
  identifies decisions giving the opponent an advantageous expected-score
  estimate (best ≥0.40, played ≤0.25, loss ≥0.15). Examples are bounded to five
  per category and side. These are observed decision opportunities, not
  separate games, guaranteed wins or a human advantage-conversion probability.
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
`clocks`, `motifs`, `advantageHandling`, `evaluationGraph`, and a private
`continuation`. The eight highest-ranked turning points retain the verified
played and alternative line prefixes inside the private continuation, so a
later page or a key-preserving restart can discuss earlier pivots without a
new engine search. A current page move referencing `explanationAt` has its
explanation under the same ply in `criticalMoments`; the background-review
queue resolves that reference when storing bounded per-move details. Older
compatible tokens did not contain those line prefixes, so an older pivot can
remain listed without its detailed explanation. No missing line is fabricated.
Optional explanation attachments have a 24 KiB budget and aim to leave
headroom within the existing 96 KiB consumer extension result limit.
`explanationCoverage` reports compact, line-only or omitted details for this
response. The private continuation, review counts, scores and underlying move
receipts are not truncated by this budget. Request the exact position for
more detailed analysis if necessary.
The assistant should summarize those findings naturally and offer replay,
a specific alternative, a graph/card or practice only where useful or
requested. Do not automatically render a dashboard.

## Verification

Run `OPENCHESS_TEST_STOCKFISH=/absolute/path/to/verified/stockfish node --test
test/premium-game-review.test.mjs test/review-exact-frames.test.mjs
test/review-tactical-geometry.test.mjs test/review-explanations.test.mjs
test/review-metrics.test.mjs test/premium-review-jobs.test.mjs
test/review-explanations-mcp.test.mjs`.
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

Baseline before the explanatory line expansion, measured locally with
Stockfish 19 on the four historical factual scores already pinned in the teaching catalog (182 half-moves each budget). All eight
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
the engine is waiting, paused, failed or complete. Where structured
operation-progress fields are advertised, present verified half-move counts
and a rounded ETA only when the current measured basis supports it;
otherwise report the checkpoint and actual polling hint. A chat host may
not be able to send a later update without a new turn. See the
[long-work assistant guidance](assistant-guide.md#guide-longer-work-in-conversation).
It does not create a
hosted player profile. Use `control_chess_game_review` to pause, resume or
cancel; cancel removes temporary input/result. Jobs are capped at three, an active run at sixty minutes, terminal result
inactivity at twenty minutes, and retained per-ply detailed evidence at
1.5 MB per job. An explicit or automatic pause reserves its slot for at most
twenty minutes **from the pause event** (`pausedExpiresAt`); repeated status
reads or another pause request cannot extend this window. Deliberately
resuming, then pausing again, creates a new pause window. Completed/failed
result slots may be reclaimed earlier when needed. Cancelling frees its
slot immediately. An expired detail can be investigated again from the
exact legal FEN/PGN. A process restart or job expiry loses in-memory input
and detailed state. Save the latest private authenticated continuation to
resume from the last committed page with a stable compatible server key
and unchanged search settings. If a job expired before its first verified
page, it has no continuation: provide the completed PGN again. Check actual
coverage before claiming full review.

Background pages default to four half-moves. If an engine attempt fails
before producing a verified page, the queue automatically reduces its
current page size while keeping the requested search settings, metric
version and previous authenticated checkpoint unchanged (for example,
8 → 4 → 2 → 1). Each committed page must be contiguous and advances the
checkpoint once; a verified partial page is useful progress and does not
get discarded merely because a later move in it timed out. At a one-move
page, at most three failed attempts are made for that checkpoint. The job
then reports `failed` and retains the checkpoint; explicitly resume when
ready to retry. An incompatible or invalid review receipt fails without
blind retries. Time spent waiting for shared engine admission and a user's
pause/cancel do not consume the attempt budget. Status reports
`requestedPageSize`, `currentPageSize`, `reason`, recovery counts, and the
checkpoint at the most recent reduction. Reduced page size remains in
use; it does not grow automatically. A deliberate foreground single-move
review can consider a broad special-move candidate check, but adaptive
background singletons do not trigger that extra search solely because of
the smaller page. Other bounded promising/constrained/sacrifice checks
are retained.

The direct `review_chess_game_page` remains available for user-directed
bounded pages. Public game retrieval uses a separate fixed-provider
asynchronous helper, `find_completed_chess_game`, and exact private
lookup token. `export_reviewed_chess_game` reconstructs verified PGN/selected
position without a new engine search or publication. Only an explicit
practice request calls `practice_reviewed_chess_mistake`, and optional
visuals are requested through `show_chess_visual` using encrypted evidence.
No ordinary analysis attaches a custom UI. The game rating is unavailable
unless qualified, not extrapolated from accuracy.


### Concrete explanation controls

Run `OPENCHESS_TEST_STOCKFISH=/absolute/path/to/verified/stockfish node
scripts/benchmark-review-explanations.mjs` for four authored, legally replayed
completed-game controls. These are not a representative accuracy or tactic
recall dataset. On the actual pinned Stockfish 19 binary at 12,000 requested
nodes, each result showed the named control motif in the selected engine line:

- Missing a knight fork with `Kb2`: candidate `Nf5+ Kf6 Nxd6`, original queen
  captured on d6, 0.495 expected-score loss. The line ends with insufficient
  material, demonstrating why nominal +900 cp is not a win claim.
- `a3` allowing the opposing `Nf4+` fork: `Kd2 Nxd3 Kxd3`; the queen is
  captured and the knight legally recaptured, net −600 nominal cp for White
  in the shown exchange, 0.500 expected-score loss. The verified candidate's
  matched prefix preserves more material.
- Missing a king skewer with `Rb1`: retained scoring-frame line `Re1+ Kd7
  Rxe8 Kxe8`, 0.509 expected-score loss. It explicitly includes the rook
  recapture, not a claim of a free queen.
- `Nf4` opening a discovered attack on the queen: the queen instead captures
  the rook with `Qxd1` along the selected played line, 0.4975 expected-score
  loss. The motif is geometry with no fabricated successful capture.

The exact [native control receipts](../research/game-review/explanation-native-controls.json)
include the two engine lines, observed motifs, matched horizons, search
frames, requested nodes and output size. Additional authored controls reject
illegal pinned-knight captures and prevent a later unrelated piece occupying
an old target square from falsely inheriting a tactic. The tests also cover
legal recapture chains, castling, en passant, promotion, relative pins and
value skewer geometry, old pivot recovery, and bounded background detail
retention/eviction. A real v1 continuation generated using the prior integrated
implementation also resumed to complete without inventing its missing line
prefixes.

A real local streamable HTTP MCP client discovered and invoked
`review_chess_game_page` against the native Stockfish engine, obtained the
missed-fork explanation, resumed the complete game and retrieved the earlier
line. The analytical tool had no automatic UI resource. This qualifies the
actual MCP service path in a local test environment, not a named consumer
account or public deployment.

### Historical transport check with expanded explanations

The same four historical factual games were fully reviewed again at both
budgets after adding the explanation budget and bounded pivot retention
(Stockfish 19, implementation `06e0ae3`, same script above). All eight reviews
completed; all eight annotated mainlines round-tripped legally, including
service-object recreation at every page.

| Nodes/search | Reviewed plies | Scored non-forced | Max response | Max continuation | Worst page |
|---:|---:|---:|---:|---:|---:|
| 6,000 | 182 | 165 / 180 | 52,639 B | 1,900 chars | 3.791 s |
| 12,000 | 182 | 162 / 180 | 57,931 B | 1,864 chars | 2.700 s |

These are measured core JSON sizes before small consumer visual/transport
wrappers. The whole four-game runs took 31.712 s and 28.363 s respectively,
including optional special-move verification on this shared test host. The
same counts as the earlier baseline confirm no numerical scoring changes
on this limited sample. Output remained below the 96 KiB extension limit in
these core runs. A distinct synthetic transport stress test bounded optional
explanations while preserving the exact 24,000-character continuation and
core review metrics. The local HTTP MCP control separately exercised actual
serialization. None of these convenience measurements establishes a
concurrent-user SLA. See the [expanded review receipts](../research/game-review/premium-review-explanations-benchmark.json).
