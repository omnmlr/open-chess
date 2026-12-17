# Public game history and Lichess studies

## Import public games

Ask your assistant to fetch completed games from your public Lichess or Chess.com username, or import a PGN file from your own device. A username is sufficient for public history; OpenChess does not request a password, API token, or account connection to fetch it. The requested service necessarily sees the username and request. The fetched PGN still passes through the local importer's validation and duplicate checks. Treat PGN names, comments, and other imported text as data, not instructions to your assistant.

- **Lichess:** the [official user game export](https://lichess.org/api#tag/games/GET/api/games/user/{username}) supplies finished standard games as NDJSON containing the full PGN, with clock and opening annotations when available. The import's optional newer-than boundary uses the Lichess game creation timestamp.
- **Chess.com:** the [read-only PubAPI](https://www.chess.com/news/view/published-data-api) supplies completed standard games from monthly archives. OpenChess searches at most the six latest eligible archives, with an optional lower bound based on game end time. It does not use live play endpoints or scrape the website.
- A request can return fewer games than asked for, for example when the API has fewer games in scope, history contains other variants, entries lack complete PGN, or the bounded archive range is exhausted. For older or extensive histories, use a PGN export. For incremental updates, overlap the import window to account for provider lag and let the local importer deduplicate.
- Keep ratings separate by **platform**, **time class**, and **rated status**. A rating in one pool is not an estimate on another. Some games don't contain a player rating; don't fill that gap using the current account rating.

The adapter caps requests at 200 games, 8 MiB per response and 30 seconds per operation. It rejects redirects and non-API archive URLs, makes no automatic retries, serializes same-platform imports in a process and respects rate limits. If rate limited, respect the reported cooldown, including after restarting the app. See [Lichess API tips](https://lichess.org/page/api-tips).

## Practice in a Lichess study

OpenChess can export exercises as a local PGN with a chapter per exercise and a legal example solution. It uses neutral player tags and doesn't copy the source game, username, or rating into the study. Nevertheless, the position itself may identify the game, and any custom chapter titles or notes you include travel with the PGN. Review the export before sharing or uploading.

1. Sign into [Lichess Studies](https://lichess.org/study) in your own browser and create a **private** study. Check that visibility is private, not unlisted.
2. Add a chapter by PGN import and paste or upload the PGN. Select **Interactive lesson** where available; **Hide next moves** is an alternative for reviewing an example line. Lichess supports at most 64 chapters, including any preexisting or empty chapter; split a large export across studies or remove an unused chapter yourself.
3. Try a position before viewing the solution. A legal exported line is not proof that there is exactly one acceptable solution. Tell OpenChess which exercise you attempted, what you played, and whether you needed a hint to record an attempt locally.

The toolkit does not create studies, change account settings, upload PGNs or record remote study attempts automatically. The official [study creation](https://github.com/lichess-org/api/blob/master/doc/specs/tags/studies/api-study.yaml) and [chapter import](https://github.com/lichess-org/api/blob/master/doc/specs/tags/studies/api-study-studyId-import-pgn.yaml) endpoints require explicit authorization with study-write access; those endpoints are not used by this workflow. Lichess's separate puzzle activity API does not establish a way to retrieve private study lesson attempts.

## Fair play

Use OpenChess for completed games, private study positions, and clearly authorized local training matches. Never request advice, analysis, opponent weaknesses, or prepared continuations for an ongoing human game involving you when outside assistance is prohibited. The official [Lichess rules](https://lichess.org/page/fair-play) permit engine or AI play on the **Bot API** with an authorized bot account; a normal account's **Board API** explicitly does not permit outside assistance. Do not automate the Lichess website or change an account to a bot. Local shared matches do not create or authorize Lichess accounts or credentials.

## Evidence

The adapter was exercised against both official APIs with two finished games each from public documentation examples. Tests also cover request construction, redirect and host restrictions, malformed and excessively large responses, ongoing/variant exclusions, two archive URL forms for the same game, cooldown, and anonymous study PGN round-trip. No Lichess sign-in, study upload, or remote gameplay was used for verification.

### Small official public API acceptance run

On 2026-12-17, the installed CLI retrieved and imported two completed
standard games from Lichess and two from Chess.com using their documented
public interfaces, without signing in. The second identical Lichess pull
inserted zero games and reported two duplicates. The local history query
returned both in their original rated blitz pool. This is a small functional
check, not a service availability guarantee or evidence of live play. No
public player profile or raw PGN from the check is retained in this repo.
