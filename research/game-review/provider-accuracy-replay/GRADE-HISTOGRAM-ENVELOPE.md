# Conditional accuracy bounds from an ordinary-grade histogram

This offline tool asks whether a displayed whole-game accuracy can be reproduced by a **specific unweighted aggregator sharing the same per-move loss used by the grade bands**. That shared latent variable is an assumption, not a Chess.com contract. The [synthesis](CAPS2-SYNTHESIS.md) discusses upstream search, eligibility, variance, and separate classification and accuracy paths. A non-overlap excludes only the stipulated candidate and participation case; overlap does not identify the provider's algorithm or prove loss-sharing.

## Input and conservative bounds

The [documented ordinary Expected Points bands](https://support.chess.com/en/articles/8572705-how-are-moves-classified-what-is-a-blunder-or-brilliant-etc) give closed outer envelopes: Best [0,0], Excellent [0,.02], Good [.02,.05], Inaccuracy [.05,.10], Mistake [.10,.20], and Blunder [.20,1]. Use closed endpoints to avoid rejecting results near unspecified exact classification cutoffs. Specials—including Great, Brilliant, Miss, Tricky, Book or explicit Forced when included—and residual/unclassified observations have uninformative [0,1] boxes. No extra interpretation is assigned to their labels.

For any included row, let a and b be its lower and upper possible loss. All implemented functions are monotone nonincreasing in each included loss; their independent-box minimum is the vector of all b values, and maximum is all a values. These extrema are exact for the relaxed boxes, not necessarily realizable by one chess engine on one game. The four candidates are:

| Candidate | Formula with included losses d |
|---|---|
| Frozen exp–power | Set q=max(.1, 100 exp(−8d)); return mean(sqrt(q))² |
| Same exp–arithmetic | Return mean(q), isolating the aggregation change |
| Generic loss RMS proxy | Return 100(1−sqrt(mean(d²))); **not** native OpenChess WDL |
| Linear retention | Return 100(1−mean(d)) |

The program evaluates all combinations of counting Book, explicit/proven Forced, and residual rows. Counts must be disjoint. “Residual” is solely a separately known difference in coverage, not another observed grade or a reason for omission. A missing Force category does **not** establish that there were no forced decisions. The exclusion case removes only explicitly categorized Forced observations or a separately verified forced subset of a named histogram bin. It never freely deletes ordinary rows to make the display fit.

## Rounded display and optional tightening

The file input accepts a `counts` object, optional verified total `totalAsked`, optional `displayAccuracy` in 0–100, and optional `displayHalfWidth` in those same units (default .05 for one-decimal display). If a legal count and a visible histogram differ and the scope is matched, account for the difference explicitly as Residual; do not silently substitute a smaller denominator. Compare the candidate envelope to the closed display interval. The reported gap is the nonnegative separation between those intervals.

Only tighten a row when the same best/tried evaluations, exact comparison frame, side, reference profile/mode, and expected-points mapping are independently supported on the same ordinary grade and aggregation input. For supported monotone F and rounded centipawn values b±q_b and p±q_p, the enclosure is:

- low = max(0, F(b−q_b) − F(p+q_p))
- high = max(0, F(b+q_b) − F(p−q_p))

Intersect with the ordinary grade's initial box, then replace one corresponding counted row. Multiple rows require distinct IDs, and a bin split by explicit/proven Forced status also requires unambiguous row membership. Input `matchedLossIntervals` entries must explicitly assert `matchingVerified` and `sameLossAsGradeVerified`; those flags insist on the caller's evidence but do not manufacture or check it. A contradictory intersection fails closed. No displayed evaluation pairs alone can validate tightening, and existing evidence of incompatible displayed-input grade models is a reason to leave such bounds unused unless the missing input provenance changes.

## Reproduce

```sh
node research/game-review/provider-accuracy-replay/grade-histogram-envelope.mjs --self-test
node research/game-review/provider-accuracy-replay/grade-histogram-envelope.mjs --example
node research/game-review/provider-accuracy-replay/grade-histogram-envelope.mjs INPUT.json
```

The included example and tests are invented. The module performs no fitting, network queries, data acquisition, or deployment. Do not publish private histogram inputs or expand the result to claim CAPS2 parity.
