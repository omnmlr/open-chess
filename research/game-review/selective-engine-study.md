# Same-root selective Stockfish recheck: fixed-batch pilot

**Decision: no runtime change.** The selective budget produced no additional independently proven solution, no additional agreement with a deeper run, and one additional abstention. One shallower recommendation that did not match the deeper run was withheld; this is a search disagreement, not a proven chess error.

## Protocol

A frozen 32-position convenience batch: 24 pre-existing repository CC0 Lichess short-mate fixtures (16 mates in one, 8 in two; existing exhaustive legal-response labels), plus eight original opening prefixes. Only fixture membership in the exhaustive solution list counts as chess ground truth here; FEN-only proof assumptions apply. Composed positions have no proof or human label. The existing `review-budget-stability.mjs` measured independent 8k/50k full-root runs; this study instead compares equal requested total budget and a common restricted root pool followed by independent unrestricted search.

- Cold official Stockfish 19 process per search, one thread, 16 MiB hash, UCI WDL, FEN root. The first 8k MultiPV root scan proposes candidates (unique native best and latest completed exact same-depth top-three lines). Both arms restrict recheck to the **same** candidate pool on the same root, then confirm unrestricted.
- Fixed pre-confirmation priority: missing comparable evidence or baseline best/top mismatch first; then smallest coherent top-two expected-score gap; ID sorts ties. No referee or solution label determines allocation. This is not a tuned threshold.
- Uniform adds 10k restricted + 6k unrestricted at every root. Selective adds 27k + 13k to eight flagged roots and 4k + 4k elsewhere. Both request 768,000 nodes per 32 roots including the common baseline; measured last-published totals were 764,476 and 761,963 respectively. Engine node counters are not wall-clock nor cost claims.
- Report an estimate only if both runs' native best move matches their respective coherent exact top and each other, score types agree, and signed mate distance agrees when applicable. Otherwise abstain. No definitive uniqueness claimed from restricted candidates, WDL gaps, or mate scores.
- A separate cold unrestricted 120k run per position is only a conditional engine-agreement comparator. Native referee best can itself differ from the last coherent exact line. Its budget and expense are excluded equally from the two arms. No comparison to private services, users, or Chess.com algorithms.

| Metric | Uniform | Selective |
|---|---:|---:|
| Proven mate fixtures matched, of 24 | 24 | 24 |
| Contradicted proven fixture | 0 | 0 |
| Non-proof estimates issued, of 8 | 4 | 3 |
| Non-proof estimates matching 120k comparator, of 8 | 3 | 3 |
| All estimates issued, of 32 | 28 | 27 |
| Unrestricted best outside initial candidate pool, of 32 | 1 | 1 |
| Raw unrestricted best matching 120k comparator, ignoring abstention, of 32 | 29 | 28 |

Both arms abstained on four ambiguous composed roots; selective additionally withheld the Italian-development estimate `d2d4` where the comparator chose `d2d3`. Budget allocation sent extra work to six of eight composed roots and two of 24 maters. The 24 short mates are strongly saturated and eight opening roots do not characterize practical accuracy. Evaluated budget shares are a single fixed protocol, not independently calibrated, and no output qualifies game-review accuracy or real-world latency.

Before revisiting production, obtain a larger held-out dataset of legal authored or licensed hard tactics (including only-move defense, underpromotion and misleading quiet alternatives), exact tablebase endgames with the applicable draw-rule assumptions, and well-adjudicated nonforcing positions. Compare danger/coverage with paired uncertainty, candidate recall, warm-process measured latency and queue fairness. Prespecify priority features and do not tune on the final test batch. Use proof-backed truths only where exact evidence exists; keep deeper-engine disagreement separate from chess error.

Reproduce at repository root with `OPENCHESS_TEST_STOCKFISH=/path/to/stockfish node research/game-review/selective-engine-study.mjs > /tmp/selective-engine-study.json` after installing normal repository dependencies. Requires Python 3 (only stdlib process plumbing) and a trusted local Stockfish 19 binary. The receipt contains only local fixture FENs, proof moves and engine outputs. If Hash, Threads, binary or fixture provenance changes, treat a replay as a distinct run.
