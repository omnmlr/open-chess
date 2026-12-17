# One approved Lichess BOT move

This operator-only primitive sends exactly one owner-approved move in an existing
standard, unrated Lichess game between two verified BOT identities. It is not an
autoplay loop, credential manager, engine recommendation, or MCP tool. It does
not upgrade accounts or work against ordinary human accounts.

The fixed wire endpoint is [Bot API, Make a move](https://lichess.org/api#tag/Bot/operation/botGameMove),
pinned with the existing observer to [Lichess OpenAPI 2.0.187](https://github.com/lichess-org/api/tree/667a6a21238f0950179a581774623ab77c044cdc).
The wrapper reuses the official account and game-stream preflight in
[`lichess-bot-http`](lichess-bot-http.md). It sends no draw offer, body, or
other option. No bearer is passed to the approver or dispatch journal. The
operator supplies it only to the runtime, not through prompts or MCP.

1. Prepare the immutable move with `prepareBotMove({gameId, owner, opponent,
   seat, expectedPly, prefixHash, uci})`. Review exactly that intent and record
   independent authorization for its digest. The digest identifies the
   normalized content; it is not by itself a signature or authorization.
2. Construct `createLichessBotMoves({claimDispatch})`. The callback must
   atomically compare the approved digest and take a **durable**, one-use
   reservation under `dispatchKey`, shared by all operator processes for that
   game. The key depends on game ID and ply, not on token, owner or candidate
   move. Keep it reserved after any uncertain, refused-after-claim,
   acknowledged or reconciled result. Never use an in-memory set as the
   production journal.
3. Call `postMove({intent, approvedDigest, token, signal})`. The adapter
   freshly acquires the validated official stream, checks that the exact
   signed-off position is active and it is the owner's turn, and validates
   legal standard UCI before attempting to claim and send. Timeouts after
   claiming can consume the reservation even if no network write occurred.
4. Call `reconcileMove({intent, approvedDigest, token, signal})` to obtain an
   authoritative answer. Only a matching historical prefix and exact UCI at
   the approved index yield `played`; this proves the move appears in the
   game, not which client submitted it. A different move at that index yields
   `conflict`; an unchanged, stale, unavailable or mismatched stream remains
   uncertain. A 200 acknowledgement is not proof of execution. Do not retry
   blindly or create another authorization for the same ply.

Lichess does not accept an expected-ply/prefix compare-and-set parameter.
Operator clients must not concurrently control the same seat outside the
journal. The check is intentionally immediately before dispatch, but a
different active client can still change the game in the read/write interval.
Use an exclusive operator; stop on ambiguity and inspect the authoritative
stream. The transport treats 429 as an uncertain write and applies a local
cooldown (a minute or a longer Retry-After). No live writes, account
connections, or remote gameplay were tested; tests exercise the integrated
official observer and move contract through injected local HTTP fixtures.
