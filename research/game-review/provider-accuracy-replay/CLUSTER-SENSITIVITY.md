# Is the frozen scoring error driven by a few games?

This is an offline sensitivity analysis of the frozen centered model in [the replay](README.md), not another calibration or evidence of the provider formula. It reuses the same four pinned public-source blobs and the fixed game/player-separated splits. No new archive requests, search runs, candidate selection, or refits. Both sides always travel together. The baseline is the **cached-win RMS proxy**, not the OpenChess native WDL engine path; the locked training-mean constant is a secondary, deliberately simple comparator.

## Paired results

Point estimates and 95% percentile bands from 20,000 whole-game paired resamples. A positive MAE gain means less absolute error for the candidate. A positive bias means scores higher than the recorded target.

| Result (accuracy points) | 14 miniature holdouts | 30 checkmate transfers |
|---|---:|---:|
| Candidate MAE | 8.47 [4.72, 12.95] | 7.37 [5.48, 9.51] |
| Candidate signed bias | +6.71 [2.51, 11.65] | +6.55 [4.38, 8.93] |
| MAE gain over cached-win RMS | 19.18 [14.70, 23.45] | 16.35 [14.21, 18.39] |
| MAE gain over locked train mean | 14.03 [10.43, 17.92] | 2.49 [0.56, 4.40] |

The candidate improved MAE versus the cached-win RMS proxy on every game in these two cohorts. That comparison does not certify low absolute error: the candidate remained optimistic on 12/14 miniature games and 26/30 checkmate games, using the mean of both signed side errors to determine direction. The smaller margin against a constant on the checkmate cohort is important context.

## Can one or two games explain the optimism?

| Exact deletion sensitivity | 14 miniatures | 30 checkmate transfers |
|---|---:|---:|
| Bias after removing any one game | +5.02 to +7.53 | +5.95 to +6.91 |
| Bias after removing any two games | +3.43 to +8.38 | +5.41 to +7.21 |
| MAE after removing any two games | 5.48 to 9.55 | 6.29 to 7.80 |
| Share of absolute error in two largest-error games | 44.5% | 20.4% |

Thus the longest or most difficult outliers can influence a small cohort, but removing even the two most favorable games to remove does not eliminate the optimism. These deletion checks are sensitivity analysis, not permission to trim the benchmark or alter the frozen model.

A name-overlap audit found 28 distinct recorded participant names in the miniature holdout; none repeat there. The mated transfer has 48 distinct names, 12 repeated, yielding 18 connected components of games through shared case-folded names (largest component: two games). As a sensitivity test, resample those 18 components and weight each draw by the total games actually drawn. With 20,000 resamples, the reported bands are bias **[+4.11, +9.07]**, MAE gain versus cached-win RMS **[13.85, 18.64]**, and MAE gain versus the frozen training mean **[0.32, 4.41]**. Removing any two whole components still leaves bias **+5.29 to +7.63**. Case-folded names are not an independent identity guarantee, and these diagnostics do not account for further shared opening, provider-source, or selection effects.

The source-reported accuracy and cached depth-12 inputs are not the provider's same-search engine inputs. These are descriptive conditional resampling bands from small selected cohorts, not random-population intervals, calibrated confidence in a proprietary formula, per-move agreement, or proof of fit to typical finished games. The same-direction bias at both lengths and the survival of the bias after deletions prioritize identifying mismatched search/eligibility or moving beyond this fixed shape over blaming a couple of outliers.

## Reproduce

Use the four public pinned inputs from [the adjacent README](README.md), then run from the repository root:

```sh
node research/game-review/provider-accuracy-replay/clustered-sensitivity.mjs INPUT_DIR
```

The script checks Git blob identities, enforces the original split and cross-cohort game/player nonoverlap, and asserts that both frozen MAEs reproduce the previously published values. Seeds and resample counts are emitted alongside aggregate-only results. The core was run offline in an isolated JavaScript runtime on those same inputs.
