# Exact Chess.com link without an unnecessary cooldown

A player may naturally ask to review a public completed-game URL without
supplying their username. The official [Published Data API](https://www.chess.com/news/view/published-data-api)
documents player monthly archives keyed by the user's handle and game
completion month, not a general public exact-game-ID endpoint. Ordinary
permitted public search for the selected exact link and game ID did not
retrieve usable metadata in this independent test. No page scraping,
authentication, private endpoint or provider-protection bypass was used.

[Actual pre-fix loopback MCP receipt](evidence/chesscom-link-preflight-before.json):
the link-only request created a running job, then failed without making a
provider request. Its summary misleadingly said a username **or** completion
month was enough. An immediate corrected request hit the shared admission
limit. After the actual 31-second cooldown, a **single** documented public
archive GET with the previously verified participant and UTC month returned
the exact completed sample `daily/28103371`, 178 legal plies, result 0–1,
completion timestamp 1257011597000. No raw PGN, credentials or private data
are published here.

Correction: both MCP and private helper use the same pure exact Chess.com
locator preflight. A missing username yields a typed terminal
`needs_locator` response without token, provider slot or polling. Malformed
and private/token-like URLs fail without a network request. Ordinary light
and HTTP admission constraints remain. The corrected request can start
immediately; canonical game identity and completed-game validation are unchanged.
The assistant should reuse already known verified metadata and permitted
public search results for the exact game before asking a concise question,
without inventing identifiers or suggesting live-game analysis.

Independent controlled MCP and direct-helper tests exercised repeated
missing/malformed requests, no provider call, no job allocation, immediate
corrected lookup from a synthetic legally completed PGN, and refusal of an
ongoing game. The actual matched post-fix live lookup was interrupted by
a cloud workspace reset; its outcome is unknown. No retry or post-fix live
claim is made. The original worker's focused native suite passed 52/53
(only the environment-specific Unix listener skip). After reconstructing
the patch from its durable checkpoint at the same source tree, the
focused suite ran 48/53, zero failures, with five environment-dependent
skips (four native engine cases, one Unix listener). The three new focused
preflight regressions all pass. See
`test/chesscom-locator-preflight.test.mjs` for reproducible controls.

Sources: [official API guide](https://support.chess.com/en/articles/9650547-what-is-the-pubapi-and-how-do-i-use-it),
[PGN export instructions](https://support.chess.com/en/articles/8705305-how-do-i-get-a-pgn-of-my-game),
[Chess.com terms](https://www.chess.com/legal/user-agreement).
