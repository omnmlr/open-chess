# Scoring reconstruction references: second search pass

This note records primary-source leads and a narrow executable calculation, not a recovered Chess.com classifier. Keep provider agreement, adjudicated chess correctness and prediction of human outcomes as separate targets. Compare all candidates on identical positions and engine evidence before comparing how their default engines behave. Do not tune on the reported discrepancy game.

## Newly checked projects

| Project and pin | Verified implementation or source lead | Comparison and reuse limits |
|---|---|---|
| [ChessLens Core](https://github.com/SailingSF/chesslens-core/tree/ec309617b6027f096d70c9bf2ada934efdce4b10) | [Actual expected-points implementation](https://github.com/SailingSF/chesslens-core/blob/ec309617b6027f096d70c9bf2ada934efdce4b10/analysis/expected_points.py), [parameters and historical tuning notes](https://github.com/SailingSF/chesslens-core/blob/ec309617b6027f096d70c9bf2ada934efdce4b10/config/classification.py), [optimizer](https://github.com/SailingSF/chesslens-core/blob/ec309617b6027f096d70c9bf2ada934efdce4b10/tests/optimize_classification.py). Implements rating-scaled sigmoid, known cutoffs and additional contextual rules. Tuning notes report a 796-game corpus and about 46,000 comparable moves. | README's Stockfish 16.1 / 1M-nodes calibration and later configuration notes are not the same as current official server settings. The 70.67→72.72% in tuning notes is author-reported in that specific sweep, not independently held out or near-perfect agreement. No top-level LICENSE or LICENSE.md at this pin; do not vendor. No provider records or browser capture program executed. |
| [Chess Detective](https://github.com/Prabhav-Agarwal/Chess-Detective/tree/acc015672155a3b2cfce81fabdd16cdd1b433697) | Confirmed top-level MIT license. [Actual classifier](https://github.com/Prabhav-Agarwal/Chess-Detective/blob/acc015672155a3b2cfce81fabdd16cdd1b433697/src/scripts/services/classifyMovesService.js) grades expected-score loss and adds board/PV-based Book, Great, Brilliant and Miss checks. README distinguishes its Lichess-based game accuracy from classifications. | No official score provenance established. Can be studied and tested on offline completed-game fixtures. Do not infer benchmark agreement from the README. |
| [jupiutrera/open-chess](https://github.com/jupiutrera/open-chess/tree/6a5b0d7dead5da5f19e887094b5f727ab69fd527) | Confirmed GPL-3.0. The project's review docs point to `src/features/review/classify.ts` and separate Book, Forced, Brilliant, Great and Miss. | Independent comparison only; no GPL code added to OpenChess. |
| [ritstar/chess-game-review](https://github.com/ritstar/chess-game-review/tree/c5b3fc7415cb5d7490542cf849877b217c51b977) | Confirmed GPL-3.0. README describes browser Stockfish 17 and expected-points classification bands. | Documentation-level lead; exact special-case behavior has not been tested here. |
| [cooperbuilds/chess-game-analyzer](https://github.com/cooperbuilds/chess-game-analyzer/tree/ddcb10d05f222ebfaad99142de28696e4a9aa100) and [albinsfcc/chess](https://github.com/albinsfcc/chess/tree/6881a9b5f7fe7859629e3122dbc8489b23fdbd6b) | Pinned repository candidates for alternate expected-loss and accuracy aggregation. | No reuse or source licensing assumed; do not rely on claims until implementation and permissions are checked. |

## Actually reproduced: ChessLens base curve sensitivity

The published component is a centipawn sigmoid with rating-dependent steepness. Independently evaluated the mathematical transform and published base classification cutoffs; no ChessLens program, reference importer, server, player record, endpoint/PV adjustments, or special moves were run in this calculation. Inputs are invented numbers in the mover's perspective, not actual verified games.

| Best → played cp | 900 | 1254 | 1500 | 2000 |
| --- | ---: | ---: | ---: | ---: |
| 0 → −50 | .03910 Good | .04154 Good | .05498 Inaccuracy | .07061 Inaccuracy |
| +600 → +550 | .01905 Excellent | .01864 Excellent | .01499 Excellent | .01006 Excellent |
| −550 → −600 | .01905 Excellent | .01864 Excellent | .01499 Excellent | .01006 Excellent |
| +170 → 0 | .13015 Mistake | .13789 Mistake | .17934 Mistake | .22447 Blunder |

Reproduce using (s(x)=1/(1+e^{-x})), (k(r)=.00368[.85+.70s(.01(r-1500))]), and (EP_{loss}=s(kc_{best})-s(kc_{played})) with the pinned base cutoffs. The numeric distinction shows why rating and saturation can change categories even at a fixed centipawn drop. It does not show that rating scaling improves generalization, reproduces CAPS2, or correctly turns specific moves into Miss/Brilliant/Great.

## Acceptance for a reconstruction claim

- First report exact provenance independently: published documentation, observed delivered client behavior, or implementation verified from authorized artifacts. Full Game Review and game-over Quick Analysis are different reference modes. Do not mix engine versions, strength or review mode.
- Build a table of best vs played mover-perspective engine evidence with legal terminal/forced labels and confidence. On each frozen data split, apply the current scorer, a Backrank-style aggregation with its free parameters explicitly marked, and actual executable baseline comparators. Report error, bias and correlation for per-player/game scores; coverage, per-category precision and recall and confusion matrix for moves. Comparable held-out reference labels are a precondition for a parity claim.
- Keep authorized provider labels and files in the approved private workspace unless distribution is specifically permitted. Report only the approved aggregate or de-identified evidence. An ordinary finished-game side or independently authored fixture is not an official Chess.com review label.
