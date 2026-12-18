# README screenshot provenance

The earlier `guided-lesson.png` and `chess-wrapped.png` images are crops
of actual 390 CSS px Chromium renders of the
consumer resource from the release candidate (code 3b80cffe), using
`scripts/overnight-browser-acceptance.mjs` at the time of this documentation
update. The sandboxed browser harness calls the real loopback MCP server and
uses an example learning response and the synthetic controlled-career PGN.
The lesson shows actual feedback after a verified choice; the Wrapped card
uses the name-hide control. No personal data or live third-party host login
was used. Only the visible viewport was cropped; no UI/text has been
reconstructed or generated.


## Current README examples

- `game-performance.png` is the original 1080 × 1440 PNG produced by an
  actual user-gesture download in the local browser acceptance for the
  approved game-card design (integration checkpoint `203dd22`). The actual
  completed public Lichess game was obtained and provider metadata separately
  verified before the bounded Stockfish MCP review. All 30 half-moves were
  reviewed; Black's independent OpenChess accuracy estimate is based on
  13 of 15 potentially eligible choices. The visible pre-game rating is
  public game metadata. No username, photograph, private account data or
  source account identifier appears in the image. This is not an official
  Lichess/Chess.com review score.
- `review-practice.png` is the original **390 × 1015** local Chromium capture
  of the native engine-backed practice workflow, using a controlled completed
  Fool's Mate fixture. The browser sent the actual wrong and corrected
  defensive moves to the live local MCP service and displayed the verified
  reply. This is product-functionality evidence, not a player's personal
  record or demonstration of human learning.

Both current examples are unchanged native outputs, without reconstructed
text, mock graphics or embedded private identities. The images carry no
PNG text/profile metadata. They demonstrate the actual local service and
browser harness, not successful rendering on a particular consumer AI
platform or a live hosted release. See [visual acceptance details](../../design/VISUALS.md)
for workflow, source limitations and test commands.
