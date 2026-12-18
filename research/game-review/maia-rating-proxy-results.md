# Multi-move Maia rating proxy: a predeclared negative result

**Conclusion:** Do not use this estimator in OpenChess. Eight recorded
choices and the rating-conditioned human policy did not support a
sufficiently accurate, calibrated estimate even of reported pre-game
Blitz rating. This establishes no official or intrinsic single-game
rating. The optional local Maia opponent remains useful on its own
terms; the experiment changes no grading, engine or hosted service.

## Frozen experiment and source independence

The [protocol](maia-rating-proxy-protocol.md), committed as `4106bbd`,
and [selector](../../scripts/prepare-maia-rating-proxy.mjs) /
[train-only evaluator](../../scripts/summarize-maia-rating-proxy.mjs),
sealed as `a693f70`, precede new source extraction. The
[anonymized selection](evidence/maia-rating-proxy-selection.json)
(SHA-256 `7393d9eab3bcdc32f48ac6aae4816f7caf5f19c8f4afff4af931bf3d26855860`)
and [independent Python-chess source audit](evidence/maia-rating-proxy-source-audit.json)
were frozen as `50b23e8` before inference and preserved in published
development checkpoint `8895b044` before the cloud rollback.

- Completed Lichess standard rated Blitz from [CC0 monthly archives](https://database.lichess.org/),
  post July 2025 training cutoff and May 2026 checkpoint publication.
  Exactly 104/104 selected games: 48 fit (June), 24 interval calibration
  (August), 32 untouched test (October), 12/6/8 in each of four fixed
  rating bands. Two new requests each returned exactly 4,194,304
  compressed bytes, HTTP 206 with correct Content-Range; the verified
  August prefix was reused. Exact October compressed and earlier
  October/August 2 MB decoded hashes matched the prior diagnostics.
  Each selected August/October record starts after its earlier 2 MB
  decoded sample. Each decoded prefix capped at 12 MB. Source digests
  in the selection file.
- Independent audit: **208 new distinct public participants**, zero
  overlap with 1,694 pilot/broader-study participants and 112 previous
  Maia diagnostic participants (1,806 total distinct excluded identities).
  Other study participants were matched using a private identity-only
  hash deny-set; their rating labels, moves, outcomes and performance
  were not consulted. Only the aggregate deny-set digest is recorded;
  no raw identities or individual identity hashes were published.
  The second parser replayed and verified all games, source ordinals,
  colors, ratings, histories, clocks, exact legal moves and all 832
  new position / 104 opening-family hashes. Minimum observed clock 30 s.
- Actual selected UTC time spans were June 1 00:00:01–00:00:41 (40 s),
  August 1 00:00:00–00:00:54 (54 s), and October 1
  00:00:19–00:01:08 (49 s). These narrow, first-eligible source samples
  are not random population samples. Disjoint dates/participants do not
  cure narrow time slices, length and clock filters, rating stratification,
  matchmaking, rating label noise, source pool or shared board positions
  in earlier model training. Bot-title exclusion does not prove
  unaided human play.

## Original native result and untouched test

The original [observed aggregate receipt](evidence/maia-rating-proxy-original-observed-aggregate.json)
preserves actual native and independent recomputation outcomes before a
managed cloud rollback erased the uncommitted raw model observations.
It explicitly is **not** a reconstructed raw observation or original
summary file. The original complete artifact hashes are retained.

The primary eight-grid likelihoods always condition opponent at 1500 and
know neither participant's actual rating. The separate fixed-1500 and
actual-rating diagnostics are not primary features. Grid-center regression
fits only June via predeclared OLS. Aug is used only for absolute residual
interval calibration, and no test tuning or sample replacement occurred.
This likelihood-weighted score is not a Bayesian posterior: eight
correlated choices are not independent measurements.

| Held-out method (32 games) | MAE (rating points), lower better | RMSE | Mean signed error |
| --- | ---: | ---: | ---: |
| Primary likelihood-weighted center, fit-only OLS | 260.60 | 318.76 | −5.50 |
| Fit mover-rating median (1,710.5) | 293.84 | 342.18 | −0.66 |
| Fixed 1500 literal | 320.47 | 402.08 | −211.16 |
| Fixed-1500-policy mean NLL, fit-only OLS | 293.83 | 364.97 | −22.20 |
| **Opponent pre-game rating, fit-only OLS** | **39.37** | **47.85** | +15.62 |
| Raw opponent pre-game rating (clipped scope), context diagnostic | 39.44 | 49.82 | +15.81 |
| Raw grid argmax, diagnostic | 368.56 | 432.15 | +70.00 |
| Raw likelihood center, diagnostic | 291.98 | 349.97 | +31.35 |

The opponent-only fitted baseline is approximately
`41.21014 + 0.975715 × recorded opponent pre-game rating`, clipped to
the declared range. This knows a separate already-recorded rating; it is
**not** learning playing strength from the subject's moves. Rated Blitz
matchmaking supplies a strong prior in this particular game sample.
A 39-point error here does not demonstrate a 39-point single-game
performance estimate or imply similar accuracy with unmatched opponents,
private games, tournaments or other pools. Reporting an opponent's
actual source rating is preferable to rebadging it as an inferred rating.

The MAE improvement (baseline error minus primary error) vs fit median
was +33.25 points (11.31%), paired game bootstrap descriptive 95%
interval −25.45 to +88.39. Against fixed NLL, +33.23 (−31.44 to
+94.46). Against the strongest opponent-only baseline, **−221.22**
points, 95% interval −281.39 to −161.27. Thus move-policy-only inference
does not demonstrate improvement over the context prior. A combined
opponent-plus-policy model was not predeclared or evaluated; this does
not establish absence of *any* incremental conditional signal. Do not fit
one post hoc on this test set. Game-level bootstrap intervals are
descriptive, not population guarantees.

| Held-out subject-rating band | n | Primary MAE | Primary bias |
| --- | ---: | ---: | ---: |
| 1000–1399 | 8 | 308.48 | +295.98 |
| 1400–1699 | 8 | 198.49 | +64.23 |
| 1700–1999 | 8 | 124.14 | +29.07 |
| 2000–2399 | 8 | 411.28 | −411.28 |

Strong shrinkage at the ends is obscured by aggregate near-zero bias.
Calibration on 24 August records uses the 23rd ordered absolute
residual (369.01); nominal 90% intervals cover only
**20/32 = 62.5%** of October labels. Median width 738.02, range
689.99–738.02. **All 32 abstain** under the prespecified interval
width/flat-grid rule; there is no selective prediction accuracy to
report. Direct prediction errors above are on every test game before
abstention. Full-quota/no-failure gate passed; all six other performance,
comparative, calibration, subgroup and retention gates failed.

Separate actual-rating conditional human-choice NLL on October was
1.57649 vs fixed 1500/1500 1.61163, with actual condition better on
16/32 games. June 1.51796 vs 1.57795, Aug 1.29277 vs 1.38703.
Rating conditioning descriptively affects human choice likelihood;
its improvement does not identify rating, difficulty, reasoning,
quality of play or educational efficacy.

## Original measurement and license boundary

Actual **8,320/8,320** native root forwards, zero failed games.
Maximum observed legal probability mass error 6.66e−16.
Single-thread isolated Linux x86_64 on previously verified official
5M checkpoint/source and CPU dependencies (see the
[immutable source/license/weight receipts](maia-fresh-policy-results.md)).
Original run wall 103.21 s includes model setup, replay/preparation,
warmup and generation; the reported timer stops before raw JSON serialization. Root model forward plus
legal softmax median 11.24 ms, p95 14.22 ms (tokenization and board
reconstruction not in per-forward timer); process peak RSS 304,012 KiB
(~297 MiB). Two-second sampled storage watchdog peak 988,828,150
apparent bytes (~943 MiB), below 1.2 GiB cap, not a hard quota.
No GPU, paid inference, hosted deployment or new cost.

Exact upstream AGPL-associated source and model remain a separate
component. No AGPL-linked wrapper or weights redistributed in MIT
OpenChess. Models use the private one-forward weights-only path,
original tokenizer and exact legal mask, checking every queried legal
vocabulary and probability mass. Actual move probabilities are
computed from logits, never UCI ranks, synthetic CP or outcome WDL.
No production qualification implied.

## Recovery and durable reproduction evidence

The original aggregate is preserved separately because original raw
rows were lost in the managed environment rollback. The frozen
manifest/audit survived remotely. Recovery was authorized only to
repeat the same deterministic model inference; **no source prefix or
identity deny-set was re-fetched**, no records changed, no model
selection or calibration tuning occurred. Reconstructed exact original
private-wrapper SHA-256
`cce2318c4d37f6452691c9c28d629513cfe2e3f03f79bbb0274526a974804471`,
same verified source commit/tree, weight bytes and CPU dependencies.
The recovery completed as follows.

The recovery [native observations](evidence/maia-rating-proxy-native-results.json)
contain all 104 recorded games, eight roots each, and ten actual
policy-log-probability conditions/root. [Recovery provenance](evidence/maia-rating-proxy-recovery-receipt.json)
pins source, same wrapper, model, manifest, audit, dependency versions
and both recovery output digests.

| Native measurement | Original observed run | Exact frozen recovery |
| --- | ---: | ---: |
| Actual completed root forwards | 8,320/8,320 | 8,320/8,320 |
| Failed games | 0 | 0 |
| Max legal probability mass error | 6.66e−16 | 6.66e−16 |
| Model-run wall time | 103.21 s | 90.09 s |
| Per-query forward + legal softmax median | 11.24 ms | 9.94 ms |
| Per-query p95 | 14.22 ms | 12.34 ms |
| Peak process RSS | 304,012 KiB | 303,732 KiB |
| Sampled isolated inference apparent bytes | 988,828,150 | 933,754,771 |

The reinstallation used the same pinned, verified official CPU model
and unchanged upstream source, weight SHA-256 and Python/torch/chess/
NumPy plus transitive dependency versions. Setup sampled apparent
storage peak 1,116,294,141 bytes, below the 1.2 GiB cap. The recovery
used no source-data network calls and no additional model candidates.
The wall-time difference is a cloud-environment observation, not a
performance optimization or hosted latency claim.

The [recomputed summary](evidence/maia-rating-proxy-summary.json) and
[independent standard-library mathematical audit](evidence/maia-rating-proxy-math-audit.json)
verify all 104 games, 3 fit-only OLS models, 8 predictions per held-out
game, per-band errors, all 5 paired bootstrap comparisons, interval
bounds, 20 coverages and 0 retained. **All 97 preserved numeric
aggregates of the original run match exactly (maximum absolute
difference 0)**, including coefficients, MAEs, subgroup errors,
bootstrap bounds and NLL measurements. The recovery gate remains
negative. The recovered native/summary SHA-256 values are respectively
`f0fbcf1066b0f11d1de06b73d8b4250b2f11d94f30185b890a77c6ee0e43df90`
and `d3439f640177dc38226cf5175e766d7ae348195ae5c9fbe11d0b3bc559f66f05`.
They differ from the original lost artifact digests; timing fields are
different, and the original row bytes were lost. This verifies exact
agreement of the preserved **aggregate observations**, not claimed
original row-by-row or whole-file digest parity.

Recompute the recovered analysis without any model, provider,
identities or private data:

```sh
node scripts/summarize-maia-rating-proxy.mjs \
  research/game-review/evidence/maia-rating-proxy-selection.json \
  research/game-review/evidence/maia-rating-proxy-native-results.json /tmp/maia-proxy-recomputed.json

python scripts/audit-maia-rating-proxy-summary.py \
  research/game-review/evidence/maia-rating-proxy-selection.json \
  research/game-review/evidence/maia-rating-proxy-native-results.json \
  /tmp/maia-proxy-recomputed.json \
  research/game-review/evidence/maia-rating-proxy-original-observed-aggregate.json
```

Reproducing actual source eligibility would require the exact
protocol source prefixes and privately assembled identity-only deny-set
(no published handles/hashes). The original independent audit, already
committed before inference, records their verified disjoint identity
and legal game constraints. For genuine native probabilities, use the
exact isolated upstream model/tokenizer and legal-mask forward
described in the [first policy experiment](maia-fresh-policy-results.md),
the frozen selection and grid/conditions in the predeclared protocol.
No AGPL-linked research harness, raw account identifiers, credentials
or model weights are redistributed through this MIT repository.

**Product decision:** Continue using verified Stockfish/legality
analysis and measured teaching evidence, with optional model-based
human opponents as their distinct capability. Report actual source
ratings with their observed provenance when they exist. Do not expose
these research predictors or arbitrary inferred game-performance ratings.
