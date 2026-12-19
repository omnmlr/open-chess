# Independent coaching-context qualification

**December 19, 2026.** This is a comparative engineering regression study, not human-coach validation or a claim that OpenChess can infer a player's psychology. All test inputs are completed games; no production service, user accounts, archives, or live positions are accessed.

## Sources and separation

1. **Authored holdout:** 21 original, legally replayable synthetic games in five independent synthetic player cohorts. The positions, names, adjudications and timing traces were deliberately authored before candidate results to isolate a specific mechanism. None are actual human games. No Dzyu records, training-book positions or repository test examples were used as holdout inputs. `fixtures/specs.json` is the scenario definition; `fixtures/manifest.json` records exact roots, moves, expected outcome and timing context, source content SHA256; `fixtures/SHA256SUMS` pins the input bytes. The original privately frozen fixture manifest SHA256 was `6af0d259bb1c844e38ba8d30b5b253793d2405d351ab0518ec7d3226cf22c4bb`. The authored fixtures and harness are original material for this MIT-licensed project.
2. **Fresh actual-game holdout:** one bounded 4 MiB byte range (HTTP 206) of the May 2026 standard rated-game export from [Lichess Open Database](https://database.lichess.org/), licensed **CC0-1.0**. SHA256 and exact range are in `summary.json`. This prefix was acquired separately from the previous rating and coaching experiments. The deterministic selector screened 11,945 complete metadata-eligible clock-annotated records, then selected four games per each of two distinct eligible players, one bullet pool (recorded ratings 1328–1335) and one blitz pool (1951–1958). Eligibility deliberately required at least one explicit time-forfeit loss. This is a conditional, local prefix sample, **not** an exhaustive career, a random sample, or a population prevalence estimate. Player aliases preserve grouping. Existing PGN engine annotations, identifiers in names and prose comments are omitted; actual move order, clocks, results, termination and dates are preserved. All eight selected games passed legal parsing. Raw downloaded bytes, PGNs, names, and per-player IDs are intentionally not checked in; use the deterministic local selector to regenerate them. The source does not establish that each account was operated by a human beyond available BOT-title exclusion.

## Method

- Baseline: exact deployed consumer revision `faaa4b485a837ff3fb3fd5d0a8412c2049b81a05`.
- Candidate: initially reviewed working source/assets/data SHA256 manifest digest `72d488a012b49ca73b767e8f6204374fd4a6ff96b632e4e6e68a176e3f8dc297`.
- Final evaluated candidate, including targeted flag filter and optional neutral diagnostic: corresponding digest `93b4c7a4d56c8e399a45ca0dd59bafbba9d124b4989cf10f459aaa1edabaa285`. These manifest digests identify the evaluated source trees, not Git commits.
- Native official Stockfish 19 Linux x86-64 universal. Official archive verified SHA256 `9defc0d4e55d49c65a6d042f3e571a39fcea499ade6dbe741b53b8c65e03611f`. Native 4,000-node consumer search and exact bounded deeper 20,000/50,000-node oracle searches. A one-sided bound is never relabeled as an exact score; stronger bounds supported an already-losing interpretation for two authored flag positions, but an unknown category remains legitimate when the consumer lacks exact evidence. The +/-200cp bands are explicitly heuristic, not calibrated human win probabilities.
- Real anonymous MCP HTTP initialization and tool invocation, actual native engine comparisons, and actual private SQLite archive/helper process. Unix-domain socket listener was denied in this environment, so the test used the helper over loopback TCP; the harness attempts Unix first. No provider calls during these runs. No claim of production socket, public connector, mobile host, or production load qualification.
- At most four games and 12 positions per engine page (the consumer contract); test the first page, then progress/resumption on the second only where needed. Measure actual report fields and test support/abstention, not guessed AI response quality. Raw tool outputs and continuation capabilities stay in ignored local results.

### Regression metrics

- **Unsupported prescribed clock priority:** five surfaces (direct career statistics, skill profile, archive report pre-engine, native sampled report, archive report post-engine) must not prescribe clock discipline based solely on raw time-trouble/flag prevalence for a controlled losing-position cohort. Positive flag contexts must be measurable rather than all clock advice simply suppressed.
- **Unsupported opening diagnosis:** a slower opening median than middlegame alone must not trigger an opening-fluency prescription.
- **Flag-context coverage:** denominator is the explicitly flagged-loss game cohort, not all clock moves. Compare number assessed in a four-game page, already-losing/competitive/favorable/uncertain counts, and known exposed-rook counterexample (capturable checking rook) against native oracle.
- **Decision context:** legal-root chronology and exact elapsed Fischer clock observations. In authored matched defense positions, compare a sound response, an alternative with inconclusive shallow evidence, and a blunder allowing immediate mate after similarly long thought. Praise a verified successful decision, not presumed thought process; one legal recapture is not a human-difficulty proof. Unknown/edited clocks remain unknown.
- **Scope and replay:** selected and measured game totals, explicit recent date filter, no automatic widening of an explicit sparse historical scope. Independently reconstruct the exact ply/FEN and decode generated analysis links; a source game URL alone is not exact position navigation. This is offline URL correctness, not a browser navigation test.
- **Practice and plan:** first observed mate-in-one successes and misses remain in the denominator; verify the exact answer-hidden position and that all four legal immediate mates are accepted while a nonmating check is rejected. General plan includes meaningful play/review, optional targeted practice, no imposed ratio; honor an explicitly requested time split.
- **Resource safety:** zero external source requests or tool failures, same fixed consumer search budget, actual wall times and bounded tool payloads. Parallel workload and differing scenario work prevent a rigorous latency comparison; never claim a performance speedup or capacity from these observations.

## Results

Full machine-readable **sanitized aggregate** results are in `summary.json`.

| Controlled suite (same 21 games) | Baseline | Final candidate |
|---|---:|---:|
| Predefined checks passed | 8/15 | 15/15 |
| Unsupported clock-priority surfaces | 5/5 | 0/5 |
| Unsupported opening-fluency suggestion | Present | Absent |
| First four-game page: terminal flags measured | 0 | 4 |
| Full losing-position fixture archive: terminal classifications | 1/5 evaluated; context bands absent | 5/5 already losing |
| Favorable/competitive fixture archive: terminal context | Absent | 2 favorable, 2 competitive, 0 already losing |

The engine-backed terminal context survived durable archive traversal. Long-think examples exposed the sound defensive move as a successful decision and the mate-allowing move as a concrete deterioration; the alternative that lacked comparable exact shallow evidence was labeled uncertain. No causal clock criticism was drawn from duration alone. Missing/adjusted clocks did not become observed zeros.

The **additional targeted filter suite** passed 12/12 on the final candidate: one nonflag game appended to each existing fixture, targeted flagged-only scope preserved 5/5 losing terminal classifications versus 2 favorable + 2 competitive, optional neutral flag-ending diagnostic only for the latter, full cohort denominator restored after removing the filter. The existing archive routes—not a new provider import—were exercised.

The **actual answer-hidden practice and plan check** passed 7/7: correct legal root, no exposed solution key, four distinct mates accepted, nonmate rejected, general plan offered without imposing a ratio, actual user split 30/45 minutes respected, at most three actions.

For the **actual CC0 holdout** (initial candidate tree), baseline first pages measured 0/1 terminal flags in either four-game cohort. Candidate measured 1/1 in both, correctly favorable. Deeper terminal oracle values were +1058/+1184cp for one and +648/+574cp for the other at 20k/50k nodes. These are deliberately contrasting genuine flags in favorable positions, not evidence that a clock deficit caused the loss. A measured mate-in-one recommendation remained for one player; sparse evidence did not yield a ranked weakness for the other. All 10 returned exact replay examples independently matched source-game links, replayed FEN and decoded position link. Explicit historical scope remained four games and was explicitly identified as sparse. Both runs completed with zero provider calls or tool errors during evaluation.

## Reproduce locally

Run from this directory in a checkout with Node 24 (or the supported Node >=22.16 with SQLite). Install the pinned package dependencies in each source checkout using `npm ci --ignore-scripts`. Set the checked absolute native binary path; no engine fallback or fake engine is allowed.

```bash
sha256sum -c fixtures/SHA256SUMS
export OPENCHESS_TEST_STOCKFISH=/absolute/path/to/verified/stockfish
# CHECKOUT defaults to the repository containing this harness.
CHECKOUT=/absolute/path/to/baseline RESULT_TAG=baseline node run.mjs
CHECKOUT=/absolute/path/to/candidate RESULT_TAG=candidate node run.mjs
CHECKOUT=/absolute/path/to/baseline node verify-oracles.mjs
CHECKOUT=/absolute/path/to/candidate RESULT_TAG=candidate node check-targeted-flags.mjs
CHECKOUT=/absolute/path/to/candidate RESULT_TAG=candidate node check-practice-plan.mjs
```

For a historical baseline, use the exact commit above in a separate checkout. The comparative runner saves per-check success/failure in the ignored `results/` directory, including expected baseline failures; inspect those checks rather than treating a process exit code as a quality verdict. For a candidate acceptance gate, assert that all checks in the three candidate files pass, with no tool errors. Do not commit raw result receipts or any tokens.

To optionally reproduce the separate CC0 sample, acquire only the fixed byte range (never fetch the full 29.7 GB archive), verify hash first, then local selection and real-game harness. This requires Python 3 with the `zstandard` package.

```bash
curl --fail --location --range 0-4194303 --max-filesize 4194304 \
  -o real/2026-05-prefix.zst \
  https://database.lichess.org/standard/lichess_db_standard_rated_2026-05.pgn.zst
echo 'd4e640dcacda76408ca0f7862da1080b42e54b5c69c6bf1a07ef8b12b4490cf0  real/2026-05-prefix.zst' | sha256sum -c -
python real/select.py
CHECKOUT=/absolute/path/to/baseline RESULT_TAG=baseline node run-real.mjs
CHECKOUT=/absolute/path/to/candidate RESULT_TAG=candidate node run-real.mjs
```

Selection output is ignored locally; do not publish downloaded raw data or identifiable profile records to the repository. Report aggregates and official source provenance. No expensive or live service tests are needed.

## Limits / further qualification

This is independent controlled engineering evidence. No human coach took part, no assistant generated reports under a blinded human grading rubric, and the authored examples do not establish human skill/difficulty calibration or learning transfer. The real sample is eight actual public games, selected conditional on available clocks/flags. Do not extrapolate to career advice quality or all players. The incident user's authorized data and actual moderator assessment are a separate private investigation. The final public launch question still requires real product evaluation and, ideally, qualified player/coach feedback obtained with the owner's authorization.

## Integrated code retest

After integrating the separately reviewed production-admission fix, the combined code tree `347fe24ff882679aa2b4e36eb8a0d1419f324595` (local code commit `3c27e84b3054e715b6f746fde58255ccf96228bd`, production reliability base `89d61c23d742f14223b5f8a5d43e2aefb17251fd`) passed the identical frozen authored suite **15/15** with 32 actual MCP calls, no tool errors or provider requests (23.204 s summed call time, 5.105 s maximum, not a capacity claim). Integration regression: 37 passed, zero failures and two Unix-listener skips; the prior full suite passed 726 of 733 with seven environment-dependent skips, zero failures. A fresh independent agent used actual local MCP/Stockfish to answer the same natural clock-loss question across two contrasting authored profiles (16 successful calls), distinguishing already unfavorable endings from favorable or competitive endings, respecting date coverage and preserving time to play. This is a blind behavioral check of a local host-like client, not a named consumer-host integration or qualified human evaluation. No private transcripts or continuation tokens are included.

## Public release qualification

The original 15 checks include five game counts, detection of named advice
and a provider-traffic check. Treat the score as a regression count. It cannot
measure the quality of a conversation or the precision of diagnoses. The
release retains the original runner for comparison and adds a failing gate.
From this directory with the verified engine configured, run

```sh
export RESULT_TAG=release
node run.mjs && node check-targeted-flags.mjs && node check-practice-plan.mjs && node check-release.mjs
```

The gate checks fixture hashes, unique check IDs, all 32 successful calls in
the comparative run, actual terminal classes, observed defenses versus
mating replies, sampling caps and exact positions reconstructed from PGN.
It rejects a candidate that simply suppresses every clock finding.

[Additional regression cases](../../../test/coaching-release.test.mjs)
cover quiet alternatives, still-winning and already-lost numerical swings,
sparse and dense windows, clocks with increments, missing clocks, rating
snapshots of 850, 1550 and 2150 and controls from 60+1 to 1800+10. These
are controlled cases, with deliberately varied metadata on identical
decisions. They test output behavior, not differences between human groups.
The Saavedra study's final underpromotion (G. E. Barbier and F. Saavedra,
*Glasgow Weekly Citizen*, 1895) and the conclusion of Morphy's 1858 Opera
Game supply independent chess counterexamples. See the historical accounts
of the [study](https://en.wikipedia.org/wiki/Saavedra_position) and the
[annotated game](https://en.wikipedia.org/wiki/Opera_Game). The test
replays the stalemate and mate and searches both positions at 4k and 50k
nodes. No book text, diagrams or proprietary evaluation labels are used.

Decision selection includes retrospective forcing replies. A decision can
be selected precisely because of what followed. Do not infer how foreseeable
the reply was. The new within-band heuristic requires a move through equality
from positive to negative, a loss of at least 100 cp and at least 0.20
bounded expected score. An alternative with a comparable exact estimate
can receive credit within 40 cp and 0.05 expected score in the same adequate
band. These thresholds are engineering choices. Test the move with a deeper
search where a disputed judgment depends on a small difference.
