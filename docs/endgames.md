# Exact endgame lookup

OpenChess checks terminal positions locally. For other standard positions with at
most seven pieces and no castling rights, it can query the official public
[Lichess tablebase](https://github.com/lichess-org/lila-tablebase#http-api).
Nothing is sent unless the user explicitly permits sending that position. Only
the validated FEN goes to the fixed HTTPS endpoint; no authorization header,
PGN, account history or name is sent. Do not use outside assistance in a game
where it is prohibited.

A tablebase is a solved data set for supported configurations, not a statistical
engine forecast. The root result is from the point of view of the side to move
in the supplied position. Each move's result is from the point of view of the
*other* side to move after that move. Legal moves and SAN are checked locally.
The counts show whether all legal moves were returned and classified.

| Category | `wdl5` | Meaning |
| --- | --- | --- |
| win | 2 | Winning tablebase category |
| cursed-win | 1 | Theoretical win without the fifty-move restriction; draw under that rule |
| draw | 0 | Drawing tablebase category |
| blessed-loss | -1 | Theoretical loss without the fifty-move restriction; draw under that rule |
| loss | -2 | Losing tablebase category |
| maybe-win, maybe-loss, syzygy-win, syzygy-loss, unknown | null | Provider distinguishes these from its exact categories; no WDL5 grade is asserted |

DTZ is the provider's signed Syzygy distance-to-zeroing metric, which can be
rounded. Use `preciseDtz` only when present; DTM is the separately supplied
distance-to-mate, not a number inferred from DTZ. Null means not supplied. None
of these values is a probability, a centipawn result, or a claim that the
shown line is unique. Even FEN with a halfmove clock cannot express repetition
history or tournament adjudication. The lookup reports when the 100-halfmove
claim threshold has been reached; local checkmate takes precedence over the
automatic 150-halfmove rule. A move-by-move plan must preserve game history
separately and validate any draw claim.

A missing table yields unavailable rather than a substitute result. Requests are
bounded, serialized per process, and never automatically retried; respect any
rate-limit response before probing again. No engine or tablebase files are
bundled. An offline direct Syzygy integration would require a separately
installed compatible probe and the relevant WDL/DTZ files. The reviewed
[python-chess probing documentation](https://python-chess.readthedocs.io/en/stable/syzygy.html)
covers local requirements and DTZ interpretation; [python-chess](https://github.com/niklasf/python-chess)
and [shakmaty-syzygy](https://docs.rs/shakmaty-syzygy/latest/shakmaty_syzygy/)
are GPL-licensed and are not OpenChess dependencies. Stockfish's UCI
`tbhits` tells us a search hit its tablebases, not that any returned engine
score is an exact endgame result. The remote Lichess server is AGPL-licensed;
this client uses its public protocol and does not redistribute that server.
