# Consumer learning journey

OpenChess supplies verified chess exercises, staged guidance, and compact
observations for a host assistant to explain in its own words. No engine or
paid inference service is needed to grade these bounded positions. The
consumer-facing workflow is not a chess-rating product.

## A natural conversation

1. “I've never played. Teach me chess.” Start **beginner** mode. Work from
   board orientation and piece recognition through all six kinds of piece,
   captures, check, checkmate, stalemate, special moves, common draws,
   material, opening principles, tactics and a basic pawn ending.
2. The learner plays or selects their own answer. The same board is retained
   for incorrect or illegal moves. Request another hint only if needed:
   first a general principle, then a more specific cue, then a suggested
   answer with square highlights/arrows for moves. The learner must still
   submit and verify the move.
3. Four connected guided moves finish a legal seven-ply mini-game. Black's
   replies are **scripted deliberately imperfect teaching moves**, not
   Stockfish or a realistic opponent. The queen-and-bishop mating pattern
   illustrates vulnerability rather than a universal opening strategy.
   Next, the existing Stockfish training board can provide independent play.
4. “I already know the basics.” Start **diagnostic** mode. Separate positions
   test individual beginner lessons rather than asking the learner to
   self-report proficiency. No hints or results are shown while active.
   Each checkpoint accepts one response. The completed diagnostic recommends
   skipping only those particular demonstrated lessons; untested concepts
   and the guided example remain.
5. “I have 15 minutes; what should I practice?” The plan recommends bounded,
   selectable exercises, guided remediation after relevant missed items, and
   due recall checks. A targeted opening, tactical, defensive, material,
   endgame, positional, strategy, threat-recognition or time-pressure focus is also available. New plans prioritize distinct practice covering recent independent assessment misses at a comparable or easier level, after due reviews and personal or guided remediation. Estimated exercise
   durations are coaching targets, not measured completion times. A requested
   seven-day preview distributes distinct activities under the daily budget
   and observed review dates, then asks the player to re-plan after each
   actual session.
6. “Test whether I've learned endgames.” Start a **focused diagnostic**.
   Additional assessment positions reuse the existing held-out curriculum
   catalog (including exhaustive mating proofs and pinned Syzygy win/draw
   outcomes). This records new-family observations separately from practice.
   A comprehensive diagnostic contains 57 service-graded, distinct-family questions spanning rules, tactics, multi-move candidate selection, opening knowledge, concrete positional features, threat recognition, nominal exchanges and exact three-piece endgames. Focused diagnostics remain available if a short assessment is preferred. The questions measure narrow observable criteria (e.g. a passed pawn or a legal threat defense), not a calibrated underlying ability. A correct new-family attempt following related training is encouraging,
   but does not establish causal learning transfer.
7. “I lose too many blitz games on the clock.” Once the completed-game
   analytics supports that inference, the assistant can choose the
   time-pressure focus with a 60-second default practice target or a
   10–300-second target. The service reports wall time between presentation
   and response, including assistant/network latency, **not** a measurement
   of player thinking speed. The host can show a local countdown but should
   not infer a speed rating from these observations.

## Assessment coverage and verification

Fourteen original assessment families expand specifically the previously thin
bands. The same 23 exact topic/authored-difficulty bands remain; 11 now
contain at least three distinct families (previously six). The complete
beginner diagnostic and guided 28-step learning sequence are unchanged.

| Exact authored band | Prior families | Current families | Example new criterion |
| --- | ---: | ---: | --- |
| Threat / 2 | 1 | 3 | Predict an immediate back-rank mate or knight fork after a specified hypothetical move |
| Defense / 2 | 1 | 3 | Prevent every immediate mate; move an attacked queen beyond legal immediate captures |
| Material / 2 | 1 | 4 | Compare capture/recapture, pinned defenders and a specified exchange's nominal gain |
| Tactics / 2 | 1 | 4 | Create a skewer, discovered double check or absolute pin |
| Opening / 1 | 1 | 3 | Develop a bishop that attacks a specified target; legal queenside castling |
| Calculation / 3 | 3 | 4 | Evaluate every immediate recapture and a legal third-ply recapture of that square |
| Endgame / 2 | 3 | 4 | Preserve the exact zero-clock draw in a queen endgame |

These narrow, task-specific goals are intentionally not arbitrary engine-best
move ratings. Different objectives can make another move acceptable; the
fourteen authored boards and family keys are distinct from all prior lesson,
practice or diagnostic positions. Difficulty is an authored curriculum label,
not an empirically equated item parameter. The public repository contains
the evaluator keys, so this is learning evidence, not a secure exam or proof
of unassisted external performance. Consumer responses and practice library
omit private evaluator keys, and diagnostic choice notation omits check/mate
suffixes that could reveal answers. A comprehensive diagnostic was actually
run to completion with 57 distinct service-graded family observations.

[Native verification evidence](../research/game-review/evidence/assessment-expansion-native.json)
records independent root and descendant legal enumeration through Stockfish
19 (`go perft 1`, 397 checked position-prefix enumerations, including native
replay of both opening prefixes), separately computed board
geometry and nominal material, and the exact local KQK Syzygy draw.
A 12,000-node root search is included only as additional context: six of the
11 move-objective questions had a different finite-search best move, which
is expected when the question asks for a specific skill rather than best
play. At the two hypothetical reply roots, the native engine also returned
the verified mating/fork reply. The KQK answer captures the queen, leaving
bare kings and exact draw; both other legal roots lose under the local
zero-clock tablebase. Reproduce with:

```sh
OPENCHESS_TEST_STOCKFISH=/absolute/stockfish node scripts/verify-assessment-expansion.mjs
node --test test/assessment-expansion.test.mjs test/assessment-expansion-mcp.test.mjs
```

The compact continuation decoder retains both the preceding 127-row bank's
ordered revision and the older 99-row bank's ordered revision. Those maps
preserve the old personal-item index offsets before expanding to 141 total
rows. Real prior-candidate fixtures cover guided progress, an active graded
but withheld diagnostic, completed diagnostic records, personal practice
and a locally saved account-owned SQLite continuation. Resume retains the
same prior queue and evidence; a new assessment can expose new family
availability without re-crediting earlier families. These are local service
and account-store checks, not production OAuth qualification.

## Shared backend contract

The anonymous service is `createConsumerLearning({secret?, now?, sessionTtlDays?})` in
`src/consumer-learning.mjs`. It exposes:

- `start({mode?, focus?, minutes?, exerciseId?, session?, timedSeconds?})`.
  Mode is beginner, diagnostic or practice. A balanced/beginner diagnostic
  transitions into the remaining beginner lessons; other diagnostic foci
  finish a targeted independent assessment. Practice can select a concrete
  exercise ID from the library or plan. Providing a prior continuation
  carries its history into a new session and closes its active exercise
  as abandoned; use resume to continue without changing progress.
- `act({session, action, move?, answer?})`. Actions are move, answer, hint,
  next, skip and resume. The user need not enter coordinate notation; a
  host can translate plain speech or submit from the board. Choice-only
  steps can lack a board. Feedback includes whether a submitted move is
  legal and meets the selected teaching objective. Diagnostics withhold
  this until their conclusion.
- `plan({session?, minutes?, focus?, days?})`. Returns a prioritized, bounded
  time-budget plan and dates of upcoming same-item reviews. Set `days:7`
  for a provisional weekly plan (`minutes` is the daily budget). The planner
  reuses the existing curriculum scheduling work. Refresh the plan after
  actual results rather than treating the recommendations as achievements.
- `library({focus?, difficulty?, query?, limit?, offset?})`. Lists verified
  practice metadata and evidence sources. Never returns answer keys or
  assessment card IDs.
- `getEvidence({session})`. Verifies the continuation before returning
  recorded observations; withholds results during active diagnostics.

A `learning-step` includes its opaque continuation, title, goal, current
position(s), permitted interaction, estimated remaining minutes, progress,
feedback or hint, and evidence. Every successful action returns the old
exercise ID and action in an action receipt. Guided replies are legal and
separate positions with UCI and SAN. Interactive clients can animate the
reply; text-capable clients can explain it without exposing internal FEN
notation. A completion screen contains no active board.

## Learning evidence

Separate counts are exposed for:

- first unhinted attempts on fresh items in this record;
- the subset that were diagnostic versus ordinary practice;
- distinct assessment attempts following previously recorded related
  practice;
- guided lesson completions, hinted corrections, familiar-item practice;
- due, unaided recalls and skipped steps.

A wrong first unhinted response remains a recorded miss even if a later
hint produces success. No assisted, repeated or guided success becomes a
fresh independent assessment. After a diagnostic completes, `assessmentRecords` includes only sanitized first-independent observations: item and task-family IDs, topic, difficulty, timestamp, correctness and whether related practice preceded the attempt. No answer, FEN, or account identity is included. Proven two-move mate candidate selection is labeled `calculation`; it is not a complete mental-line calculation test. The record contains at most 80 recent
observations plus a bounded seen-item ledger; truncation is disclosed and
old seen items do not become novel. Recalls are tracked by exact library
item, not inferred ability. A first practice schedules review after one
day; only a newly assigned due unaided recall can advance through default
intervals of 1, 3, 7, 14 and 30 days. Early and same-day retries cannot
advance or postpone the schedule. A failed/cued due recall resets it.
These are explicit defaults, not fitted or optimized memory curves.

The curriculum is public, so outside exposure, external assistance and
learner identity cannot be established from these observations. A score
on a small exercise bank is not a validated skill rating or evidence of
mastery. The service cannot observe an individual's thoughts; a host may
contextualize evidence but should not invent confidence or attribution.

## Continuation and privacy

Anonymous state is authenticated and encrypted with AES-256-GCM, bound to
the curriculum revision, with a 31-day rolling lifetime and an encoded
16 KiB upper bound. The compact state contains only exercise IDs,
observations, due dates and progression, not names, credentials, game
archives or chat text. With a configured operator secret of at least
32 bytes it survives process restart while the same revision is deployed.
The default process-local key deliberately does not. An operator can use
a distinct server-only service secret and `sessionTtlDays:730` (allowed
range 31–3650, stable secret required for longer than 31) for a private,
authenticated account-owned continuation that never crosses the consumer
tool boundary. Anonymous expiry remains 31 days. Save the latest
continuation privately to resume it; sharing/copying a token permits
branching that anonymous record. It is not an identity credential and
cannot be merged into a different user's authenticated player history as
proof of identity. Do not log or expose these continuations. A future
incompatible curriculum revision needs a migration if old progress must be retained.
This expansion preserves the previous compact item-index ordering; actual
synthetic guided, completed diagnostic and personal-practice tokens generated
by the prior `b6db554` implementation are regression fixtures.

## Educational and chess references

- [FIDE Laws of Chess](https://handbook.fide.com/chapter/E012023), sections
  2–5 and 9. The beginner content is original, rules checked with chess.js;
  claimable draws (threefold and fifty moves) are distinguished from
  automatic outcomes (fivefold and seventy-five moves, with mate
  precedence).
- Charness et al., 2005, [The role of deliberate practice in chess expertise](https://doi.org/10.1002/acp.1106), reports associations between serious chess study and expertise. This motivates targeted study but does not establish causal efficacy for OpenChess.
- Roediger & Karpicke, 2006, [Test-enhanced
  learning](https://pubmed.ncbi.nlm.nih.gov/16507066/), reports improved
  delayed retention after retrieval practice in prose-learning experiments.
- Cepeda et al., 2008, [Spacing effects in
  learning](https://pubmed.ncbi.nlm.nih.gov/19076480/), supports revisiting
  information over time; the study does not validate our chosen discrete
  intervals for chess.
- [Existing curriculum bank](curriculum-bank.md), [engine
  evidence](engine.md), and [Lichess open database](https://database.lichess.org/#puzzles)
  document proof and licensing for original and imported exercises. The
  education principles inform the design; chess-specific efficacy still
  needs a held-out real-player study.

## Bounded public puzzle sample

The practice library contains 55 exercises: 12 from the prior verified
curriculum, six previously authored opening/material/tactical drills, 24
Lichess positions and 13 new original positional, opening, material and
threat-recognition exercises. The additional original assessment bank
contains 15 distinct-family questions; these are not publicly selectable
practice IDs. They use direct rule-based criteria, verified opening names,
exhaustive immediate mates and local tablebase outcomes where appropriate. The Lichess group is a deterministic first-suitable
convenience sample from the official CC0 puzzle database, updated
December 2, 2026. We fetched only HTTP byte range 0–262143 (206 Partial
Content) of the 311,006,374-byte compressed archive, not the full
dataset. The archive's reported Last-Modified header was December 1,
2026, 20:55:29 GMT, ETag `"6b0f3441-128994a6"`; prefix SHA-256
`344e6e1f7a0a9193cb156f4084240bafd96a733d7164bf3899e250340587230e`.
The partial stream emitted 4,143 complete, parseable puzzle rows; a
truncated trailing row is explicitly ignored.

The sampled rows, original public puzzle IDs, source movements, selected
difficulty, provenance, displayed position and exhaustive accepted moves
are in [data/learning/lichess-mates-v1.json](../data/learning/lichess-mates-v1.json).
The importer applies the source's first move before showing a position.
It selects 16 mate-in-one and eight mate-in-two exercises across mover
color, phase and source rating thresholds; popularity must meet a fixed
minimum and source games must be distinct. The original source line is
legal and ends in mate; exhaustive mate verification accepts every
proven alternative at the same shortest objective. The pinned sample
was independently checked using python-chess 1.11.2: **24/24** matching
complete root solution sets, all source lines legal and terminal mate.
The runtime rechecks these proofs locally; no remote request is
necessary to practice. The eight imported mate-in-two drills now require
actually playing through a defensible legal opponent reply and delivering
checkmate, rather than stopping after the first candidate. Checkpoint and
retry preserve the second position; the completion and spacing observation
are recorded only after the final verified mating move. Source puzzle ratings describe puzzle difficulty,
not an OpenChess player rating. These exercises are practice material and
are not imported into the independent diagnostic bank or sealed model
benchmark. This prefix-based sample has no population-representativeness
claim.

To reproduce the import, use a bounded download and the optional verifier.
A new upstream snapshot may produce a different SHA or selection; compare
the pinned source digest rather than treating it as the same dataset.

```sh
curl --range 0-262143 --max-filesize 262144 --max-time 25 \
  https://database.lichess.org/lichess_db_puzzle.csv.zst -o /tmp/prefix.zst
# Expect an incomplete-stream warning after decoding the bounded range.
zstd -dc /tmp/prefix.zst > /tmp/prefix.csv
node scripts/import-learning-mates.mjs /tmp/prefix.csv /tmp/prefix.zst /tmp/mates.json
# Optional independent development dependency: chess==1.11.2
python scripts/verify-learning-mates.py /tmp/mates.json
```

## Reproduce

```sh
node --test test/consumer-learning.test.mjs
node examples/consumer-learning-demo.mjs
```

The example uses scripted learner responses and a deterministic clock; it
proves the software workflow and legal game replay, not that a real
beginner learned chess or a particular consumer AI client can render it.

## Practice from a reviewed completed game

Career analysis can pass its **actual current-process engine receipt** and
legal completed-game replay to the internal `startPersonal({games, player,
engineEvidence, session?, minutes?, limit?, timedSeconds?})` service
method. This is not a public schema accepting a host-generated position
or answer key. The career receipt is bound to the selected player's
canonical replay; a serialized or fabricated receipt is rejected.

For each measured *missed mate in one*, OpenChess independently enumerates
all legal immediate checkmates. It can also create a genuinely graded
defensive exercise when a measured completed-game move allowed immediate
checkmate and at least one legal alternative would have prevented every
immediate legal mate. Those defenses preserve safety on the next move
only, not a proven winning or drawing position; full historic repetition
context is not encoded in a single diagram. It then seals only the minimal exercise
descriptor (position, half-move number, exact legal accepted moves and
an opaque position-derived ID). The learner sees the same ordinary
interactive learning step with no reference solution or played game
move, may request graduated hints, and submits a move for actual
verification. These are **familiar practice**, since they are drawn from
the selected player's previously completed games. No successes count
toward first-independent or diagnostic evidence. The same due-recall
planner can schedule them later.

Bounded Stockfish candidate comparisons remain useful review references
but are not single-answer personal drills: an approximate engine score
does not prove that only one human move is acceptable. When the measured
sample contains no supported exact missed mate, immediate defense, checking
knight fork or checking king skewer, the tool reports that absence
rather than inventing an exercise. A sample of measured positions is
not exhaustive game history, and a PGN result alone is not identity
verification or proof of externally completed real-world play.

Both individual game-review and career practice support narrowly proven
missed checking knight forks and king skewers. In career practice, a measured loss, a different
engine-returned checking knight candidate and fork geometry serve only as
a prefilter; complete standalone and historical solution sets must match.
Mate and immediate defense retain priority, and at most 12 extra candidate
roots are proved across a bounded career sample without more engine searches. It enumerates every legal root checking
knight move, all check replies, legal capture of the original rook/queen target,
and immediate recaptures. Material gain must survive the checked sequence and
the historical/standalone solution sets must match; it does not grade arbitrary
engine alternatives. See [the specific proof and native controls](premium-game-review.md#practice-a-reviewed-mistake).
A king skewer follows the same all-reply material criterion with a checking
bishop, rook or queen and any non-pawn piece behind the enemy king. The
complete historical and standalone answer sets must agree; a geometric
skewer alone is not evidence that the tactic works. Both tactical drill
types have their own durable IDs, so prior defense practice on the
same board retains its original topic, completion and recall schedule. Both
share the existing board-exposure key and remain familiar, never fresh
diagnostic evidence.

The token retains at most six personal exercises, without player names,
game IDs, PGN archives or conversation content. Older personal entries
can be evicted; this is disclosed as truncated history. A bounded
additional position-key ledger prevents an evicted board from later
counting as fresh. Beyond its capacity the record conservatively
withdraws novelty for move assessments. Public library results never
include a user's personal exercises. Keep the sealed continuation
private; the currently displayed board is intentionally shared with
the host when the user invokes this workflow.

Per-topic `assessmentObservation` summarizes the **diagnostic subset**
only: raw attempts and correct answers, observed success percentage
when sampled, Wilson 95% interval in percentage points, and
insufficient/limited/observed sample status. This is a descriptive
interval under an independent Bernoulli model, not a confidence
interval for underlying chess intelligence. Small public exercise
samples, correlated motifs and outside assistance limit inference.
Ordinary practice and own-game rehearsal never improve these diagnostic
counts.

Reproduce the exact personal-practice acceptance tests with an installed
Stockfish binary:

```sh
STOCKFISH_PATH=/path/to/stockfish node --test test/personal-learning.test.mjs
```

A synthetic legal completed game with a missed Qh4 checkmate supplies
the real engine receipt. The test rehearses the original wrong move,
requests hints, verifies Qh4#, retains the correction as familiar
practice, schedules a delayed recall, rejects serialized/mismatched
receipts, and tests token bounds and private history eviction across
seven game positions. These are software acceptance tests using actual
Stockfish computation, not a claim that a real named player made those
moves.

## Endgame sparring against local tablebase

Ask the assistant to play an offline endgame with you (queen mate, rook
mate, pawn conversion or pawn defense). The `play_endgame_training_turn`
tool accepts one of these presets or a legal three-piece FEN, the complete
move history, color and an optional human move. The host can offer the
same responsive board interaction as other training modes. There is no
need to expose FEN or UCI to the learner. The human may undo by supplying
an earlier legal history in this noncompetitive training context.

The local Syzygy reference supplies the complete legal move map, grades
whether each played move preserved or worsened the reference outcome, and
selects an adversarial response favoring the strongest zero-halfmove-clock
WDL class. Its rounded DTZ tie-break is not a shortest-mate guarantee, and
nonzero-clock outcomes are not all fully determined by WDL. Chess.js
replays actual history for automatic game endings. This supports precise
three-piece feedback without a Stockfish subprocess, network lookup or
paid model. A 120-ply history cap stops an unfinished training round
without misrepresenting it as a draw. No live competitive assistance or
authenticated progress claim is made by the stateless tool.

Tests replayed legal queen/rook conversion and pawn promotion, preserved a
drawing defense, checked underpromotion, rejected invalid inputs and
covered automatic termination. Independent QA also completed all three
winning presets with native Stockfish 19 as the learner, and separately
replayed all eight two-move puzzles with exhaustive legal-search-generated
answers, including wrong final reply/recovery. These are functional chess
checks, not evidence of real human learning transfer.
