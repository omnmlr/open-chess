# Bounded autonomous career engine sampling

December 18, 2026. Implemented an explicit in-memory control job over the
existing durable career measurement ledger and shared engine admission. It
does not create a second engine pool or fetch provider data. One active or
paused control job owns an archive capability in a consumer process; manual
durable page advances use the same reservation. The private helper retains
the transactional cursor checks and now also requires the exact expected
archive revision and snapshot for each engine-page write. A completed local
archive reopen advances the same monotonic revision as a public refresh,
even when the timestamps are equal. Synchronous trusted direct archive proof
fixtures may omit that expectation; the private HTTP/socket operation and
production local CLI path cannot.

The default session authorizes at most four page attempts and 16 reserved
game slots, with a maximum eight attempts, 32 slots and a five-minute engine
admission window. A dispatched atomic commit and one final bounded
reconciliation may settle after the window. Attempted slots are reserved
conservatively even when a page is canceled or the last page has fewer games.
Actual durable scanned/matching/sampled/measured counts are separate. An
engine error or partial page with no cursor advance stops the session; no
unbounded automatic retry. The control job is memory-only and never
resurrects itself after a restart. The durable checkpoint and measurements
are not removed on stop or ordinary process interruption.

## Actual local qualification

Used the real consumer MCP SDK, actual private history helper through
loopback TCP, actual SQLite archive, and native Stockfish 19 with the existing
4,000 requested nodes per search on the committed authored twenty-game timing
fixture. This qualified one exact opening-phase, strictly below-60-second
pre-move clock scope. The fixture is invented completed-game data, not
personal or provider records. No external provider requests were made.

- One explicit start continued through **three** automatic pages, scanning
  12 games, without manual page analysis. With the admission clock held
  constant, an engine budget of four reviews/minute admitted those three
  background pages and left one token for an actual interactive Stockfish
  request. The fourth automatic page waited for shared admission; this is
  a token reservation, not preemption of an already running engine page.
- Duplicate background start and a manual durable page against the paused
  archive were declined. Explicit resume began the next page. Test control
  held a genuine private evidence response before commit dispatch; pausing
  then canceled the uncommitted page without advancing its cursor. Another
  explicit resume completed page four, retaining 16 scanned games for the
  scope. Its bounded five-attempt allowance ended with partial status.
- Closed both services and the database. A **separate OS process** opened
  the SQLite file and verified the exact saved cursor, revision and measured
  counts. Fresh consumer/helper instances lost the temporary control token,
  as intended, and an explicit start continued from page four. Held the
  actual successful private atomic commit response for page five, paused
  while it settled, then released the response: the controller accurately
  reported completed traversal rather than pretending the prior count was
  frozen.
- Final ledger: **20 selected, 20 games scanned, 8 games with matching
  decisions, 12 matched and 12 engine-reviewed decisions, 8 games with
  stored observations**. An independent legal PGN/clock enumeration matched
  those opportunity counts. Traversal completion does not imply exhaustive
  analysis or a calibrated skill diagnosis.
- A duplicate cursor write was rejected. Reopened the completed archive
  with the same millisecond clock and unchanged data: old and new snapshots
  were numerically equal, monotonic revision advanced, old initial-cursor
  write and missing-revision request were refused, previous measurements
  retained. Also reopened during an actual automatic page after the old
  evidence response had been fetched; its stale generated receipt was
  refused, the controller stopped with an unconfirmed prior checkpoint, and
  the newer traversal was not advanced.
- Separate deterministic controller controls exercise wait, pause, resume,
  stop, bounded expiration, shared manual reservation, and an injected
  lost atomic commit response: the durable state is re-read exactly once,
  with no automatic duplicate page retry.
- Actual local CLI wrote a revision-bound page (four scanned games, four
  measured moves) and a second CLI process read the same persisted cursor
  and revision.
- Independent follow-up reproduced a stale paused reservation that blocked
  manual analysis after its five-minute deadline until a status call. Manual
  admission now performs the same expiry cleanup as start/status; a clock-
  controlled test verifies it releases the reservation without another poll.
- A second native Stockfish/actual MCP acceptance used two independent SDK
  clients and the real private helper/SQLite ledger. The helper actually
  committed the first four-game page, then the transport adapter deliberately
  lost that response. While it was settling, the second client could not
  start an alias of the same archive and a guessed control token revealed
  no progress. The controller reconciled one real committed page, stopped
  partial, and did not retry after its normal interval. A fresh explicit
  second-client request resumed the exact saved cursor and committed page
  two (eight scanned games total), with only two successful page writes.
  The ordinary summary did not contain the private control token or original
  archive capability; the actual control token was in the assistant-only
  evidence block. This verifies the deliberate reply-loss case, not all
  possible network partitions.

Focused archive/ledger/controller/summary regressions: 19/19 passed with
native Stockfish, followed by the strengthened exact-count native
qualification. No production deployment, multi-process background
coordination, named commercial host, network socket deployment or new
provider access is asserted. The local helper uses the same private
operation handlers through loopback because the managed environment
restricts Unix socket binding.

Reproduce:

```sh
OPENCHESS_TEST_STOCKFISH=/absolute/path/to/trusted/stockfish \
node --test --test-concurrency=1 test/career-background-jobs.test.mjs \
  test/career-background-native.test.mjs test/archive-engine-progress.test.mjs \
  test/career-archive.test.mjs test/career-summary.test.mjs
```

## Independent natural-language agent workflow

A separate model evaluator received the user-level request to investigate
repeated tactical misses under a minute using the synced authored history
and to let a bounded background review progress. It discovered the actual
local MCP tools without implementation guidance or precomputed answers.
It issued six genuine calls (sync status, one start, three polls, focused
investigation); no analytical call advertised custom UI.

The 20-game fixture was already synchronized. One background start with
below-60-second focus, two pages/eight game slots, progressed from queued
to one committed page (4 scanned, 3 matching/measured, 5/8 encountered
decisions sampled) to budget-ended partial (8 scanned, 5 matching/measured,
11/17 encountered decisions sampled). A subsequent actual investigation
found 11 measured decisions out of 41 eligible observed low-clock decisions
from the full archive, with 2 rule-proven missed immediate-mate defenses
in distinct sampled games (g4 at 43s and 38s, both followed by Qh4#).
The evaluator recommended checking immediate opposing threats before
pushing a pawn and explained that the sparse sample does not establish a
larger miss rate or a causal impact of clock pressure. No own mate-in-one
opportunity was observed; this is not evidence of no offensive misses.

This is actual controlled local model/MCP/Stockfish tool discovery and
bounded progress, not a real player's analysis, a named consumer app test,
or a demonstration of automatic exhaustive analysis.
