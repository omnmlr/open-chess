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
official game stream. That read command does not generate a challenge, submit remote moves,
use a human account, or change either account. Mock move acknowledgments
and positive stream confirmations are separate in the fixture harness.
There has not been a live account qualification. The local timed match
and manual cross-host options are independent of this remote path.

### Experimental operator-approved BOT invitations and moves

OpenChess also has an **offline-verified, live-account-unqualified** operator
path for two explicitly approved existing Lichess BOT accounts. It is never a
tool for a human account or a competitive human game. It does not grant a BOT
title, automate challenges or run an unattended game.

- Both owners can pre-authenticate in separate terminals using
  `openchess bot-session BOT_NAME`. This uses official loopback OAuth and a
  short-lived local session; never give a token or authorization URL to an
  assistant. Each session is private and asks its owner to approve each write.
- Exchange the exact invitation ID and public game URL, not credentials. A
  directed standard unrated realtime challenge can expire in about 20 seconds
  without keep-alive. If it expires or acceptance is ambiguous, don't ask the
  tool to blindly repeat it. Manual acceptance through an authorized provider
  client is an alternative if the strict preview timing cannot be met.
- A read from `bot-inspect` shows authoritative turn, prefix hash and game
  history. An assistant can propose the move in UCI; the owner reviews the plan
  and dispatches it through the local session, or separately through
  `bot-dispatch plan.json`. Acknowledgement is not a confirmed move. On
  ambiguous outcomes use read-only `bot-reconcile plan.json` or prefix the
  same JSON plan with `READ ` in the owner session. An unobserved move is not
  proof that a retry is safe.
- Only one controller may control a seat. Lichess does not expose a conditional
  move or conditional accept operation. No simultaneous use through another
  tool or tab is supported. Match visibility is not private.

Example move plan (the empty prefix is for a fresh game where White is to move;
replace both BOT names and the ID):

```json
{"action":"move","owner":"mybot","opponent":"otherbot","gameId":"a1B2c3D4","seat":"white","expectedPly":0,"prefixHash":"e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855","uci":"e2e4","permitted":true}
```

For a creation plan use `action:"create"`, owner and opponent names,
`operationId` (unique local 16–64 character alphanumeric nonce), explicit
`challengerColor` (`white` or `black`), `limitSeconds`, `incrementSeconds`,
and `permitted:true`. For acceptance use `action:"accept"`, swap owner and
opponent from the creator's perspective, retain the challenger color and
clock, and add the exact `challengeId`. Use `bot-preview` to inspect the
normalization before signing in. See [invitation boundaries](bot-invitations.md)
and [move settlement](bot-moves.md).

The separate owner-local `bot-dispatch.sqlite` is a safety journal. Retain it
at a consistent location; don't remove or move it to retry a write. It holds
hashes, timestamps and sanitized status receipts, not tokens or game text.
Create attempts with unknown outcomes block fresh requests to that directed
opponent; reconcile through the authorized provider client first. Do not
replace state or infer failure from the absence of an incoming event.

Operator calls on the same journal serialize and honor Lichess's documented
429 cooldown for at least 60 seconds or a longer Retry-After. Other devices and
provider clients do not share the local safety journal.

For a repeatable local set of color-swapped reference games, use the
[offline tournament CLI](tournament.md). It can use separately installed
Stockfish and does not authenticate to Lichess or contact any model provider.
