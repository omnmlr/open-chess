# Exact career-derived checking knight fork practice

The career tool previously withheld non-mate exercises even when a measured
decision contained a legally provable fork. It now reuses the individual
reviewer's exact checking-knight fork proof, requiring a measured better
checking knight candidate, the independently replayed fork geometry, and
identical complete historical and standalone answer sets. The played move
must not be in that answer set. Existing mate and immediate-defense practice
retains priority; at most 12 additional candidate roots are checked per
bounded career sample and at most six exercises are returned. No additional
engine searches or provider calls are introduced. Exact material gain over
the checked sequence is not a proof of best play or ultimate game result.

Independent matched comparison used native Stockfish 19, 4,000 requested
nodes, identical opaque actual receipt for old and new implementation,
one warmup and six alternating runs. All positions/games were authored
legal completed fixtures. These are local measurements, not hosted latency
or a representative player prevalence estimate.

| Control | Baseline/new exact drills | Baseline → new median processing |
| --- | --- | --- |
| Missed checking knight fork, one measured decision | 0 → 1 | 1.09 → 19.19 ms |
| Same board, historical fifth repetition would draw | 0 → 0 | 7.42 → 21.03 ms |
| Four ordinary legal games, 12 measured decisions, no candidate geometry | 0 → 0 | 17.37 → 17.60 ms |

The positive control's reference had 1,101 centipawn measured loss and 1.0
expected engine-score loss. The negative control's standalone answer was
legal but its actual game history prevented a qualifying proof. This confirms
that a FEN-only geometry match is insufficient. Independent timing used two,
13, and 20 searches respectively, once for each shared comparison receipt.

Actual local MCP calls tested pasted completed PGN, an explicitly authored
public-provider fixture through the real helper, and a persistent career
archive. All three routes opened the same answer-hidden, familiar exercise,
and a valid answer could be submitted without incrementing independent
assessment counters. Wrong legal move handling, preserved prior defense
completion on the same board, and history-dependent abstention are covered
in `test/career-fork-practice.test.mjs`: 3/3 native passed. The simulated
provider response is not claimed as live provider or named consumer testing.
