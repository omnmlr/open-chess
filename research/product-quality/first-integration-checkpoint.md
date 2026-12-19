# First local composition checkpoint

This checkpoint applies the following **diffs** to the same pinned main in a disposable checkout. It is not a Git merge, release artifact, or deploy:

| Layer | Draft | Exact candidate |
| --- | --- | --- |
| Review coverage | #46 | e285395f4353eab8bebf3249be4b2a447bad6c51 |
| Archive opponent discovery | #47 | d5dc4829802ef456f83f2d2b1626bd9731090a5d |
| Caro-Kann lesson prototype | #48 | d17bee8a7dab71dc66c39fb241a5de519793431e |
| Diagnostic recovery | #50 | 2b9462ad9493915b1d184f9c84a0e45f69899ea5 |
| Review widget navigation | #51 | 731a69e1fd13894c1be0a92a2af305169bb65bba |
| Comparability helper | #52 | 89bea838d74ae6d53310f79938ac670004ee7438 |
| Off-by-default archive admission | #53 | f28455f3cf6ca43b07ddd38b8a320297b2287865 |
| Opening-preference evidence | #54 | 2562d1c3064977a0fe1819e5fd82b5299feaa24d |

Baseline `ce5a8e8` on Node 24.24.0 and the official Stockfish 19 x86-64 universal executable pinned by .github/workflows/verify.yml: **743 passed, 8 skipped, 0 failed (751)**. Identical local environment with all eight diffs and no runtime flag changes: **784 passed, 8 skipped, 0 failed (792)**. Apply in the order #46, #47, #50, #48, #51, #52, #53, #54 with `git diff --binary <pinned-main> <candidate> | git apply --3way --index` in a disposable checkout; check `git diff --cached --check`, set OPENCHESS_TEST_STOCKFISH to the checksum-verified executable, run `npm test`. Do not push or integrate this temporary checkout.

Observed independent checks: the diagnostic recovered exact local SDK continuation without revealing answers; opponent head-to-head restarted safely and passed a private Unix-socket fixture in hosted CI; real Chromium in a local mock MCP-Apps host showed synchronized graph, board and timeline with bounded score gaps at 620px dark and 390px light. The synthetic browser scores tested display behavior, not engine quality.

Not verified for release: named consumer-host behavior, ARM migration under memory/co-load, long-running timer/ingest fairness, optional queue enablement, and end-to-end integration of authored courses and two-archive comparator. No numerical game rating, CAPS2 parity, larger search defaults, or public endpoint changes are part of the staged result. Research drafts #44, #45 and #49 are separate and did not change engine defaults.
