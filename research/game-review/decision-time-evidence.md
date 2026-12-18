# Where did the player spend time?

## Why a different question is needed

Career reports already contain actual observed clock intervals, time-trouble
counts, phase-specific elapsed medians, and a small longest-observed-move list.
The earlier engine sample also compared `>=30` legal moves with fewer legal
moves. That is a legal-option-count proxy, not a measurement of calculation
difficulty. It cannot establish why a person took a particular amount of time.
[Previously observed playing choices](style-opportunities.md), repeated
opening records, and engine evaluation loss each answer different questions.
We need to align the elapsed evidence with the actual legal board context;
make limited, matched comparisons rather than a general "slow thinker" label.

## Consumer workflow and exact evidence

After an authorized public completed-game archive is selected, the assistant
can request `investigate_full_chess_history`, `focus: decision-time`, combining
ordinary archive filters with optional move `phase` and `clockBand`, plus
`clockThresholdSeconds`. This is an explicit, text/structured-data inquiry.
It does not start Stockfish, fetch games, render a dashboard or repeat the
existing stored engine-profile evidence. Default archive reports do not
calculate these additional summaries.

The focus reuses the same legal-choice sampler as playing style: no more
than 24 evenly spaced, previously committed game ranks after the selected
archive filters, 3,000 aggregate replayed plies (thin rank samples evenly for
very long cases), and 12 evenly spaced eligible player roots in each sampled
game. Chronological ranks put undated games last; tie-break by stable game
key. Selection occurs before looking at elapsed values. The game counts in
the surrounding report remain exact for the selected committed cohort; the
decision-time evidence is explicitly sampled, not all of those decisions.

At each sampled root, legal move enumeration independently confirms the actual
recorded UCI/SAN. The board was derived by replaying its entire legal PGN.
Report count of legal alternatives (`1`, `2–29`, `>=30`), actual check state,
and whether the recorded move was a direct capture/check when a non-capture/
non-check alternative was also legally available. A legal non-forcing move
may be strategically mandatory, and a checking move may be difficult to
find. In-check positions are not necessarily harder; legal option count is
not objective complexity, cognition, calculation depth or intelligence.

Elapsed is an estimated **observed clock consumption** from adjacent, same-color
post-move clock comments in the supported single-stage fixed/Fischer control:
`earlier clock + increment − later clock`, with the existing rounding and
physical/reason checks. The first own move (no prior observation), missing or
nonadjacent clocks, impossible values, unsupported/multi-stage/correspondence
controls, and clock additions/adjustments remain unknown. The exact indexed
elapsed and remaining values must agree with the verified replay's clock
comments. A missing or mismatching indexed observation stays missing: never
derive a substitute from the PGN. The optional indexed percentage of
`base + 40*increment` is a common normalization only; do not reconstruct a
missing/inconsistent percentage or imply it measures the actual whole game's
time budget. We do not claim the observed clock consumption is exclusively
thinking time (rounding, connection conditions and other behaviors can matter).

Return explicit eligible-root count within replayed games, sampled-root count,
valid elapsed count, distinct games with elapsed evidence, remaining missing
count and reason, and valid budget percentage count. Do not combine elapsed
seconds across unrelated controls in a global player-speed statistic.

## Matched descriptive comparisons

The context summaries separate provider/source, actual recorded provider time
class or local PGN bucket, rated status, exact fixed/Fischer initial seconds
and increment, color, relative opponent-rating metadata band, and heuristic
game phase. The summary includes categories' sample sizes and medians, not
claims that unlike pools or positions are interchangeable.

For the paired analysis, first form blocks inside the **same game**, phase,
and observed pre-clock band (strictly below the selected threshold, or at or
above it). Compare the medians of two categories only when that same block has
both measured sides:

- at least 30 versus 2–29 legal choices; 1-choice roots excluded from this pair;
- exactly one legal choice versus more than one;
- the side to move in check versus not in check;
- an optional recorded capture/direct check versus another legally available move.

This controls the game, opponent, color, pool and exact control by construction;
then aggregate per-game paired differences only within like recorded context
strata with at least **3 distinct matched games**. Let `L_g` and `R_g` be the
left/right measured medians in game/phase/pre-clock block `g`. The reported
paired contrast is `median_g(L_g − R_g)`, not subtraction of the two pooled
medians. An analogous percentage-point contrast uses only blocks with indexed
budget observations on both sides. Additional counts show left/right roots,
matched games, median per-game medians, and matched budget blocks. These are
descriptive floors, not statistical significance, confidence intervals, or
causal effects. Opening sequence, tactics, exact board and selection still
differ. Deterministically sort eligible matched strata by matched-game count
descending then serialized context/comparison key, return at most 12, and
disclose qualified/omitted counts. Sparse contexts withhold a contrast; raw
context summaries are not automatically interpreted as matched differences.

### Prior recorded openings (not verified knowledge)

For a standard-start sampled game with a dated, reported opening record, count
up to three strictly earlier matching opening records in the **entire currently
committed archive**, not just the displayed date slice. The same source,
recorded time class, rated status, color and opening key must match. Equal
timestamps cannot establish precedence. Missing context/labels/dates stay
unknown. These are retrospective game-level reported opening labels, which
may classify a later part of the game, not a claim that a player recognized
the particular position, knew the opening or remembered theory. Incomplete
archive coverage can hide earlier encounters. PGN metadata does not certify
source-qualified player identity, rating provenance or opening knowledge.

For opening-phase timing contrast, group measured roots by like provider,
exact time control, color, opposition band, pre-clock band and legal-count
band. Match distinct games with >=3 earlier opening records against games
with fewer known records: same private recorded opening key (never emitted),
dates within 30 days, and opponent-relative difference within 100 known
recorded rating points. Nearest-date first, then nearest rating difference,
with a stable sample-rank tie-break. Require at least three one-to-one pairs
within each context. No observed pair is not a finding of no effect.

We also count whether an identical canonical opening position (first four FEN
fields of the verified standard-start board at ply 5–20, legal en passant and
castling rights retained) appeared in strictly earlier **sampled** same-source/
time/rated/color games. Only sampled earlier games contribute; ties and unknown
dates do not count as prior observations. This is a sample-level recurrence
observation with no raw FEN, identifiers or claim of recognition. No further
prior PGNs are fetched or replayed.

The prior-opening query runs at most 24 times, on existing metadata only,
with `LIMIT 3` and the existing `career_archive_filter` index on
`(job,time_class,color,played_at)`. No new migration. A synthetic worst-case
absent-opening query on 20,000 indexed metadata rows ran 24 lookups in 36.5 ms
locally, with `EXPLAIN QUERY PLAN` confirming its indexed prefix. This is a
bounded database-path benchmark, not a survey of real games.

## Actual evidence

**Independent control:** six authored legal completed games with 300+2 clocks
and verified prior records give 42/48 usable elapsed decisions. In each same
game/opening phase/at-or-above-clock block, 30+ legal moves have a 20 s median
versus 15 s for 2–29 legal moves, a median within-game difference of +5 s,
across six distinct games. Three earlier versus three later recorded-opening
games are correctly matched; restricting the report to the final three games
still counts earlier records outside the filter. Same-date control groups
never count as earlier, and two games per exact control never become four
matched games by pooling unlike controls. Controls also exercise missing,
unsupported, clock-adjusted, inconsistent-index and missing-index values.

**Exploratory permitted real-data check:** the same frozen prior CC0 Lichess
training-only sample described in the [style study](style-opportunities.md)
contains 48 completed games (24 Blitz, 24 Rapid) from disjoint source players,
96 game-sides. No new download or active rating holdout reuse. Legal replay
and observed source clock comments supplied 1,142 sampled roots, **1,096
usable elapsed intervals (95.97%)**, all 46 missing intervals lacking adjacent
same-color clock pairs; all 1,096 valid rows had a consistent observed
normalized-clock value. Actual private archive index round-trip timing was
qualified separately below. This is not an individual player's career, a
representative player survey, or evidence of cognitive processes. Game-sides
are not 96 independent games. Prior-opening and repeated-position knowledge
were not evaluated across these deliberately disjoint people.

Of 125 context/comparison cells with any within-game pair, 29 met the
three-distinct-game floor; the deterministic ranked receipt displays 12 and
records 17 qualified cells omitted by the output cap. Illustrations from that
bounded result, not general claims:

| Matched same-game context, recorded opposition within 99 | Distinct games | Left/right measured roots | Median paired seconds, left − right |
| --- | ---: | ---: | ---: |
| 180+0 s Blitz, Black opening, pre-clock >=60 s; >=30 vs 2–29 legal moves | 14 | 51 / 29 | +1.00 |
| 600+0 s Rapid, Black middlegame, pre-clock >=60 s; optional capture/check chosen vs another move | 12 | 20 / 48 | −4.25 |
| 600+0 s Rapid, Black opening, pre-clock >=60 s; >=30 vs 2–29 legal moves | 12 | 41 / 26 | +6.00 |

The signs differ by comparison and context; none establishes what a player
thought or why a move took time. Do not interpret the two different time
controls as a causal comparison, or turn these numbers into a benchmark
threshold for users. The [receipt](decision-time-receipt.json) includes the
full bounded context output, digests and omissions.

**Actual local runtime check, then exact recovery repeat:** a temporary anonymized composite of 24 source
games (not one real subject) preserved actual legal moves and clock comments
while replacing participant names and assigning PGN provenance. Using the
actual private indexed archive query, 275/286 sampled roots had usable elapsed
clock evidence (630 own moves in the selected records, 1,245 replayed plies).
Four alternating overview/decision-time queries before the reset: median wall
2.81 ms / 501.83 ms, decision-time range 478.52–550.09 ms; first decision-time
response 33,274 bytes. The exact recovered source and reconstructed workflow
again returned 24 games, 630 own moves, 1,245 replayed plies, 286 roots,
275 measured intervals and 33,274 response bytes. Four new alternating
queries measured overview median 2.327 ms, decision-time median 363.252 ms
(range 351.865–388.159 ms), now included in the committed receipt. Timing
varies with shared CPU; neither run is an ARM hosted latency guarantee. This cost
is the reason the focus is explicit, bounded and not automatic.

## Admission and qualification

The private helper shares one explicit replay slot across `style` and
`decision-time`: at least ten seconds between starts, no burst, one synchronous
replay. Authenticate the existing archive capability first. A typed private
HTTP 429 response preserves the exact retry duration; the production socket
client's decoder translates only the recognized focus-specific typed response
to an explicit waiting result (no fabricated sample). Other archive status,
report and lightweight investigation requests do not take this replay slot.
No provider or engine resource admission changed. Local CLI has the same
bounded calculation without the public helper's throttle.

Before the cloud workspace reset, the 36-test focused native/history/style/helper run passed 33; three managed Unix-listener tests were skipped. The local worktree and original raw corpus receipt were lost in that interruption. The implementation was reconstructed from its original patches, and the exact frozen training-only source prefix recovered separately for the larger rating study. A fresh replay of the 48-game selection reproduced all 1,142 sampled roots, 1,096 usable intervals, 125 paired context cells, 29 above the evidence floor and the same chosen-game-key hash. The current committed aggregate receipt is that recovered run, not the lost original; processing timing varies. Fresh reconstructed focused tests passed 31/33, with two managed socket skips, and the additional CLI/decision-time tests passed 5/6 with one socket skip. Real
local MCP/CLI, actual private HTTP 429 in both directions, and the production
typed client decoder applied to the returned real HTTP bytes all passed;
mutated/wrong-focus/untrusted-summary cooldown bodies were safely rejected or
sanitized. A genuine native Unix transport stage remains the deployment gate,
not claimed as complete from the managed local environment.

```sh
node research/game-review/benchmark-decision-time.mjs \
  --selection=/private/path/to/prior-selection.json \
  --raw-dir=/private/path/to/prior-raw-prefixes
node --test test/career-decision-time.test.mjs test/career-style-evidence.test.mjs
```

The benchmark requires the earlier pinned permitted training-prefix files and
manifest already available; no new download. No raw PGN, opening label,
player identity or position key is committed in the aggregate receipt.

### Separate recovered implementation review

A different reviewer at `9be208f` ran 12/14 focused tests (two managed
Unix socket skips), including real local MCP, CLI and shared typed admission.
An independently authored 5-game 1.d4 control had 50 roots/45 measured.
Three exact 300+2 games' per-game medians (10,1), (2,20), (30,29)
produce a **+1s median paired difference**, while subtracting the two
pooled medians would misleadingly give −10s. The implementation returned
+1, three games, 24/3 roots; the two separate 300+0 games remained below
the comparison floor. Equal-date earliest games did not count as earlier
encounters, and later date filters still counted strictly earlier records.
An intentionally corrupted indexed remaining clock (59s rather than actual
290s) could select a low-clock sample, but a replay mismatch withheld its
elapsed interval from any paired timing statistic. No live provider or
engine calls. Two text-only context omissions were corrected: exact
rated status and legal-count context, game-pair units, and explicit
qualification when response limits omit otherwise eligible contexts.
