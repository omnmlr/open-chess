# Career archive fairness: measured baseline and gated design

Baseline source: `ce5a8e85646249a8b7d399913d07180bfb55815a`. This change adds only a synthetic fixture and design note. Run:

```sh
node --test test/public-history-mixed-baseline.test.mjs \
  test/consumer-public-history.test.mjs test/career-archive-progress.test.mjs
```

## Observed behavior

The fixture uses the actual localhost HTTP helper and a disk-backed SQLite archive. The injected fetch function rejects any unplanned URL; it never contacts a provider. An unresolved first player's Chess.com month keeps the active runner busy until the test releases it. A second player's archive gets HTTP 202, a distinct private token, and a paused `shared-worker` result. An immediate explicit resume returns HTTP 429. The second archive does **not** run when the first finishes; it requires an explicit resume. Both archives remain independently accessible and the parked token survives service close/reopen. An unknown token gets 404 without player data. The fixture records a simulated cooldown using the archive's normal persistence method, reopens the store, and confirms it blocks Chess.com while permitting a third, Lichess archive. Subsequent explicit resume completes the second archive.

One measured run: 24 localhost status responses under an unresolved provider request, p50 **5.665 ms**, p95 **8.469 ms**; second-job parked response **6.279 ms**. Four unique injected provider requests; peak one in flight. Combined nearby suite **18 passed, 2 skipped, 0 failed**. These times are diagnostic samples, not production latency promises and not evidence of SQLite fairness during large synchronous ingest/report batches. No real provider, AWS, hosted engine or user game is involved. Unknown-token isolation is a capability check, not proof of caller identity if a valid token is shared.

## Minimal candidate architecture for review

1. Keep a single provider-request slot; do not increase resource caps. Replace parked-but-never-dispatched semantics with bounded, durable queued intent in the existing archive database for explicitly permitted starts/resumes. Use internal archive IDs only. Reuse parked limits and TTL, with queue membership written atomically with admission, pause, delete and cancel. Do not expose other owners' tokens, names, positions or queue links; a short owner-local state and unknown ETA are sufficient.
2. Split the current loop into scheduler steps with one *qualified* boundary per quantum: settled Chess.com index, fully consumed month plus committed validator/cursor, or completed Lichess page plus committed cursor. Never switch during a live response, inside the synchronous write transaction, or during completion reconciliation. Atomically update cursor and establish next eligibility; after that release the one execution slot before dispatching anything else. Voluntary safe boundary yield is distinct from user pause, cancellation, provider failure and timeout.
3. Schedule eligible archives by bounded round-robin (oldest last service, stable enqueue order), skipping persistent provider backoff without discarding that job, and consider the existing bounded exact-game short lane at boundaries. Keep at most one short dispatch before an eligible archive quantum so continuous short requests cannot starve archive work. Use the current per-provider transport reservation and cooldown; do not parallelize same-provider calls. Sleep until an eligible timer/deadline when all queued jobs are cooling down; do not invent wait estimates from provider page sizes.
4. One in-flight generation and token per user-requested job. A repeated resume using that token is idempotent. Do not coalesce separate users by public username: doing so would cross token boundaries and reveal unrelated job existence. Stable unique record keys and per-boundary commits avoid duplicate games and needless network retries through intentional handoff. After a mid-month process crash, a request may need replay because the provider offers no documented resumable sub-month cursor; deduplicate and preserve exact counts rather than claim exactly-once network execution.
5. A durable queue needs explicit upgrade/rollback behavior. Recover interrupted running rows as paused with the last committed cursor unless a successfully committed scheduler yield already made an eligible queued row. New queued intent must not silently become running on an older binary; rehearse upgrade and downgrade with both queued and active archives plus a live old archive. Close should drain safely and never reopen a cancelled job.
6. Keep lightweight status independent of provider and engine admission. A slow network fixture does not cover a synchronous parsing/SQLite spike; measure worst-case 100/200 Lichess page, Chess.com batch size, large report and poll load concurrently before making a latency claim.

## Candidate acceptance cases

- Two authorized archives make alternating committed progress at a bounded number of safe page/month boundaries without callers reissuing starts. A third exact game gets the existing low-latency lane without duplicate provider calls or permanent starvation.
- Backoff skips only the affected provider and is enforced after a restart, including when all jobs back off. Rate limited/timeout does not falsely mark queued work completed.
- Poll, cancel, delete, resume and paginated reporting remain token-scoped and HTTP contracts remain bounded. Explicit pause and stale/expired tokens never auto-start.
- Test graceful close and process kill on both sides of an atomic commit; no uncommitted result, skipped finalization, or loss of an already committed cursor. Output literal request order, max active provider requests, unique accepted records, and p50/p95 status under both network and bounded ingest mixes.
