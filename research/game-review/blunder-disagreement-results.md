# Localizing Blunder disagreements on exact native review receipts

## Scope

This follows the [frozen protocol](blunder-disagreement-protocol.md), commit `d660967`, with no changes to its selection, specified calibration threshold grid or metrics. Reused the existing 35 anonymized games, 70 distinct accounts (source selection audit), native 8k-node exact rows, and the separately built unmodified WintrChess library at `626872da98c2c74a1eae1f6126dea0be60d91b44`. The output is aggregate only. The Wintr comparator uses its **numeric WPL band**, not its full stateful move classifier, Book or special categories. No new provider request, scoring run, app integration, raw games, private data or upstream library redistribution. The selected games/samples are not a representative population or official accuracy benchmark.

## Where the disagreement occurs

| Classification | Total comparable plies | Explicit source Blunder / explicit error glyphs | No error glyph | No matched source eval pair |
|---|---:|---:|---:|---:|
| Both Blunder | 86 | 60 / 86 | 0 | 0 |
| OpenChess only | 147 | 5 / 118 | 29 | 0 |
| Wintr numeric band only | 23 | 20 / 22 | 1 | 0 |
| Neither | 1,524 | 17 / 201 | 1,279 | 44 |

A comparison to historical Lichess error glyphs means agreement with a distinct engine-derived labelling source, not independent coaching truth. Missing glyphs are not confirmed non-blunders. This table is not speed/latency or product accuracy.

- **OpenChess-only changes cluster in non-extreme material contexts.** 117/147 have root CP strictly between −150 and +150, 30/147 between +150 and <+400. By same-root *best versus recorded played move* CP gap, 94 are >50–150, 52 >150–300, and 1 ≤50. No OpenChess-only disagreement is >300 CP. 141/147 used a retained common exact score frame (93 with depth 6–9, 48 deeper), so a missing/common-frame label alone doesn't explain them. On overlapping explicit source labels, the bulk are lesser error glyphs, not evidence that those moves were sound.
- **Wintr-only changes often expose WDL saturation or a materially large CP swing.** 19/23 are CP→CP and every one has >300 CP loss; 16/19 carry the explicit source Blunder glyph, 2 lesser glyphs and 1 none. The other 4 are CP→mate, each with an explicit Blunder glyph; 3/4 have traceable rule-supported mixed-depth immediate-mate context. General mate availability and the legality of unseen alternatives aren't preserved in this ledger; don't infer absence of mating possibilities from missing flags.
- **Already-losing contexts need nuance.** 14/23 Wintr-only have best WDL expected points ≤.05, but their root CP is still in (−400,−150], not ≤−400; 12 have an explicit source Blunder glyph. Seven are in a root with CP ≥+400 and WDL ≥.95, with six explicit source Blunder glyphs. No disagreements from either Blunder category occurred at root CP ≤−400 (197 measured positions in the earlier benchmark). WDL saturation and a practically hopeless position might correlate, but the first is observable model behavior, not proof of the second for a human player.
- **Coverage, not extrapolation.** Blitz OpenChess-only/Wintr-only 84/9; rapid 63/14. The mean-rating bands 600–1599 and 1600–2600 yield 78/8 and 69/15 respectively. Sample sizes and composition differ; those counts do not calibrate Elo effects. Refined coverage, depth, legal-count and length denominators appear in the receipt. Best-versus-played gap is not a top-two root gap; neither rank separation nor player reasoning is measured.

## Prespecified neutral challenger

CP→CP, eligibility held constant. Midpoint of locally emitted WDL loss and an independently published Lichess-style sigmoid applied to the same exact mover-relative CP pairs; choose one threshold from the declared grid using July and September games, then evaluate November. The frozen source selection audit supports disjoint observed account labels across all games, not person-level identity. The threshold reached the grid ceiling .30, a calibration boundary warning, not a cue to tune a new grid on November. July+September: 23 games, 1,120 exact CP rows, 249 explicit error glyphs; November: 12 games, 585 exact CP rows, 162 explicit glyphs (41 Blunder, 121 less severe).

| November method | TP / FP / TN / FN against explicit glyph categories | Precision | Recall | Balanced accuracy |
|---|---|---:|---:|---:|
| OpenChess current class | 26 / 58 / 63 / 15 | .310 | .634 | .577 |
| Wintr numeric band | 30 / 10 / 111 / 11 | .750 | .732 | .825 |
| Preregistered midpoint + calibrated threshold | 24 / 23 / 98 / 17 | .511 | .585 | .698 |

Paired game-resampling 95% descriptive intervals for midpoint balanced-accuracy gain: +.077 to +.168 relative to OpenChess, −.192 to −.065 relative to numeric Wintr WPL. This is a within-selected-cohort calculation over 12 clustered games; prior exposure to reported aggregate data and the same provenance/annotation dependency limit inference. There is no measured near-perfect precision here; none of these methods is independently qualified for official Chess.com parity.

**Decision guidance:** Preserve actual mate/draw facts independently of scoring. Investigate two discordance bands in a genuinely fresh, independently labeled replay before changing defaults: (1) WDL blunders with a modest same-root CP loss despite a common exact frame, where a second-depth or neutral displayed uncertainty gate may reduce overselling the label; (2) a heavily WDL-saturated state with a very large CP drop or verified mate opportunity, where an independently phrased tactical outcome can be important despite little WDL change. Measure the two behaviors separately; forcing an extra severity label onto already-hopeless games or inheriting the entire numeric Wintr rubric is not supported. The neutral midpoint is a useful mechanism probe, not the best observed class and not a release candidate.

## Reproduce

```sh
node research/game-review/blunder-disagreement.mjs /path/to/built-unmodified-wintr-source | diff - research/game-review/evidence/blunder-disagreement.json
```

The compiler uses Node 24 and the same separate Wintr setup as the [first comparator](wintr-comparator-control.md). All direct outputs are anonymized aggregate distributions.
