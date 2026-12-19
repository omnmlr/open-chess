# Accuracy evidence receipt crosswalk

Research only. These are aggregate benchmark receipts, not a recovered CAPS2 formula, a per-move classification validation, or a change to OpenChess defaults. Record the evaluation input policy separately from the scoring rule so error cannot be attributed to the wrong layer.

## Receipt contract (v1)

| Key | Meaning |
| --- | --- |
| `run_status`, `replay_access` | Executed / planned / blocked; public pinned inputs / authorized fixture required / summary only. Do not equate a documented run with an independently runnable one. |
| `implementation`, `input_family` | Exact repository commit and entry point; cached evaluator, stable exact native same-root pairs, or another explicitly named input policy. |
| `reference_surface`, `reference_config`, `precision` | Source-transcribed accuracy, archive accuracy, or rendered review, never pooled by default. Record known mode/version/settings and observed rounding or `unknown`; display precision is not proof of a rounding rule. |
| `cohort` | Game and side counts, sampling frame, split and disjointness checks. Record exclusions as mutually exclusive categories before calculating eligibility, with `unknown` when unavailable. |
| `search` | Engine target, executable/archive checksums, effective nodes per search, page size, per-review cap, depth/root/perspective eligibility, and verification lanes if applicable. Use `not applicable` for offline reuse of cached evaluations. Do not infer evaluator parameters from SHA or nominal depth. |
| `denominator` | Total plies, comparable plies for shared-input evaluation, and actual model scopes when they differ; include forced, unclassified, and remaining exclusions. For small private cohorts use totals, not a row map. |
| `models`, `metrics` | Explicit model identifiers, frozen parameters, search-input family; report MAE and signed bias in accuracy points, correlation only when applicable. Sign = predicted minus recorded. |
| `limits` | Which causal or algorithmic conclusions, if any, the evidence supports. Known missing provenance or re-run inputs. |

Public receipts must not include private fixture IDs, usernames, links to individual reviews, moves, per-side labels or scores, raw game/fixture hashes, or a public mapping back to a private fixture. Checksum references below identify only public code or an official public engine binary/archive.

## Model crosswalk: do not report the wrong score

The five parameters for the sigmoid/power family are ordered `[ratingTilt, slope, decay, lossExponent, power]`. The cached replay entry point's JSON key `frozen` is the **earlier proxy** `[0,.005,4,1,-.5]`. The candidate called “frozen centered” in transfer and native work is the **selected centered rule** `[0,.005,8,1,.5]`, fitted as `centered` on the 20 games in the replay training split then used unchanged. In any summary or parser, require both model ID and parameter vector to agree; reject a mismatch rather than substituting `frozen` by name.

The cached-win RMS baseline uses the publisher's cached win-loss input. The native WDL RMS baseline uses stable OpenChess mover-perspective same-root WDL expected-points loss. These are separate comparators, not interchangeable. The 74.5205 fixed training mean is yet another baseline. No model was fit or selected on the private native pilots.

## Public-cache reruns

Run Node.js 22+ with no external packages. Follow the pinned replay README to acquire the four exact immutable public Git blobs; give their directory as the argument to each entry point. The scripts verify Git blob IDs from bytes. No new evaluation engine is required or implied.

| Run | Exact OpenChess commit | Entry point | Git blob |
| --- | --- | --- | --- |
| Grid/replay | `475faa839300226d9b894c68b0ba97809d6f85b7` | `replay.mjs` | `99f00925acfcce91c8ece00096c931410d27e3fb` |
| Strata | `7d54eda88eb6fc0f241b9eff0ce8ae14c4741237` | `transfer-strata.mjs` | `c45185cfa2905bf3a9c07b4143796bc81b066e8f` |
| Dominance | `09c7f3231fe280179006f91889819489d2e082c9` | `verify-dominance.mjs` | `fd088435e7441e6d46e9512dcbbb323f07068f25` |
| Sensitivity | `be9fc380991d51af40c0a46f9f3fb8d9f3235e56` | `clustered-sensitivity.mjs` | `5cc1ee784a218369d58a559e679e72cffcff9c91` |

These four reports depend on the **same** publisher-explored, source-transcribed aggregate labels and cached depth-12 feature families: 20 train miniatures, 14 miniature holdout, and 30 mate-transfer games. The game/side split checks support that design but do not make it blind for the source publisher or establish that the source cache matches the provider's evaluator. Holdout centered MAE 8.47 pp versus cached RMS 27.64 pp; mate-transfer 7.37 pp versus cached RMS 23.72 pp. The mate-transfer signed bias is +6.55 pp. The cache drops its forced-marked rows; source denominator is unknown. Synthetic dominance/aggregation constraints and the altered cache treatments are diagnostic, not independent scores.

## Native same-input pilots (executed; summary only here)

Common build: `ce5a8e85646249a8b7d399913d07180bfb55815a`; [official Stockfish 19 Linux x86-64 universal](https://github.com/official-stockfish/Stockfish/releases/tag/sf_19), release archive SHA-256 `9defc0d4e55d49c65a6d042f3e571a39fcea499ade6dbe741b53b8c65e03611f`, executable SHA-256 `0f83d24cc46d2c66c60f16001af5444873bc112b7d028594513426894c12da19`. Native search cap **6,000 requested nodes per search**, special verification off. Comparison is on shared score-eligible exact finite CP and WDL pairs, not on differing model scopes. These exact runs are **not rerunnable from this branch alone**: build, engine and numerical summaries are pinned, but the game fixtures, reference observations and ad hoc runner are not included. Never infer omitted runtime configuration.

| Private evidence scope | Games / sides | Searches | Total / shared plies | Forced / unclassified / other non-comparable | Candidate MAE / bias | Native WDL RMS MAE / bias |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Saved completed rapid, rendered review | 1 / 2 | 129 | 78 / 61 | 3 / 6 / 8 | ~4.38 / +4.38 pp | ~26.26 / +26.26 pp |
| Unseen completed non-mate blitz, archive scores | 2 / 4 | 177 | 118 / 98 | 1 / 12 / 7 | 3.5601 / −3.5601 pp | 2.1594 / +1.8112 pp |

The blitz pilot used page size 8 and a 288-search per-review ceiling; this ceiling is separate from the per-search node cap. The rapid row is approximate, from rounded side-level observations; its same-input subset was 61 plies, whereas stable WDL originally scored 69. The archive pilot selected two qualifying games from one account under a fixed rule before reading labels. The saved-review and archive surfaces can disagree for the same game, with mode unknown; the rows must not be combined as same-mode evidence. Neither test establishes near-exact CAPS2 recovery or population-level superiority. The larger crossed search/rule plan in `TRANSFER.md` remains separate; don't relabel these pilots as its completion.
