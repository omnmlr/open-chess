# OpenChess review mathematics and single-game rating research

**Status:** independently implemented bounded move-quality metric; empirical
rating research, not a release-qualified game-rating estimator.

## Principles and sources

- [Stockfish WDL reference and normalization](https://official-stockfish.github.io/docs/stockfish-wiki/Useful-data.html#win-draw-loss-statistics-of-ltc-games-on-fishtest)
  and [Stockfish FAQ](https://official-stockfish.github.io/docs/stockfish-wiki/Stockfish-FAQ.html):
  the WDL model comes from engine self-play at particular Fishtest time
  controls. It is not a calibrated chance of victory for a named human.
- [Lichess accuracy](https://lichess.org/page/accuracy) transparently maps
  centipawn evaluations to a sigmoid, applies a nonlinear loss-to-accuracy
  transformation, and combines volatility-weighted and harmonic averages.
  It warns that lopsided positions, short games and opponent errors can
  inflate accuracy. OpenChess does not reproduce that formula or claim
  its value is a Lichess score.
- [Chess.com published move classification](https://support.chess.com/en/articles/8572705-how-are-moves-classified-what-is-a-blunder-or-brilliant-etc)
  describes rating-dependent expected points with loss thresholds near 0.02,
  0.05, 0.10 and 0.20, plus special labels. The public thresholds are useful
  comparison points; the underlying rating-conditioned mapping is not
  publicly specified. We use only documented concepts, no proprietary
  implementation, network endpoints or premium account data.
  [Its rating explanation](https://support.chess.com/en/articles/10773754-how-is-game-rating-calculated-in-game-review)
  indicates a relationship to usual rating, not a publicly reproducible
  single-game model. [Its review depth explanation](https://support.chess.com/en/articles/11845102-why-did-my-move-classification-change-in-game-review)
  acknowledges that analysis strength can change labels.
- Regan and Haworth, [Intrinsic Chess Ratings, AAAI 2011](https://ojs.aaai.org/index.php/AAAI/article/view/7951),
  compare legal move utilities from engine searches and fit sensitivity and
  consistency parameters against tournament ratings. This suggests using
  decision difficulty and multiple alternatives, not merely average
  centipawn loss multiplied by an arbitrary factor. Estimates depend on a
  reference rating scale, engine quality and population.
- [Maia (KDD 2020)](https://arxiv.org/abs/2006.01855) fits human move
  distributions across rating levels. [Maia-3 and Chessformer](https://github.com/CSSLab/maia3)
  provide rating-conditioned human policy models, not an oracle for objective
  chess strength or the player's thoughts. A later research lane might
  evaluate a rating-conditioned policy likelihood on disjoint users and
  calibrate a posterior over demonstrated strength. Maia code is AGPL
  and external weights/licenses require separate review; none are bundled
  here. Prior local optional policy evidence is recorded in
  [overnight Maia qualification](../../examples/overnight-maia-local-qualification.md).

## Same-root move evidence

Do not subtract a mover-perspective score from an opponent-perspective
score. Replay the legal completed-game prefix, using its full chronology
(including repetitions). For each candidate compare the engine's actual
returned unrestricted choice and the move actually played, as a forced
root search at the same requested search budget. MultiPV ranking is useful
for generating candidates, not proof of complete alternative coverage.

For an exact WDL receipt `(W,D,L)` in per-mille units, define

\[
e=(W+D/2)/1000,\quad \Delta=e_\text{best}-e_\text{played}.
\]

Both receipts must refer to the same mover; integers must be nonnegative
and sum to 1000; bounds must be exact; reversed search ordering is unresolved.
The unrounded internal comparison is integer arithmetic in half-per-mille
units. This consequence-based statistic makes errors in equal or winnable
positions more visible than equally large centipawn changes in already
decided positions. Centipawn loss and exact legal tactical facts remain
separate evidence.

Where final returned bounds prevent a point comparison, the review's
opt-in exact-frame retention uses the deepest common achieved exact primary
frame for the actual returned UCI choices (minimum depth five unless a mate
is resolved), leaving final PV/score and its bounds in their own fields.
Do not cherry-pick a shallower frame merely because its ordering looks better.
For immediate mate independently proven by legal enumeration, a solved exact
mate receipt may be paired with the other choice's retained exact finite-depth
estimate, keeping both achieved depths explicit. Other unresolved orders and
missing evidence remain unclassified.

A reused, identical actual returned-choice receipt is a special
self-comparison. Its loss relative to itself is zero even if the absolute
engine WDL is unavailable or bounded. This is **not** an inferred absolute
WDL, a different-move comparison, or proof of optimal play. Both receipt
representations must match the returned UCI, score fields, and WDL (including
its absence). The API separately counts such choices; it does not claim that
all scored moves have exact absolute WDL.

## Classification (OpenChess definitions, not a platform clone)

`src/review-metrics.mjs` provides evidence-bounded classifications. For a
nonpreferred move with exact comparable loss:

| Loss in expected engine points | Category |
| --- | --- |
| 0 to 0.020, inclusive | Excellent |
| above 0.020 through 0.050 | Good |
| above 0.050 through 0.100 | Inaccuracy |
| above 0.100 through 0.200 | Mistake |
| above 0.200 | Blunder |

The returned engine choice is Best, with the limits of the finite search
shown. A proven immediate mate not taken is always available as an
observation; its category becomes Miss only when the best expected score is
at least 0.65 and the loss is at least 0.10. Thus taking a longer but
similarly winning mating line is not mislabeled a serious error. A move that
permits an immediate checkmate is independently flagged; in a position already
forced lost, this need not be an outcome-changing blunder. The thresholds are
operating definitions anchored to public comparison points, not fitted human
judgments.

- **Forced:** exactly one legal move, regardless of whether the search is
  successful; excluded from choice accuracy.
- **Great:** an independently confirmed actual returned engine choice
  preserving at least 0.45 expected points, with the exact enumerated legal
  move set covered by unique comparable alternatives and a gap of at least
  0.18 to the next choice. An exhaustive exact scan proving it is the unique
  legal defense against immediate mate is another eligible proof. Distinct
  legal alternatives are validated against the enumerated UCI set. A single
  PV, a nice-looking move, or merely being forced does not qualify.
- **Brilliant:** Great plus a verified voluntary material offer of at least
  two nominal pawns in a legal line in which the opponent takes the
  offered material. No claim of novelty, psychological difficulty or
  Chess.com parity. A limited MultiPV or unverified tactical sacrifice can
  remain a candidate for deeper examination, not an awarded label.

The labels deliberately favor precision over recall. They may be rare.
Separate and report actual observations, independent rule proofs,
heuristic search estimates, and incomplete coverage. Do not offer these
tools for outside assistance in live competitive play.

## Accuracy: loss rather than engine-best frequency

For each side, consider only (n) nonforced, scored choices. A move that
has no verified legal-choice count is not included in numeric accuracy.
Use two transparent descriptive summaries:

\[
\text{Expected-score preservation}=100(1-\tfrac1n\sum_i\Delta_i),\qquad
\text{OpenChess accuracy}=100(1-\sqrt{\tfrac1n\sum_i\Delta_i^2}).
\]

The RMS version punishes concentrated severe decisions more than a mean,
without assigning arbitrary externally calibrated powers; both have exact
endpoints 0 and 100 when all losses are 1 or 0, respectively. RMS is
monotone under worsening any individual loss. These are consequences on
a bounded reference engine scale, not percentages of objectively correct
moves. The score has no fixed conversion to Elo. In already lost/won
positions the WDL may saturate, and difficult choices are not directly
measured by the metric. No score is produced for zero eligible decisions;
fewer than five are flagged as particularly weak evidence. Display
rounded summaries, actual coverage, and the important tactical turning
points rather than implying precision beyond the finite searches.

A page's compact receipts preserve absolute ply, mover, category, loss,
scoreable flag and status. The summary explicitly distinguishes:
total legal game plies, analyzed plies, classified moves, verified forced
moves, exact absolute-WDL scored choices, same-returned-reference-only
choices, missing/unclassified and unscored choices. Duplicate, impossible
or wrong-side plies are rejected rather than counted twice. Search identity,
game fingerprint and node limit must be protected by the caller's authenticated
continuation. No missing move becomes a perfect move; coverage means the
actual evaluated scope, not merely that the final page was reached.

## What a defensible estimated game rating would require

A human playing strength rating is a relationship to a population and time
control, not a physical property of a single game. Average loss, best-move
frequency, won/lost outcome and nominal rating from a PGN cannot alone
identify it. Better research would fit the conditional probability of each
legal human choice, given evaluated alternatives, material, complexity,
phase, available time and rating. A useful estimator would model
uncertainty and dependencies across moves in a game, compare scoring with
human-policy alternatives, and test calibration on independent games and
people from the exact deployment pool. A known pregame account rating
would be a prior, not an independent estimate or proof of game quality.

In the measured pilot below, the target is the public **pregame** Lichess
rating, not unobserved game-specific performance. The study tests whether
engine evidence predicts that proxy. Even a successful result would not
prove that a game was played at the predicted intrinsic strength. OpenChess
returns a null game rating with the reason until a defensible model is
qualified; it never invents "1800 Elo for this game" from accuracy.

## Bounded real rated-game pilot

The official [Lichess database](https://database.lichess.org/) releases game
exports under CC0. For this pilot, three exact 1 MiB byte ranges from monthly
standard-rated .pgn.zst files were obtained over HTTPS (206 range
responses, not full archives). The decompressed prefixes contain roughly
9,100 game frames. The selected games cover only two to three minutes of each month, not
representative hours, months or populations: July 1 00:00:01–00:02:43,
September 1 00:00:02–00:02:17 and November 1 00:00:01–00:02:27 UTC.
This very narrow temporal sampling window is a severe limitation. The
selected source timestamps, legal plies, ratings, globally disjoint
normalized handles and file digests were checked independently using a
separate parser and chess.js replay (367/367 games, 734 distinct handles).
A partial final game is rejected. The source prefixes remain public and their digests are pinned. Decoded
prefix checksums (Zstandard CLI 1.5.7) must also match:
July `f8627ed1c85cfe20113540080e4e5c1c1054ca840bdcc5328888ae472239a2f3`;
September `cce009df6ddc441e7540fe332a9a8e957e1683cd8c479ca973d27ef8ae668aeb`;
November `98db2c233e0a9ba062279092a19be39038320ef1f818e8b31d5f88ac6e88d379`.

| Role | Month | SHA-256 of bytes 0–1048575 |
| --- | --- | --- |
| Fit | 2026-07 | `a7c5ec8f9070c8480f21e6e4d484ddc46bf9239316bc0e7f9b84ad60bb187b37` |
| Model selection/calibration | 2026-09 | `ea2225ee27cabf15fb2a1aad3b71e5dea7f20fad53ab191aa192d4af0d5dec88` |
| Final test | 2026-11 | `14c61c41022a47fbaef316d3452825ef16d89602c01ace5a22b815be741fc335` |

Selection is frozen before model fitting. Rated standard-start blitz and
rapid, completed legal games with 18–150 plies; documented rating fields
600–2600, rating disparity at most 400, explicit abandoned and rules
infraction cases excluded. Public dumps do not guarantee human identities,
honest play, nonprovisional ratings or absence of undisclosed automation;
no claim is made about those properties. Stratify by both players' mean
rating band and game length (short <30 plies, medium <80, long otherwise).
Pick by a fixed SHA-derived order, target 24/10/12 games per rating/pool cell.
Length quotas fill from remaining eligible games if necessary. Both normalized
player handles are globally disjoint across all selected games, so a player's
repeated positions or games cannot contaminate the held-out cohorts. The
actual source frame indexes and anonymized game hashes are sufficient for
reproduction without keeping names or PGNs. All observations within one game
stay in the same split.

For each game, evenly select at most 16 chronological decisions per side
(including early and late game where available); review with actual separately
supplied native Stockfish 19, SHA-256
`0f83d24cc46d2c66c60f16001af5444873bc112b7d028594513426894c12da19`,
one thread, 16 MiB hash, primary search 8,000 nodes and explicit reset before
subsequent searches. Replay the full prefix, not a history-free FEN. This is
a sparse rating study, not a full-game review benchmark. A separately
predeclared repeat of up to four test games per pool/length stratum at 32,000
nodes measures label and score sensitivity, without tuning the rating model.
Real engine limits, no fictional WDL or substituted result, and no
counterfactual played outcome claims.

The rating pipeline excludes sides with fewer than eight scored choices,
less than 60% coverage of selected potentially nonforced choices, or fewer
than three informative choices with exact absolute WDL in the [0.20,0.80]
expected-points window. Fit per pool separately. Compare a pool-median
baseline, regularized regressions on mean/RMS losses, detailed chess-evidence
ridge, and shallow regularized gradient boosting. Predictors include
observed loss moments, best choice frequency, large loss frequency, loss
within informative states, legal mobility and informative-state proportion.
No identity, established rating, opponent rating, result, win/loss,
date, or clock metadata is a fitted predictor. Opponent-rating-only
prediction is separately an obviously contextual baseline under a restricted
rating-gap study, not a valid intrinsic-performance score.

Validation games are split into model-selection and separate calibration
halves using a fixed hash order. Both sides remain together. Pick by
validation-selection MAE, with no test tuning. From the disjoint calibration
half, construct a finite-sample empirical 90% residual interval from the
per-game maximum absolute errors. Temporal distribution drift and
stratification preclude a formal exchangeability guarantee. Held-out results
report individual and joint-game interval coverage, error percentiles,
subgroups and explicit abstention rates; the cluster-bootstrap difference
against the median is descriptive for this sample only. Before looking at
test results, the numerical pilot gate is MAE ≤200, relative improvement
≥20%, median interval width ≤600, empirical individual coverage ≥85%,
subgroups with ≥10 observations MAE ≤300. Separate representative external
data and an actual validated intrinsic-performance target remain necessary
even if those gates happen to pass.

Finally, a different research script probes the actual observed human game
outcome (1/½/0) at the **played** positions. Compare raw Stockfish expected
score, constant 0.5, isotonic mapping, and ridge using public rating
difference and ply with one total weight per game. This tests whether a
self-play reference agrees with human outcomes on the bounded sample.
Observed final game outcomes cannot establish the outcome that would have
occurred if a different move had been played. No human probability model
from this pilot ships in OpenChess.

## Reproduce

Use a fresh directory and pinned native Stockfish 19 binary; use the exact
engine and math source revisions from the committed evaluation receipt.
Install repository dependencies via `npm ci --ignore-scripts`. Download
only the verified prefix, reject an HTTP server that ignores byte ranges:

```sh
mkdir -p /tmp/openchess-rating && cd /tmp/openchess-rating
for month in 2026-07 2026-09 2026-11; do
  curl -fLsS --max-time 60 --range 0-1048575 --max-filesize 2097152 \
    -D "$month.headers" -o "$month.partial.zst" \
    "https://database.lichess.org/standard/lichess_db_standard_rated_$month.pgn.zst"
  grep -qi '^content-range: bytes 0-1048575/' "$month.headers" || exit 1
  # An intentionally truncated compression frame gives a nonzero final
  # decompression status; retain the complete decoded prefix only.
  zstd -dc "$month.partial.zst" > "$month.raw.pgn" || :
done
sha256sum *.partial.zst
```

Compare compressed digests against the table and decoded digests above. Then from the repository:

```sh
node scripts/benchmark-review-rating.mjs /tmp/openchess-rating /absolute/stockfish /tmp/oc-rating-results
node scripts/benchmark-review-rating.mjs /tmp/openchess-rating /absolute/stockfish /tmp/oc-rating-results repeat-depth
node scripts/review-outcome-labels.mjs /tmp/openchess-rating /tmp/oc-rating-results
# Research environment only (no new application runtime dependencies):
# Python with numpy 2.3.5 and scikit-learn 1.8.0
python scripts/evaluate-review-rating.py /tmp/oc-rating-results
python scripts/evaluate-move-outcomes.py /tmp/oc-rating-results
```

Each benchmark writes a resume-safe manifest and one JSONL receipt per
completed sampled game. Mismatched source/engine/scoring/selection identities
fail rather than silently mixing runs. The output contains no raw PGN, player
name or account credentials. Selective high-budget experiments and external
population evaluations remain further research, not hidden behind a claimed
release-ready rating.

## Exact tactical diagnostic: completed independent enumeration and native search

Separate from the rating sample, a 1 MiB byte prefix of Lichess's CC0
[puzzle archive](https://database.lichess.org/#puzzles), last modified
2026-12-01 20:55:29 UTC, was acquired with HTTP 206:

- Compressed SHA-256 `9dac08638e1f0b1a97592875f9ad901e6267cc668cfacad0a8722af525f31b25`.
- Decoded SHA-256 `03ba13aadb22549046e66fc8545712f6b62c2864b84baf5152037d6bd53d51e9`.
- 30 distinct legal immediate-mate root positions were chosen from `mateIn1`
  puzzles in fixed hash order. The tested alternative was a deterministic
  legal nonmating move, not picked by its engine consequence.
- 30 no-immediate-mate control roots came from other tactical puzzle motifs.
  The exact root mate set and opponent's mate replies after the played
  and actual engine moves were independently enumerated by replaying every
  legal candidate on a fresh chess.js board and checking actual checkmate
  state, rather than using the review's SAN-based mate helper.
- Tested each of the same 60 positions at actual identical native SF19
  root/forced 8,000 and 32,000 node budgets, including engine worker's
  exact-frame and immediate-mate fallback evidence.

| Result | 8k | 32k |
| --- | ---: | ---: |
| Native complete receipts | 60 | 60 |
| Exact tactical proof agreement with independent enumeration | 60 | 60 |
| Missed immediate mate positives correctly flagged | 30 / 30 | 30 / 30 |
| No-immediate-mate controls incorrectly flagged as misses | 0 / 30 | 0 / 30 |
| Consequential Miss classification among these positive positions | 30 / 30 | 30 / 30 |
| Scoreable | 60 | 59 |

One additional negative-control position contained a verified immediate
mate reply after the played move, correctly identified separately. All 59
jointly scoreable positions retained their category at both budgets; one
32k receipt abstained rather than manufacture a loss. These highly
specific diagnostic puzzle families are deliberately selected, not random
human games, evidence of deeper forced-mate recall, or agreement with any
closed-source review classifier. Puzzle difficulty rating is not a human
game rating. The actual per-position receipts and legal check evidence are
in [mates-evaluation.json](evidence/mates-evaluation.json).

Reproduce with `curl` byte range and SHA verification as above at
`https://database.lichess.org/lichess_db_puzzle.csv.zst`; save the bytes
as `puzzle.partial.zst` and decoded prefix as `puzzle.raw.csv`:
`node scripts/benchmark-review-mates.mjs RAW_DIR /absolute/stockfish OUT_JSON`.

## Independent dataset audit

As a separate source-ledger check, `scripts/audit-review-rating-selection.py`
used a Python regular-expression header-block parser rather than the
JavaScript PGN frame parser. It matched all 367 selected games to exact
public source frame identifiers, pool, month and rating headers, and found
734 distinct normalized player identifiers with no repeated player or game.
The [audit output](evidence/selection-audit.json) includes the split counts:
191 training, 80 validation, 96 held out, of which 96/95, 40/40 and 48/48
are blitz/rapid respectively. This verifies dataset bookkeeping, not actual
human identities or fair play.
