# Resolving a public completed game

An internal data helper for exact completed-game review. This is separate from
career import: it returns one verified legal game, not an archive or an engine
assessment. The host may request that game's review with the returned PGN.

## What the host can ask for

| Player's request | Resolver arguments and useful follow-up |
| --- | --- |
| "Review this Lichess game" | `platform: "lichess"`, `game: "https://lichess.org/EwHRkfas"`, `permitted: true`. A public eight-character game ID is also accepted. |
| "Review my latest Lichess game" | `platform: "lichess"`, `username: "<public username>"`, `permitted: true`. Selects one newest qualifying finished standard game within a returned creation-date-ordered prefix of up to four raw records, locally ignoring variants. No claim of global newest completion, especially with correspondence. If no eligible record is returned, provide an exact public game link or use the full archive. |
| "Review this Chess.com game" | `platform: "chess.com"`, `game: "https://www.chess.com/game/daily/28103371"`, `username: "<one participant's public username>"`, `yearMonth: "2009-10"`, `permitted: true`. The month is the game's UTC completion month. If omitted, only the three newest published archives are searched. |
| "Review my latest Chess.com game" | `platform: "chess.com"`, `username: "<public username>"`, `permitted: true`. Selects the maximum reported completion time in the most recent eligible published archive (up to three months); `yearMonth` optionally restricts to one explicit UTC month. |

A Lichess public link is a complete locator. The documented Chess.com public
API does not expose a general exact-game-ID endpoint, so the resolver needs a
participant's public username to query the corresponding monthly archive. Reuse
a known exact-game participant from the conversation or permitted public search
evidence if available. The UTC completion month is optional but useful for
older games; never infer it from the game ID or start date. A link alone may
not reveal the metadata. The local `needs_locator` response returns immediately
without a job token, network request or provider admission; don't poll it.
Ask one short question for a participant only if needed, or request the
completed PGN. Never guess a participant, scrape or choose an unrelated game.

Both services can return cached records. "Latest" here means the latest
**published**, supported completed game within the stated lookup scope. If
there is a tie at the same Chess.com completion timestamp, `selection` reports
it; the host should not claim an unequivocally newest game. For Lichess,
`createdAt` and `lastMoveAt` are available when published, not a verified result
completion timestamp (`completedAt` is null).

## Internal contract and boundaries

```js
import {resolvePublicGame} from '../src/public-game-resolver.mjs';
const game = await resolvePublicGame({
  platform: 'lichess', game: 'EwHRkfas', permitted: true,
}, {signal}); // Optional caller AbortSignal.
// kind, platform, sourceId, sourceUrl, pgn, result, totalPlies,
// createdAt, lastMoveAt, completedAt, rated, timeClass,
// selection, providerFreshness, presentation
```

Only the egress-limited public data helper should call this module. The caller
must establish a legitimate retrospective learning/analysis context and user
permission; the explicit `permitted: true` field is not proof of player identity
or consent to analyze a game still in progress. No authentication credentials,
private player URLs, arbitrary URL retrieval, redirects, ongoing games,
nonstandard variants or speculative live-game status are supported. Requests
are fixed-origin HTTPS GETs to documented JSON/NDJSON endpoints, with zero
credentials. Provider identity, player, result and archive dates must agree.
Known provider-side handles must agree with valid PGN-side handles after
case-insensitive comparison. Contradictory or swapped sides are rejected before
any optional profile retrieval. If a PGN side's identity cannot be established
(missing, anonymous or non-handle player label), omit that side's PGN Elo rather
than attributing it to a named provider participant.

The optional `includeAvatars: true` flag explicitly requests a current public
Chess.com participant profile thumbnail, when available. No public profile
requests are made by default or for Lichess. See the [source-verified game
presentation contract](public-game-presentation.md) for rating semantics,
photo limits and privacy. Standard names, rating provenance, result and
time control remain available without avatar retrieval.

The normalized PGN is a reconstruction of legal standard-chess moves and
unambiguous numeric clock tags. Prose comments, alternative lines, proprietary
provider accuracy/evaluation fields, extraneous headers and links are excluded.
Only bounded public metadata and canonical source URL are retained. PGN player
ratings are from PGN tags, not necessarily provider postgame ratings. A
round-trip parse checks that legal moves, start position, result and retained
clocks are preserved. This is not a substitute for engine review. A public PGN
may contain personal data, such as usernames; avoid logging raw PGNs or entire
provider archives, storing unrelated rows, or unnecessarily displaying public
handles. A player is not their account merely because a username was supplied.

The resolver shares process-level provider admission and rate-limits with
existing `platforms.mjs` history requests. It allows at most one active request
per provider in the process. Chess.com lookups are serial; no immediate retry
on HTTP 429, at least a 60-second shared cooldown (or a longer provider
Retry-After). A hosted helper should preserve rate-limit cooldown across process
lifetimes through its existing durable mechanism, impose its own admission
limit and abort on caller cancellation. The resolver's wall allowance is 25
seconds; a supervising socket must set its deadline consistently. Per-request
body bounds are 256 KiB for Lichess, 512 KiB for the Chess.com archive index,
8 MiB for any monthly Chess.com response; only up to three monthly responses
per bounded lookup. Individual input/output PGN is at most 64 KiB; existing
legal game parser also limits replay to 1,000 plies. Oversized or inconsistent
responses are rejected rather than silently truncated.

Failures are typed `PublicGameError` with safe `code` and message. A rate limit
also returns `retryDelayMs`. In particular, handle `needs_locator`,
`game_not_found`, `unfinished_game`, `unsupported_game`, `provider_busy`,
`provider_rate_limited`, `response_too_large`, `provider_unavailable`,
`invalid_provider_data`, `cancelled`, and `timeout` without presenting a
fictitious game or provider-independent success. `invalid_request` and
`not_permitted` are nonretryable without changed input/context.

This is a user-requested, targeted retrieval via published interfaces, not a
research corpus, bulk collection, browser extension or way to reverse-engineer
Chess.com's proprietary review. Do not expand the Chess.com data scope for
model fitting or distribution. See [the comparative research](../research/game-review/rea-comparative.md).

## Evidence and current qualification

13 resolver tests exercise the standalone entry point with controlled HTTP
fixtures (including live/uncompleted refusal, SSRF/path/input rejection,
wrong identity/date/result, malformed PGN, bounded streams, cancellation,
shared rate limit, exact-locator selection and no hidden substitutions). The
seven existing platform tests pass alongside them. Run:

```sh
node --test test/public-game-resolver.test.mjs test/platforms.test.mjs
```

Four deliberate requests to official public interfaces also succeeded in the
development environment on 2026-12-18. The receipt records the canonical
PGN digest, not its text or entire upstream response. The Chess.com requests
used the public example month in its own API documentation and inspected only
one selected completed game; no Chess.com research corpus was collected.

| Request | Result | Legal plies | HTTPS GETs | Observed standalone time |
| --- | --- | ---: | ---: | ---: |
| Lichess exact `EwHRkfas` (existing CC0 puzzle source) | 0–1 | 30 | 1 | 8.738 s |
| Lichess one latest public game (`lichessbot`) | 1–0 | 97 | 1 | 0.211 s |
| Chess.com selected-month latest (`erik`, Oct 2009, documented sample) | 0–1 | 178 | 1 | 9.731 s |
| Chess.com exact game (same documented sample, `daily/28103371`) | 0–1 | 178 | 1 | 11.251 s |

See [`public-game-provider-receipts.json`](../research/game-review/public-game-provider-receipts.json).
The two Chess.com calls returned identical canonical PGN SHA-256. The first
three observations were recorded at request start in the development version;
only the exact Chess.com receipt records the post-request observation time.
The earlier latest Lichess receipt retains its original qualification string.
The [subsequent live archive qualification](../research/game-review/lichess-full-history-live.md)
reproduced a filtered-provider creation-order discrepancy. The corrected
latest path requests one unfiltered prefix of at most four raw records
under the same 256 KiB response cap, checks all creation timestamps in
descending order and all source identities, then selects the first qualifying
completed standard game. It does not silently sort inconsistent records,
backfill the prefix, skip a malformed newer eligible game or assert global
latest completion time. Exact game-ID lookups are unchanged. The timings are observations, not
latency guarantees or statistical performance estimates. Archive discovery
and tie/limit behavior were tested with fixtures, not a real multi-month
Chess.com scan. No consumer-account UI, MCP transport, hosted service or game
review engine is qualified by the standalone smoke alone.

To reproduce a single explicit permitted request, use the opt-in smoke script.
It stores only a compact metadata/digest receipt and does not log a PGN or
source archive:

```sh
node research/game-review/qualify-public-game.mjs \
  '{"platform":"lichess","game":"EwHRkfas","permitted":true}' /tmp/one-game-receipt.json
```

## Primary references

- [Lichess public game export](https://raw.githubusercontent.com/lichess-org/api/master/doc/specs/tags/games/game-export-gameId.yaml)
  (can also expose ongoing game data, hence mandatory finished-status check).
- [Lichess user game export](https://raw.githubusercontent.com/lichess-org/api/master/doc/specs/tags/games/api-games-user-username.yaml)
  (finished/ongoing filter, `max`, `dateDesc`, JSON-in-NDJSON options),
  [API rate-limit tips](https://lichess.org/page/api-tips).
- [Chess.com Published-Data API](https://www.chess.com/news/view/published-data-api)
  (standard monthly archive, completed-game results and public API caching),
  [PubAPI FAQ](https://support.chess.com/en/articles/9650547-what-is-the-pubapi-and-how-do-i-use-it),
  [User Agreement](https://www.chess.com/legal/user-agreement),
  [Fair Play Policy](https://www.chess.com/legal/fair-play).
