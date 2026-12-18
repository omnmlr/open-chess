# Faster verified learning startup without weakening puzzle proofs

The consumer extension deliberately validates the curriculum before it can
serve a learning session. A cold local profile traced most of that work to
the exact mate solver, especially the 24 pinned Lichess examples (16 mate in
one, eight mate in two). Generating each legal verbose chess.js move already
computes its SAN checkmate suffix. The old verifier then played and undid
every possible final mating candidate and checked checkmate again.

The optimized solver reuses the already calculated exact legal SAN suffix at
terminal mating leaves. On the final solver turn it asks for the public
SAN-only legal list, avoiding unnecessary verbose before/after FEN objects.
All nonterminal branches, all defender replies, claimable fifty-move draws,
automatic draw checks, shortest mate selection and mate precedence remain
unchanged. Every logical visited node is still counted at the same point,
and an exhausted budget still discards incomplete answers. No stored search
result, client, opening file, or external model is trusted to grade the puzzle;
the cold load still re-runs the full verification. No new background work or
lazy loading moves the cost to the first learner.

## Matched local measurements

Three alternating pairs of fresh Node processes compare the pre-optimization
source (`ddaa84a`) and this implementation using the same dependencies and
unchanged data. Start the real `createOvernightConsumerExtension` and consumer
HTTP server, wait for a successful `/healthz`, connect a real local MCP SDK
client, list the tools, request the first beginner lesson, and submit the
verified correct first response. Hash the full evaluated bank including the
ordered current, prior and legacy maps, exact answers, proof receipts,
visited counts and lesson/catalog ordering. All six trials returned the same
digest `1d13ae9cd1cce7e7232bf52a9410127aa3a079916b93d2cdb652436a22cd48b5`
for 141 rows. They also agreed on the first lesson, its correct response, and
the discovered tool count.

| Measured locally | Baseline median | Optimized median | Speedup |
| --- | ---: | ---: | ---: |
| Extension construction, wall time | 3,682 ms | 1,103 ms | 3.34× |
| Extension construction, Node CPU | 3,935 ms | 1,332 ms | 2.95× |
| HTTP health ready from cold probe | 3,824 ms | 1,246 ms | 3.07× |
| First real MCP lesson from cold probe | 3,887 ms | 1,308 ms | 2.97× |
| First lesson after health ready | 62.8 ms | 62.4 ms | 1.01× |
| First correct learner response from cold probe | 3,896 ms | 1,315 ms | 2.96× |

Wall time includes module import, server setup and local MCP calls where
applicable; CPU time is the Node process's measured CPU consumption. The
initial OS process launch is not included because the timer starts inside
the fresh child. Separate process lifetimes prevent a previously prepared
bank from influencing another trial. Both variants were run on the same
shared machine; these are local measurements, not a hosted AWS readiness or
network latency guarantee. See [the raw receipt](learning-cold-start-receipt.json)
for the six actual runs, medians, trial ranges, exact implementation commit,
and pinned data digest.

## Correctness checks

The independent regression traverses every final node by actually making
and undoing its legal move, then calling `isCheckmate`, reproducing the
previous budget-aware solver instead of trusting the SAN optimization.
All 24 pinned positions must match its complete result, not just one
source solution. Additional controls cover exact budget cutoffs, terminal
draw/stalemate, en passant, castling, promotion, defender draw claims and
mate priority at the automatic seventy-five-move limit. An isolated copy
with a changed but legal-looking imported answer key must refuse startup.
These are rule-correctness tests, not a claim of teaching effectiveness.

The combined exact-mate, engine (with actual native Stockfish 19), curriculum,
learning, assessment-expansion, sealed-evaluation and local HTTP MCP tests
passed **69/69**, with no failures or skips.

Run the benchmark with separately installed baseline and candidate trees
(using the pinned dependency versions and the same learning data):

```sh
node scripts/benchmark-learning-cold-start.mjs \
  --baseline=/path/to/ddaa84a --candidate=/path/to/candidate --repeats=3
```

Run the direct equivalence and tamper controls:

```sh
node --test test/exact-mate-leaf.test.mjs
```

### Separate implementation review

An independent reviewer at candidate `dfd1f12` compared the exact old
`ddaa84a:src/puzzles.mjs` solver and new blob `5ebebc6f`, using chess.js 1.4.0.
Five independently generated legal midgames, 15 authored/validated sparse
positions and three other authored positions across nine halfmove counters
produced 47 complete comparisons (16 proven, 31 no mate, 19,806 counted
nodes) plus 132 budget-cutoff comparisons: all 179/179 complete outputs
matched, including SAN, shortest mates, accepted solutions, visited counts
and exhaustion. Inspection of the pinned dependency confirmed SAN-only and
verbose enumeration use the same legal generator/order and the SAN
checkmate suffix applies, checks and undoes the move. New KQ/K and KR/K
controls preserved mate-in-two at halfmove 97, only immediate checkmate at
98–149 (50-move defensive claim and checkmate priority), and none at 150.
The standalone FEN solver cannot infer a prior repetition ledger; this is
unchanged from the old solver. No material defect identified.

### Matched private ARM pilot verification

The existing ARM pilot executed three alternating fresh-process pairs on
Node 22.24.0, exact baseline `dc70c877` and candidate `e53cbecc`, same
400 MiB/60% CPU (48-task bound), exact shared dependency lock and no external
provider calls. Both cold extension construction and an actual first MCP
lesson and correct answer ran in every process. The identical complete
141-row bank and proof/migration digest `1d13ae9c…48b5`, 39 discovered tools,
and successful first-answer behavior matched all six runs.

| Median | Previous | Optimized | Ratio |
| --- | ---: | ---: | ---: |
| Extension CPU time | 12.303 s | 4.014 s | 3.07× |
| Actual HTTP readiness | 21.636 s | 7.613 s | 2.84× |
| First actual lesson response | 22.222 s | 8.103 s | 2.74× |
| First lesson after health | 0.586 s | 0.485 s | 1.21× |

Exact receipts and per-run ranges: [ARM native cold-stage JSON](learning-cold-start-arm-receipt.json).
The temporary stage command completed in 1 min 38s including setup and
cleanup, and the three existing stable services remained active. This
qualified the same constrained architecture, not a public deployment or
consumer-host latency guarantee. No new resources or spending.
