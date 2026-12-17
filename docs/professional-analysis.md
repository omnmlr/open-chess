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

## Follow a conversion question across completed games

By default, engine analysis is transient. Set `saveLocal:true` on a specific
`analyze_game` page with the owner's permission to keep local receipts. This
records the reviewed ply, score bound and perspective, node budget, engine
version as reported by the engine, and short candidate lines. Duplicate
receipts are ignored and a failed page is not partially saved. This is an
analysis journal, not a cache or an immutable engine binary attestation.

```sh
node bin/openchess.mjs analyze_game '{"id":"GAME_ID","plies":[24,40],"nodes":50000,"permitted":true,"saveLocal":true}'
node bin/openchess.mjs review_history '{"id":"GAME_ID"}'
node bin/openchess.mjs review_conversion '{"player":"Ari","source":"lichess","timeControl":"rapid","rated":true,"minCp":200}'
```

The conversion shortlist includes only previously reviewed positions. It looks
for exact or lower-bound centipawn estimates from that player's perspective
before a loss or draw, with one candidate per game. Do not call a +2.00 search
estimate a proven win or infer why a player failed to convert. Mate scores and
upper bounds are not mixed into this threshold. Review related positions or
deepen the search before drawing a conclusion. Pool filters keep separate
platforms, time controls and rated/unrated/unknown histories.

Receipts are in the private local SQLite database and profile export/backup.
To remove a game's saved receipts without removing its PGN, use
`review_forget` with its exact ID and `confirmDelete:true` after owner consent.

## Review how an opening has worked for you

```sh
node bin/openchess.mjs opening_review '{"player":"Ari","source":"lichess","timeControl":"rapid","rated":true,"query":"Sicilian","color":"white","limit":60}'
```

This compares outcomes only in completed games from that local pool. It
replays up to 32 legal plies and looks for the last named position in the
pinned corpus, so the filter works even if the imported PGN lacks an
`Opening` tag. The results preserve color, show recognized plies, separate
set-up positions and missing labels, and disclose the sample cap. The pool,
color and date filters run before the cap; the opening query searches that
recent-game sample rather than the entire archive. Follow
one of the returned game IDs into `analyze_game` or compare two legal
alternatives. The observed outcomes do not say why the games were lost.
