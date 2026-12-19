# Backrank accuracy: replication from published charts and a matched permitted benchmark

**Result:** the forms and plotted transforms can be approximated independently; the exact Backrank implementation, original benchmark, and Chess.com outputs cannot be reproduced from the public article. This research changes no OpenChess production grading, accuracy, launch, or rating policy.

## What the primary source publishes

[Backrank, June 18, 2026](https://backrank.io/blog/how-chess-accuracy-works) describes mover win-chance loss against the engine's preferred move, a steep decreasing per-move accuracy transform, then a generalized mean with a per-move floor. Its arithmetic/geometric/harmonic/setup illustration is approximately 91/81/49/85 on a game with one particularly poor move; the underlying input list isn't given, so that illustration doesn't identify the denominator, exponent or floor. The author reports 928 games drawn from accounts of strong public players, Pearson correlation 0.934 with Chess.com, near-zero average bias, about 75% within three points, about two points typical absolute gap, and about 2.8 points difference SD as described by the histogram. We did **not** independently verify these reported results. The article's public links and figures have no downloadable paired labels or code. Neither the exact formula coefficients nor the aggregation exponent/floor, engine version/node profile, per-side pairing, full game selection/splits, PGNs or IDs, original per-move inputs or review labels, or Book/forced/mate handling are provided. The 928 plotted scores are not raw labels. We did not digitize the author comparison scatterplot, query any private endpoint, bypass access controls, or assume redistribution permission for the author's original data.

## Approximation from public figures

Read the visible line centroids from the [win-chance chart](https://backrank.io/blog/accuracy-winpercent-curve.png) and the [move-grade chart](https://backrank.io/blog/accuracy-move-curve.png). Screenshot transfer in a 1,363-pixel viewport used y=714 as 0, y=150 as 100; x=735 with 87.5px/pawn for win chance and x=123 with 34.45px/loss point for move accuracy. The receipt preserves nine selected y readings for each chart; approximate reading scale ±5px or ±0.9 points by eye, no statistical confidence interval. Horizontal x values are on gridlines or visible marker anchors. This fits the published drawing, not hidden parameters. Both curves extrapolate beyond the pictured support; the logistic branch uses an explicit ±2,000 cp engineering clip. We do not reconstruct a probability of results for human players.

- On the win graph, a sigmoid `100/(1+exp(-k*cp))` gives `k=.00231/cp`, chart RMSE .184 points; a symmetric softsign `50+50*cp/sqrt(cp²+s²)` gives `s=822 cp`, RMSE .375. On the grade graph, `max(0,107*exp(-.110*d)-7)` gives RMSE .254 over the read points; a clipped power curve yields 1.763. Piecewise linear interpolation through measured knots supplies a qualitatively distinct second grade scenario, not an independent fit validation. Loss `d` here is in percentage points, not fractions.
- Game aggregation uses `mean(max(floor, score)^p)^(1/p)`, floor before averaging. Unknown original settings are illustrated with two declared sensitivity scenarios, not fit to Lichess: A logistic + shifted exponential, floor 5 and p=.25; B softsign + linear-knot grade, floor 10 and p=.50. Results vary with settings. Neither is “Backrank exact.” No class thresholds are inferred from the three illustrative prose labels.

## Matched independent reference

The frozen [35-game annotated ledger](accuracy-reference/accuracy-reference-results.md) is a permitted CC0 Lichess subset with anonymized rows, a prior selection pin and actual 8k-node Stockfish 19 measurements. This run consumed only the existing numeric ledger, no engine or provider calls. It selected 1,650 common exact-CP decisions (all 70 sides, 36 blitz and 34 rapid); the broader source glyph analysis uses the earlier 1,742 overlapping annotated/eligible decisions. Use matched plies for all game-side models: Backrank approximations use matched same-root CP for best/played, the baseline uses matched local WDL expected-point RMS, and comparison target uses independently derived Lichess-style volatility/harmonic weighting on the corresponding plies from public historical post-move annotations. Missing labels or non-exact/mate comparisons are not fabricated. CP and WDL are distinct inputs; the common underlying games do not make either “truth.” No parameters are fitted to the comparison games. They are previously examined, nonrepresentative strata, not a new held-out official calibration set. Signs below are prediction minus reference.

| Game-side candidate, combined n=70 | Pearson r vs Lichess-style | Mean signed points | MAE |
|---|---:|---:|---:|
| OpenChess RMS, matched | .886 | +7.404 | 8.086 |
| Chart approximation A | .762 | −3.077 | 8.314 |
| Chart approximation B | .710 | +0.504 | 7.929 |

Against OpenChess directly, A gives r=.789, signed −10.481, MAE 10.730; B gives r=.758, signed −6.900, MAE 7.849. The two approximate transforms give move-grade MAE 11.112 and 10.858 on the 1,650 paired source-computed grades. Full metrics include per-pool results, move-loss metrics, and same-sample association. No improvement in one point metric shows that either model predicts official accuracy better or warrants replacement.

For the three available historical source error glyphs, compare only OpenChess labels, not invented Backrank categories: inaccuracy 14/21 conditional precision, 14/124 recall; mistake 13/45, 13/201; blunder 65/204, 65/102. Precision here conditions on rows with an explicit error glyph, so these are not full-cohort or adjudicated error precision. The other 1,315 matching rows have no source error glyph, which is not an independently known negative. The full cross-tab includes those rows separately. No corresponding official Chess.com labels are available in this cohort.

```sh
python3 research/game-review/backrank-published-method.py | diff - research/game-review/evidence/backrank-published-method.json
```
