# Frozen-model transfer by stratum

Using the same two pinned mated inputs and acquisition steps as the adjacent README, run `node transfer-strata.mjs INPUT_DIR`. The script emits model minus source-reported accuracy as signed bias, and MAE, both in percentage points. This is not a per-ply label benchmark.

| Stratum | Sides | MAE | Signed bias |
|---|---:|---:|---:|
| All | 60 | 7.37 | +6.55 |
| 36–59 plies | 38 | 5.95 | +4.66 |
| 60–89 plies | 12 | 8.70 | +8.70 |
| 90–118 plies | 10 | 11.17 | +11.17 |
| Blitz | 32 | 5.18 | +3.95 |
| Rapid | 28 | 9.87 | +9.52 |
| White | 30 | 8.01 | +7.00 |
| Black | 30 | 6.72 | +6.10 |

The 300-second clock group (16 sides) gives 6.51 MAE and the 600-second group (26) gives 9.86; pooled chess clock settings, game length and pool are confounded. These are descriptive strata, not independent observations or causal estimates. The two sides per game are correlated; several exact clocks contain only one game. Mate selection and input depth limit external validity. Positive bias means the candidate scores higher than the reported target.

## Prospective non-mate test, not yet run

Use separately published, permission-cleared completed game records that provide separately displayed same-mode Chess.com side accuracy. Fix reference build, strength and collection date; exclude duplicate games and any player seen in either original cohort, all mates, fewer than 30 plies and incomplete records. Keep at least 15 games in each blitz/rapid × 30–59/60+ band (60 total); report all exclusions and do not widen scope once scores are viewed. No comparable new published cohort verified in this pass.

Freeze both scoring rules (native baseline and the existing centered transfer model). Run each completed game with same-root engine pairs at 6k and 16k nodes, one thread, independent engine hash reset per comparison, same binary and nets. Keep fixed opening/forced exclusions and evaluate common exactly scored plies first, then report each lane's actual coverage separately. Use a crossed 2×2 comparison (scoring-rule change at fixed search budget, and budget change at fixed rule), game-block paired 95% bootstrap intervals and per-pool MAE/signed bias. Capture displayed grades separately where available; do not infer them from aggregates. Treat disagreements from provider engine/mode as nuisance, not evidence of a specific formula. Compare against the fixed original training-mean baseline; do not fit on this set.
