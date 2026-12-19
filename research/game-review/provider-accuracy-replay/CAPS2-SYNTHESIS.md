# CAPS2 synthesis: separate the scorer, then test what it cannot explain

**Research only.** This is an independently testable model family, not a recovery of Chess.com's implementation and not an OpenChess default change. No raw games, identities, provider bundles or private measurements are published here.

## What each source constrains

| Evidence | Useful constraint | Not evidence for |
|---|---|---|
| Passive structural/static tracing of the delivered review frontend | The full-review adapter accepts already-produced overall/phase accuracy and separate classifications and displays them. Its output contract helps choose observables. | The upstream algorithm, its coefficients, engine inputs, or whether aggregate accuracy uses the move-grade loss. |
| [Chess.com accuracy documentation](https://support.chess.com/en/articles/8708970-how-is-accuracy-in-analysis-determined) | CAPS2 compares play to engine recommendations. | An equation, move selection or weighting. |
| [Chess.com move-classification documentation](https://support.chess.com/en/articles/8572705-how-are-moves-classified-what-is-a-blunder-or-brilliant-etc) | The normal labels constrain rating- and evaluation-dependent Expected Points loss via the published bands. Named special labels have extra rules. | A per-move numeric CAPS2 grade or evidence that the aggregate reuses this same Expected Points curve. |
| [Backrank author summary](https://www.reddit.com/r/Chesscom/comments/1u9jc2q/we_reverseengineered_chesscoms_accuracy_score/) and [independent chart replication](https://github.com/omnmlr/open-chess/pull/69) | Curved expected-point loss, nonlinear grading and a floored power mean are plausible families. | Vendor internals or an independent replay of the original correlation: original paired game-side records/settings and exact model parameters were not provided by that report. |
| [Ginzoh inputs and replay](README.md), [transfer strata](TRANSFER.md) | Public cached depth-12 input/score pairs let us compare frozen aggregate candidates and measure transfer error. | Provider per-ply labels, the provider's same-search before/after inputs, or typical-game representativeness. |
| [TxClaudes model](https://github.com/TxClaudes/chess#how-moves-are-classified), [Wintr numeric comparison](https://github.com/omnmlr/open-chess/pull/70), [ChessLens comparison](https://github.com/omnmlr/open-chess/pull/72) | Direct fixed challengers: steeper Lichess-style move transform and volatility/harmonic aggregate; numeric win-loss bands; fixed or rating-adjusted sigmoid per-move bands. WDL saturation and large engine-relative differences can visibly change the grade. | Evidence that any one is CAPS2/Expected Points V2. These numeric move-grade comparisons are against historical Lichess glyphs and selected exact receipts, not a vendor per-move oracle. |

## Structural model and identifiability

Write a game score as **display rounding ∘ aggregate ∘ move grade ∘ loss curve ∘ search**, with a separate eligibility/weighting rule.

1. For move *i*, the input search policy produces mover-relative candidate-best *xᵢ* and played *yᵢ*: it may use an exact same-root pair or separate adjacent positions. Version, strength, search limits, perspective, mates and bounds all matter. Freeze them before comparing scoring families.
2. Approximate loss by *dᵢ = max(0, F(xᵢ) − F(yᵢ))* with nondecreasing *F*. Keep the possibility of rating, phase, or context conditioning explicit; especially do not equate the documented classification curve with the unobserved accuracy curve.
3. Give one candidate move score *sᵢ = max(floor, 100 exp(−k dᵢᵇ))* and one candidate game aggregate *Mₚ(s)*. A weighted blend or volatility/harmonic model is a separate competitor. A separate stateful classifier can overlay book, forced, missed opportunity and other special labels.
4. Loss scaling and grading steepness are not separately identified by rounded game accuracy: on the observed support, replacing *F* by *aF+b* when allowed and *k* by *k/aᵇ* leaves every candidate move score unchanged. More generally, altering a monotone curve between observed points without changing its values at those points preserves these observations. Finite outputs can discriminate specified families, not prove equality to every possible implementation.

When ordinary move labels and the **same reference review's** exact evaluation pair become available, constrain the unknown *F* using the published interval per label: for a fixed rating/profile, monotonicity plus *Lᵢ ≤ F(xᵢ) − F(yᵢ) ≤ Uᵢ*. Exclude special labels from band fitting. Near a reported or rounded boundary, keep an interval rather than forcing an exact value. Aggregate scores alone cannot provide these constraints.

## Executed falsification: a restriction no power exponent can fix

On the exact pinned input files, retain both sides together in the already-locked game-ID split: 20 fitting games, 14 miniature holdouts and disjoint 30 mating-game transfer. No parameters are fitted in this check. Forced moves are excluded exactly as in the baseline; the primary fixed-curve test uses the locked centered logistic slope .005/cp and cached numeric inputs, including the cache's numeric mate encoding where present. Scores are author-reported provider results.

For a side, the empirical loss distribution gives equal mass to every eligible move. If its ordered quantile losses are never smaller than another side's, every common nonincreasing move-grade map followed by an unweighted power mean must score it no higher. This holds with a common floor and exponent, including different lengths: couple each sorted move's mass exactly. A second, broader test does not freeze the curve: if transport can match all intervals with each losing interval containing its counterpart, the quantile ordering follows for any common nondecreasing *F*; an empty/no-loss interval is the minimum. The broader test deliberately has lower power.

| Frozen centered curve on cached inputs | Sides | Constrained directed pairs | Provider order reversals >0.1 pp | Largest reversal | Joint in-sample MAE lower bound |
|---|---:|---:|---:|---:|---:|
| Fitting miniatures, diagnostic only | 40 | 267 | 5 | 6.73 pp | 0.40175 pp |
| Locked miniature holdout | 28 | 123 | 0 | — | 0.00000 pp |
| Locked mating-game transfer | 60 | 250 | 11 | 17.62 pp | 0.47483 pp |

Overlapping pair counts are descriptive, not independent samples. The joint absolute-error bound is not the sum of reversals: at each interval between successive observed grades, solve one minimum-cut problem for all order constraints together. Integrate the minimum threshold disagreements over the score range and divide by the number of sides. A reported 17.62-point reversal implies at least one of the pair must miss by ≥8.81 points on nominal labels, or ≥8.76 allowing rounding of ±0.05 per observed side. The 0.47483 aggregate bound is nominal, not a proposed target MAE, and does not explain the entire 7.37-point transfer MAE.

The broader interval-only test had 20/4/0 directed orders in the same three cohorts, no score-order violations. That is inconclusive, especially the empty transfer comparison set: it does not establish or disprove all curves. Dropping entire sides with any mate-bearing move leaves no mating-game sides under that narrower restriction, so the strongest result cannot be called mate-encoding-independent. We did not drop mate moves from a game then compare to its unchanged reference score.

**Interpretation:** changing only *p*, or even changing the common monotone per-move grade map, cannot exactly match all these cached-input transfer observations under the fixed loss curve and symmetric, order-preserving unweighted aggregation. A different loss curve, conditioning, move/mate selection, weights or different underlying engine inputs could violate the assumed ordering. The test does not choose which explanation is right or reject Chess.com's undisclosed model.

## Next separating observations

- **Clean game aggregates at a useful scale:** the official [completed monthly archive](https://www.chess.com/news/view/published-data-api) documents the two optional `accuracies` fields when previously computed; [TxClaudes' calibration tool](https://github.com/TxClaudes/chess/blob/main/tools/calibrate.py) also uses that documented field. This supports an aggregate benchmark, not an exact source of the underlying engine evaluations, review mode, recency, or per-ply grades. One ordinary public monthly archive response verified the field in practice: HTTP 200, 626 finished rated standard games and 626 paired scores; 574 records were not marked as a checkmate. There were 408 blitz and 218 bullet games, no rapid. This is one account-month, so it proves availability and scope, not independent population coverage. Only counts were retained. A bounded, representative, preregistered completed-game cohort and game/player-disjoint holdout are preferable to another fit on the locked public cohorts.
- **Aggregation-only constraint without engine calls:** if a normal permitted review exposes overall and phase scores and the phase counts of all eligible moves are known, a common unweighted power mean requires *Mgameᵖ = Σ(countphase / countgame) Mphaseᵖ* for *p ≠ 0*. For example, synthetic phases 95/70/55 with eligible counts 5/10/5 predict overall 69.83, 71.81, or 72.50 for *p*=−1, .5, or 1; ±0.05 phase/overall display rounding keeps all three acceptance intervals disjoint. This is a future test, not executed against the provider; first verify phase scores are accuracy, use identical eligibility and weights, and come from the same reviewed game.
- **Search-versus-formula separation:** use [the crossed search/scorer plan](TRANSFER.md), holding case list and engine policy fixed across competitors, with known review mode where obtainable. A legal short experiment using the same completed reference game at two supported review strengths can reveal how much variation the evaluator alone induces; mode changes, already-cached reviews and unstated inputs are not clean replicates. Capture ordinary exportable values only. Treat a surrogate as such unless independent full-length/same-mode evaluation and move-grade validation support a stronger claim.

## Reproduction

Acquire the four public pinned Git blobs using the adjacent [replay README](README.md), then run:

```sh
node research/game-review/provider-accuracy-replay/verify-dominance.mjs INPUT_DIR
```

Blob identity and game/player separation are checked. Synthetic assertions cover containment, unequal game lengths, and contradictory-label bounds. Only cohort metrics leave the process. The mathematical test and pinned-data core were independently executed in an isolated JavaScript runtime; they require no new engine or provider calls.
