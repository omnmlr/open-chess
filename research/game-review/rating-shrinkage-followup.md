# Context-centered precision shrinkage for the rating-label proxy

**Decision: no numerical game-performance rating.** The label in these ledgers is a published pre-game Lichess pool rating, not a ground-truth rating for the moves played in one game. A high-rating player can play badly today, and the move evidence needed to separate that from a lower-rated player's typical performance is not identified by this label alone.

We reused the existing 367-game (734 disjoint accounts) narrow prefix and the broader 480-game (960 disjoint accounts, separate from the narrow study) native receipts. Both ledgers use dated splits; disjointness of games and accounts is supported by the upstream source audits, not re-established here from the anonymized ledgers. This follow-up sees historical holdouts that previous studies already evaluated; the split is respected but is not unexamined external confirmation. No new provider queries or engine runs. The study inherits the original rating-band/length/rating-gap selection, sparse measured moves and 8k-node engine budget; it describes the frozen cohorts only.

## Model and evaluation

Each pool is fit separately on its training split. Retain the existing rated-study gates: at least eight scored selected choices, at least 60% selected-choice coverage after excluding forced single legal moves, and at least three informative exact WDL scores. For the predictor use only exact absolute WDL-scored choices; subtract a training-only mean loss in each of four cells (best expected score in or outside 0.2–0.8, and at most or above 12 legal moves). Shrink the sum of deviations by dividing by the observed decision count plus eight, the fixed prior weight tied to the minimum evidence gate. Fit a monotone least-squares mapping from that one scalar to the pre-game rating. Pool is a stratum, context is not a measured human complexity label, and the additive strength is not optimized on held-out data. Account and opponent ratings, result, player identity, game length/sampling strata, dates and clocks do not enter the model. Clock observations aren't available in these receipts. Only the training target uses the pre-game player rating.

Compare on the same eligible test rows against the training pool median. MAE is side-weighted, not game-weighted: an eligible side is one observation, so a game with two eligible sides contributes twice. We also list the earlier validation-selected model as a descriptive comparator. One fixed exploratory model uses all eligible validation rows for 90% empirical residual calibration with one max absolute residual per represented game. The receipt's `jointGameCoverage` covers all eligible sides within each game, not necessarily both players: a game with only one eligible side is included and judged on that side alone. That differs from the preceding work's half-validation calibration, since the current experiment does not select a model on validation. No exchangeability assumption is asserted. Paired resampling clusters by game and, on broad only, by the available selected source windows (11–12 per pool; descriptive sensitivity intervals, not population confidence intervals).

| Cohort / pool | Test sides eligible / selected | Shrinkage MAE | Median MAE | Previous selected MAE | Interval width; side coverage |
|---|---:|---:|---:|---:|---:|
| Narrow blitz | 87 / 96 | 354.32 | 362.84 | 347.32 | 1,416; 97.7% |
| Narrow rapid | 84 / 96 | 321.49 | 339.77 | 326.25 | 1,244; 91.7% |
| Broad bullet | 68 / 80 | 379.17 | 375.03 | 375.03 | 1,552; 97.1% |
| Broad blitz | 73 / 80 | 408.86 | 418.84 | 411.25 | 1,400; 89.0% |
| Broad rapid | 70 / 80 | 331.64 | 350.91 | 302.51 | 1,509; 90.0% |

All within-sample paired intervals cross zero. Improvement against median is small or negative; even the best absolute MAE is above the former 200-point gate and every interval is much wider than 600 points. Coverage bought by a broad interval is not useful resolution. The previous pilot failed for the same reasons and between-cohort substitution wouldn't validate latent strength. The narrow apparent accuracy of opponent rating is strongly affected by selecting rating-matched pairs and is not a valid fallback.

## What would change the evidence

For a pre-game-label model, freeze a new time/site-cohort test before model tuning, broaden source windows and rating gaps, audit provenance and provisional labels, stratify by time control, complete-game length and measured evidence, and test repeated samples per consenting or anonymized player with player/time splits; retain raw data only under appropriate access/licensing. For *demonstrated decision quality* instead, collect decisions at common positions with measured clocks and engine verification, use blinded independent chess assessments or randomized held-out transfer tasks, and model opportunity difficulty and calibration across pools separately. Neither new target would automatically justify a single-game Elo number. In the meantime surface verifiable review metrics, move evidence and honest missing coverage.

```sh
python3 scripts/evaluate-review-rating-shrinkage.py | diff - research/game-review/evidence/rating-shrinkage-receipt.json
```
