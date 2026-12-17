# Position analysis and private repertoire

For a post-game review, ask OpenChess for board facts first or enter the
candidate moves you actually considered. `position_facts` reports material,
pawn geometry, file openness and legal mobility for the current side.
`variation_facts` verifies the UCI sequence of each competing line and reports
how board facts change. An isolated pawn, an open file or a king-ray pin is not
by itself an actionable weakness. Ask for a legal counterline before treating a
strategic interpretation as a winning plan.

Use `analyze_candidates` to compare up to five legal moves with fresh, matched
requested Stockfish limits. The engine may overshoot a requested node count
while finishing a search step; the returned resource receipt distinguishes
requested budget from observed work. A bound is from that search, not a theorem.
`analyze_game` looks at a bounded page or explicit plies. Its turning-point
list is a search-difference shortlist among examined moves, not a full-game
ranking or a diagnosis of why a player erred. A whole game's coverage requires
following `nextPly` until it is null.

## Prepare a repertoire line without uploading it

```sh
node bin/openchess.mjs opening_find '{"query":"Catalan","limit":5}'
node bin/openchess.mjs repertoire_remember '{"name":"Queen’s Pawn prep","side":"white","moves":["d2d4","d7d5","g1f3","g8f6","c2c4"],"confirmLocal":true}'
node bin/openchess.mjs repertoire_list '{"side":"white","moves":["g1f3","d7d5","d2d4","g8f6"],"permitted":true}'
```

The last operation reaches the same board by a different move order. It returns
your saved continuation without transmitting the line or note. Notes are omitted from ordinary CLI/MCP results.
Use `includeNotes:true` only when the owner asks to share those private notes
with the selected host. `opening_lookup`
has a different source: official pinned, public named positions and
continuations. Its counts are the number of reference lines, not move
popularity, win frequency or a recommended novelty. An off-book position can
still have a most recent known opening earlier in its legal prefix.

## Investigate an endgame

`endgame_probe` can settle some terminal positions locally. For eligible
nonterminal positions, ask the owner before sending a specific FEN to the
optional Lichess tablebase. Ordinary Stockfish results and tablebase hits are
not proofs. A FEN does not encode earlier repetitions. Use an approximate
engine analysis if exact probing is unavailable; do not smooth over the
distinction between DTZ, DTM, and practical fifty-move-rule outcomes.

Never use these operations to assist in an ongoing game where outside help is
not allowed, including during preparation breaks if the tournament rules
prohibit it. A host can pass the permission flag; OpenChess cannot observe
the user's game environment independently.
