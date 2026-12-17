# OpenChess architecture and research decisions

The CLI and local stdio MCP share typed service operations; chess.js supplies
legal move generation and standard chess replay. SQLite stores completed-game
evidence, validated exercise items, and attempts. Stockfish is a separate
executable, never a model substitute. No player data is sent to a model or an API
by the core. Public-history requests are explicit; remote analysis, marketplace
publishing, and Lichess bot consent remain out of the initial local environment.

- **Coach:** [Chess-specific instruction research](https://www.sciencedirect.com/science/article/pii/S0361476X06000038) supports testing prediction plus explanation in a narrow endgame setting. [Chess practice studies](https://doi.org/10.1002/acp.1106) are observational. [Retrieval research](https://pubmed.ncbi.nlm.nih.gov/16507066/) motivates delayed recall but does not qualify this scheduler. Separate game opportunities, recalled drills, and provisionally novel transfer; see [the model and simulation](coach.md). Do not collapse rapid/blitz or Chess.com/Lichess with [Glicko-2](https://www.glicko.net/glicko/glicko2.pdf). Longitudinal human validation remains separate from algorithmic testing.
- **Analyze:** [Stockfish UCI](https://official-stockfish.github.io/docs/stockfish-wiki/UCI-&-Commands.html) returns estimates, not a solution to chess or personal win odds. Positions keep legal history when available.
- **Play:** [FIDE laws](https://handbook.fide.com/chapter/E012023) distinguish claimable draws from automatic ones. The local controller stores position and turn sequence separately from private seats; see [Play](play.md).
- **Benchmark:** [ChessBench's documented implementation](https://github.com/sskarz/ChessBench) supplies legal moves, so that track isn't unassisted. OpenChess makes the distinction explicit. Report reproducible configuration and observed results, not Elo from a smoke test; see [Benchmark](benchmark.md).
- **Platform:** [Lichess fair play](https://lichess.org/page/fair-play) prohibits human outside assistance in ordinary games; Board API authorization does not change that. Read-only official history plus manual study import preserve this boundary.
- **Alternatives:** [Maia](https://www.maiachess.com/) models human play; an eventual rated-persona integration needs local dependency and inference qualification. [Syzygy](https://official-stockfish.github.io/docs/stockfish-wiki/Advanced-topics.html) may prove bounded endgames, not general play.

PGN imports keep legal standard main lines and selected tags, not annotations or
variations. Incomplete games stay distinct and are not used for coaching. A
broken unclosed annotation/variation can prevent recovery of later games in the
same file; split that export and reimport the unaffected section. Unknown dates
are sorted after known dates. A source record is append-only on repeated source
IDs; changed upstream results are not silently substituted.
