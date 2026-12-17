# Lichess Bot state controller

The controller is deliberately isolated from network transport, credentials
and external actions. It is an offline-verified foundation for previously
approved casual standard chess between **two existing BOT accounts**. It
does not upgrade accounts, initiate or accept challenges, submit moves,
chat, handle takebacks, or perform any other provider operation.

## Contracts

`createLichessBotSession(plan,{checkpoint?,now?})` fixes the approved public
eight-character game ID, normalized owner and peer account IDs, owner seat
(`white` / `black`), initial/increment milliseconds, and declared assistance
mode. Initial clock is 60 or 90 seconds, or a multiple of one minute, up to
three hours; use a substantially longer clock for experimental models.
Only standard initial position and unrated matches are accepted. Each side
must be verified as a BOT by the first authoritative snapshot. The outer
operator workflow must independently validate account ownership and the exact
directed challenge before making any external request.

- `begin()` starts a new stream generation. Call `observe(generation,event)`
  with parsed NDJSON objects, blank keepalives as `null`. The first meaningful
  event must be a verifying `gameFull`. Ignore chat and opponent-presence detail.
  Do not give untrusted provider messages to an assistant as instructions.
- `observe` accepts complete legal UCI move prefixes, including snapshots
  skipping intermediate plies. A shortened or divergent prefix quarantines
  the match, including an out-of-band takeback. Standard castling uses
  king-to-destination UCI, which the pinned Lila server generates with
  `legacyStandardCastling = true`.
- `disconnect(generation)` invalidates authority for proposing a move.
  Remote integer clocks and result/status are displayed from received
  snapshots, never projected to invent flag fall or a result. A blank line
  does not refresh a snapshot. Stop preparing a move after 30 seconds of
  staleness; reconnect for an exact fresh snapshot.
- `checkpoint()` returns only allowlisted state, no token or private
  12-character `fullId`. The caller must durably journal it with an atomic
  generation/lease of its own. Restart opens offline and requires a fresh
  verified full snapshot for any further move. A restored quarantined
  checkpoint remains quarantined.
- `prepareMove(uci)` validates strict UCI and produces a plain receipt tied
  to the exact match, seat, generation, zero-indexed next ply and previous
  prefix digest. It does not reserve or commit anything remotely.
  `reconcileMove(intent)` recognizes only a positive provider prefix that
  contains that exact move at that index, or returns pending, conflict,
  unavailable, or terminal-unconfirmed. Receipt integrity and one outstanding
  authorized mutation are the caller's responsibility. Neither HTTP 200 nor
  request timeout confirms a move. Do not blindly retry ambiguous writes.

Unassisted state omits legal move lists and never recommends a move; assisted
modes can expose legal UCI but do not invoke an engine or represent proof that
an assistant avoided other tools. Aborted/no-start/unknown results are
unscored. No active game is fetched through public export for play decisions:
the public endpoint is intentionally delayed during ongoing matches.

## Sources and evidence

- [Lichess API 2.0.187 (pinned source)](https://github.com/lichess-org/api/tree/667a6a21238f0950179a581774623ab77c044cdc/doc/specs)
  and [Lichess fair play](https://lichess.org/page/fair-play).
- [Pinned live server stream shape](https://github.com/lichess-org/lila/blob/3aaef3f7d00445fe99238ddf616318cd96fc1a23/modules/bot/src/main/BotJsonView.scala#L19-L59)
  and [reconnection/keepalive behavior](https://github.com/lichess-org/lila/blob/3aaef3f7d00445fe99238ddf616318cd96fc1a23/modules/bot/src/main/GameStateStream.scala#L36-L123).
- `node --test test/lichess-bot-state.test.mjs`: synthetic streams, legal
  replay and castling, adversarial identity/term mismatches, generation fencing,
  intent confirmation, durable-state recovery and terminal outcome handling.
  No credentials, Bot account actions, public play or live qualification.
