# OpenChess release handoff

Updated 19 December 2026 for [PR #40](https://github.com/omnmlr/open-chess/pull/40).
The last host inspection identified both services at
`89d61c23d742f14223b5f8a5d43e2aefb17251fd`. A new external HTTPS
initialization returned OpenChess 0.1.0. Confirm the running commits
through Systems Manager before changing either service.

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
- At `24d35bb`, [PR verification](https://github.com/omnmlr/open-chess/actions/runs/50441452305)
  and [push verification](https://github.com/omnmlr/open-chess/actions/runs/50441431212)
  passed. The PR run had 674 passes on Node 22 and 747 on Node 24
  (76 and 3 skipped respectively), with 10 additional integrated journeys
  passing on Node 24. The native lane skipped three optional Maia checks
  and a separate captured-provider journey requiring external files.
  The offline package test built twice and exercised the manifest's stdio
  command. The release gate passed all 34 checks and 11 board links with
  Stockfish 19 and a private Unix socket. The main suite made 32 MCP
  calls without provider traffic.
- Aligned both generated hosted manifests with the package version. The
  HTTPS test now verifies the version on both connections. All six targeted
  checks passed and the live 0.1.0 endpoint correctly failed the new gate
  before any engine requests.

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

1. Check Node 22 and 24 for the final PR head and verify the bundled
   coaching skill through stdio.
2. Merge the release PR after checks, reconciling superseded #15,
   #26 and #28. Confirm the merged tree matches the candidate.
3. Via authorized Systems Manager on the existing OpenChess host, stage the
   exact commit with locked dependencies. Test synthetic SQLite, Unix socket,
   native engine and previous-version reopen. Follow [operator checks](docs/public-release.md).
   Promote both services only when idle. Preserve the old release, archives,
   HTTPS, traffic limits, renewal, resource and spending controls.
4. Verify public TLS, revision hashes, retrieval, overlapping requests,
   measured reports and personal practice through the connector. Publish the
   verified GitHub tag and release. Update this handoff with actual results.
