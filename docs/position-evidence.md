# Board facts and candidate lines

`describePosition({fen,moves})` replays an optional legal UCI history and
returns board facts. `traceVariations({fen,moves,variations})` adds up to eight
caller-provided legal candidates, each at most 24 plies, replayed independently
from the same root. It supplies SAN, before/after FENs, captures, promotions,
en passant, ending board facts, and changes from that root. It performs no
search and supplies no engine score.

- Piece counts and White-minus-Black differences are by piece type, not
  conclusions about who is better. “Bishop pair” here means a bishop on each
  square color, rather than any two bishops including same-color promotions.
- Open files have no pawns; semi-open files are named for the color with no
  pawn on that file. Isolation is absence of own pawns on either neighboring
  file. Doubled indicates more than one own pawn on a file. Geometric passed
  means no enemy pawn ahead on the same or adjacent files, not a clear route or
  a forced promotion. Other pieces and exceptional rights such as en passant
  are not part of that pawn label. Pawn support is a direct friendly pawn
  attack on its square, not tactical safety.
- King-front squares report friendly pawn occupancy on the next rank only.
  Absolute-pin geometry means a single friendly piece lies between its king
  and a compatible enemy slider. It does not imply that the piece cannot
  move along the ray or take the slider. Neither fact assesses king safety.
- Legal mobility is for the actual side to move and only describes move
  generation. Never compare raw mobility across different turns as a strategic
  advantage. A position can have legal moves geometrically after an automatic
  draw; trajectories refuse to continue through the known automatic ending.
  Repetition prior to the supplied starting FEN is unknown.
- Deltas are by color, with root side named explicitly; pawn deltas are
  changes in squares, not inferred identities. End positions reached at
  different depths and turns are not equivalent controls.

For a beginner, explain one concrete fact and one legal line: “After the
exchange, Black has no pawn on the d-file; White still does.” For an experienced player, compare
the material and pawn-structure changes across the actual candidate lines
while retaining alternatives and their full legal move paths. Strategic plans,
outposts, sacrifices, time pressure, or who stands better need further evidence;
use bounded engine searches or reasoned human interpretation, not facts dressed
up as certainty.
