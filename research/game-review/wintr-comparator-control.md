# WintrChess library comparison on authored controls and existing native receipts

## What ran

The external comparator was [WintrChess library v1.2.11, commit 626872da](https://github.com/WintrCat/wintrchess-lib/tree/626872da98c2c74a1eae1f6126dea0be60d91b44). The standalone library is AGPL-3.0-only, distinct from the original GPL-3.0 WintrChess site repository. Its README explicitly says this library is not used by the live site. The original source, dependency set, and build configuration were inspected; the unmodified pinned library was built separately with locked dependencies and lifecycle scripts disabled. The comparator ran in a child process with an allowlisted environment, no provider/game requests, no API key, no coaching module imported, and no upstream code, dependency, or bundle added to OpenChess. Upstream lock SHA-256: `125a841cac58d37ce9183c5a9e12eca141624d55d4c13ccb68e70fb77dfc24b4`.

Source of the observed semantics: [top-level classification order](https://github.com/WintrCat/wintrchess-lib/blob/626872da98c2c74a1eae1f6126dea0be60d91b44/src/classify/classify.ts), [construction of before/after context](https://github.com/WintrCat/wintrchess-lib/blob/626872da98c2c74a1eae1f6126dea0be60d91b44/src/classify/lib/classify-context.ts), [expected-score transform](https://github.com/WintrCat/wintrchess-lib/blob/626872da98c2c74a1eae1f6126dea0be60d91b44/src/engine/lib/analysis.ts), [thresholds](https://github.com/WintrCat/wintrchess-lib/blob/626872da98c2c74a1eae1f6126dea0be60d91b44/src/classify/lib/wpl-classify.ts) and [prior-move Miss condition](https://github.com/WintrCat/wintrchess-lib/blob/626872da98c2c74a1eae1f6126dea0be60d91b44/src/classify/lib/classifications/miss-move.ts).

## Full classifier: 16 authored controls

The boards and played moves are legal. The numerical engine-shaped inputs are authored independently to isolate rules, not actual engine evidence, actual games or proprietary Chess.com labels. The optional prior opponent loss is a deliberately injected scalar, not recorded history. Where the API requires a nonterminal post-move line, its first legal reply is merely a syntactic adapter and is never characterized as played, best or forced. The genuine terminal control has no reply and supplies none. Opening-book lookup is disabled for these controls. This minimal input is not a suitable test of special Brilliant/Critical detection (no comprehensive candidate lines).

* 13 controls received a substantive class from both engines; seven agreed after mapping Wintr Okay to OpenChess Good. This is a deliberately selected stress set, not an accuracy measure.
* Forced differs by **which board** is inspected. The OpenChess rule asks whether the mover had one legal choice. In this pinned Wintr implementation, the argument comes from the already-advanced current context and the predicate counts legal choices there. The mirrored legal controls prove the distinction: the `1→42` case came back OpenChess Forced / Wintr Best; the `44→1` case came back OpenChess Best / Wintr Forced. The label does not establish that the mover lacked a choice; the result is verified implementation behavior, not a claim about the developers' intent or their live site.
* Dropping a legal mate in one changes Wintr Blunder to Miss when the same control supplies previous-opponent loss of 0.5. OpenChess reports Miss in both because legal immediate mate and meaningful WDL loss are present. Without a mating proof, Wintr's stateful Miss can differ from OpenChess Blunder even with the same injected loss history. The Wintr condition requires prior loss above its inaccuracy threshold and current loss between 70% inclusive and 140% exclusive of that prior loss.
* The supplied longer mate control remains Excellent in both, with zero estimated outcome drop. The genuine final mate produced no ranked Wintr class because the top-level API required a post-move line that cannot exist. Do not invent a reply to avoid that failure.
* At two already-losing score pairs, the labels were Good/Mistake and Excellent/Excellent. Missing OpenChess WDL and bounded evidence remain OpenChess Unclassified even when the scalar Wintr input still accepts an evaluation.

## Exact numeric WPL lane: 35 frozen native games

This lane reuses the repository's [frozen native study](accuracy-reference/accuracy-reference-results.md), based on independently selected CC0 Lichess archive data, with the existing anonymized compressed ledger, engine SHA and source pins verified by that study. No raw games were retrieved, no new native engine was run, and no anonymized per-game keys or numerical per-game rows are exported here. Of 2,005 recorded half-moves, 1,780 non-forced, accuracy-eligible rows provide comparable exact native Stockfish 19 score pairs from the same root. Each passed the same best-versus-played numeric input to the pinned WPL functions. White-centric conversion was explicit for Wintr, while OpenChess's stored loss is mover-relative WDL expected points. This applies **only** the Wintr logistic conversion and WPL bands, not its full classifier (this ledger has no move IDs, positions, legal reply lines or previous-opponent state). In particular, Best in the WPL lane is just a scalar cutoff and a zero mate-pair WPL does not execute the full mate-distance branch.

| Scope | Rows | Same normalized class | Mean Wintr loss minus OpenChess | Mean absolute gap |
|---|---:|---:|---:|---:|
| All exact pairs | 1,780 | 1,072 (60.22%) | −2.714 pp | 4.861 pp |
| cp→cp | 1,705 | 1,031 | −2.928 pp | 4.962 pp |
| Root cp ≤−400 | 197 | 135 | +1.222 pp | 1.222 pp |

OpenChess labeled 233 Blunders; Wintr's numeric bands labeled 109; 86 overlapped. For cp→mate, 4 OpenChess Excellent rows map to WPL Blunder. Neither classifier emitted Blunder among the 197 already-losing positions, and the mean direction in that small subset reverses versus the overall result. These aggregates measure definitional disagreement on a particular bounded native selection, not correctness or human win-probability calibration. There is no official Chess.com reference-label accuracy, classification precision/recall, demonstrated Elo or optimizer claim.

## Reproduction and decision

From a checkout with OpenChess dependencies installed, use an independent upstream checkout; do not install Wintr in OpenChess or run a coach:

```sh
git clone https://github.com/WintrCat/wintrchess-lib.git /path/to/wintr-source
git -C /path/to/wintr-source checkout --detach 626872da98c2c74a1eae1f6126dea0be60d91b44
(cd /path/to/wintr-source && pnpm install --ignore-scripts --frozen-lockfile && pnpm exec vite build)
node scripts/compare-wintr-authored.mjs /path/to/wintr-source | diff - research/game-review/wintr-comparator-control.json
```

Do not port another classifier's defaults, post-move Forced predicate or unqualified Mate scores. For a subsequent held-out experiment, estimate the effect of prior-opponent loss on Miss on truly adjacent independently scored decisions while reporting an exact-mate rule as a separate observation; keep bounded/unknown unavailable. Preserve same-root WDL as its own basis until representative human-outcome and reference-label evidence justifies alterations. No production change.
