# Advanced training supplement

The advanced practice and public assessment bank adds nine original five-piece
rook-and-pawn-versus-rook positions. Themes include when a quiet rook move
holds, a checking defense, pawn tempi, king placement, a material transition,
and the side without the pawn playing for a win. The exact objective is to
preserve the supplied root win/draw category. Every equally preserving move
is accepted. A different choice might lose, draw instead of win, or retain a
cursed/blessed category rather than the requested one. There is no DTZ,
distance-to-mate, "human easiest move", or psychological diagnosis claim.

The five authored, **ungraded** positional studies compare:

1. Queenside pawn expansion and center preparation in a Carlsbad structure.
2. A pawn advance and rook activity around an isolated d-pawn.
3. Different kinds of pawn contact in a locked center.
4. A pawn exchange, advancement, and rook activation in a composed position.
5. Piece activity versus pawn exchange in a composed bishop ending.

The coach can ask for a player's candidate and expected reply before opening a
local engine comparison. Verified lines give actual captures, pawn geometry,
and files before and after the move. The engine receipt gives root perspective,
requested nodes, reported depth and score bounds for each candidate. Equal
requested limits don't guarantee equal search depth. No line is a strategic
answer key, and the facts along a shown reply aren't facts about every reply.
Use a higher bounded budget when answers are close, conflicting or sensitive.

## Provenance and verification

All positions and prompts were authored for OpenChess or generated from original
fixed position construction; opening prefixes are plain chess moves, not
third-party annotations. The rook snapshots were checked with python-chess
1.11.2's Syzygy reader against the public
[Lichess-hosted KRPvKR WDL table](https://tablebase.lichess.ovh/tables/standard/3-4-5-wdl/KRPvKR.rtbw):
`1100e6deaee14ca9a56b69441208462c02ef45b3f56daa3d75f687eb5cf12319` (SHA-256).
One exercise may enter a simpler endgame after a capture; include the applicable
small compatible WDL tables when reproducing the independent probe. No tablebase
bytes or Python dependency are shipped.

Recompute every legal child with `-probe_wdl(child)` because the root mover is
not the child's side to move. Compare the full outcome map, not just the selected
move. All authored roots start at halfmove zero and no prior repetition.
`npm test` verifies coverage and legal lines offline. Setting
`OPENCHESS_TEST_STOCKFISH` additionally exercises all five comparisons with
real Stockfish and matched 30,000 requested nodes per search.

The difficulty and time estimates are starter bands, not player calibrations.
The practice and assessment cards have distinct source and family IDs, but all
are public. They demonstrate software correctness, not hidden benchmark
isolation, educational benefit, or that a player has never seen a related idea.
