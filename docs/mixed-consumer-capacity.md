# Mixed-load rehearsal and tool resource inventory

Scope: the 65-tool consumer configuration with history, archive, analysis and
learning enabled. Registration names and classifications are from the
consumer registry, not the general CLI or local MCP registry. This is a
baseline, not a public capacity claim or recommendation to raise quotas.

| Primary admission path | Count | Notable hidden or secondary work |
|---|---:|---|
| Core engine | 5 | Stockfish children; cache only exact enabled standalone positions. |
| Core practice | 7 | Synchronous PGN reconstruction, validation or scoring; no Stockfish search. |
| Extension network | 5 | The actual history work runs in the isolated helper after MCP intake. Old software globally admits two starts per minute and excludes active engine work. |
| Extension engine | 11 | Some requests also read archive replay/PGN; exact mate proof consumes CPU without a Stockfish child. |
| Extension poll | 12 | Reports and investigation can do substantial SQLite and replay work; a comparison makes two reads. The career analysis starter enqueues background engine pages. |
| Extension light | 25 | Some controls touch the helper; the completed-game review starter enqueues engine work; exports may read a completed game via its private token. |

All categories pass global HTTP intake and its in-flight ceiling first.
Extension light and poll share a bucket in this baseline, so large analysis
work or polling can leave too little of that allowance for status and stop
controls. Engine background work shares engine slots and honors the existing
foreground reserve. The private helper has separate connection and retained
job bounds, serial outbound history pacing, and provider cooldown. A full
career has its own durable archive quota and a single synchronization
writer; prior cursors and privacy boundaries must survive restarts and
rollbacks. The quick-job map counts retained terminal jobs; active worker
availability alone does not imply cache capacity. See
[src/consumer-http.mjs](../src/consumer-http.mjs),
[src/consumer-overnight.mjs](../src/consumer-overnight.mjs),
[src/consumer-public-history.mjs](../src/consumer-public-history.mjs),
and [src/career-archive.mjs](../src/career-archive.mjs).

## Exact names by primary path

### Core engine (5)

- `review_completed_game`
- `analyze_offline_position`
- `compare_offline_move`
- `show_review_board`
- `play_training_turn`

### Core practice (7)

- `show_chess_replay`
- `start_practice`
- `check_practice_move`
- `open_training_board`
- `explore_chess_opening`
- `make_chess_diagnostic`
- `score_chess_diagnostic`

### Extension network (5)

- `find_completed_chess_game`
- `analyze_public_chess_history`
- `start_full_chess_history`
- `resume_full_chess_history`
- `refresh_full_chess_history`

### Extension engine (11)

- `analyze_history_with_stockfish`
- `analyze_public_history_positions`
- `start_public_personal_practice`
- `analyze_full_history_positions`
- `start_full_history_personal_practice`
- `start_personal_practice`
- `review_chess_game_page`
- `review_completed_game_page`
- `prove_offline_mate`
- `analyze_deep_position`
- `play_adaptive_training_turn`

### Extension poll (12)

- `show_career_overview`
- `get_completed_chess_game_status`
- `get_public_chess_history`
- `get_full_chess_history_status`
- `analyze_full_chess_history`
- `investigate_full_chess_history`
- `compare_full_chess_history`
- `get_full_history_skill_profile`
- `get_full_history_engine_progress`
- `start_full_history_analysis`
- `get_full_history_analysis_status`
- `get_chess_game_review_status`

### Extension light (25)

- `show_chess_visual`
- `start_learning`
- `advance_learning`
- `plan_chess_training`
- `search_learning_library`
- `get_learning_evidence`
- `analyze_chess_history`
- `compare_chess_performance`
- `get_player_skill_profile`
- `cancel_completed_chess_game_lookup`
- `cancel_public_chess_history`
- `cancel_full_chess_history`
- `delete_full_chess_history`
- `control_full_history_analysis`
- `start_chess_game_review`
- `control_chess_game_review`
- `get_chess_game_review_move`
- `practice_reviewed_chess_mistake`
- `export_reviewed_chess_game`
- `prepare_screenshot_position`
- `prepare_opening_from_games`
- `probe_three_piece_endgame`
- `list_teaching_games`
- `show_teaching_game`
- `play_endgame_training_turn`

## Running the synthetic benchmark

Install pinned project dependencies, then use the independently verified
native Stockfish binary, not a simulated engine. Run one wave per process;
start low and do not run this against a public service. Fresh processes
reset provider and quota state. The harness asserts all 65 registered tools,
uses synthetic Chess.com and Lichess responses and a scratch archive, and
reports completed and refused calls and their latency percentiles separately.
A game completion requires the expected provider ID and legal half-move count;
engine completion requires a Stockfish receipt and independently replayable
line. A verified exercise must grade the expected legal defense correctly.
Unexpected injected-provider routes fail the wave. It sends no public provider
traffic. Run several fresh waves with rotated offsets for stability and
single-route checks.

```sh
export OPENCHESS_STOCKFISH=/absolute/path/to/verified-stockfish
for n in 1 2 5 10 20; do
  node scripts/benchmark-consumer-mixed-fixtures.mjs "$n" healthy 0
done
node scripts/benchmark-consumer-mixed-fixtures.mjs 1 healthy 1
node scripts/benchmark-consumer-mixed-fixtures.mjs 1 healthy 2
node scripts/benchmark-consumer-mixed-fixtures.mjs 1 healthy 3
node scripts/benchmark-consumer-mixed-fixtures.mjs 1 healthy 6
node scripts/benchmark-consumer-mixed-fixtures.mjs 1 rate-limit 0
node scripts/benchmark-consumer-mixed-fixtures.mjs 1 timeout 2
node scripts/benchmark-consumer-mixed-fixtures.mjs 5 reconnect 0
```

The default uses the production client's Unix socket mechanism with a scratch
socket. If a managed environment disallows creating a Unix listener, set
`OPENCHESS_BENCHMARK_LOOPBACK_BRIDGE=1` to use its expressly permitted
loopback listener: this substitutes only the test HTTP connector destination,
retaining the actual client response decoding and helper routes. This mode
does not qualify Unix socket installation. Timeout mode requires the isolated short game route and rejects the run
unless one fixture request was aborted and the job reached terminal timeout.
Neither mode changes security,
CPU or HTTP settings of an existing deployment.

Record successful admissions **and** final completion per route, time to
first useful work, p50/p95/p99 per-tool call and end-to-end journey,
source fixture request count, configured limits, timeout/429 outcomes,
and cancellation/recovery. Distinguish no-supported-exercise from software
failure; acceptance of personalized practice still requires a targeted
positive case with an independently legal solution. Treat faster refusals as
failures or settled early capacity responses, never latency wins. A
disconnect only changes the client connection; it is not proof a write
wasn't committed. Reusing the same mock account in many logical workflows
does not establish deduplication unless provider work counts actually fall.

The driver, helper and consumer share one test process, not the deployed
two-systemd-unit layout. Report sampled sum RSS and CPU of that process
and its reaped direct children, not production cgroup memory or exact
per-service accounting. Record coarse sample resolution; sum RSS can
double count shared pages and short peaks can be missed. Cgroup files are sampled at the cgroup filesystem
mount root, not necessarily the effective limits of a nested process group. Where an isolated
authorized target-equivalent environment is available, repeat with the
observed production CPU/memory/process limits and headroom, not example
settings assumed from checked-in units. Stop on OOM, provider spill,
cross-token access, large unexplained errors or exhausted safe budgets.
A single 20-client wave is a burst test, not sustainable throughput.
Confirm target-equivalent capacity with multiple sustained waves and
publish completion/latency thresholds and steady-state recovery evidence.

Additional gating checks before public load qualification:

- Independently issue four quick/game fixtures across allowed virtual
  clock intervals. A fifth should show retained result cap, not provider
  rate limit or active worker; after expiration, a new fixture should
  progress. Report median dispatch/refusal/expiry latency separately.
- In the scheduler candidate, start a long archive against a 47-month
  fixture, then a small distinct career and a one-game lookup. Check that
  the later short operations start work before the long archive finishes,
  with no duplicate upstream work, no deadlock, and stable existing
  progress receipts. Repeat in opposite order and with a stalled provider.
- Verify actual Unix restart, preservation of durable tokens and cursor
  checkpoints, safe queue saturation, and no leakage between capabilities.
  Test independent cancellation/status during load; show whether light/poll
  admission needs a protected lane before release.
- Report memory/CPU budget margins for real short and deep engine work,
  not only framework request overhead. Any real external validation should
  be limited to the approved small fixture/account check, not these waves.
