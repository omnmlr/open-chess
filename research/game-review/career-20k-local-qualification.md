# Controlled 20,000-game career local storage and MCP acceptance

**Scope:** genuine programmatic execution against 20,000 legally
replayed, deliberately authored local PGNs. No real player statistics,
external games/provider or network lookup, model inference, Stockfish
search, named consumer host, AWS capacity or production claim. The
fixtures use short legal repeatable move patterns and explicit reported
PGN labels for testing cohort filters, not authentic provider opening
records or a validation of the opening classifier.

## Procedure and reproducibility

[Benchmark harness](benchmark-career-20k.mjs) prospectively committed
as `2c2756c`, exact source `7464c90c7d5aeedc1184ac21c3b8a7adeefb84ad`.
It generates distinct stable round/player/date records every two hours
from January 2022, four time controls, six opening/middle/low-material
patterns (eight or 24 half-moves), both colors, W/D/L, valid adjacent
clock annotations and different recorded relative opponent ratings.
One dedicated Node workload at nice +10; 128 MiB database quota in the
test, measured scratch <200 MB. A legal-parser preflight verified 360
fixture variants. The generator supplies exact independent expected
aggregate counts and clock samples; it does not ask the engine to
infer the fixtures' scores.

The actual local file streaming API imports the first 10,000 records in
100 bounded batches. It returns useful partial statistics and does not
declare completion. After a committed checkpoint and independent
report check, the process is **actually SIGKILLed** rather than closed
normally. A new process acquires the same SQLite writer lock and reads
the same archive token and committed games. This is a crash **after**
a committed batch, not an interruption mid-transaction. It resumes the
same archive from a second source file containing 10,000 new games and
100 exact overlapping records. Local PGN import is replay-safe between
batches, not a claim of automatic file-offset resume. Both stream files
exceed the 2 MiB single-batch limit. Mark completion only after all
20,000 distinct records have been admitted.

[Actual receipt](evidence/career-20k-local-qualification.json) and
per-file hashes retained in `452bbce`. Reproduce:

```sh
nice -n 10 node research/game-review/benchmark-career-20k.mjs \
  /tmp/new-controlled-20k-dir /tmp/new-controlled-20k-receipt.json
```

The scratch directory is new and unique; remove it when finished.
It contains only the authored fixture PGNs, private temporary archive
token and local test database. No such raw fixture archive is required
in the repository.

## Results

| Actual local operation | Observed result |
| --- | ---: |
| First 10,000 committed games | 28.68 s, 100 batches, 0 rejects |
| Partial 10,000-game report | 1.13 s, 62.3 KB, incomplete status |
| Reopening after actual process death | 11.74 ms, all 10,000 retained |
| Second import: 10,000 new + 100 overlap | 31.03 s, 101 batches |
| Final completed archive | 20,000 unique, 20,100 observations, 100 duplicates, 0 rejects |
| Final SQLite database | 52,887,552 bytes (~50.4 MiB) |
| Sampled scratch peak | 64,072,906 bytes (~61.1 MiB) |
| Total run incl imports and all queries | 80.56 s |

All measured results matched the independently authored fixture facts.
Exactly **11,429 wins, 2,857 draws, 5,714 losses**, 106,656 own moves,
86,656 valid adjacent clock intervals, 13.5 s median observed clock
consumption, 359 explicitly flagged losses. The report includes all
eligible games; it did not silently retain only 100 or 400. Private
keyset evidence traversal walked all 20,000 distinct records, each
once, in 200 bounded pages (3.35 s total, largest page 77.6 KB).
The 10,000-game result remained available after reopening before the
new import. Explicitly distinguish actual source observations (including
repeated local records) from distinct completed archive games.

The two arbitrary game-cohort filters include different periods,
opening fields, colors, time controls and absolute or relative opponent
rating. They selected exactly 30 and 117 records, corresponding to
90 and 351 valid clock intervals; fixture medians 19 s and 8 s. A
phase-specific middle-game comparison selected 833 games per side
and 1,666 matching clock intervals per side, while preserving the
whole-game result denominator. The monthly filtered report, opening
investigation and skill profile also used the same actual stored archive;
the skill profile did not invent independent assessment estimates.

| Actual local query | Observed wall | Structured result |
| --- | ---: | ---: |
| Status through MCP | 27.8 ms | 1.1 KB |
| Direct full archive report | 2.26 s | 62.5 KB |
| Full archive report, actual MCP (3 calls) | 2.23–2.38 s | 70.9 KB |
| Arbitrary narrow cohort comparison (3 calls) | 71–85 ms | 7.1 KB |
| Broader phase comparison | 1.72 s | 5.2 KB |
| Arbitrary month filter | 49.2 ms | 52.8 KB |
| Opening investigation | 168 ms | 18.7 KB |
| Full history skill profile | 2.31 s | 35.2 KB |

Eleven actual SDK MCP calls through actual localhost HTTP server and
controlled private helper fallback; the managed environment disallowed
the private Unix socket listener, so this run does not qualify the
deployed Unix transport. Five ordinary analytical tools did not
associate an automatic graphical resource. The full 70.9 KB structured
report had about 81 KB total serialized SDK return, under the existing
response bound. All provider/engine callbacks were forbidden and
there were zero external requests.

First and second import process peaks were ~236 MiB and ~237 MiB RSS
respectively; second process peak across import, report, private
pagination and co-located MCP helper/consumer was ~311 MiB
(318,136 KiB). These measurements are local x86-64 with Node 24.24.0,
not evidence of simultaneous ARM hosted workloads, 20,000 live provider
games or long-game engine processing. Short legal records mean the ratio
of ~2.64 KB per stored game is not a general sizing estimate. Full
history of longer games requires more storage/clock rows, and the
operator's finite DB/resource limits still matter. No repeat import
was performed to measure current-code payload shape.

## Current-code payload size and mixed-pool interpretation

Same completed 20,000-record local archive, subsequent exact source
`9a0a6f2c350d4876ca27cd8207448a1b563d610b` after the clock-scope patch.
[Measured payload receipt](evidence/career-20k-payload-size.json),
reproducible with [probe](benchmark-career-payload.mjs) while the
controlled database exists:

```sh
node research/game-review/benchmark-career-payload.mjs /tmp/new-controlled-20k-dir
```

One actual mixed-period comparison from 2022–23 vs 2024 onward selects
8,760 and 11,240 games, four time-control pools each. No aggregate
clock-time, normalized budget or relative trouble delta is claimed;
each side's raw observed values and per-pool denominators remain,
with 9,490 vs 12,174 elapsed intervals in each broad pool. Actual
MCP 1.94 s and 11,001 structured bytes, zero provider calls.
This qualifies the corrected comparison interpretation at scale
without reimporting the collection.

Actual current full report: 71,312 structured JSON bytes, 81,454 total
SDK bytes, 2.51 s local. Dominant top-level fields (individual field
serialized size, excluding framing/comma overhead):

| Field | Bytes | Fraction of structured result |
| --- | ---: | ---: |
| Pools | 36,748 | 51.5% |
| Wrapped | 11,866 | 16.6% |
| Overall | 9,719 | 13.6% |
| Opaque optional visual receipt | 7,815 | 11.0% |

The pools' dated trend arrays total 7,918 bytes, rating arrays 5,644,
opening detail 3,792 and notable-win records 1,704. Overall trends
4,033 and openings 965. Wrapped duplicates overall trend arrays
4,033, openings 965, color results 338; its rating series copy 5,865
bytes of per-pool snapshots. These are legitimate optional chart and
exploration data, but they are not necessary to answer a normal
aggregate question. The opaque receipt is 7,797 characters that the
host cannot interpret and that may be wasted if no graphic is requested.

Actual post-response projection experiment (data from that single
real MCP result, not a shipped implementation or a latency measurement):

| Prototype projection | Structured bytes | Reduction |
| --- | ---: | ---: |
| Remove chart/record lists and duplicated Wrapped arrays | 33,204 | 53.4% |
| Compact exact summary, retain optional receipt + options | 29,916 | 58.0% |
| Same summary without eager receipt, explicit visual follow-up guidance | 21,621 | 69.7% |

These projections retain exact all-game counts, pool totals, clock
denominators, medians and phase evidence, coverage, rating summaries,
skill evidence and relevant scope/limitations. They intentionally
omit arrays, not replace omitted data with invented zero observations.
Full report and targeted investigation/pagination remain available.
No source change, data cap, throughput claim or UI change was made.

**Recommendation:** introduce an explicit full-history MCP
`detail: "summary" | "full"` option or equivalent distinct summary tool.
For the early consumer release, summary-by-default with visible
`detailProfile`, omitted detail and accurate follow-up guidance better
serves ordinary conversations. If retaining compatibility with
existing schema consumers of `pools[].ratings/openings/trends` or
`wrapped.ratingSeries` takes precedence, keep their full default
and make summary explicit in the assistant guide instead. Do not
silently remove fields from a stable contract without documenting the
change. Keep complete internal statistics for comparisons, targeted
questions and the explicit career overview; the summary is only a
delivery projection. If existing `show_chess_visual` is preserved,
issue any receipt from the complete report **before** pruning its
required data, or introduce an explicit lazy receipt request using the
same archive/filters upon request for a graphic. During active imports
that request must report its new snapshot rather than pretend to match
an earlier result. Avoid embedding large encrypted tokens in ordinary
answers by default where a reliable lazy route exists. This reduces
host context bytes; it does **not** demonstrate reduced SQL latency.
