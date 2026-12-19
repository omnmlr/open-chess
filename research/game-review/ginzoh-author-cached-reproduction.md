# Ginzoh author cached-analysis reproduction

Primary repository: [Ginzoh/chess-review](https://github.com/Ginzoh/chess-review). Fetch these Git blobs (not current unpinned files):

| Input | Git blob |
|---|---|
| scripts/accuracy-lab.mjs | 6f39bb7810f373b9cc2d185d439d745bb12a7544 |
| public/js/analysis.js | 68ba23800aa62da538e93c130a86d286a42f2288 |
| scripts/data/calibration-moves.json | 740f79cd11298af5a82be7364f66efa58c042c2c |
| scripts/data/mated-moves.json | d0ed0bd30a7419ca6e8dfefe438cca107cd9e27b |

Executed the audited author script's cached-data scoring path in an isolated JS evaluator, retaining the scorer, regressions, models and comparisons unchanged. Adaptation only: use in-memory reads for the two cached input files, capture stdout, stub engine/refresh operations to throw, and bind the exact pure public cpToWinPercent function from the identified dependency, replacing the import when enabling the optional scale branch. No downloaded package, CLI engine, network, or refresh was executed. There was no rerun of the raw games/engine; the result is a cached benchmark reproduction. An ordinary source checkout with those exact files and audited upstream dependencies can run the author's CLI without --refresh; see author script for flags. Do not drop or edit the cache to compare these results.

| Candidate | 68 calibration sides: Pearson r | Calibration residual (author metric) | Featured mapped [White, Black] | Differences vs reported [69.2,53.0] |
|---|---:|---:|---|---|
| Best according to author ranking, sane k=3 miss=25 c=.0435, mean | .969 | 5.6 | 85.7, 70.5 | +16.5, +17.5 |
| Shipped matedCap80, mean | .965 | 6.0 | 85.0, 61.4 | +15.8, +8.4 |
| Uncapped k=4 miss=25, mean | .966 | 5.9 | 85.0, 68.2 | +15.8, +15.2 |

Shipped fitted slope/intercept: 1.9441 and -93.501. On the author's separate 30-game mate sweep, uncapped MAE is not printed by the script: bias +2.7, RMSE 4.8, 1/60 over 10 points. Cap80: +1.4, RMSE 4.5, 1/60; cap90: +2.1, RMSE 4.4, 1/60. Do not directly compare these RMSEs with a separate experiment's MAEs or their divergent engine inputs. Both example and mate sweep were visible in author evaluation, so they are not new blind validation. This reproduces the author's actual executable scoring experiment, not Chess.com scoring internals or its official score generation.
