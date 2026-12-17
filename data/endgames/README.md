# Packaged three-piece Syzygy reference

`manifest.json` and the three `.b64` chunks encode WDL50 and rounded DTZ50'' data for every canonical legal king-and-pawn, rook or queen versus bare king position, including either side to move. White/Black strong-side orientation is normalized, then file reflection (pawns) or board dihedral symmetry (pawnless) removes duplicate geometry. The runtime loads the compressed pack lazily, validates length and SHA-256, and presents legal move maps through the Node chess rules engine. No Python, external endpoint, installed Stockfish, or user account is needed for this lookup.

The underlying source is Ronald de Man's [Syzygy tablebase generator](https://github.com/syzygy1/tb), mirrored at [Lichess](https://tablebase.lichess.ovh/tables/standard/). The generator's [terms of use](https://github.com/syzygy1/tb#terms-of-use) expressly permit redistribution of generated tablebase files. The original generator code and Python probing library are not bundled with or imported by OpenChess's Node runtime. Every input file URL, byte size, SHA-256 and upstream-published embedded checksum is pinned in the manifest. The generated pack is a transformed lookup of the same factual chess data, not copied generator/program source. The embedded values were compared to the author's published checksum records; this is not a separate recalculation of the author's checksum algorithm.

## Rebuild and cross-check

Only the optional builder/verifier need Python's independently installed `chess==1.11.2` package. Obtain the exact ten input files from the per-file URLs in the manifest, in a local directory; the scripts fail if a digest or embedded value differs. Their total source footprint is small. Do not add arbitrary tablebase directories or unverified files.

```sh
python scripts/build-three-piece-tablebase.py /path/to/verified-tables NEW_OUTPUT
# Compare canonical counts and raw payload SHA-256 in NEW_OUTPUT/manifest.json.
# The gzip digest can vary with the compression implementation.
python scripts/verify-three-piece-tablebase.py /path/to/verified-tables > /tmp/three-piece-checks.json
node scripts/verify-three-piece-tablebase.mjs /tmp/three-piece-checks.json
```

The independent query-path cross-check is recorded in `examples/overnight-three-piece-verification.json`. All 600 sampled legal positions and 6,499 legal child references agreed with direct source-reader WDL/DTZ. This is additional cross-check evidence; generation exhaustively enumerates canonical legal states.

## Important interpretation

[Syzygy WDL50](https://python-chess.readthedocs.io/en/latest/syzygy.html) assumes the halfmove clock is zero. Its five outcomes distinguish unconditional win/loss, cursed win/blessed loss, and draw. DTZ is signed distance toward zeroing or an ending with possible one-ply rounding, **not distance to mate**. OpenChess returns WDL at zero and rounded DTZ for arbitrary supported boards, actual terminal-rule facts for supplied history, and a strict conservative distance margin at nonzero clocks; it does not assert an adjusted current WDL from an arbitrary historical FEN. `referencePreservingMoves` preserves the zero-clock reference category only. It is not a claim that a quiet move necessarily avoids every past repetition or fifty-move claim. Larger endgames and castling-rights positions are not covered. External tablebase querying, where available separately, must remain explicit opt-in.
