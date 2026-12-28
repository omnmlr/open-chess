# Two-player career evidence: scope first

**Stable baseline:** `ce5a8e85646249a8b7d399913d07180bfb55815a`.

- The existing `compare_chess_performance` takes one player and two filters over supplied completed PGNs. The existing `compare_full_chess_history` takes one continuation and compares two cohorts; the hosted version guards against changing the source snapshot during the pair of reads. Neither proves separate player identities or is a substitute for two independent archive grants. The existing tools remain unchanged.
- This branch is an additive, pure comparison adapter. It takes two **trusted internal** archive reports. It does not accept user-provided report payloads, mint or consume archive tokens, query the engine, ask for game history, or start a second import. There is no new MCP/HTTP tool in this branch.
- Comparison requires distinct source-account identities, one shared provider-defined broad time class, rated/casual status, an explicit same UTC window and identical optional filters. Both reports must have completed committed coverage through that period, with source-specific date basis and consistent game totals. Incomplete, empty, mismatched, ambiguous or inconsistent evidence is a typed unavailable result. A completed full scan is required on both providers: an incremental refresh can retain games omitted in a later provider response. Lichess uses creation-time traversal; Chess.com uses the completed end-time date basis.
- Report results are descriptive W/D/L and observed score with separate denominators, rated snapshot provenance and clock observation coverage. Clock evidence is omitted if reported player moves, elapsed move observations, elapsed observed games, and pre-move clock denominators are inconsistent. Archive rejected observations are cumulative (can include repeated observations) and are not unique or time-window counts. The adapter never reports a rating, clock or ability delta across independent samples, and does not infer causation or comparable opponent strength. Even in the same broad time class, base time and increment can differ. No shared opponent-name intersection becomes head-to-head evidence.
- Future service integration must resolve both distinct continuations under existing archive ownership/expiry controls, independently verify the same requested filters, and guard that both snapshots stayed stable while reading. Show explicit missing scopes rather than silently fetching or substituting a guessed opponent. Real head-to-head evidence must come from resolved identities and verified shared provider game IDs with consistent roles/results. Common opponents, opening/repertoire comparison and matched clocks/positions are later evidence lanes, not established by this branch.

**Reproduce:** `node --test test/two-player-career-evidence.test.mjs`. Tests exercise the actual SQLite archive and offline injected fixtures for both providers, equal/unequal samples, matching/different filters, identity mismatch, partial/stale or incremental coverage, empty pools, and source-specific semantics. No private records, credentials, external chess API requests or writes outside isolated test fixtures.

### Local-only protocol prototype (separate branch)

Set `OPENCHESS_EXPERIMENT_LOCAL_TWO_PLAYER=1` in the local stdio process to expose
`compare_two_local_player_archives`. It takes two independent opaque archive
continuations and one explicit shared UTC date range, provider, time class and
rated/casual flag. It never displays either continuation. Same record, expired
or missing grant produces the same unavailable result; no side is disclosed.
The capability checks, bounded row checks, both report builds and internal
scan generation/snapshot rechecks occur in one synchronous SQLite read
transaction. No touches, imports, refreshes, inference, HTTP handler, Stockfish
or OAuth/production behavior are added. The provider snapshots need not be
identical to one another; each must be stable and cover the entire common
selected period, and their individual timestamps are recorded.

Experimental resource envelope: 366 days per requested cohort; combined
across both archives, 4,000 committed games, 1,000 selected dated games and
16,000 selected clock rows. The compact SQL path computes only exact outcome,
rating snapshot and elapsed-clock aggregates. It does not build full career
reports. Indexed count probes stop past their current allowance. The local
operation uses zero SQLite lock wait and checks a 120 ms elapsed budget before
and after bounded statements; running SQLite statements are not preempted.
A budget failure never includes a partial comparison. Token fields reach one
common guard, which accepts only strings of exactly 43 permitted characters;
other inputs are not hashed, echoed or used as archive IDs. Both lookup slots
use same-shape reads before any data-dependent aggregate access.

`OPENCHESS_PAIR_MEASURE=1 node --test test/two-player-career-evidence.test.mjs`
replays the exact combined row boundary with two local CPU load workers. In
one Node 24.24.0 x86_64 run, all 31 actual stdio MCP requests completed (one
warm-up excluded from timing); measured median 25.0 ms, p95 35.2 ms, max 35.7 ms.
These are local synthetic fixture round-trip measures, not production or
provider capacity. Local stdio tests also verify restart, default-off tool
discovery, wrong/malformed/missing/oversized/same grants, explicit scope,
non-disclosure and safe work-limit handling.
