# Independent annotated Lichess-style comparison: native result

**Completed December 18, 2026, 10:40:56 WAT.** This follows the predeclared protocol and immutable 35-game cohort selected before any new engine scoring (selection row SHA 0195a24effcc54878b5125d77a4bd2b3c8e6e95ebe970da2efda4fd4245adcbd). No new provider requests, paid services, source downloads or tuning. No official Lichess or Chess.com metric parity, human winning-probability calibration, demonstrated rating or cheating judgment is implied.

## Native evidence and coverage

Exact Stockfish 19 binary SHA 0f83d24cc46d2c66c60f16001af5444873bc112b7d028594513426894c12da19. Current checkout at execution 591af60f51746f50083ff517e161ad2e69758b4d had byte-identical five pinned analysis sources from the protocol. Sealed scripts predated scoring. At most 8,000 requested nodes per same-root search, retaining verified exact/common frames and independent rule-based immediate-mate evidence; no additional Great/Brilliant verification searches. One bounded process at nice +10. No failed batches, no repeated/duplicate plies.

| Quantity | Observed |
|---|---:|
| Frozen games; distinct participants | 35; 70 |
| Played / attempted / measured half-moves | 2,005 / 2,005 / 2,005 |
| Actual engine searches | 3,213 |
| Requested / reported engine nodes | 25,704,000 / 25,503,043 |
| Native scoring elapsed | 152.151 s |
| Source observed post-move evals | 1,996 |
| Source adjacent observed pairs | 1,961 |
| OpenChess eligible scored decisions | 1,786 |
| OpenChess forced / unclassified | 22 / 197 |
| Matched source+OpenChess eligible decisions | 1,742 |
| Source-only / OpenChess-only matched-scope exclusions | 219 / 44 |

No source initial eval is supplied in the PGN and nine final source tags are absent. Neither is imputed in the primary comparison. Local coverage excludes forced and unavailable/unclassified results instead of replacing them with zero loss. All 219 reference-only pairs come from local forced or unclassified decisions; 44 local-only are missing source adjacency. All 70 sides have at least five matched choices, but local scored coverage varies from 66.67% to 100% (mean 90.20%).

## Primary descriptive loss comparison

Paired source loss is a change in logistic White-centric centipawn win percentage, transformed to mover perspective from historical *post-move* source evaluations. Local loss is a change in same-root bounded Stockfish WDL expected points between returned best and played candidates. They are distinct quantities, not two direct measurements of the same probability.

For 1,742 matched choices:

| Metric | Result |
|---|---:|
| Mean reference loss | 4.7467 percentage points |
| Mean local expected-score loss | 7.4919 pp |
| Mean signed local minus reference | +2.7453 pp |
| Mean absolute gap | 5.5963 pp |
| Median absolute gap | 1.0418 pp |
| Spearman rank association | 0.6507 |
| Equal-game mean signed gap | +2.8836 pp |
| Equal-game percentile-bootstrap 95% interval | +2.0914 to +3.8254 pp |
| Equal-game mean absolute gap | 5.5981 pp |
| Equal-game percentile-bootstrap 95% interval | 4.7862 to 6.4035 pp |

The percentile bootstrap merely resamples these 35 selected games (1,000 draws, fixed seed), not a confidence interval for all Lichess players or official metrics.

At common *loss* thresholds, not source label equivalence:

| Threshold | Both | Source only | Local only | Neither |
|---:|---:|---:|---:|---:|
| ≥10 points | 160 | 73 | 143 | 1,366 |
| ≥20 points | 78 | 20 | 155 | 1,489 |
| ≥30 points | 50 | 6 | 138 | 1,548 |

Source cp→cp 1,656 pairs produce mean absolute loss gap 5.769 pp; 19 cp→mate pairs produce 10.137 pp. Four mate→cp pairs average 0.472 pp absolute and 63 mate→mate pairs 0 pp. The small mate subgroups are descriptive only. Blitz has 874 matched pairs (MAE 5.678 pp); Rapid 868 (5.514 pp). The 18–34/35–69/70–100 ply bands have 285/573/884 matched decisions and MAE 4.890/6.519/5.226 pp, respectively.

Historical PGN SAN error glyphs are not independently adjudicated truth. Of 102 matched PGN blunder glyphs, OpenChess baseline labels 65 blunder, 3 mistake, 3 inaccuracy, 2 good, 28 excellent and 1 best. Of 1,315 without a source error glyph, local labels include 29 blunders, 25 mistakes and 46 inaccuracies, alongside its other choices. This does not imply that every move with no source glyph is good or that the engine classification is correct on every disagreement; annotation provenance, depth and calibration differ.

## Aggregation and metric differences

All 70 sides have a secondary reference-style volatility/harmonic score over the available contiguous annotation prefix, using explicitly assumed legacy +15 cp initial (not observed). The ordinary product score remains its independently defined RMS expected-score preservation.

| Side-level difference (local minus reference) | Mean signed |
|---|---:|
| Actual local full-game RMS vs reference-style weighted/harmonic | +7.25 accuracy points |
| Matched decisions: local RMS vs reference-style weighted/harmonic | +8.42 points |
| Matched decisions: local RMS vs reference loss with same RMS aggregation | −7.91 points |

The reversal demonstrates why the numerical accuracy scores are not interchangeable: both the input-loss transformation and aggregation influence the number. In the 22 short-game sides, full local vs reference-style difference averages +9.13 points; in 24 middle-game sides +7.92, and in 24 long-game sides +4.86. These are selected-length comparisons, not evidence that short games imply stronger play. Source-style inclusion of locally forced moves raises the average by 0.73 points for the 15 affected sides; this reinforces the product's deliberate distinction between forced moves and eligible decisions. Changing the reference's assumed initial cp to zero changes absolute mean side score by 0.049 points; population-versus-sample SD changes it by 0.275 points (max 2.149). Neither reconstructs the actual missing initial score or guarantees parity with the server's historic implementation.

### Supplemental diagnostic

After the fixed primary comparison, a descriptive diagnostic (no new engine search or fitted parameters) isolates exact cp→cp source and local cp pairs. On the 1,650 affected matched decisions, applying the **same** reference sigmoid to local same-root cp estimates gives a signed gap of −0.057 pp against source post-position cp-reference loss and a 2.031 pp absolute gap. Changing only the local probability transform to its actual WDL expected-score loss gives +3.053 pp signed and 5.097 pp absolute gap. Thus the transform difference accounts for much of the numerical gap in this subgroup; source-versus-local input differences remain substantial in individual cases. This is exploratory description, not an intervention estimating causality or a correctness benchmark.

For example, anonymous game key aa1758c0… ply 55: reference cp +198→−66 gives a 23.5-point loss, while local exact common frame depth 10 +196→−129 yields 91.2 expected-score points. Both detect deterioration but their probability mappings/inputs differ. In key c6db1fde… ply 26, source White cp +201→+199 implies no Black mover loss; local common exact frame depth 7 from Black's perspective +3→−225 gives a 50-point loss. This is an input-search disagreement, no definitive correctness conclusion. A disagreement in the opposite direction, key 71c5975e… ply 52 Black: source +132→White mate in 2 gives 35.6 reference points, while local Black −191→mate against in 2 gives only 0.4 WDL expected points; the local model is already saturated against that side. A label such as excellent here means preserving practically no remaining expected points, not a human-quality endorsement. Mate threats and tactical evidence should remain separately explained.

## Product implications

Keep the explicit distinct OpenChess accuracy basis, coverage and explanation. Do not retune the current loss thresholds merely to mimic this annotated source; no official labels or external accuracy values are ground truth, and the PGNs are a selective nonrepresentative subset. This result supports meaningful directional association but also proves users should expect differing numbers. Highlight outcome-sensitive local metrics and separate tactical facts (especially when a game already has a decisive evaluation), so a move retaining a lost position does not read as a universal judgment of move quality. No numeric demonstrated-game-Elo claim is qualified by this study.

## Reproduce and inspect

The frozen protocol, selector and scorer/summarizer (sealed before execution at a8dcfb7) are in this directory. Use exact retained public prefix/decoded hashes, pinned product sources and approved engine. The scorer requires explicit authorization flag. The independently derived score must not be named an official Lichess score.

Final JSONL receipt contains only anonymized game hashes, numeric source and engine receipts, scopes, categories and resources; no user names, raw game IDs, FENs, SAN, UCI move strings or PGN records. Its raw SHA256 is 3e9601a2abcb95dc453bca58a6d7f22a89f41ab592c2f834ed44952b92534185; deterministic gzip SHA256 55db8ea53b92c003f43fe48f38341e22d5ce738004f4cd39756f7626b1583fd1. Complete summary JSON SHA256 cac79309f0c711c1ce66cbf317fd714a78777a4cf67fffe8c7a1749c536e7803. Run receipt SHA256 7604e08db2d9541434785229d2d6f35052f2298393ccffed7723e34d46b6bb38. The supplemental diagnostic script SHA256 5b36044c74440b9b0151021237e78e6a80c95bcd3e8095e22b7cef2cd97d8e6b and result SHA256 75f0860c167e63e3b7db49a0277e65b11c2f50101c09f467d6122fcf07b75575. No new code changes to the consumer product are proposed from this comparison alone.


## Independent full-cohort audit

A separate mathematical reviewer independently replayed all 35 source
games using strict SAN/chess.js (not the selector/frame parser), all
2,005 legal plies, 1,996 exact source post-move annotations, 1,961
adjacent pairs and 450 source error glyphs; nine missing final
annotations were not imputed, and four mate-zero signs were established by
actual checkmate. The 70 distinct normalized identities exclude all 734
prior pilot participants and all 367 prior source frames. This is not a
claim of disjointness from the broader 480-game study.

The reviewer independently matched the frozen hashes, engine/source
provenance, complete compressed ledger, all 1,961 reference scores,
1,780 exact WDL losses and six authenticated identical-return relative
zero losses; all 70 side scores and forced/initial-value/SD sensitivities,
1,742 matched decisions, rank association, thresholds, glyph counts,
fixed game-cluster bootstrap and exact-cp diagnostic. Counts: 22 forced,
197 local unclassified, 219 reference-only, 44 local-only. Zero engine
failures, no new searches or provider requests during independent audit.
No material discrepancy found.

Selected exact-cp arithmetic decomposition is descriptive: historical
post-move source scores and local same-root search scores differ in inputs,
the probability mappings target different constructs and aggregation can
reverse the apparent direction. No official Lichess/Chess.com parity,
human outcome calibration, model ranking, cheating inference, justified
new rating estimate or evidence-driven reason to retune has been established.
