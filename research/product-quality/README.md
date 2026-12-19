# Product quality overhaul: evidence gates

The staging branch is based on `ce5a8e85646249a8b7d399913d07180bfb55815a` (main, career report latency fix). This is a readiness record, not a production claim. Approve merge and deploy separately; keep the official site and existing MCP service untouched during development.

## Stage 1: reproduce before tuning

| Lane | Reproducible baseline | Acceptance evidence |
| --- | --- | --- |
| Review and engine | Separate requested nodes, operator cap, actual nodes/depth, pre/post and alternative search receipts; count each unclassified reason separately | Identical frozen source inputs, representative tactical/quiet/defensive/long-line cases, verified terminal positions, repeatability under a measured cap. Never label unsearched positions as known. |
| Calibration | Compare Stockfish WDL, common and rating-conditioned human outcome curves, and independent aggregation on the same input | Player and time/window-disjoint held-out splits where feasible; report pool/sample counts, per-class errors, game-level uncertainty. Human realized outcomes do not prove counterfactual scores; agreement with another reviewer is separate from correctness. |
| Diagnostic | Start with rating/evidence seed, accept a confidently interpreted wrong answer, keep ambiguous answers unscored, verify exact continuation and interruption | Host tool calls and local session evidence are separate. Old actions may not advance twice; the active answer must not leak. No claim of diagnostic Elo. |
| Career | Resolve opponent from owned imported history; no external guessing | Test exact, case, truncated, typo, ambiguous, recency and high-frequency matches. Retain scoped opponent candidates and only expose explicit paginated evidence. Distinct archive tokens must not cross data boundaries. |

Use a documented public completed-game source under its applicable terms; never commit the owner's diagnostic or game transcripts or his archive. Use synthetic legal positions for repository replay when needed. Missing opponent moves in a user-tested puzzle remain missing until actual positions are supplied; engine-predicted replies cannot serve as an observed record.

## Stage 2: build upon the baseline

- Archive synchronization currently serializes one network-heavy job. When busy, a new archive may be persisted as a paused job with a private resume token, while a separately defined exact-game lane can yield at an eligible archive boundary. Neither is automatic fair progress across two full archives. Record queue admission, restart recovery, independent cancellation and lightweight status latency before selecting a design. Bound per-provider requests and use actual cooldowns; keep engine permits separate from archive and status work. Avoid overlapping writes to the same archive and preserve existing checkpoints and deletions.
- Add concise default review, with verified move evidence, review progress, synchronized optional board/graph/moves when hosted, and a text fallback. A rendered host UI requires a host observation.
- Qualify demonstration/practice/assessment state transitions, active color/orientation, legal alternatives, opening preference, and delayed independent recall. A successful guided move is not evidence of mastery.
- Verify sparse archives, exact concurrent report/status/sync traces, privilege separation, restart/cancellation, and no changes to resource limits or paid infrastructure. Chess Wrapped is secondary. AI-versus-AI is deferred.

## Reference scope

Use published [Chess.com Game Review V2 behavior](https://www.chess.com/news/view/chesscom-launches-game-review-v2), [Backrank's public analysis](https://backrank.io/blog/how-chess-accuracy-works), and independently licensed comparators for hypotheses. [Chess.com's terms](https://www.chess.com/legal/user-agreement) restrict reverse engineering of the service and dataset use. Do not inspect restricted implementations, bypass access, or harvest proprietary review labels. A large comparative label benchmark requires appropriate permission; use permitted datasets such as the [Lichess open database](https://database.lichess.org/) for independent training and outcome evaluation. Do not call an independent estimator CAPS2 or a Chess.com implementation.

Release decisions must include exact commits and host/engine/data evidence, an independent failure review, proven rollback constraints, and explicit user approval. Report observed performance instead of promising the proposed benchmark targets.
