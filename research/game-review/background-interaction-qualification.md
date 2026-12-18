# Continuing a chess conversation during background analysis

The actual local MCP server and native Stockfish were tested on two
independent bounded workflows: full completed-game review, and career
engine sampling over an isolated SQLite archive containing 20 legal
controlled games. No live provider requests, personal data or remote
deployment were involved.

Before the correction, a foreground engine request rejected during a
background page said to wait one minute, even though the engine was
available about 2.4 seconds later. This was a user-facing distinction
between temporary engine/network occupancy and real exhausted quota,
not a failure of the admission limit.

The revised response uses different retry guidance for occupancy and
exhausted quota. Active review, history synchronization and career-analysis
status reports expose the actual polling cadence in plain text, including
the option to discuss other chess questions; paused and terminal jobs do
not prescribe polling. Review job tokens are separate assistant-only
text blocks with the same exact extraction phrase and unchanged structured
field, not part of the human-readable summary.

| Measured local workflow | Before | After |
|---|---:|---:|
| Game review, foreground engine available | 2.485 s | 2.433 s |
| Career sampling, foreground engine available | 2.415 s | 2.132 s |
| Other opening/statistics requests while running | 12–47 ms | 13–39 ms |
| 20-game aggregate while sampling | 15 ms | 18 ms |

One controlled run per lane; not a production latency SLA. The change
corrects the advice, not engine speed. Actual rejected calls returned
in 4–23 ms. Limits, engine budget, concurrency and hosting configuration
are unchanged. Focused real MCP and native Stockfish regression tests
passed 23/23 with zero skips. The deterministic tests distinguish
occupancy from quota exhaustion, confirm rejected occupancy does not
consume a token and preserve legacy token extraction.

Run from repository root:

```sh
node --test test/background-job-interaction.test.mjs
```

The specific real mixed-workload timings are independent test observations
rather than a universal throughput benchmark.
