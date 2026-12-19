# Active discriminators for the scoring hypotheses

**Synthetic experiment design, not a provider measurement or formula extraction.** The [synthesis](CAPS2-SYNTHESIS.md) explains why loss, aggregation, included moves, search and displayed labels are different unknowns. The [fixed-input replay](README.md) and [cluster analysis](CLUSTER-SENSITIVITY.md) give repeatable benchmarks and evidence of bias outside miniatures. This slate asks which *controlled* measurements would distinguish the remaining explanations.

## What to observe first

1. Prefer observations that remove an unknown rather than merely add more rounded game scores. In an ordinarily accessible completed review, check whether same-review overall and phase accuracy, independently established eligible counts for each phase, and comparison depths/strength are available. Verify what each displayed number means. A metric called a phase grade could use a different denominator and would invalidate the simple decomposition test.
2. For matched move-input contrasts, freeze reference version/mode, search budget or compatible exact search frames, mover perspective, player rating/profile, game context, and capture provenance before comparing. Match or bound every relevant engine input as far as it affects the predicted contrast. Raw PubAPI accuracy pairs alone do **not** supply same-provider expected points, eligibility or the reference search frame. If these aren't observable, a contrast using local engine data is a **surrogate**. Do not reject a provider rule on that basis.
3. To acquire a pair, first require legally playable, completed games or positions from permitted sources, ordinary access, and a declared plan for what differences are allowed. A synthetic loss or WDL vector is not automatically realizable as a legal PGN under a reference engine. Record rejected candidate pairs and why. Freeze rules and data partition before evaluating provider scores, then reproduce a decisive outcome on distinct matched pairs. Don't arrange public competitive games to manufacture labels.

## Aggregate and eligibility slate

The script tests 12 **fixed examples**, not whole families: p=.5, arithmetic, harmonic, a five-point individual floor, separate forced or Book exclusions, both jointly, an end-phase exclusion, equal weight for nonempty phases, a volatility/harmonic blend shape, an adjacent-error weighting shape, and a normalized-loss RMS shape. The common candidate move grade is a floored exponential on the modeled loss. The blend, recurrence and RMS examples isolate mechanisms; none is represented as an exact upstream implementation. The RMS column is on the **same synthetic losses**, not an engine's native WDL output.

| Contrast | Inputs to hold or vary deliberately |
|---|---|
| Below-floor tail | One larger loss of .45 versus .80 with 11 zero losses each. Both move scores land below the synthetic five-point floor. |
| Forced padding | Preserve all other move losses and context; add 12 forced zero-loss rows. A policy excluding those rows stays invariant. |
| Non-forced end padding | Preserve a nonempty end phase and add 10 known zero-loss rows there, all otherwise ordinary. Tests exclusion separately from unequal phase weights. |
| Book padding | Preserve all other moves; prepend 12 opening Book rows with known zero loss. Compare forced padding separately to distinguish Book-only from both exclusion policies. |
| Concentrated versus repeated loss | Twenty moves each, equal mean loss .02: one .40 in A vs four .10 in B. The locked power candidate puts A ahead by **4.93 points**, while RMS on the same loss vectors puts it behind by **4.47**. |
| Adjacent repeat order | Keep counts, exact losses, weights and phase fixed; compare three .25 losses consecutively versus spaced apart. Unweighted stateless scoring sees identical distributions. |
| Phase reassignment | Swap where four weak decisions sit, holding the full loss multiset and phase sizes fixed. A global unweighted scalar cannot respond to the reassignment. |
| Volatility reassignment | Keep the same move losses and weight multiset but move high volatility from a damaging decision to a zero-loss decision. Requires reproducing how the compared method obtains the volatility input. |
| Whole-vector duplication control | Replicate the complete eligible sequence and its phase mix. No selected hypothesis changes in this controlled example. A real-game discrepancy could mean unheld inputs or a missing mechanism. |

These are isolating counterfactuals; appending moves can alter search and termination context in real games, and not every pair can be matched. Inactive/forced-only groups and hidden special labels require separate treatment.

**Priority rule.** For each contrast compute the closed predicted interval of displayed difference A−B, propagating the declared synthetic loss uncertainty (±.002 for nonzero values; exact zero only in fixtures) and one-decimal rounding (±.05 per score). For each pair of hypotheses, count it as separated only if bands are disjoint. The buffered plan requires an **additional .50 point gap** beyond those bands. Greedily choose maximum newly separated pairs per difficulty unit, tie-breaking by the smallest new gap and then stable ID. Difficulty 1–3 is an illustrative ranking penalty, not a measured acquisition cost. In the synthetic menu, the buffered order selects floor, forced, end padding, Book, concentrated loss, repetition and phase reassignment, separating 66/66 pairs. Without the buffer the nominal menu needs six contrasts; its smallest new gap is only .010 points, too fragile for practical priority. The remaining volatility example is a fallback when a selected matched pair is impossible. **Replace the feasibility/cost and uncertainty assumptions before using this order for real collection, without tuning against the locked holdouts.**

**Acceptance.** Compare the recorded displayed A−B to the predicted closed interval after including input and both display errors; don't count rounding a second time. At the boundary retain a candidate. If more than one remains, choose another matched test; if none remains, report unmatched model/input assumptions, not an exact extraction. If reference input noise is unbounded/unknown, eligibility cannot be verified, or recurrence membership crosses its threshold within the input interval, mark non-identifying. Keep both sides of each completed game together for held-out inference.

## Two orthogonal tests

- **Aggregation without per-move inputs, conditional on group consistency.** If reported phase accuracies 95/70/55 correspond exactly to phase counts 5/10/5, a common unweighted power-mean rule predicts displayed overall in **69.73–69.93**, **71.71–71.91**, **72.40–72.60** for p=−1, .5, 1, respectively, with one-decimal input and output rounding. A hypothetical displayed 71.8 constrains p to approximately **.419–.566** within [−3,3] under that rule. This recombines powers and uses the monotonicity of generalized means; equal phase scores carry no exponent information. Control uniform weights, identical phase and overall move inclusion, unchanged transform and floor; otherwise the bound does not apply.
- **Saturation versus raw CP, classification only.** Keep a 240-centipawn loss fixed: central +120→−120 versus tail +680→+440. Under ±1 cp per input, the fixed centered .005 logistic predicts Expected Points losses about .291/.067, which the published ordinary bands call Blunder/Inaccuracy. The capped raw CP probe gives .240/.240 (Blunder/Blunder); synthetic near-saturated WDL gives .300/.000 (Blunder and Best-or-Excellent evidence). WDL values here are designed examples, not Stockfish measurements. Require same rating/profile, mover perspective, exact bounds and no special-label overlay. This contrast does not identify the CAPS2 transform or aggregation merely by matching grades. See the [official Expected Points bands](https://support.chess.com/en/articles/8572705-how-are-moves-classified-what-is-a-blunder-or-brilliant-etc).

No fresh reference measurements build or validate this slate. It does not justify any production changes or claim exactness, including if multiple parameterizations agree on all synthetic inputs.

## Reproduce

```sh
node research/game-review/provider-accuracy-replay/active-discriminators.mjs
```

The script has no dependencies, requests, disk reads or model fitting. Inline assertions check dilution/exclusion and ordering controls, rank reversal, phase bounds and full-vector replication. Output is a synthetic signature matrix, hypothetical rounding bounds, buffered priority order and two non-aggregate demonstrations.
