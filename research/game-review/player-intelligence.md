# Career questions with measurable evidence

Status: implemented and locally tested, 18 December 2026. This is an
evidence-only capability, not an embedded dashboard, player diagnosis or
claim of calibrated chess skill. The existing core tools remain available.

## Product interface

After a user explicitly starts a public completed-game archive, preserve its
opaque continuation privately and reuse that archive for later questions.
Check status while it synchronizes. The status includes committed game count,
records observed (including replays and overlap), rejection and duplicate
observations, the current work stage, and whether partial statistics exist.
Chess.com provides a count of archive months processed. Lichess provides an
oldest-date cursor boundary, not a known total of eligible historical games;
do not invent a percentage or ETA. Report source throttling and resume from
the committed cursor. During incomplete synchronization, return useful
results on the selected committed games, never label them a complete career.

New local CLI and MCP schema: `investigate_full_chess_history`.
The remote consumer uses the existing private data-helper transport and the
same SQLite queries. This operation does not fetch external data, start an
engine search, execute arbitrary SQL or associate a UI resource. Local PGN
history stays local. Examples of natural questions and resulting scoped
arguments:

| User's question | Suggested focus and selection |
| --- | --- |
| "What mistakes do I make with less than a minute left?" | `focus: clock, clockThresholdSeconds: 60`, same pool/phase when possible. Compare known below vs at-or-above clock samples; unobserved clocks are a third category. |
| "Which opening is hurting my results?" | `focus: openings, sort: low-score, minimumGames: 5` and optionally `filters.color`, `filters.timeClasses`. Review weak descriptive groups, not a command to abandon an opening. |
| "How have I done over the last six months?" | `focus: progress, filters.from/through` using UTC milliseconds, month groups, separate rating pools. |
| "Am I improving in endgames?" | `focus: endgame`, compare an earlier and recent period within comparable time/pool groups. Endgame phase scopes clock and measured move evidence; overall score is a whole-game result. |
| "Why do I lose winning games?" | `focus: mistakes`, inspect measured favorable-root outcomes and example positions. This identifies observed cases, not the player's internal reasoning or a proven cause. |
| "How do I fare against stronger opponents?" | `focus: opponents`, relative opponent-rating groups and same rated provider pool. |
| "Which lesson should I watch?" | Use the observed topic and suggested search query; search and verify a few actually relevant learning resources with the host's web capability. No invented URLs or extra paid API. |

`groupBy` selects `timeClass`, `month`, `opening`, `color`, or
`opponentBand`. The grouped results are partitioned by source, time class and
rated status, with opening results separated by player color. Filter by
arbitrary ordered UTC period, exact opening/ECO, color, source, rated
status, or absolute/relative opponent rating. The phase filter is about
measured move/clock observations only. The model can ask follow-up questions
or compare two cohorts using the existing comparison tool.

`limit` and `offset` page group rows (1–30 per result), not individual-game
coverage; show exact population game counts and the number of groups below
a requested minimum. Stable group IDs refer to a fixed grouping of the
committed archive, not a user identity. If synchronization changes the
population between pages, complete or pause it before a consistent comparison.
An oversized result may trim example positions or per-profile group subsets
with explicit `detailTrimmed`, never the exact displayed group results; use
a narrower cohort or shorter group page for more details.

## Statistical and tactical boundaries

- Score is (wins + half draws) / eligible games. Wilson win and conservative
  Hoeffding score intervals are descriptive nominal intervals assuming
  independent observations. Repeated sessions and opponent/context selection
  may break that assumption; a ranked table is not causal evidence.
- The opponent-relative expected-score reference is the logistic
  \(1/(1+10^{(R_{opp}-R_{player})/400})\), computed only over rated
  provider-pool records with known ratings; compare actual score on exactly
  those same records. This is not the provider's official algorithm, human
  win probability, latent skill or proof of an opening advantage. Generic PGN
  headers can provide descriptive values but never a provider rating claim.
- Clock condition is **strictly less than** a specified number of seconds
  before a move, reconstructed from adjacent same-color source clocks. A
  60-second value does not count as below a minute, and a missing interval
  cannot count as either below or above. Time-control-specific relative
  trouble exists separately in the older career reports. Absolute thresholds
  are not equivalent difficulty across bullet and classical.
- Native Stockfish measurements remain separated by engine name and requested
  nodes. Report exact measured game, move and comparable-score denominators;
  a large loss >=100cp is a descriptive same-root search estimate, not a
  human error category. Expected-score loss >= .10 is a separate observation,
  reported as 10 percentage points, not centipawns, game accuracy or Elo.
- The durable ledger now retains exact known mover-relative root estimates
  and optional candidate geometry, rather than only a loss delta. An earlier
  sampled root >= +200cp or positive mate associated with a subsequent loss
  supports a **favorable-position review**, not proof of a mathematically
  forced win or an explanation of how it was lost. Return a few actual
  replayable positions; never reconstruct a missed move from a score alone.
- First sampled legal mate-in-one per game is determined by legal move
  generation, even if Stockfish is uncertain. An exact selectively triggered
  defensive enumeration can prove that the chosen move permitted opponent
  mate in one despite at least one safe legal alternative. It is not a
  denominator of every defensive opportunity.
- A fork, absolute pin, king-skewer, discovered/double check or checkmate
  tag is only recorded if a different better engine candidate after a measured
  large loss has replay-verified geometry. These are candidate line facts
  with distinct game counts, **not** validated frequencies of all actual
  motif opportunities or proof of forced material gain. Host should inspect
  legal reference lines and concrete targets before interpreting. Poor
  exchanges and general positional skill still require stronger evidence.
- Practice suggestions derive from the actual denominators above. Selected
  familiar positions hide solutions, carry exact board FEN, and are not new
  independent exercises. An assistant can invoke the existing live practice
  tools or explore the position separately. A measured change after training
  is not proof that the training caused the change. Host chooses natural
  explanation and resource links; only use graphics when requested or
  contextually useful.

## Durability and data safety

Every provider batch, admitted record and cursor update remain transactional.
A restart resumes a saved cursor. No provider account credentials are used;
the same named-source, request, rate-limit, storage quota and retention
policies apply. The enriched engine ledger migrates existing databases
in place, preserving older rows. Missing historical root estimates and motif
fields remain unknown; a later actual measurement may replace a same-budget
legacy row atomically. Refresh invalidates cursor checkpoints while keeping
unchanged measured rows; same-millisecond refresh cannot accidentally reuse
a stale engine cursor. No-op local-store sync preserves its checkpoint.

Complementary generic PGN metadata on an identical canonical replay can
enrich formerly missing clocks/ratings/header fields without adding a second
game. Incompatible annotations still permanently withdraw optional evidence
for that replay. Source-labeled records must continue to originate from the
trusted provider/import path.

The private data helper's engine feature gate applies to this investigation
too: if disabled, it returns statistics only, no stored engine metrics or
sample FENs. The tool exposes no raw PGN text, filesystem path, archive
capability token or private score-write path. Local synthetic fixture tests
which directly populate the internal ledger are identified as fixtures only.

## Reproducible evaluation

Run:

```sh
npm ci --ignore-scripts
OPENCHESS_TEST_STOCKFISH=/path/to/stockfish node --test test/career-investigation.test.mjs test/archive-engine-progress.test.mjs test/career-archive.test.mjs
node scripts/benchmark-career-investigation.mjs
# Optional bounded public source check; uses the known small test account,
# refuses more than two provider requests and deletes the temporary archive.
OPENCHESS_TEST_STOCKFISH=/path/to/stockfish node scripts/benchmark-career-investigation.mjs --public
```

Actual local run (Node 24.24.0, Stockfish 19, Linux x86_64 cloud, Dec 18):
- Controlled synthetic provider: 20,500 games (legal short replays and
  deliberately generated metadata, not a real player's history), paused in
  request seven at 595 committed games, reopened and resumed exactly; 209
  total provider-fixture requests, 207 duplicate observations. Import
  including restart took 12.820 seconds. Independent ledger checks
  verified all selected wins/draws/losses, own moves, pre-move clock counts,
  strict threshold and explicit time-forfeit counts.
- Four targeted query checks returned exact totals: all games 20,500 in 310 ms
  (11,257 B response), blitz 5,125 in 126 ms (6,551 B), exact opening and
  color 1,709 in 178 ms (11,986 B), arbitrary time/opposition 4,800 in 68 ms
  (23,580 B). Opening grouping across 13 paginated group views returned all
  20,500 games in 64 groups. Incremental refresh added exactly 17 games in
  two requests. Database 45,555,712 bytes; process RSS at end 93,614,080 bytes.
  These are one-run managed-machine measurements before later transport
  deduplication, not a production service throughput promise.
- Separately, actual public Lichess import of the previously small public
  test account `lichessbot`: one real official provider request, seven
  eligible completed games, three wins/four losses, 263 player moves and
  **zero known clock intervals**; no inferred clock statistics. Native
  Stockfish 19 measured 12 actual decisions across four of those games. The
  temporary archive was deleted, not published, and did not affect
  the player's source account.
- Focused real-engine test on controlled completed games independently
  verified exact mate-in-one miss, immediate-mate defense failure, favorable
  final flag position, clock joins, two separate engine budgets, old-ledger
  migration, reopening and explicit deletion. Seven focused investigation
  tests pass. Existing 44 focused career/learning/engine tests passed 43,
  one managed Unix-domain-listener skip. Local CLI and real loopback private
  HTTP route acceptance passed; the actual hosted helper's Unix socket and
  named consumer assistant behavior require integrated qualification.
- A deliberately wide synthetic stress response with 30 long opening groups,
  four separate fixture-only engine profiles and maximal selected examples
  now passes the 85 KiB reply cap without dropping any group or exact game
  total. Fixture scores validate transport behavior, not chess quality.

No public deployment, external announcement, real private user data,
new spend or account changes occurred for this workstream.

### Targeted engine sampling

A large archive may have thousands of recent games that do not contain the
specific kind of decision the player wants to understand. The optional
`positionFocus` of the engine scan addresses this without silently substituting
whole-career samples:

- `{clockBand:"below",clockThresholdSeconds:60}`: sample player decisions with
  an observed strictly less-than-one-minute pre-move clock;
- `{clockBand:"at-or-above",clockThresholdSeconds:60}`: the matched observed
  complement (60 seconds itself belongs here);
- `{clockBand:"unknown"}`: positions with no defensible pre-move clock;
- `{phase:"endgame"}` or an intersection with a clock band: concentrate the
  search budget on decisions in the chosen material-based phase.

Use the same focused scope for `get_full_history_engine_progress` and
`analyze_full_history_positions`; each distinct focus has its own durable
cursor while compatible measured decisions remain deduplicated. The progress
reports scanned games, games containing eligible decisions, encountered
eligible decisions and decisions sampled in the scan. Old checkpoints without
these counters report unknown, not zero. A focus with no matching positions on
a page advances without launching Stockfish. Completion means the game-page
scan has finished, not that every eligible move has been evaluated.

Actual acceptance: native Stockfish test (five deliberately controlled legal
short completed games). Four games had only 60s-or-more observations.
Below-60 sampling advanced over these without launching an engine, recovered
the saved cursor after restart, and measured the one remaining 55s decision.
The independently selected >=60s page measured eight decisions; the unknown
clock page measured four. An endgame-only scan traversed all five short games
with zero engine launches, correctly reporting no matching positions.
Incorrect cursor/focus combinations were rejected. Real local CLI measured
no-match behavior separately, with progress preserved across invocations.
The combined focused career, analysis, learning, archive and helper suite
passed 51 of 52 tests, with one environment-specific Unix listener skip.

### Use measured evidence in the player profile and career comparisons

The earlier full-history profile used only simple engine totals despite the
durable position ledger. It now surfaces exact, compatible sampled evidence
from that ledger: median loss by phase, observed clock-trouble versus
non-trouble loss, first exact immediate-mate opportunity per sampled game,
results after sampled favorable/modest-deficit positions and flagged final
position evaluations. The report skill indicators, separate diagnostic-based
skill profile, and Chess Wrapped engine highlights are aligned. Individual
examples and verified learning suggestions are available through the focused
career investigation. They are not generalized ability scores, and sampled
engine findings never imply exhaustive game analysis.

Selections with multiple engine/search-budget profiles report the unique game
and decision coverage and keep each profile's results separate. Comparisons
can display a measure on both sides, but do not calculate a delta between
different engine/search-budget profiles. Matching profiles allow descriptive
comparisons only; the sampled positions, skill levels, opposition and clock
availability are not necessarily matched. Whole-game statistics remain
independently comparable. If the archive refreshes between the report and
engine-progress reads, the engine measurements are not attached to that
report snapshot.

Actual native verification: 4,000-node White and 8,000-node Black samples
from four controlled completed games returned genuine per-side CP measures
but withheld an unlike-budget delta; the matched-budget comparison returned
zero when comparing the same cohort. Earlier real engine sample tests also
verified the exact missed immediate-mate profile observation, measured
advantage-conversion evidence, Wrapped sample label, pedagogical suggestion
and profile/ledger migration. The combined focused suite now passes 52 of 53
tests; the one managed Unix-domain-listener skip is unchanged. The migration
and stale report-attachment assertions were rerun separately (8/8).
