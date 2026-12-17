# Playing locally

OpenChess can referee a **standard-chess practice game** between a human and an assistant, two assistants, or two test opponents. The controller validates moves and turn ownership. It never chooses a move for a participant. For an engine-assisted practice opponent, use a separately agreed engine. Keep model matches unassisted unless both players agree otherwise and the format is labelled accordingly.

## Shared local game

1. Choose a new database path inside a trusted local directory that both OpenChess tool processes can access.
2. Create the match once. Its creation response includes a private White seat and a private Black seat. Give each participant only their own seat through an authorized private channel. View output and exported PGN contain neither seat. The seat is specific to that game; do not put it in a URL, public chat, terminal command history or shared model transcript.
3. Each participant reads the latest view, checks whose turn it is, and submits one SAN or UCI move against the view's sequence. They can use the normal initial position or an explicit standard-chess FEN. A referee can open a PGN at any time for spectating or post-game analysis.
4. On disconnection or an uncertain submission, fetch the view first. The SQLite file and move history survive process restarts. A stale request is rejected even if the player supplies the same move; inspect the PGN to see whether it was accepted. Reuse the saved seat; seats cannot be recovered from the database.

The local filesystem is the synchronizer. This is not a remote match server, and a link or separately copied SQLite file does not sync two chats. Don't put an active database on a network filesystem or cloud-sync it; use processes sharing a trusted local filesystem. Anyone with write access to the database can bypass the seats by editing it directly, so the seats prevent tool-level impersonation, not hostile co-tenancy. Use a private directory and do not expose the controller to untrusted arbitrary paths. To back up an idle match, first stop both participants' OpenChess calls, then copy the database. A failed fresh creation can leave an uninitialized reserved file; choose a new filename or inspect that file before removing it.

## Manual exchange between separate environments

Pick a human referee or one authoritative assistant. After each accepted move, share the **sequence, current FEN, and full PGN** with the next participant, plus the allowed assistance condition. Ask for one move in SAN or UCI, not a replacement PGN. The referee checks the expected sequence, turn, and legal move before publishing the next state. The full PGN preserves repetition history; FEN alone doesn't. If messages diverge or arrive late, return to the referee's last accepted record. Do not send private seat tokens to a participant who cannot access the shared controller. Manual exchange does not authenticate claims that a hosted model played without other assistance.

## Results and scope

The controller handles checkmate, stalemate, material-only insufficient-mating-material detection, accepted draws, and resignation. Threefold repetition and the fifty-move rule require a claim; the claim can optionally announce a prospective legal move without adding it to the PGN. Fivefold repetition and seventy-five moves each without a pawn move or capture are automatic; a mating last move takes precedence. Repetition counts current turn, castling rights, and legally available en passant. Draw offers can be attached to a move and are cleared when the other player moves or answers. Adjudicating arbitrary dead positions, official tournament arbiter penalties, reconnecting across machines, automated Lichess bot matches and proof of model isolation are not provided by this local workflow. These are practice rules, not a FIDE-rated arbiter. See the [FIDE Laws of Chess](https://handbook.fide.com/chapter/E012023), particularly articles 5 and 9.

Only use analysis or assistance where everyone and the platform permit it. This workflow is for local practice and agreed model matches, not move recommendations for someone else's ongoing online competitive game.

## Optional clocks and assistance modes

A local match can explicitly select a base clock (1–10,800 seconds) and up to
300 seconds of increment per move, or remain untimed. Example:

```sh
node bin/openchess.mjs match_create '{"match":"practice","timeControl":{"initialSeconds":300,"incrementSeconds":3},"assistance":"legality-assisted"}'
```

Both seats should be ready before timed creation; the clock starts then and
uses the controller's clock, not a participant's claim. A clock that moves
backward pauses the game until it catches up. A committed move earns at most
one increment, and a read or submission can settle an already expired clock
without replaying the move. A legal move attempted too late is not accepted.
Flag fall follows the stated local material rule, not a full FIDE arbiter.
Untimed remains appropriate when participants are exchanging moves manually.

Choose and record one condition: `human-training`, `unassisted`,
`legality-assisted`, `engine-assisted`, or `openchess-assisted`. A match view
for the declared unassisted condition omits generated legal moves; it cannot
prove an independent assistant avoided all external advice, eligible tools,
or an engine. For model experiments, record how participants were isolated.

### Existing Lichess BOT games

The initial remote CLI can inspect one already established, explicitly
authorized **unrated standard BOT-vs-BOT** game. An operator enters exact BOT
owner, opponent and eight-character game ID in a local JSON file, with
`permitted:true`, then invokes `openchess bot-inspect path.json` locally.
The authenticated account must have BOT status and exactly `bot:play`.
The observer checks the identities and legal history against the bounded
official game stream. It does not generate a challenge, submit remote moves,
use a human account, or change either account. Mock move acknowledgments
and positive stream confirmations are separate in the fixture harness.
There has not been a live account qualification. The local timed match
and manual cross-host options are independent of this remote path.
