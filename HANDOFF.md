# OpenChess release handoff

Updated 19 December 2026. Resume from the tip of `release/coaching-1.0`.
Run `git rev-parse HEAD` to identify the checkpoint. Until promotion the
public services and main branch are at `89d61c23d742f14223b5f8a5d43e2aefb17251fd`.

## Completed

- Integrated #39, the capacity harness #33, cancellation and control fixes
  #34 and #35, and the single exact lookup at archive boundaries #36. Included
  the HTTPS acceptance fix from #28. #26 is already in main via #27.
- Added retrospective move selection, exact review positions and replies,
  credit for comparable moves, rating-sensitive questions and common
  direct/archive tests for practical deterioration. Prepared public setup,
  version 1.0.0, skill instructions and retention notes.
- Verified both live service directories, commit, entry points, resource
  caps, archive counts, renewal timers and proxy configuration through SSM.
  Both existing databases are preserved. No live configuration change yet.

- Pushed first checkpoint `cee56bb`. Its isolated AWS checkout matches the
  expected tree and dependency versions. Setup card passed at 320, 390
  and 800 CSS pixels in both themes. The new candidate gate also replayed
  11 board links. One miss now appears in `isolatedExamples` and follow-ups
  retain nonempty filters. All three affected integration tests passed.

## Evidence and findings

Pinned Stockfish 19 and real local Unix sockets reproduced 8/15 on `faaa4b4`
and 15/15 on `314bd21`. The integrated candidate also scored 15/15, 12/12
targeted flags and 7/7 practice and plan. Seven new test groups and 27
admission checks passed. Synthetic waves through 20 arrivals held one provider
and one engine at peak. Bursts can require retries. No human coach graded
this release. The original three disputed turns were unavailable. An
independent ten-flag sample had seven unfavorable, one competitive and two
favorable endings at 50k nodes. Do not publish player records or tokens.

## Next steps

1. Finish the Node 24 regression and integrated acceptance run, resolve any
   failures and verify Node 22 and 24 in GitHub Actions. Run the release
   checks including `check-release.mjs` in [the qualification directory](research/game-review/coaching-qualification/).
   Check the bundled stdio skill and hosted MCP.
2. Open and merge the release PR after checks, reconciling superseded #15,
   #26 and #28. Confirm the merged tree matches the candidate.
3. Via authorized Systems Manager on the existing OpenChess host, stage the
   exact commit with locked dependencies. Test synthetic SQLite, Unix socket,
   native engine and previous-version reopen. Follow [operator checks](docs/public-release.md).
   Promote both services only when idle. Preserve the old release, archives,
   HTTPS, traffic limits, renewal, resource and spending controls.
4. Verify public TLS, revision hashes, retrieval, overlapping requests,
   measured reports and personal practice through the connector. Publish the
   verified GitHub tag and release. Update this handoff with actual results.
