# ChessLens base component on frozen native review measurements

This extends the exact [Wintr/OpenChess disagreement harness](blunder-disagreement-results.md) at `2eb0c1a13867babceeccb0c4b5074e8be1cef677`, without running a new engine or acquiring new data. The code operates on the existing checksummed, anonymized native 8k-node Stockfish 19 ledger. It emits counts and confusion matrices only; no player/account keys, individual rows, or raw reference games are emitted.

## Source and frozen math

The independently evaluated mathematics is the [published sigmoid class](https://github.com/SailingSF/chesslens-core/blob/ec309617b6027f096d70c9bf2ada934efdce4b10/analysis/expected_points.py) and [parameters](https://github.com/SailingSF/chesslens-core/blob/ec309617b6027f096d70c9bf2ada934efdce4b10/config/classification.py) at ChessLens Core `ec309617b6027f096d70c9bf2ada934efdce4b10`. With sigmoid S, baseline k=.00368 and optional k(Elo)=.00368[.85+.70S(.01(Elo−1500))], loss is S(k×best mover CP)−S(k×played mover CP). Base cutoffs are ≤0, ≤.02, ≤.05, <.10, <.20, and ≥.20. No library or upstream code copied, no tuning, no CP clamping. This deliberately selects just the sigmoid component even with WDL available; the full upstream implementation would ordinarily choose native WDL if rating is unknown and WDL is available. Draw sensitivity, rank and PV/board logic, mate mapping, opt-in Elo boundary changes, special labels, and full application orchestration are not reproduced. The [Chess Detective classifier](https://github.com/Prabhav-Agarwal/Chess-Detective/blob/acc015672155a3b2cfce81fabdd16cdd1b433697/src/scripts/services/classifyMovesService.js) consumes prepared expected-loss arrays and adds board/PV-aware classifications; no separate validated comparable numerical source path was established here, so it is not counted as another benchmark.

The protocol was fixed before looking at these outcomes: use exact mover CP pairs already eligible under the prior review harness (exclude forced/out-of-scope rows); compare OpenChess, actual pinned Wintr numeric WPL bands and the fixed k=.00368 sigmoid; show counterfactual ratings of 1000, 1500 and 2000 on every same pair rather than fit one. Published selection keeps only a band of the arithmetic mean of the two pre-game ratings (players within 400 Elo), not either exact rating. The anchors are sensitivity inputs, not inferred player ratings or cohorts. The July/September 23-game window and November 12-game window retain the upstream account-disjoint selection (per its source audit); no parameters were estimated on either.

## Results

The common CP→CP sample includes 1,705 of the 1,780 eligible native score pairs; 75 non-CP-only (mate-involved) pairs are excluded. Forced rows were excluded upstream. The immutable ledger has no general board/PV or top-two root-gap proof for this exercise. Of the CP pairs, 411 have explicit historical **Lichess** inaccuracy/mistake/blunder glyphs, 1,259 no glyph despite a source pair, and 35 no source pair. No unlabeled row is considered a negative. Glyph selection makes all precision and agreement conditional; not a representative sample of chess moves, a measure of coaching correctness or official Chess.com labels. Accuracy aggregation was not tested because this component grades individual move loss, not a game accuracy formula.

In the 12-game November slice (585 exact CP pairs, **162 explicitly glyph-labeled**), the three known severity categories agree at 24.69% for OpenChess, 45.68% for Wintr numeric, and 53.09% for the fixed ChessLens sigmoid. The latter gains here come from inaccuracy: precision/recall .548/.479 vs Wintr .423/.229. For mistake, both yield .717/.452; blunder, both .750/.732. The receipt contains all category counts, not just the headline.

The three counterfactual anchors agree at 50.62%, 50.62%, and 46.30% in this annotated slice; 151/585 all-pair labels and 32/585 blunder flags vary across anchors. In the annotated slice the 1000 anchor has .903/.683 blunder precision/recall, versus .517/.756 at 2000. This demonstrates consequential sensitivity to the rating input, not that a particular rating should be chosen. Twelve games and uneven annotation are insufficient for a product replacement decision. The useful next gate is independent real known-rating CP pairs, with more verified explicit labels and coverage by rank/mate context. No runtime change or production claim.

```sh
node research/game-review/chesslens-base-component.mjs /path/to/separate-built-wintr-checkout \
  | diff - research/game-review/evidence/chesslens-base-component.json
```

The Wintr checkout must be the separate, built, unmodified pin `626872da98c2c74a1eae1f6126dea0be60d91b44`, as in the parent audit. No comparator library is redistributed here.
