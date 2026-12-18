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
