# Phase II: evidence before coaching claims

## Audit and decision

Phase I's legal replay, local SQLite, bounded Stockfish, CLI/MCP, and shared-local
play remain foundations. The first upgrade is to preserve what was observed, what
was not observed, and what the learner had already seen. This is a change to the
evidence model, not a replacement chess engine.

- A position miss, a game with any miss, and an opportunity selected before
  scoring are different denominators. Report them separately. Use the first
  eligible opportunity per game as a comparable sample, retain abstentions and
  version provenance. Compare disjoint time windows only within the same
  player, source, variant, pool, detector, and conditions. Report sample sizes
  and uncertainty, never a fictional skill score. [Wilson interval evaluation](https://web.pdx.edu/~ihd/stat563.S17/brown.pdf);
  [Glicko-2](https://www.glicko.net/glicko/glicko2.pdf) pertains to game outcomes.
- A novice endgame experiment supports prediction with self-explanation in
  king and rook against king, not broad performance guarantees.
  [Chess self-explanation experiment](https://repub.eur.nl/pub/66197). Strong
  players should be able to present competing lines before revealing analysis;
  [expert decision-making study](https://pubmed.ncbi.nlm.nih.gov/22541584/).
  Delayed uncued retrieval, hints/cues, repeat recollection, and unfamiliar
  items need separate evidence. A changed FEN alone is not demonstrated
  transfer. [General spacing research](https://pubmed.ncbi.nlm.nih.gov/19076480/).
- Stockfish scores describe bounded engine searches. Compare candidates at
  matched budgets and perspectives; output verified board facts separately
  from plans or judgments. [Stockfish WDL model](https://github.com/official-stockfish/WDL_model).
  A pinned [CC0 canonical opening corpus](https://github.com/lichess-org/chess-openings)
  can support transpositions without sending a repertoire online; Syzygy is
  separate exact evidence with specific draw-rule and distance semantics.
- Competitors already offer Stockfish + MCP + generated drills. OpenChess
  should differentiate on durable player evidence, verified alternatives,
  curriculum that distinguishes practice from assessment, and owner-controlled
  data and evaluation. See [Chess Coach MCP diagnosis](https://github.com/parkseokjune/chess-coach-mcp)
  and [ChessGpt classification](https://github.com/andrewnakas/ChessGpt/blob/main/docs/classification.md).

## Build order and gates

1. **Evidence foundations:** independent math/reporting, append-only scoped
   receipts, stable assignment IDs, dated first responses, hints, no retry
   inflation. Keep Phase I records readable; they cannot be recast as
   uncued or delayed evidence. Verify migration, isolation, replay and backup.
2. **Analysis:** unify replay terminal behavior; cancel inner engine work,
   apply actual budgets and coherent MultiPV, add board evidence, candidate
   comparison, provenance-aware caching. Qualify using real Stockfish and
   independently labeled positions. Then integrate opening index, repertoire
   retrieval and validated endgames with explicit proof/evaluation distinction.
3. **Curriculum:** combine confidence, severity, repertoire/goals,
   prerequisites, difficulty and feedback. Compare chronological held-out
   forecasting against fixed/smoothed baselines, never use training observations
   to define independent ground truth. Human outcomes need a separate
   matched-time, delayed novel-position and subsequent-game study.
4. **Interfaces and play:** advance consented official [Lichess study and bot
   operations](https://github.com/lichess-org/api/tree/master/doc/specs/tags).
   Use explicit private visibility, approved write previews, bounded retries
   and reconciliation; no automatic account conversion. Test offline first,
   then authorized external qualification. Keep local/private alternatives.
5. **Benchmarks, access and presentation:** sealed unseen test families,
   separation by assistance and representation, explicit failures and
   uncertainty; qualify named clients and local app packaging separately
   from publication; preserve existing data and publish readable evidence.
