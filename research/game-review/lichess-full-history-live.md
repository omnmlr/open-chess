# Live Lichess full-career cursor qualification (2026-12-18)

This is a public-source integration experiment, not a chess strength or
consumer AI benchmark. `NeuralKnight1500` is a disclosed [student project
bot](https://lichess.org/forum/general-chess-discussion/please-play-our-final-class-project-bot).
Its official public [count response](https://lichess.org/api/user/NeuralKnight1500)
identified it as BOT, reported 252 all-games and 123 rated-games, with zero
playing at the qualification's initial count check. These are broad
provider counters, not the number of eligible, replay-verified standard
completed games. We did not persist the full profile response.

## A real provider-order failure

The existing full-career integration requested `perfType` with six
standard speed classes, `sort=dateDesc`, finished only, and a creation-time
`until` overlap cursor. A live request on the exact pre-fix candidate
`ddaa84a4c0fa480d8cc90b3550bc7555edf86bb8` returned HTTP 200. The adapter
observed an out-of-order creation time and failed closed at the first
page, before committing any records, rather than silently skipping older
games or marking the archive complete. The monitoring stream observed
three records (14,405 response bytes) before that failure; this was not a
claim that the account only had three games.

The [official OpenAPI export definition](https://raw.githubusercontent.com/lichess-org/api/master/doc/specs/tags/games/api-games-user-username.yaml)
documents `sort=dateDesc` and timestamp filters; the provider maintainer
[explicitly stated in July 2026](https://github.com/lichess-org/api/issues/654)
that user-game exports are creation-date ordered, not last-move ordered.
A historical [upstream issue](https://github.com/lichess-org/api/issues/366)
also reported missing and duplicated results when using the `perfType`
filter, with correct results restored by local filtering of the unfiltered
stream. That earlier issue was closed, so it is context rather than proof
of current behavior.

Two further minimal metadata requests, each requesting at most six
finished records, disabled PGN, moves, clocks and opening export. Both
returned HTTP 200, 6 records, 3,054 bytes; all records matched the named bot.
The only changed filtering choice was the removal of `perfType`.

| Order | Filtered `createdAt` (ms) | Filtered `lastMoveAt` (ms) | Unfiltered `createdAt` (ms) |
|---:|---:|---:|---:|
| 1 | 1714449283576 | 1714449321621 | 1714449283576 |
| 2 | 1714447263511 | 1714447728932 | 1714447543090 |
| 3 | 1714447543090 | 1714447574520 | 1714447263511 |
| 4 | 1714446518324 | 1714447139813 | 1714446518324 |
| 5 | 1714446434984 | 1714446502497 | 1714446434984 |
| 6 | 1714446331976 | 1714446427129 | 1714446331976 |

The filtered path ordered these six by last move, not by creation (rows
2/3 invert creation order by 279,579 ms). The unfiltered path returned the
same six creation timestamps in descending order; its corresponding
last-move timestamps were not descending. This establishes a concrete
filtered-path incompatibility in this observation, not a universal
statement about every Lichess user or internal index. No game IDs, opponent
identifiers, or raw PGN are included here.

## Corrective implementation

For the **full archive transport only**, omit the upstream performance
filter. Keep the documented creation-time traversal, checked monotonic
ordering, bounded 100/200-record pages and inclusive overlap. Advance the
cursor from *all* raw records, including unsupported variants, unfinished
statuses, unsupported speed buckets and invalid PGNs. Admit locally only
standard games with supported Lichess speed classes and completed statuses;
therefore a completely ineligible raw page cannot terminate a full archive
scan early. Do not sort a provider-order violation away, switch to a
last-move cursor with unverified boundary semantics, or silently claim full
coverage. This may transfer more variant records than a filtered export;
they are rejected for storage and analysis. The recovered archive remains
bounded by the existing storage and page resource policy.

An existing completed **or partially traversed** cache may have been built
using the previous filtered path. Monotonicity within a page did not establish
the integrity of all earlier filtered source records. Therefore a versioned
creation-order cursor is now required. Opening a database marks unversioned
or unverified Lichess jobs paused/incomplete, retaining their committed games,
reports, counters and previous completion date. Resume starts a full unfiltered
traversal at the stored snapshot rather than carrying over the unverified
prefix. A new scan generation keeps old records available until the final
verified page has been committed and successful reconciliation prunes records
not returned. This includes prior incremental scans whose historical prefix
is unverified. `historyTraversal.confirmedGamesThisScan` reports actual
re-observations during reconciliation; previous cached games still contribute
to clearly partial reports. Reopening a current versioned interrupted cursor
reuses its checkpoint. A persisted terminal-page marker distinguishes a
completed traversal from an old cursor advanced without its verified bounds.
The migration itself makes no provider requests; a new cutoff can be selected
through the existing refresh after reconciliation. Bounded quick-sample and
single-game discovery are separate paths and are not full archive scans.

Controlled regression tested 250 synthetic source records, with the latest
120 ineligible variants (including an entirely excluded first page), one
unsupported speed and one aborted record. All 128 eligible records were
committed, raw cursor traversal and duplicate/rejection counts reconciled,
and a provider-order violation involving an ineligible row still failed
closed. Resuming a correctly ordered response succeeded. Archive tests
passed 12/12, including real store restart and persisted provider cooldown.

Independent migration qualification then generated a genuinely persisted
synthetic SQLite fixture using the **actual pre-fix** `ec2466c` transport.
The old filtered synthetic source omitted a newer record in each archive;
one previously cached record also disappeared from the corrected source. The
fixture includes a paused full archive (100 records), previously completed
archive (15), and interrupted incremental archive (8). The current service
opened it without any requests, retained those counts and prior completion
dates, marked all three incomplete, and restarted full scans only on resume.
The 100-record archive retained previously cached data while a new page was
committed and paused, then resumed the exact saved corrected cursor after a
store restart. The successful traversal reconciled the complete corrected
111-game source set, including the omitted game, without retaining the old
unavailable game. The other two archives also matched their corrected source
IDs, and a subsequent genuine incremental refresh used its new cutoff and
preserved historical rows. This is synthetic source behavior designed to
test the migration, not a new observation of live provider omission.

For a separate equal-timestamp stress case, 140 records shared a timestamp;
most were rejected. A 100→100→200-row expansion was interrupted, then repeated
the same saved 200-row query. The complete scan admitted all 41 eligible
records (356 raw committed observations, 315 rejections, no eligible
duplicates). An entirely rejected 210-row timestamp saturated the maximum
overlap and correctly failed closed rather than declaring completion or
skipping older eligible history. All 15 archive/migration tests passed,
including Chess.com and local paths, cooldown, terminal-marker recovery, and
stale-cursor downgrade protection. No additional live requests were made for
this migration qualification. See `test/lichess-cursor-migration.test.mjs` and
the small compressed synthetic legacy database in `test/fixtures/`.

## Bounded live acceptance

Run the opt-in harness only with a documented public small test/research bot:

```sh
node scripts/qualify-live-career.mjs NeuralKnight1500 --public-bot
```

It checks BOT title and a broad public count of 200–500 before downloading
any games. This is a qualification harness bound, not a product history cap.
The run limits export requests to seven serial requests, decoded response
bytes to 12 MiB, count response to 128 KiB, and total network time to 150s;
uses a new owner-only temporary SQLite archive capped at 64 MiB; submits no
credentials; aborts on rate limiting rather than retrying before the provider
cooldown; and removes the temporary archive and ancillary files. The
monitor forwards original response bytes unchanged and retains minimal
source facts only in memory for independent aggregate checks. It deliberately
interrupts the real second response after receiving bytes, closes and reopens
the store, and checks the exact same saved cursor before continuing. It
compares completed game counts, outcomes, clock-coverage denominators,
provider overlap, exact archive pagination and multiple career filters.
No raw PGN or opponent identity is printed or committed. The public profile
count is an independent broad reference, not proof of all eligible standard
game availability or correctness of the external provider population.

### Actual recovered scan, same bot

[Aggregate machine receipt](evidence/live-lichess-full-career-qualification.json).
The public API scan ran on the corrected transport with the same bot, not a
more favorable replacement source. It completed in 53.467s including the
small independent count lookup (885 bytes). Four serial export requests
transferred 963,234 decoded response bytes. No 429 occurred.

| Request | Raw rows received | Accepted raw rows | Overlap | Outcome |
|---|---:|---:|---:|---|
| 1 | 100 | 97 | 0 | First page committed; partial report available |
| 2 | Interrupted | Uncommitted | — | Cancelled actual response after 6,138 bytes |
| 3 | 100 | 100 | 1 | Same saved `until` as request 2 after closing/reopening |
| 4 | 59 | 59 | 1 | Terminal short page; scan completed |

The archive preserved the first 97 commits and cursor `1714389764698` while
paused. Resumption requested `until=1714389764699`, exactly matching the
interrupted request; the next cursor also included the previous oldest
record. Totals: **259 raw observations = 254 eligible distinct games + 2
eligible overlap duplicates + 3 rejected observations.** The independent
in-memory source monitor saw 257 distinct raw records and the same 254
eligible standard records. Fifteen private evidence pages of up to 17
entries yielded all 254 distinct game keys without duplicate keys. Local
SQLite size was 2,392,064 bytes before deletion.

Six independent comparisons used original source winner, rating, move count,
creation-time and PGN opening-tag facts, not a second copy of the archive's
SQL. All matched exactly:

| Selected cohort | Games | W/D/L | Player moves | Query time |
|---|---:|---:|---:|---:|
| Committed archive | 254 | 107 / 36 / 111 | 9,855 | 144 ms |
| Rated Black blitz | 35 | 10 / 0 / 25 | 1,173 | 30 ms |
| Opponent 1200–2000 and relative gap ±300 | 180 | 85 / 28 / 67 | 6,944 | 128 ms |
| Earlier creation-date interval | 127 | 35 / 18 / 74 | 5,093 | 20 ms |
| Later creation-date interval | 127 | 72 / 18 / 37 | 4,762 | 26 ms |
| Recorded ECO C54 | 57 | 48 / 4 / 5 | 1,940 | 42 ms |

The middle-phase, rated blitz <60-second investigation found 75 surrounding
games and 1,363 observed pre-move clocks in that phase, but zero qualifying
low-clock decisions and zero actual engine measurements in this run. That
is not a finding that the bot made no mistakes under time pressure. We did
not run more engine analysis merely to add an unrelated result to the
synchronization test.

**Cross-endpoint limit:** the official profile count was 252 all-games and
123 rated; the completed export returned 257 distinct raw records and 254
eligible standard records, including 123 rated. Rated totals agree, but
profile per-speed counts (24 bullet, 72 blitz, 8 rapid, 0 classical, 14
correspondence) differ from the eligible export (25, 75, 8, 1, 14). Do not
interpret profile counters as an independent eligible-game ground truth or
hide this inconsistency. The successful acceptance proves traversal and
reconciliation for this returned public population, not the exact number
of all external games ever played. The earlier unfiltered user export
behavior also cannot establish a universal provider availability guarantee.
No new raw source artifact, account access, paid service or deployment
was involved; the temporary archive and supporting files were removed.

## Adjacent bounded Lichess lookup qualification

The same `perfType` ordering problem also affected latest-game discovery and
quick career samples. Their corrected Lichess paths now request one unfiltered
creation-date-ordered prefix, validate raw row count and order before local
exclusions, and retain the previous total requested raw budget for the quick
sample (one `latestLimit` or `perPoolLimit × classCount` prefix rather than
separate filtered requests). Per-class caps are selection limits, not a
promise of balanced latest samples. Local exclusions and actual eligible
counts are reported, without automatic backfilling; use the full archive for
a more complete time-control comparison. Latest-game discovery uses one
prefix of at most four raw rows, the same existing 256 KiB response cap and
no additional provider call. It selects the first eligible finished standard
game, preserves exact ID retrieval, rejects an ordering or participant
violation, does not silently skip a malformed newer eligible record, and
returns an actionable no-eligible-prefix status if necessary. These routes
are not proof of globally latest game completion.

The [bounded live receipt](evidence/live-lichess-bounded-prefix-qualification.json)
records two actual serial `max=4` public requests on the same bot, totaling
40,818 response bytes and 23.581s. With two requested records per Blitz and
Rapid class, the raw prefix held four records; three were locally outside
these selected classes, leaving exactly one Blitz game and no Rapid games.
The response correctly reported underfill, not “no Rapid history.” Single-game
lookup returned the same first qualifying game in the observed prefix (rank 1,
35 verified legal half-moves, identical source ID/date compared privately in
memory). No raw identifiers or PGN were retained, and no engine or consumer
account was accessed. This controlled real-source check does not imply the
source has no other eligible games or that future provider responses are
always complete.

Focused provider/career/resolver/consumer regression: 56 passed, 0 failed,
1 skipped (this managed environment disallows the Unix-domain listener in
that test). The separate 100-record actual adapter-to-MCP integration passed
with a controlled source response and deliberately delayed status polling;
its text-only response and structured result both disclosed the raw 100/100
prefix. Additional controls rejected a provider raw overrun, creation-order
violation in an otherwise excluded row, malformed newer eligible game,
and an entirely ineligible latest prefix; the latter supplies a precise
alternative instead of a global absence-of-games claim.

### Separate migration and bounded-prefix implementation review

Independent reviewers verified the exact prior `ec2466c` source archive
and reran its old filtered transport in a disposable checkout. The
regenerated synthetic SQLite had identical projected three job rows, 123
stored game rows and 246 clock rows; only freshly generated fixture
capability tokens differed. The committed original compressed fixture hash
and SQLite integrity also matched. A distinct fault injection aborted the
completion transaction after the real terminal page was committed: 16
old/new rows remained readable, 15 marked confirmed, old completion time
preserved. Reopen with a persisted 120-second provider cooldown finished
and pruned to the exact 15 corrected IDs from the durable terminal marker
without another request. Fresh advancing-clock snapshot/cutoff consistency
and all 15 focused migration/tie tests passed. No real provider was called.

Adjacent prefix review independently rejected wrong participant even in an
excluded variant, nonmonotonic excluded rows, duplicate raw IDs, and both
an actual 262,145-byte body and oversized declared Content-Length. A tied
creation-time fixture selected the second returned row, not a much older
creation with later final move time. In the quick fixture, exactly one raw
request included the requested inclusive time boundary, three local
exclusions, three adapter records, two replay/selection rejects and one
eligible blitz; no backfill was made. Five real SDK/helper regressions
passed. No global-latest claim or new provider traffic was introduced.
