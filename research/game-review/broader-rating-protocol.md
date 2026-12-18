# Independent broader Lichess rating research — predeclared protocol

**Research status:** predeclared before extracting candidate games or
viewing outcomes from the separate 367-game pilot. No numeric game rating
will be released from this protocol alone. The target remains a publicly
recorded **pre-game** pool rating, not intrinsic single-game performance.

## Why another source

The first 367-game pilot uses one 1 MiB compressed chronological prefix
per month, covering only two to three minutes in each of three months.
The official [Lichess Parquet dataset](https://huggingface.co/datasets/Lichess/standard-chess-games)
has a [fixed CC0 dataset revision](https://huggingface.co/datasets/Lichess/standard-chess-games/tree/de4e636eddf568a9394cc01fb0b9e1da04a6babf),
partitioned by year and month, with about 60–72 shards per 2025 month.
Its dataset card is pinned at that revision and the source license hash
will be recorded. No raw Chess.com data, paywalled content, account
credentials, or user-specific game history.

A metadata-only range probe for a 1.006 GB January 2025 shard returned an
exact HTTP 206 eight-byte footer trailer and 5.56 MB footer, containing
1,395 row groups (usually 1,000 games each). Data ranges for three metadata
probes were about 0.7 MB/group. This establishes selective reads are
technically feasible; no game rows were inspected during that probe.

## Source sampling

- Seed string `openchess-broad-parquet-v1`, source snapshot
  `de4e636eddf568a9394cc01fb0b9e1da04a6babf`, no full-file downloads.
- Jan and Feb 2025 fit, Apr and May 2025 validation, Aug and Sep 2025
  final test. These time splits are internal to this historical study,
  not chronological transfer from the later 2026 pilot.
- For each of six pinned monthly shard listings, sort the file paths and
  divide into three contiguous equal-index thirds. Pick the SHA-256
  minimum of `seed + ":" + month + ":" + filePath` in each third.
- For each chosen shard, read the documented Parquet footer and split
  its row-group index range in two contiguous halves. Select the
  SHA-256-minimum index, hashing seed, month, file path, and row-group
  index, in each half. Do not select according to results, ratings, or
  errors. Record the exact range and SHA of every footer and group and
  the actual min/max UTC timestamps of all decoded rows in each group.
- 18 shards, 36 small row groups, roughly 36,000 raw candidate games.
  Approximate upper resource budget 150,000,000 bytes in aggregate
  requested HTTP ranges (including metadata feasibility probe bytes and
  failed range attempts). Reject range-ignored, mixed, incomplete or
  oversized responses. Protocol aborts rather than silently downloading
  a full shard if the cap cannot be met.
- Input uses pinned `pyarrow==22.0.0` in a temporary research-only
  environment. Keep source rows with public account handles privately in
  a temporary directory; commit only anonymized game keys, source
  locators, range digests and compact results. No data services paid for.

## Frozen game selection

Eligible: legal completed standard-start rated Bullet, Blitz or Rapid
games; explicit bot titles, abandoned games and recorded rules
infractions excluded; public rating labels 600–2600, absolute gap ≤400,
18–150 legal plies. The dataset cannot prove that all accounts are human,
nonprovisional or legitimate. Globally disjoint normalized player handles
within these choices, additionally excluding all 734 previously selected
pilot handles (raw prior prefixes available locally for the check).
Do not impute missing records as complete.

Target 480 games: three pools × four mean-pregame-rating bands
(600–1199, 1200–1599, 1600–1999, 2000–2600) × 20 fit, 10 validation,
10 held-out games per cell. Each split spans two months, target half of
each cell from each month, with a fixed short (<30 plies), medium (30–79)
and long (80–150) quota; fixed SHA-order selection and deterministic
backfill within each month/cell if a length subgroup is scarce.
If a month/cell lacks qualifying games, document deficit, do not choose
a different shard after viewing results. All games and split membership
are frozen, independently auditable and hash-addressed before any new
engine search or model fit.

## Engine evidence and evaluation

Reuse the first study's pinned Stockfish 19 executable and exact
same-root scoring source snapshot. At most 16 evenly spaced plies/side,
8,000 requested nodes per search; duplicate best/played engine choices
reuse the same authenticated reference. Retain exact comparable scoring,
forced-move exclusion, incomplete coverage, and engine failures. A sparse
sample cannot be a complete game's review. Estimated engine workload
~15,000 choices, 35–55 minutes depending on actual shared hardware.

Reuse the same predeclared predictor families, hyperparameters,
eligibility thresholds, validation split, calibration procedure, test
metrics and release gates from `mathematics.md`, now separately for
Bullet, Blitz and Rapid. No tuning on the earlier held-out data or these
new held-out games. Report pool-median and contextual opponent-rating
baselines, error distributions, calibration, abstention/coverage, rating
and length subgroups, and game-cluster bootstrap. Also report a source
row-group-window cluster bootstrap as a sensitivity to within-window
dependence (few clusters, no formal population coverage). It will not be
used to select a model or tune thresholds. Preserve exact source
receipts, selection manifest and anonymized output.

Optional cross-study comparison of aggregate results is descriptive
because the two source frames and years differ. The broad sample improves
time-of-day/month coverage over the prior three narrow prefixes, but is
still stratified, restricted to selected row groups and filtered accounts;
it is not a representative survey of the platform or chess players
worldwide. No single-game rating estimate is qualified unless meaningful
independent validation of the intrinsic target is established separately.

## Completed broader experiment and recovery

Official pinned CC0 Lichess Parquet dataset revision
`de4e636eddf568a9394cc01fb0b9e1da04a6babf`; dataset card SHA
`27447efc56de5fa7309161d0afa38633e342d452e7d3220c2fb618fbeb56f60a`.
Hash-selected 18 shards and 36 exact row groups, 36,000 raw rows, 31,561
metadata-eligible, no full shards. Original extraction 131,578,143 HTTP
Range bytes (including metadata probe), under 150M cap. Frozen 480 games,
960 distinct normalized handles, no overlap with 734 pilot accounts; 240
fitting Jan/Feb 2025 (Jan6–30, Feb9–26), 120 validation Apr/May (Apr8–27,
May10–28), 120 heldout Aug/Sep (Aug10–24, Sep3–25); per pool bullet/blitz/
rapid 80/40/40, four mean-rating bands each 20/10/10. No cell deficits; one
rapid validation short quota backfilled with medium per protocol. 24 selected
UTC dates, 18 hour buckets, 15 distinct control strings; individual windows
only 20–74s, not representative platform sample. Three encountered
prior-handle overlaps rejected. Direct reconstruction of 72 HTTP206 range
receipts and 36 groups verified exact source identifiers, labels, dates and
480/480 disjoint selections. Human identity/fair play not inferred.

The original live broad run was interrupted by cloud volume rollback at
~09:39 WAT. Its last verified complete checkpoint was 272/480 at 09:33:38,
subsequently lost; no unretained receipts are counted. Exact GitHub-published
plan/selection/outcomes and first pilot preserved. Restored source patch
and SF19 SHA, verified all exact range digests again and compared extraction
evidence byte-identical; same selection hash
`0c77b2a6c87700aeaa3d490100046bdb7bcc77261bff8fc58a4c16cc811849a0`.
Re-fetched actual 126,015,635 Parquet range payload bytes (cap ledger
reserved old 5,562,508 probe), cumulative 257,593,778 actual across
original/recovery, plus three 1MiB prior PGN re-fetches. No paid downloads
or services. Root reran untouched frozen cohort 09:58–10:38 WAT; durable
sanitized checkpoints at 100/200/300/400. Complete native ledger
6,871,040 raw bytes, SHA
`589c0eca1597ebb89d6c51d64823ad4d430a7b3019264bd745f01b9a43a2898e`,
all 480 unique keys and matching provenance.

14,638 measured plies; 13,232 scored (90.39%); 13,207 exact absolute WDL,
25 same-returned without exact absolute; 123 forced, 1,283 unclassified.
Final-only 7,993 scored (54.60%); exact-frame/mate evidence recovered 5,239
with none lost. 23,837 actual native searches, 190,696,000 requested /
189,374,483 reported nodes; summed 2,394.713s sparse per-game mean 4.989s,
not a full-career service benchmark, zero engine failures. Forced-move
inflation mean 0.6869 maximum 2.128 points over 104 affected sides. No
special-label uniqueness search requested.

### Held-out proxy prediction

| Pool | Eligible/80 | Selected | Model MAE | Median MAE | Gain | Interval width / coverage |
|---|---:|---|---:|---:|---:|---:|
| Bullet | 68 | pool median | 375.0 | 375.0 | 0.0% | 1340 / 91.18% |
| Blitz | 73 | mean-loss ridge | 411.2 | 418.8 | 1.81% | 1447.4 / 94.52% |
| Rapid | 70 | detailed gradient | 302.5 | 350.9 | 13.79% | 1725.5 / 100% |

29/240 held-out sides abstained (27 insufficient informative exact-WDL,
2 too few scored decisions). Joint-game coverage 88.89%, 92.31%, 100%;
broad intervals are too wide to be useful. Sampled-game bootstrap MAE
improvement CI [0,0], [-11.13,27.64], [-10.89,106.62];
source-window-cluster sensitivity [0,0], [-14.66,31.51], [-26.31,113.02]
(12,12,11 observed clusters). 90th absolute errors 642.5, 699.6, 676.6;
extreme rating bands MAE 533–605 bullet, 573 blitz, 390–451 rapid, even
where mid bands are better. Contextual opponent-rating-only MAE 42.37,
40.19, 47.96 is artificially strong from the similar-rated pairing
constraint; not independent game strength, never fitted. Both earlier
367 and broader 480 studies (847 real distinct games, 1,694 disjoint
normalized handles) fail release gates. Validation-selected families not
consistent across samples; no useful calibrated intrinsic rating established.
Keep gameRating null and existing descriptive engine accuracy.

### Human observed outcome calibration

Actual exact-WDL played positions 13,207 total; heldout 1,119 bullet,
1,099 blitz, 1,097 rapid. Validation-selected ridge-context bullet WSE
raw .29494→.23177; constant .25; game-cluster CI [.02910,.10330],
source-window [.02216,.10883]. Blitz selected ridge-context
.17533→.17759 (worse), constant .23750; game CI [-.02236,.02318],
window [-.02642,.02692]. Rapid selected isotonic .27183→.23139,
constant .24375; game CI [.02169,.06006], window [.02400,.05655].
Mean absolute errors increased for all chosen mappings (.41530→.45106
bullet, .30736→.38790 blitz, .39528→.41977 rapid). Mixed out-of-sample
behavior confirms SF self-play WDL is not human-calibrated; no general
human odds, causal alternative outcomes, attribution or deployed
calibration claim.

### Reproduce

Use pinned exact scoring source patch from [mathematics](mathematics.md),
the [source and selection receipts](evidence/broad/) and native ledger gzip.
`python scripts/extract-review-parquet.py RAW` (pyarrow22.0.0 isolated);
`node scripts/benchmark-review-broad.mjs RAW PRIOR_RAW PRIOR_RESULTS /absolute/stockfish OUT selection-only`,
then `python scripts/audit-review-broad-selection.py RAW PRIOR_RAW PRIOR_RESULTS OUT`,
then same benchmark with `primary`; `python scripts/evaluate-review-rating.py OUT`
and `python scripts/evaluate-move-outcomes.py OUT` only after exact 480
unique. For statistical replay only decompress committed ledger into temp
with selection/outcomes. Keep raw public handles/PGNs/redirects out of
repository. During recovery independent review discovered an earlier
root merge omitted a predeclared categorical comparator. Restored exactly
before official publication; regenerated earlier pilot evaluation byte-for-byte
(SHA `729c2571296220e69fb78fe8b91fe95c9237f847f059ac5e473c0b95dac84021`);
reran fixed six-candidate protocol, independently verified unchanged selected
models and metrics. No holdout-driven feature, threshold or model tuning.
