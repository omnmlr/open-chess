# Offline opening reference

OpenChess includes 3,865 named records from the [Lichess chess-openings dataset](https://github.com/lichess-org/chess-openings/tree/48a8c0e733facfdc9a3723fe882e51ec28014074) (CC0-1.0). It is a **reference**, not a recommendation engine, an opening explorer with game statistics, a player repertoire database, or an ECO classification of every legal position. No network calls or tracking take place.

- `identifyOpening({moves, fen?})` validates and replays up to 256 coordinate UCI moves. It reports the latest recognized position, its relative ply and a canonical reference line, which can differ from the move order played. Provide the starting FEN only if the move list starts from it; otherwise omit it for the normal initial position.
- `lookupOpening({fen?, moves?, limit?})` gives known reference continuations from the **exact current position**, replay-validates the return moves, and reports omitted rows. `namedLineCount` is the number of rows taking that next move from this position, never frequency in played games or evidence of quality. If off book, an earlier named position does not justify continuations from the current position.
- `findOpenings({query, limit?})` searches names and ECO, insensitive to case and accents. It preserves separate records with the same title. If several names share an exact position, the exact recorded input line takes precedence during replay and other rows are aliases; this revision contains no duplicate endpoint positions.

Named positions are keyed by the first four fields of chess.js's normal FEN (piece placement, side, castling, legally usable en passant); counters are excluded. Strict standard-chess FEN validation and shared UCI replay apply. An opening name is derived evidence and should not overwrite the source tag of an imported game. This tool does not independently assert that a position is eligible for outside help. Use it for completed games and permitted study, not a live game whose rules forbid assistance.

## Rebuild and provenance

Obtain the five root TSV files and `COPYING.txt` from the exact upstream commit above. From the repository root:

```sh
npm ci --ignore-scripts
node scripts/build-openings.mjs path/to/upstream-files data/openings
node --test test/openings.test.mjs
```

The offline build checks each source file against the pinned SHA-256 digest in `source-checksums.json`, legally replays every row with the locked chess.js library, and generates a deterministic JSON payload. Shipped ASCII chunks together hold its gzip snapshot; the runtime validates the decompressed payload checksum and limits its size. Upstream copyright terms are in `data/openings/CC0-1.0.txt`.
