# Analysis and validated exercises

OpenChess replays standard chess positions with [chess.js](https://github.com/jhlywa/chess.js), a separate BSD-2-Clause dependency. Install [Stockfish](https://official-stockfish.github.io/docs/stockfish-wiki/Download-and-usage.html) separately to enable engine analysis. OpenChess does not distribute Stockfish binaries, weights or source; Stockfish independently uses GPLv3. Set `OPENCHESS_STOCKFISH` to an absolute path if the installed binary isn't available under its usual name. The executable setting belongs to the local operator, not to incoming tool requests. Only run a trusted executable. Moves, history and normalized positions go to the local child process, not a chess website or model.

## Interpret the evidence

- Pass the actual initial six-field FEN and UCI move prefix when available. An isolated diagram cannot reconstruct earlier repetitions; the FEN is screened for structural/engine safety, not a proof of reachability from the initial chess position.
- Results include the engine-reported name, threads, hash size, requested nodes, actual reported depth/nodes, side-to-move score and legal SAN/UCI lines. An engine name is not binary attestation; record the local binary/weights digest separately for strict reproducibility.
- Fresh single-threaded searches use 16 MiB hash, 1,000–2,000,000 requested nodes and up to five variations. Completion has an independent 8-second wall limit and output bounds. A timeout, inconsistent PV or process error is not an analysis result. Small budgets can leave incomplete or uneven-depth alternatives.
- Centipawns are the engine's normalized evaluation, not exact pawn count or a probability for this player. Mate has its own signed type. WDL, when provided by the engine, is per-mille modeled engine self-play ([Stockfish methodology](https://official-stockfish.github.io/docs/stockfish-wiki/Useful-data.html)).
- Comparing a played move searches the same root once unrestricted and (if different from the best move) once with the played move forced. `cpLoss` is absent when scores aren't compatible exact centipawn estimates. `cpLossLowerBound` can be available when the best score is exact/lower and the played score exact/upper. This is a bound suggested by the **reported searches**, not a mathematical proof about the game. Don't subtract mate scores from centipawns.
- Structural claims such as “the line wins a rook” should be verified by replay; causes such as time pressure, misunderstanding and intent require separate evidence. Do not use these tools in competitive games where outside help is prohibited.

## Exercise proof

`exactMate` verifies mate in at most one or two moves without using Stockfish. For each first move it requires a solver continuation **against every legal defense**, excludes stalemate, and returns every successful first move and its shortest supported forced mate. A node-budget exhaustion returns no partial answers. Claims available from the supplied fifty-move counter can refute a mate; repetition before a bare FEN is unknown. Use a complete result for grading; do not infer broader training effectiveness from a solved puzzle.

Check for a proven exercise at the position before a player's missed move. Keep the played move only as provenance; do not call it a miss if it is one of the accepted solutions. Present the shortest objective, e.g. for “mate in one” do not grade an alternative that only mates in two. Other motifs or longer variants can be engine suggestions or curated material, but this verifier does not prove them. The [Lichess CC0 puzzle database](https://database.lichess.org/#puzzles) offers independently selected candidates; apply its first UCI move before presenting the exercise.

See [FIDE Laws of Chess 9.2, 9.3 and 9.6](https://handbook.fide.com/chapter/E012023) for the difference between claimable and automatic draws. Engine analysis is not a match adjudicator. The adapter recognizes checkmate, stalemate, standard insufficient-material cases, the seventy-five-move limit, and fivefold repetition from the known history prefix. It does not classify every possible dead position.

### Review an entire game in pages

Import completed games, get the game ID from `history`, then run
`openchess analyze_game '{"id":"…","fromPly":1,"pageSize":8,"nodes":10000,"permitted":true}'`.
Pass the returned `nextPly` as the next `fromPly` until it is null. Or use
`plies:[24,40]` for selected moments. Each move comparison has its own capped
search and retains the validated legal prefix. Compare scores only at matched
settings and perspectives; comparing two archived games does not imply a
rating change or that their raw evaluations are directly interchangeable.
