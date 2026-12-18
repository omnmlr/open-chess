# Consumer inference budgets

Set the environment on the loopback consumer process before starting it.
Requests cannot override these limits.

| Setting | Default | Valid values |
| --- | ---: | --- |
| `OPENCHESS_CONSUMER_REVIEW_NODES` | 6,000 | 4,000–50,000 UCI nodes per search |
| `OPENCHESS_CONSUMER_TRAINING_NODES` | 8,000 | 4,000–50,000 UCI nodes per opponent turn |
| `OPENCHESS_CONSUMER_MAX_CONCURRENT_REVIEWS` | 1 | 1 or 2 in-flight review/training requests; the engine supervisor has a matching hard ceiling of 2 subprocesses |
| `OPENCHESS_CONSUMER_REVIEWS_PER_MINUTE` | 12 | 1–1,000 review/training attempts per minute across clients on a single process |
| `OPENCHESS_CONSUMER_REQUESTS_PER_MINUTE` | 180 | 1–1,000 HTTP requests per minute across clients on a single process |
| `OPENCHESS_CONSUMER_POSITION_CACHE_ENTRIES` | 0 (off) | 0–128 volatile standalone-position findings |

Stockfish uses one search thread and 16 MiB hash per process. Depth is an
outcome, not a configurable promise; node and wall limits bound work more
directly. Completed-game review samples at most five positions sequentially,
so one admitted review can consume up to five requested node budgets.
UCI node counts are requested limits, not exact charged node counts.
Position/game review has an eight-second budget. Training has a separate
five-second search budget. Saturated engine slots return a busy result without
queueing. The HTTP intake limit also applies to cached responses and malformed
requests. Live capacity depends on the host, competing processes, and workload.

Each rate bucket starts with up to one minute of tokens and refills continuously.
There are no per-IP buckets trusting forwarding headers or unfairly treating an
entire consumer platform as one person. These are process-wide safety ceilings,
not protection against one noisy client exhausting the shared allowance.
Do not raise throughput or concurrency to clear sustained bursts without
checking host load. The pilot should monitor busy responses; if abuse or noise
becomes material, use authenticated quotas or an approved provider-aware
edge policy and keep method, body and timeout checks in the backend. Across
replicas totals would scale with replica count. Do not horizontally scale this
budget without an explicit decision.

The optional cache keeps only validated standalone position findings (score,
candidate line and engine identification) for up to three minutes in RAM.
Keys are process-secret digests of the exact canonical FEN, including its
clocks, and operator node budget. It does not cache PGN reviews, headers, game
history, training turns, failures, or terminal positions. Old entries are
expired and the least-recently used entry is evicted on capacity overflow.
A restart discards the cache. Because a shared cache can reveal recent repeat
queries via timing, leave it off for anonymous clients unless this behavior is
appropriate and disclosed. It is not intended for private position data.
Run the pinned engine artifact and restart the service when upgrading it.

## Repeatable Linux load rehearsal

From a local checkout with the pinned dependencies installed and a trusted
native Stockfish executable:

```sh
OPENCHESS_STOCKFISH=/absolute/path/to/stockfish \
  node scripts/benchmark-consumer-capacity.mjs
```

The script starts fresh loopback-only server processes, sends synthetic
requests through the same consumer MCP entry point, requires actual Stockfish
evidence on successes, and shuts down each test process. It reports cold mixed
review/play and standalone analysis, paired repeated positions with the cache
enabled, four-way contention, peak sampled process-tree RSS, and CPU seconds
from Linux procfs. Sum RSS can double-count shared pages and sampling can miss
short peaks. It is not a throughput promise, abuse test, or consumer application
test. Re-run after provisioning a real ARM64 or x86-64 pilot, with its CPU quota
and co-tenant controls applied; then compare latency, sustained CPU credits and
cgroup peak memory against the chosen instance limits.

In a Linux x86-64 development run pinned to one AMD CPU with Stockfish 19,
five mixed review/play calls had a 395 ms median and 1.98 s worst observed
latency. Sampled combined RSS was about 397 MiB with one engine slot and
649 MiB with two. Four-way bursts with one slot returned three results and
nine busy responses over three waves; two slots returned six of each.
A repeated FEN measured 470 ms cold and 8–14 ms with the optional cache.
These are small-sample diagnostic figures, not service-level promises.
The official Stockfish 19 ARM64 build also returned a verified mate in one
over the real MCP handler under AArch64 userspace emulation; the later native AWS candidate workload is recorded in
[overnight qualification](overnight-candidate.md). A shared-engine career
sample of 12 own moves across four actual public completed games took 5.525 s
under a 60% CPU quota; combined consumer/helper/lightweight client cgroup peak
was approximately 340 MiB. An earlier helper-engine attempt exceeded its
350 MiB cap and was killed only within staging, motivating the shared engine
admission. This supports keeping one engine slot on the 1 GiB pilot. At the
existing 30 HTTP-request/min and five engine-admission/min ceilings, and one
public import per 30 seconds, report actual workload capacity in requests,
not a speculative user count. For example, ten simultaneously active
players each making a new engine request in a minute exceed the five-per-minute
budget; idle or read-only learners have different usage. No capacity increase
or extra recurring cost is authorized by this test.


### Native pilot contention rehearsal (private candidate, December 17)

Using exact candidate commit `561d6e10b9dfc2e1558a421dcd271ed0818372ed`,
350 MiB memory cap, 60% CPU quota, one engine slot and the stable-pilot
30 HTTP / five engine-per-minute settings, a lightweight loopback client
issued three four-request bursts of completed eight-ply review. Exactly one
per burst completed (1.616–1.779 s); all nine overlapping engine requests
returned busy (97–324 ms). One concurrent learning-plan call in each burst
completed (84–320 ms). A subsequent real MultiPV request completed in 854 ms.
Peak aggregate candidate cgroup memory was 306,429,952 bytes (~292 MiB);
15.19 CPU seconds, 251 throttled periods. The transient service was removed;
existing OpenChess and Caddy stayed active. This is controlled contention and
recovery evidence, not a guarantee of external throughput or capacity under
arbitrary workloads. No new AWS resources or public routes were created.
