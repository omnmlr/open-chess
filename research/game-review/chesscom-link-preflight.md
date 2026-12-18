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

## Actual native ARM follow-up

Exact candidate `84d79924dc05e52054ac6f665fa135f52ebac066` (tree `cad94951a33c819a592df78df2a3e8bb74430703`) passed all eight selected substantive cases on the existing isolated ARM pilot: three locator regression cases, four actual Stockfish review/presentation cases and the actual private Unix socket transport case. TAP counted one additional empty selected file (9/9 total), zero skips and zero failures. Test time 28.697 s; complete SSM command `89f19d6c-c68d-4da6-987b-57eb2d81e529` succeeded in 33.194 s. Existing 400 MiB / 60% CPU / 48-task limits remained in place. Caddy, consumer and history helper were active before and after; no preview update, live provider request, private data, DNS change or new expenditure. The independent non-author reviewer also reran the three new focused local tests and found no material security, reliability or usability regression.

## Deployed public HTTPS follow-up

On December 18 the promoted anonymous preview running `a29b5fa83708a5bcb908f4f7690ec4fc4f70a551` was exercised over its trusted HTTPS address. This supersedes the earlier interrupted live test. The link-only response returned `needs_locator`, no token and no polling interval. The immediately following request with the verified public participant and completion month was accepted after 38 ms. The same exact completed game (178 legal half-moves, 0–1) was available after 3.07 s. The temporary retrieval job was then removed. This is an observed authorized preview run, not a general provider latency or availability guarantee.
