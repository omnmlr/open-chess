# Independent audit of the frozen single-game rating pilot

**Decision: do not release a numeric estimated game rating.** The measured
OpenChess accuracy statistic is a descriptive, engine-relative index, not an
estimate of human Elo, human win probability, or percentage of correct moves.

Audit scope: the exact 367-game native pilot published in `af67c5c`. The broad
follow-up cohort was not opened, tuned, or evaluated by this audit. No product
code, engine configuration, candidate specification, split, gate or model
parameter was changed. No native search was rerun: this is an independent
analysis of pinned-by-hash persisted research receipts, plus a
header-only audit of the exact pinned source prefixes. It does not independently
establish every raw engine line's correctness; the native qualification and
legal replay controls are separate evidence.

## Reproducibility and integrity

Two independent checks succeeded:

1. Decompressed the committed pilot artifacts into a separate temporary
   directory. Re-ran both original evaluators with Python/NumPy 2.3.5 and
   scikit-learn 1.8.0. `evaluation.json` and `outcome-evaluation.json` were
   **byte-identical** to the committed reports (`cmp` returned 0 for both).
2. [An independent audit script](../../scripts/audit-review-pilot-independent.py)
   rebuilt the fit rows, closed-form ridge solutions, categorical likelihood,
   validation selection, grouped residual order statistic, game-cluster
   resampling, matched-depth comparisons and observed-outcome statistics.
   Scikit-learn supplies the same frozen gradient-boosting and isotonic
   algorithms, not the original research script. The independent calculations
   matched the reported scores, selections, calibration, subgroups and
   bootstrap bounds at their published precision.

The two gzip input SHA-256 values were independently verified:

- `primary.jsonl.gz`: `82d09038cec683a728ca4d7ece2b43f56cfac3e3a526b5f201d4186069576274`
- `depth-repeat.jsonl.gz`: `cfabd58add2bcd26d840219102f465570fd8a4c5b08c184766385b899c349a6b`

The script also verified the selection SHA, source/engine/scoring identities
on every game, exactly the frozen 24 repeat keys, unique selected plies and
correct standard-start mover parity, exact chosen ply sets, complete selected
native receipts, permitted scalar ranges and every represented loss threshold.
The source-header pass separately verified the compressed and decoded byte
prefix digests, public date/time, name-disjointness, result, rating and pool
headers for every selected game. No names or source-game URLs are saved.

| Evidence group | Games | Blitz | Rapid |
|---|---:|---:|---:|
| July fit | 191 | 96 | 95 |
| September validation | 80 | 40 | 40 |
| November test | 96 | 48 | 48 |
| Total distinct games | 367 | 184 | 183 |

734 distinct normalized public handles were verified across all selected
records. That does not prove 734 unique humans, non-provisional ratings,
absence of automation/cheating, or a representative population. The source
ranges are only the first ~2–3 minutes of each sampled month. All test games
are later than all validation games, and all validation games later than fit.
The selection and calibration halves are **deterministic hash partitions of
September**, not chronological halves of that month. Both players in every
game stay together. The machine report's wording “Chronological validation
calibration half” should be interpreted according to the actual hash split;
chronology applies between July, September and November.

Output: [independently computed evidence](evidence/independent-pilot-review.json).
The source and artifact hashes and exact metrics are included.

Reproduce from repository root (research-only dependencies):

```sh
mkdir -p /tmp/oc-pilot-audit
cp research/game-review/evidence/{selection.json,outcome-labels.json} /tmp/oc-pilot-audit/
gzip -dc research/game-review/evidence/primary.jsonl.gz > /tmp/oc-pilot-audit/primary.jsonl
gzip -dc research/game-review/evidence/depth-repeat.jsonl.gz > /tmp/oc-pilot-audit/depth-repeat.jsonl
python3 scripts/evaluate-review-rating.py /tmp/oc-pilot-audit
python3 scripts/evaluate-move-outcomes.py /tmp/oc-pilot-audit
cmp research/game-review/evidence/evaluation.json /tmp/oc-pilot-audit/evaluation.json
cmp research/game-review/evidence/outcome-evaluation.json /tmp/oc-pilot-audit/outcome-evaluation.json
python3 scripts/audit-review-pilot-independent.py /tmp/oc-pilot-audit > /tmp/independent-result.json
```

An optional second argument is the directory with the three exact `.partial.zst`
and `.raw.pgn` sources specified in [the pilot protocol](mathematics.md).
Without it, the audit does not recheck raw headers. It never downloads or
reads a future or broad holdout.

## Fit, selection and held-out evaluation

The committed candidate definitions and eligibility rules (`c287a4a`,
`151baba`) precede the final pilot receipt. The program fits every candidate
only to eligible July sides and chooses by eligible September-selection MAE.
The standardizer and model parameters are fit on July only; the candidate
feature matrices contain only the per-side move-score statistics and coarse
move context, not game ID, player identity, account rating, opponent rating,
result, timestamp or clock. Labels are public **pre-game Lichess ratings**.
The separate September-calibration half calibrates residuals after selection;
November is not used for fitting or choosing parameters inside the program.
I found no code-level data leakage. This does not establish that an external
researcher could never inspect intermediate results; the audit is of the
saved protocol, receipts and implementation, not a notarized double-blind
study. No post-result tuning was performed here.

| Pool | Candidate selected on validation | Validation selection MAE / median baseline | Eligible test sides | Test MAE | Median baseline MAE | Improvement |
|---|---|---:|---:|---:|---:|---:|
| Blitz | Detailed ridge | 339.04 / 339.97 | 87/96 (47 games) | 347.32 | 362.84 | 4.28% |
| Rapid | Categorical move evidence | 288.49 / 320.39 | 84/96 (44 games) | 326.25 | 339.77 | 3.98% |

The blitz validation selection advantage is under one rating point. The
paired 1,000-replicate game-cluster bootstrap on **test** sides produced the
following absolute MAE improvement ranges, in rating points (median baseline
error minus selected error):

- Blitz: **−23.71 to +54.91**.
- Rapid: **−3.02 to +28.98**.

Both 95% percentile ranges include zero. Neither is evidence of a reliable
improvement even under the resampled pilot observations; there is no valid
population-significance claim. The computation clusters both sides of a game
and weights by number of eligible sides, matching its side-level MAE target.
It does not resample independent future cohorts or quantify model-selection,
training, label or temporal uncertainty. The set is deliberately stratified
by average game rating and length and constrained by rating gap; it is not a
random sample of users. The observed opponent-rating-only contextual baseline
was MAE 38.24 blitz / 68.55 rapid, consistent with rating-matched sampling
and real matchmaking correlation. It is **not** a move-derived strength model
or permissible fallback for an intrinsic game-rating feature.

The pilot's explicit numerical release gates fail: MAE exceeds 200, gain over
median is below 20%, endpoint rating strata have large errors (blitz low/high
474.62/452.18; rapid low/high 559.04/491.41), and the empirical intervals are
far too wide. Abstention excluded 9 blitz and 12 rapid test sides with
insufficient evidence. Those rates matter: performance on accepted sides is
conditional on the scoring gate, not all players or positions. Even passing
these ordinary pilot gates would not establish a game-specific performance
rating from a model whose target is a pregame account label rather than
an observed standard of strength demonstrated during the game.

## Interval calculation

Each calibration game contributes the maximum absolute prediction error of
its eligible side(s). With 20 calibration games per pool, the finite-sample
rank is `ceil((20 + 1) × 0.90) = 19` (one-based, ordered smallest first).
The resulting untruncated symmetric residual interval is centered on the
point estimate. Independent calculation reproduced:

| Pool | Residual half-width | Full width | Held-out eligible individual coverage | Joint eligible-game coverage |
|---|---:|---:|---:|---:|
| Blitz | 800.71 | 1601.41 | 100.00% | 100.00% |
| Rapid | 575.32 | 1150.64 | 86.90% | 81.82% |

This is a residual calibration procedure, not a calibrated confidence
interval for actual game strength. The joint event covers all **eligible**
sides of each evaluated game; it need not cover two sides if one abstained.
The calculation has a conformal-like finite-sample rank but lacks the required
exchangeability guarantee given the temporal and stratified convenience
sample. Rapid joint coverage in the test set is below 90%; blitz's apparent
100% is achieved at impractically broad width. Do not write “90% guaranteed
confidence” or release a precise central Elo value with such intervals.

## Is the engine-relative accuracy statistic useful?

The chosen statistic is explicit:

`100 × (1 − sqrt(mean(Δ²)))`, where `Δ` is the nonnegative loss in Stockfish
self-play expected score relative to the engine's actual returned root choice.
For per-mille WDL `(W,D,L)`, the engine expected score is `(W + D/2)/1000`.
`100 × (1 − mean(Δ))` is also reported as linear score preservation. Both are
bounded in [0,100], monotone for fixed comparable choices, and exclude forced
moves and unresolved comparisons. RMS penalizes a few severe errors more
heavily than an arithmetic mean. Neither is a claim about an optimal or
solved position. WDL saturation in lopsided positions (distinct choices may have the same
expected score), finite search, opening
familiarity, position difficulty, time control and scoring missingness can
vary across players and games. The fixed cutoffs at .020, .050, .100 and
.200 are OpenChess **operating definitions** for expected engine score loss,
not fitted human labels and not equivalent to rating-dependent Chess.com or
Lichess classifications. Exact immediate mate observations are separate
rules facts. The rating study did not run the optional full-candidate
confirmation for Great/Brilliant; its aggregate category counts therefore
cannot validate the precision or recall of those labels. Separate controlled
native examples qualify those only as bounded evidence where applicable.

The persisted primary study has 11,141 selected/measured legal plies, of
which 99 were forced, 988 were unclassified and 10,054 were scoreable. Of the
scoreable set, 10,032 have exact absolute WDL and 22 have only an identical
returned-choice relative zero-loss receipt. Those 22 are not invented WDL.
The common exact-frame fallback was used for 6,905 receipts (achieved-depth
range 5–15, median 9), with 12 separately proved immediate-mate fallback
receipts. Final-only scoring would score 6,168; the retained exact frame
increases point-score coverage without treating unresolved distinct roots
as perfect. It is not proof that the selected earlier frame was more accurate
than the final search. The 8,000-node budget is a requested search-work cap,
not a fixed achieved depth. Forced-move inflation if counted as perfect was
observed in 82 side samples, mean 0.655 and maximum 2.778 accuracy points.

### Matched 8,000/32,000-node check

The 24 repeat games match the predeclared fixed-hash selection from the
held-out pool/length cells, independent of fit or observed error. Every repeat used identical selected
moves and game identities. 714 receipts pair exactly: 650 scoreable at low
budget, 664 at high budget, 614 scoreable in both; 36 low-only, 50 high-only,
14 neither. Correct denominator for same-category agreement is **614**, not
714 or all pilot moves. Agreement conditional on both scoring is 77.69%.
Mean absolute expected-score-loss difference is 0.0179, 90th percentile
0.0497, with 5.86% greater than 0.10. Two low-budget Best labels became
Blunder, illustrating the finite-search qualification. Severe-loss sets
(>0.20) were 73 low / 78 high within the jointly scored subset, overlap 67.
Matched-side RMS absolute change: 48 sides, mean 1.689 accuracy points,
90th percentile 3.145, largest 5.681. The unmatched-coverage figure (2.584)
mixes estimate changes with scored-choice selection and must not be described
as pure search sensitivity. Higher work is itself not a truth label; this
audit reports stability/abstention, not accuracy against a classification
ground truth or a population confidence interval.

**Recommendation for normal user-facing wording:**

- `OpenChess accuracy: [score]/100 on the engine scale; [scored] of
  [potentially eligible] choices scored, [forced] forced, [unresolved]
  unresolved. Larger engine-score losses weigh more heavily.`
- Show whole-game covered plies separately if a page/sample is incomplete.
  A same-returned-choice relative score without exact absolute WDL can be
  identified in details; do not represent every scored move as exact odds.
- `Best` means Stockfish's returned reference choice at this search budget;
  a `Blunder` crosses OpenChess's declared loss threshold. Explain material,
  tactical and strategic evidence rather than just quoting a centipawn drop.
- Scores are not percentage of correct moves, official platform accuracy,
  calibrated human winning probability, or Elo. In particular, 100/100 on
  a handful of moves can be weak evidence. Omit numeric rating; if provider
  history supplies a pregame account rating, label it as such rather than a
  game-performance estimate. No fallback number from an opponent rating.

## Human outcome calibration is separate and not product odds

The outcome study uses the recorded final score (1, 0.5, 0) from actual
played positions, with each complete game having total observation weight
one. Both isotonic and context ridge are fit on July only; September chooses
by squared **expected-result** error. The independent weighted closed-form
ridge and isotonic analysis reproduced all candidate validation/test metrics
and the game-cluster bootstrap. The selected isotonic map lowered weighted
held-out squared error on this sample:

| Pool | Raw squared error | Isotonic squared error | 95% sampled game bootstrap improvement | Raw MAE | Isotonic MAE |
|---|---:|---:|---:|---:|---:|
| Blitz | .22741 | .20492 | [.00219, .04450] | .34825 | .41279 |
| Rapid | .23128 | .20102 | [.00728, .05893] | .35313 | .40112 |

Those positive bootstrap bounds describe fixed predictions on 48 test games
per pool, not population significance; the resampling cannot validate the
future human environment, and mean absolute error actually worsened for the
map. Decisive raw self-play values also differ strongly from observed scores:
low extreme bins predicted ~0.006 and observed ~0.24; high extremes predicted
~0.995 and observed ~0.78–0.82. This reinforces that raw Stockfish WDL is not
a calibrated human expected-result model. A single expected-score scalar is
not a probability distribution over human win/draw/loss. Actual game outcomes
cannot reveal the counterfactual outcome had a different move been played.
Do not present these experimental probabilities or fit parameters as a
qualified product feature.
