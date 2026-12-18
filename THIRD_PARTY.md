# Third-party notices

- [chess.js 1.4.0](https://github.com/jhlywa/chess.js), BSD-2-Clause. Included as a dependency, not copied; see its installed LICENSE.
- [Model Context Protocol TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk), MIT; [Zod](https://github.com/colinhacks/zod), MIT. Locked dependencies retain their upstream notices.
- [jpeg-js 0.4.4](https://github.com/jpeg-js/jpeg-js), BSD-3-Clause package license. Used only by the bounded optional public-profile thumbnail worker; no image code is copied into OpenChess. The installed package `LICENSE`, `README.md` and source headers retain upstream notices, including the Apache-2.0 decoder and Adobe encoder terms. The dependency has no transitive dependencies. Photos are not bundled or relicensed.
- [Stockfish](https://github.com/official-stockfish/Stockfish), GPL-3.0. OpenChess runs a separately installed executable over UCI and does not distribute Stockfish, its weights or its source. Redistributors of Stockfish must satisfy the engine's licensing requirements.
- Initial project fixtures are authored for verification, except where an individual file records a source. No dependency on a proprietary chess corpus.

- The [Lichess opening-name corpus](https://github.com/lichess-org/chess-openings/tree/48a8c0e733facfdc9a3723fe882e51ec28014074) is CC0-1.0. The deterministic index, provenance hashes and [CC0 text](data/openings/CC0-1.0.txt) are packaged separately from original toolkit code.

- Curriculum puzzle **00sHx** is from the [Lichess CC0 puzzle database](https://database.lichess.org/#puzzles). Source data and verification boundaries are documented in [the exercise catalogue](docs/curriculum-bank.md). No raw Syzygy files or GPL verification libraries are bundled.

- The 24 source positions in `data/learning/lichess-mates-v1.json` are drawn from the [Lichess CC0-1.0 puzzle database](https://database.lichess.org/#puzzles), with source range, digest and independent solution verification in [consumer learning](docs/consumer-learning.md). The three anonymized example games in `examples/overnight-public-game-fixtures.json` are from the [Lichess CC0-1.0 games archive](https://database.lichess.org/); the exact source archive and selection are recorded in the fixture.

- `data/endgames/` contains a transformed, offline three-piece WDL/rounded DTZ lookup derived from Ronald de Man's [Syzygy generated tablebase data](https://github.com/syzygy1/tb#terms-of-use), whose terms explicitly permit redistribution of generated tablebase files. The source input digests, derivation, independent source-reader cross-check and limitations are recorded in [data/endgames/README.md](data/endgames/README.md). No upstream generator code or Python runtime dependency is bundled.
