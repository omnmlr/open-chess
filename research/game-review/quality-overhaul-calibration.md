# Practical expected-points and aggregation: Stage 1 evidence

Research only, not a gameplay metric. Existing OpenChess runtime review is unchanged. Inputs are immutable, published OpenChess anonymized receipts already used in earlier research, with their source licenses and acquisition recorded by the [broader protocol](broader-rating-protocol.md) and [annotation protocol](accuracy-reference/accuracy-reference-protocol.md). These evaluation splits have already appeared in a published study and are **exploratory reuse**, not a fresh preregistered acceptance set. Main's four input Git blobs were verified byte-identical to the local replay inputs before committing. No Chess.com endpoints, user-specific game data, or additional engine scans used.

## 1. Do pool-specific, absolute-rating-conditioned curves help?

Compare raw self-play expected points, a constant .5 control, and two matched candidate models: a shared-within-pool monotone score curve and the same model with a mean-player-rating × engine-evaluation slope term. Both candidate models allow an interaction with a bounded ply-number proxy (not a material-based game phase), signed rating difference, and mover color. They predict observed final **score** (1/.5/0) at actual played positions, not WDL probabilities or the counterfactual effect of unplayed moves. Inputs are curated equal-game weighted receipts with exact best expected points and eligible comparable loss; no forced or unresolved positions. Bounded engine scores are not labeled as human probabilities. The candidate clips raw p for numerical stability; a raw engine endpoint does not distinguish saturation from certified tactical proof. The ledger does not identify exact mate proof for every observed endpoint. Never use this calibration to estimate away a mate independently proven by chess rules.

With (z=\operatorname{logit}(\mathrm{clip}(p,.005,.995))/5), standardized ply-number proxy (t), average pregame rating (a), signed rating gap (g), and signed color (c), model (\operatorname{logistic}(z(\beta_0+\beta_t t+\beta_a a)+\beta_g g+\beta_c c)). Candidate models differ only in whether βa is fit or fixed to zero. Affine slope constrained nonnegative on the full ply-proxy/rating rectangle, which guarantees monotonicity for fixed context; swapping mover perspective with swapped ratings/color complements the probability. The objective is regularized weighted fractional logistic cross-entropy; alpha selected from .001/.01/.05 on the old validation split by weighted squared error. The original chronological/player-disjoint partitions are unchanged. Credit each game total weight one before pool metrics and resample games and source windows, not single plies.

| Pool | Raw SF test MSE | Common test MSE | Rating slope test MSE | Rating slope MSE gain over common, bootstrap 95% (game) |
|---|---:|---:|---:|---:|
| Bullet | .294939 | .227595 | .229522 | [−.004976, +.001069] |
| Blitz | .175333 | .185649 | .185178 | [−.004355, +.005178] |
| Rapid | .271828 | .221642 | .221854 | [−.001593, +.000956] |

480 games; 13,207 eligible positions; each test pool has 40 games and 12 source windows. Of the selected test receipts, eligible coverage was 1,119/1,216 (Bullet), 1,099/1,219 (Blitz), and 1,097/1,210 (Rapid). Of those eligible observations, raw p was exactly 0 or 1 in 467/1,119, 410/1,099, and 416/1,097, respectively. These are results conditional on observed eligibility; they do not generalize to excluded observations or distinguish numerical saturation from legal mate proof. Source-window intervals also cross zero; with only 12 resampled source windows per pool, both these intervals and the game-level intervals should be treated as descriptive sensitivity checks, not precise population bounds. Rating interaction sign is positive in Bullet and Blitz, negative in Rapid; below-average-1400 point MSE does not improve in any pool (13–15 games per pool). Raw wins in Blitz; no stable cross-pool improvement from absolute rating conditioning. More tightly localized player bands are poorly supported. Report per-pool reliability bins and MAE alongside MSE; a better MSE is not a calibration claim for an unobserved player group. Negative result warrants larger and fresher cohorts, not retuning on these test games.

## 2. How much does the averaging rule matter?

Same 35-game annotation receipt used in the prior cross-framework research. Restrict both sides to exact common eligibility (1,742 scored/observed comparisons, 70 player sides; 86 source mate-adjacent comparisons). Compare local WDL-loss-derived side scores against one deliberately transparent target: the harmonic mean of independently derived annotation move-accuracy figures on those same moves. The target is **not the official Lichess game accuracy and not a Chess.com label or score**. Also compare each aggregator after applying it identically to WDL losses and reference sigmoid losses, to isolate input sensitivity.

| Aggregation | MAE vs harmonic annotation proxy (accuracy points) | Pearson r | MAE under same transform applied to both input rails |
|---|---:|---:|---:|
| Linear preservation | 20.524 | .729 | 2.973 |
| RMS loss preservation | 11.695 | .885 | 7.957 |
| Exponentiated accuracy, arithmetic average | 16.647 | .542 | 3.387 |
| Exponentiated accuracy, floored power mean | 13.362 | .858 | 21.086 |

The 2.973-point linear figure compares two internally recomputed input rails after applying the same transform; it is not the brief’s external-score MAE target, and does not generalize to excluded observations. The last two are fixed independent sensitivity probes (exponential loss shape with k=2; epsilon=.05; power exponent −2), **not reconstructions of Backrank or CAPS2**. Neither improves on RMS for this proxy, and choosing a different proxy could change that ranking. Equal mean losses [.2,.2,.2,.2] versus [0,0,0,.8] get the same 80 from linear preservation, 80 vs 60 from RMS, and 61.9 vs 15.3 from the floored power probe. Replacing excluded choices with seven artificial zero losses changes RMS from 79.24 to 88.63 in the deterministic synthetic fixture. Report denominators and unresolved reasons; keep positional-consequence and tactical-proof channels separate. Specifically, a score may saturate in an already lost position while verified forced mate, opponent-only defense or implications for practical resistance remain useful facts; never label mate-distance changes purely from probability loss.

## 3. What a real acceptance dataset would need

1. Freeze a development set, a calibration set, and a sealed test set by **time AND nonoverlapping players/source windows**, not random individual positions. Select fixed eligible rated completed standard games per rating/time-control/length stratum, add deliberate tactical (mate, stalemate, forced and repeated loss), opening, and latency/coverage suites; use a distinct hand-adjudicated set for technical correctness. No private play data in public fixtures. Validate independently legal move sequences, mover orientation, score bounds, same-root engine and label provenance, and explicit missingness.
2. Outcome task is distinct from move quality: report weighted final-score MSE/MAE, calibration by pool/rating/ply proxy (and independently defined material phase when evidence permits), equal-game weights and paired game/window uncertainty. Comparing candidate grades or accuracy to a third-party needs permitted per-move and whole-game labels (including unknowns), analyzer depth/version/rating/provenance, and common-scope coverage. OpenChess cannot learn an authenticated or paid reference dataset by inventing it. Distinguish severity agreement from objective chess correctness.
3. Report side accuracy MAE, signed bias, Pearson and rank correlation; per-class precision/recall/support and confusion; engine-budget/phase/blunder strata; unclassified rate, reasons, and both overall and conditional agreement to make abstention visible. Compute precision/recall on common labels and disclose full denominator. Use clustered intervals and a predeclared noninferiority guard, including coverage, for release. This experiment cannot certify the brief's <3pp/>.97/>90%/>95% targets.
4. Need enough **independent games**, not merely positions; 40 test games per pool is weak for detection of rating slope differences. Scale by batches only after determining source licensing, label availability, baseline noise and resource ceilings. Keep potentially more-limited public reference and permitted match-specific review a supplementary falsification, never tune on the OMNMLR test case.
5. Preserve product abstention for insufficient evidence and no single-game Elo claim. A human-outcome predictor is neither a causal estimate for a candidate move nor a replacement for verified engine or legal-rule evidence.

Reproduce (no API, no writes, pinned input digest checks):

```sh
PYTHONDONTWRITEBYTECODE=1 OPENBLAS_NUM_THREADS=1 python scripts/research-rating-curve.py research/game-review/evidence/broad
PYTHONDONTWRITEBYTECODE=1 python scripts/research-accuracy-aggregation.py
```

Both executed successfully with Python and NumPy 2.3.5 / SciPy 1.17.0; the second is standard-library only. JSON results are included beside this report.
