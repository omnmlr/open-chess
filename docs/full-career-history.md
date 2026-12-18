# Complete career imports and statistics

OpenChess now distinguishes **quick samples**, **durable career statistics**, and
**engine-measured positions**. The old latest-100 request is a quick sample,
not a complete career. A full archive walks the whole available standard
completed-game history in bounded requests and commits verified games to
SQLite. There is no fixed total game-count cap.

## User and operator workflows

- Request a full public history for an exact Lichess or Chess.com username.
  A background job returns an opaque continuation token. Keep it private; it
  grants access to the job state and deletion, not identity or an external
  account.
- Check status or ask for statistics while it works. Reports always count all
  committed eligible games matching the requested filters, label incomplete
  synchronization, and do not execute Stockfish.
- Pause, close the service, or recover after failure; the next resume continues
  from the last committed cursor rather than repeating every accepted game.
  Chess.com's interrupted month is replayed idempotently.
- Refresh an existing archive incrementally. For Lichess, the cursor overlaps
  seven days of game creation dates; older correspondence games can finish late,
  so issue a full rescan for reconciliation. Chess.com validates cached monthly
  archives using response ETag/Last-Modified values. Explicit successful full
  rescans remove records absent from the new source scan; failed/paused rescans
  retain previous records. Incremental scans retain older cached records.
  After upgrading, any Lichess archive without verified unfiltered cursor
  provenance is marked paused and incomplete, even if its previous scan had
  finished. Its committed games, partial reports and previous completion date
  remain available. `resume_full_chess_history` restarts the full unfiltered
  traversal at that archive's stored snapshot; no provider request is made
  merely by opening the database. During reconciliation, `historyTraversal`
  distinguishes newly confirmed games from earlier retained records. Only a
  successful full scan prunes records absent from the source. After it
  finishes, ordinary incremental or full refreshes can use a newer cutoff.
  The current adapter traverses unfiltered creation-ordered source pages,
  advances across excluded records and locally admits supported standard
  completed games. “Complete” means that eligible returned source records
  were traversed at the selected cutoff; provider profile counters can differ.
  See the [actual interrupted/resumed source experiment](../research/game-review/lichess-full-history-live.md).
- Reports accept UTC epoch-millisecond periods, all supported time classes,
  exact opening names or ECO codes, color, rated/casual, source, and absolute
  or player-relative opponent-rating bands. Phase comparisons use separate
  measured clock/engine observations, not a fictitious phase assignment to
  entire games. Opening lists and trend charts show bounded display rows;
  filtered totals and underlying archive are not truncated.
- For timing comparisons, the observed relative clock-trouble indicator means
  at least one pre-move clock at or below max(10 seconds, min(60 seconds, 10%
  of the initial time)). A 180-second game therefore uses 18 seconds; a
  600-second game uses 60 seconds. This is distinct from questioning which
  moves had a strictly below-60-second clock. Games without observed pre-move
  clocks are excluded from the trouble-rate denominator. A mixed-pool cohort
  retains its unadjusted median clock consumption and trouble rate, but the
  clock difference is withheld and each side's broad pool observations are
  reported separately. Even like broad pools can contain different exact
  controls; use an explicit decision-time investigation for matched contexts.
- A separate private evidence page is capped at 100 records or 2 MiB and
  paginates by timestamp and source key for optional later engine measurement.
  Engine search stays in the existing shared admission budget. Full basic
  statistics are never an assertion that every move has been engine-analyzed.

On the consumer service, `start_full_chess_history` starts synchronization;
`get_full_chess_history_status` shows progress, `resume_full_chess_history`
recovers pauses, `refresh_full_chess_history` adds new source records and
`analyze_full_chess_history` reports the selected committed career. Its default
conversation summary retains exact selected totals, rating/clock/phase pool
summaries, coverage and recommendations while omitting repeated chart and
example lists, explicitly named in `omittedFields`. Request `detail: "full"` for
the existing bounded detailed view or use a focused investigation for specific
questions. This does not change the selected game population or engine scope;
optional graphics consume the full report's verified visual evidence and are
shown only on request. Ask for a comparison or skill profile naturally. `analyze_full_history_positions` runs
the next small real Stockfish page once the archive scan completes, and
`get_full_history_engine_progress` summarizes durable measured game/position
counts by exact engine and search budget. A user can also explicitly request
progressive background sampling with `start_full_history_analysis`, choose a
specific archive filter or move phase/clock band, and check the actual ledger
counts through `get_full_history_analysis_status`. The default is up to four
page attempts and 16 reserved game slots; each session is capped at eight
page attempts, 32 game slots, and a five-minute admission window (a dispatched commit and bounded reconciliation can settle afterward). A page samples up to three
decisions per game (plus separately eligible final flag positions within the
engine budget). It does not analyze every move or automatically exhaust large
careers. No provider retrieval or separate engine pool is used. For a conversational
update, keep imported, selected, traversed, sampled and measured counts
distinct; do not substitute a reserved slot or completed bounded sample for
an entire career. Return partial useful findings and only a measured, supported
ETA if available, using the same archive and exact scope rather than restarting.
See the [long-work assistant guidance](assistant-guide.md#guide-longer-work-in-conversation).

The temporary control token supports explicit pause/resume/stop via
`control_full_history_analysis`. Pausing or stopping prevents further pages;
an atomic commit already dispatched may settle before control reports the
final checkpoint. A paused job retains its archive reservation until stopped,
expired or completed; it cannot conflict with a manual page in this consumer
process. The existing shared engine admission reserves a foreground token
when configured capacity permits, but cannot preempt an already-running
page. A failed or unadvanced page ends the bounded session rather than
retrying indefinitely. Committed evidence persists in the existing local
archive database. After a service restart, the temporary control token is
gone: explicitly start a new bounded sample using the original archive
continuation and exact filter/focus. Refresh/reopen resets the traversal
checkpoint and advances the archive revision; stale in-flight engine pages
cannot be applied to the newer revision. The helper's private write endpoint
requires the exact expected generation and snapshot, in addition to its
existing cursor check. Upgrade the consumer and helper together.

For local files, create a PGN archive using `start_pgn_career_archive`, then
run `openchess career-import-file games.pgn -` with the exact continuation
and `permitted:true` in stdin JSON. Call `finish_pgn_career_archive` when
all files are supplied. `start_local_career_archive` copies the existing
local player database in bounded pages; `sync_local_career_archive` continues
and later includes newly imported rows. The derived cache lives alongside
the selected `OPENCHESS_DB` (`.career.sqlite` suffix) and defaults to a 2 GiB
configurable local page budget, `OPENCHESS_CAREER_CACHE_MIB`. A second live
writer is refused rather than racing. `openchess erase --confirm` also
erases local-derived career data; public caches are separately removable
by their archive continuation. Existing backups and exports remain private
copies to manage explicitly.

## Public provider sources and limitations

Use official [Lichess game-export documentation](https://lichess.org/api#tag/Games/operation/apiGamesUser)
([source specification](https://github.com/lichess-org/api/blob/master/doc/specs/tags/games/api-games-user-username.yaml))
and [Chess.com Published-Data API documentation](https://www.chess.com/news/view/published-data-api).
Both expose public game data without requiring account credentials. Lichess
uses reverse creation-time order, finished-standard filters, and overlapping
oldest-millisecond pages (100, then 200 if a tie fills a page); impossible
cursor progress is a visible incomplete/error state, not silently dropped
records. Chess.com provides an archive list and a monthly game array; we
stream individual game objects rather than allocating an entire month and do
not retain unrelated provider objects. A malformed or interrupted archive
never advances that month's checkpoint. Requests are serial inside the helper,
omit credentials and disallow redirects and arbitrary URLs. After HTTP 429,
the process waits for the provider-directed interval (at least one minute)
before another request; the full-history helper stores the cooldown across
service restart and shares admission with quick samples. Provider freshness, hidden/unavailable games, rejected
PGNs, nonstandard variants and missing clocks constrain claims of coverage.
A complete scan is not a guarantee that every game ever played was public or
available. Chess.com's timestamp is completion, Lichess's is creation.
The official APIs may throttle, cache or reject requests. Live scans of huge
histories can take minutes or longer; the internal page size does not cap the
career collection.

## Architecture and data protection

`src/career-archive.mjs` owns the private token-scoped database. Each game is
replayed under the existing standard chess and complete-results checks.
Stable source ID is used for public deduplication, or canonical content ID for
generic PGN, and conflicting source revisions replace the previous committed
record. If two unauthenticated PGNs disagree on existing clock, rating or
reported optional evidence for the same canonical game, the archive keeps the
game result but permanently abstains on the conflicting record's optional
reported metadata, rather than double-counting or manufacturing a measurement.
Local canonical PGN is stored rather than unrelated source annotations.
The database holds compact game and observed clock projections. Every
aggregate query runs over the selected committed rows, not a FEN-heavy array
of the first 100 games. Exact medians use SQLite ordering; chronological
opening familiarity considers only earlier dated games in the same selected
pool and color. Castling, forcing move and low-material phase measurements
are observable playing patterns, not latent personality ratings.

The opt-in network fetch helper can use:

```sh
OPENCHESS_PUBLIC_HISTORY_ARCHIVE=1
OPENCHESS_PUBLIC_HISTORY_ARCHIVE_DB=/operator/private/openchess-career.sqlite
OPENCHESS_PUBLIC_HISTORY_ARCHIVE_MAX_MIB=512
```

Set those on the isolated helper, and enable the archive capability on the
matching consumer service. Use an owner-only durable directory, not the
public document root. Existing database/lock files must be owner-only ordinary
files without links. A separate SQLite writer lock holds an exclusive
transaction on an adjacent lock database; OS process termination releases the
lock without deleting live locks based on guessed PIDs. A concurrent writer
gets a busy error instead of overwriting an active cursor. Stopped helper
processes retain committed jobs in paused state. Default resource policy:
one active provider scan, eight stored job slots, 512 MiB aggregate database
page limit, seven-day inactive **public** cache retention. A quota failure
keeps committed data and requires pruning another unused archive or an
operator-reviewed higher storage allocation before resuming. Report access
refreshes public cache activity. Expired public rows are deleted on service
startup, every five minutes while the helper is running, and at new archive
allocation. Local private archives are excluded from this automatic sweep. Public cache expiration/deletion and a full
rescan are derived-data operations, not removals from source platforms.
SQLite secure deletion is enabled, but backups and physical-device remnants
still require operator handling. Private local archives do not expire
automatically, and have explicit deletion. Keep their database separate from
the public helper; hosted bridge does not expose local append or file access.

`createCareerArchive({path})` also supports local-first ingestion:
`startLocal({player,permitted:true,sourceKind:'pgn'})`, repeated
`appendPgn(token,pgn)` for small batches, or
`appendCareerPgnFile(archive,token,localPath)` from
`src/career-archive-pgn.mjs` for a trusted local file stream, then
`finishLocal(token)`. Stream framing is bounded per game and transaction,
not per file; invalid or oversized individual games are rejected by the
underlying parser or stop the malformed segment with prior committed batches
retained. A trusted local private-store reader can start
`sourceKind:'local-store'` and use
`appendGames(token,games,{expectedCursor,nextCursor})`. The source cursor and
validated batch commit together; mismatched cursors fail, preserving
resumability. These paths never expose local file reads through remote MCP.
`deleteLocalArchives()` removes derived local copies and `delete(token)`
removes a single archive.

## Reproducible qualification

```sh
node --test test/career-archive.test.mjs test/consumer-public-history.test.mjs
node --max-old-space-size=256 test/experiments/career-archive-scale.mjs 20000
```

Observed on the development Node 24 environment, Dec 18, 2026:

- 21 focused tests passed; one legacy Unix socket test skipped because its
  managed environment disallows the listener. Private HTTP route exercised
  directly. Tests cover overlapping date ties, interrupted/reopened SQLite
  state, complete rescan removal, seven+ archive months, ETags, partial month
  retry, 401-game local-store cursor and 450-game streamed PGN file,
  filtered statistics, capability IDs, explicit deletion, writer exclusion,
  local retention, PGN metadata conflict abstention, persisted provider
  cooldown and existing bounded sample/serial provider behavior.
- Reproducible synthetic full scan: **20,000** completed standard legal four-ply
  games, interruption after 100, exact 7,999 wins / 4,000 draws / 8,001 losses,
  20,000 measured clock transitions and style records, six-filter subset 50.
  204 mock provider requests, full resume+sync 7.431 s, full statistics 0.637 s,
  database 36,687,872 bytes, report 25,751 bytes; sampled process RSS peak
  145,973,248 bytes. This measures deterministic local workload, not real
  provider bandwidth or genuine player learning.
- A separate independent run used 20,000 generated games, 250 actual captured
  public Lichess completed games, seven Chess.com synthetic months and exact
  six-filter/keyset pagination checks. This independently exercised the
  archive's data/algorithm path, not live consumer UI.
- A genuine no-credential HTTP request using the production archive adapter
  against the public test account `lichessbot` completed a full scan on this
  day. Its public profile reported seven games; archive imported all seven
  completed standard games, zero rejected rows, 3 wins / 0 draws / 4 losses,
  8.212 seconds through the development network. The actual live test was
  small and does not establish real 20,000-game provider throughput. Fixture
  reconstruction and synthetic scale tests remain separately labeled.
- Actual public Lichess paging at a fixed cutoff: two serial max=100 requests
  (second using the production oldest-time cursor) yielded exactly the same
  200 unique IDs as a separate max=200 request, zero missing or extra. The
  public Chess.com account `erik` returned 234 monthly archive URLs. Streaming
  its current 2026/12 archive returned eight records, seven eligible standard
  completed game entries, one excluded, and a genuine ETag. Full live scanning
  of all 234 months was not performed; exhaustive multi-month cursor and
  caching behavior was tested with generated fixtures.

No hosted deployment, named consumer UI qualification or private-account
ownership is implied by these tests.
