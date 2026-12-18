# Actual two-agent local chess match

A controlled offline match on December 18, separate from public play,
used the existing OpenChess local SQLite referee. The starting position
came from the shipped CC0 practice source; no puzzle answer or legal
move list was supplied to either participant. Two separate AI worker
instances were instructed to choose a single move using the accepted
FEN only, without external tools, engine assistance or consultation.
This declared condition is not a proof of isolation or a model-strength
comparison; the model instances share the available agent family and
their exact model identifiers are not independently qualified.

- White worker replied `Rd8+`; referee accepted sequence 0 → 1.
- Black worker replied `Re8`; referee accepted sequence 1 → 2.
- White worker replied `Rxe8#`; referee accepted sequence 2 → 3,
  independently detected checkmate, and recorded 1–0.

All submissions were made through the actual `openchess match_submit -`
interface with the correct separate private seat and expected sequence.
Every CLI process reopened the same local database. Final separate
`match_view` exactly matched the accepted terminal state and PGN.
Neither worker was given the private seat token; the authorized parent
acted as referee and did not expose the secret. No network calls, external
chess account, automatic hosted cross-agent matchmaking or paid model API.
The [terminal receipt](two-agent-local-match.json) contains no capabilities;
the temporary match database and token file were deleted after verification.

This proves that independently responding agents can play one another
through the local referee and legal move control. The selected short tactical
position is not evidence of relative strength. Separate hosted consumer
chats require manual referee handoff or an explicitly shared legitimate
controller; a universal remote match server is not supplied.
