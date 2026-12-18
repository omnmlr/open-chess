# Source-qualified game presentation metadata

For a deliberately selected completed public game, OpenChess's restricted data
helper provides reliable match identity separately from engine comparison.
Presentation uses the provider's actual public username (not the profile's
personal real name), rating when established, game result, and original time
control. White and Black identify the side but are not a substitute for known
participant names. `presentation` is not a player identity credential or a
claim that the displayed user is the person making the review request.

## Contract

```js
{
  source: 'public-provider', public: true, platform: 'lichess',
  sourceId: 'EwHRkfas', result: '0-1', timeClass: 'blitz',
  white: {name: 'Polisay', rating: 2323, ratingBasis: 'pre-game'},
  black: {name: 'akakiy', rating: 2313, ratingBasis: 'pre-game'},
  timeControl: {label: '3+0', initialSeconds: 180, incrementSeconds: 0}
}
```

The provider-specific `sourceId` is the same identity already verified by
the legal completed-game resolver, not a model-supplied ID. It allows later
explicit presentation work for the **same game** without relying on display
names, which can change. A photo can be included for a Chess.com participant
only if explicitly requested and successfully retrieved/verified:

```js
// Only when successful; otherwise the avatar field is absent.
avatar: {dataUri: 'data:image/jpeg;base64,...', source: 'chess.com-public-profile', observedAt: 1797580160567}
```

Names may be null; unknown/conflicting ratings or time controls are omitted.
Do not invent a username, profile image, rating, opening, or time control.
Use a neutral missing-photo visual rather than a generated stand-in portrait.
Anonymization should remove name and avatar together; avoid exposing ancillary
player details. Do not automatically fetch photos while processing a supplied
PGN, ordinary career analysis, or a private/non-public player record. The
separate supplied-PGN presentation path must label its unverified header
provenance; a publicly looking username is not evidence of a public account.

### Rating and time-control semantics

Provider participant handles and valid PGN participant handles are matched per
side, case-insensitively. Contradictory or swapped handles invalidate the
public game response. A missing or unbound PGN handle cannot establish which
player its Elo belongs to: the corresponding PGN rating is excluded from both
the rebuilt PGN and the presentation. Independently known structured-provider
ratings may still be available with their correct provenance. A nameless
participant remains nameless and cannot inherit a PGN rating.

- **Lichess:** the documented [game export schema](https://raw.githubusercontent.com/lichess-org/api/master/doc/specs/schemas/GameJson.yaml)
  contains participants, original clock and correspondence days per turn.
  Lila's public [Player construction](https://raw.githubusercontent.com/lichess-org/lila/master/modules/game/src/main/Player.scala)
  initializes the stored game participant rating from the user's performance
  rating; [game rating change persistence](https://raw.githubusercontent.com/lichess-org/lila/master/modules/game/src/main/GameRepo.scala)
  records `ratingDiff` separately. For a registered participant, source rating
  consistent with the game PGN is labeled `pre-game`; unavailable source rating
  may fall back to `pgn-header`. Conflicting Lichess rating values are omitted.
  Provider display casing is preserved in presentation, while the previous
  legal sanitized PGN representation is unchanged.
- **Chess.com:** the official [Published-Data API monthly archive documentation](https://www.chess.com/news/view/published-data-api)
  explicitly defines the JSON `white.rating`/`black.rating` as **post-game**.
  Displaying those numbers as pre-game ratings would be wrong. If distinct
  numeric PGN Elo headers exist, display their values with `pgn-header` basis,
  not a guessed pre-game label. When they agree with the documented archive
  rating, the label is `post-game`. Do not use profile stats or current ratings
  as if they were ratings at the reviewed match. The API does not reliably
  establish exact pre-game ratings for every historical game; no difference
  or inversion is guessed.
- Fixed-time and single-stage Fischer clocks use a compact conventional label
  (`3+0` for 180 seconds, `30s+1s` for subminute controls) and exact seconds
  fields. Daily/correspondence clocks with a supported per-move duration use
  `secondsPerMove`, e.g. `1/259200` → `3 days/move`. Unsupported multi-stage,
  missing or conflicting time controls are omitted rather than guessed. The
  optional `timeClass` is an allowed actual provider class, not inferred from
  a name or clock; unknown classes are omitted. Match
  result is validated against the provider's terminal game and legal replay.

## Optional current profile portraits

The [Chess.com public profile API](https://www.chess.com/news/view/published-data-api)
explicitly documents an optional 200×200 `avatar` URL. The public resolver
can try that profile only for the two participants of a selected **completed
public** game, only when `includeAvatars: true` is supplied deliberately.
Names, rating, result and time control require no profile request. User photo
retrieval is not an implicit part of every game review.

For Lichess the documented [User](https://raw.githubusercontent.com/lichess-org/api/master/doc/specs/schemas/User.yaml)
and [UserExtended](https://raw.githubusercontent.com/lichess-org/api/master/doc/specs/schemas/UserExtended.yaml)
records do not expose a custom profile photo (a flair is not a photograph).
The resolver makes no speculative Lichess profile or third-party avatar
request. Public-game metadata always remains useful when either photo is
missing, unrequested or unsupported.

The Chess.com optional worker enforces the following bounds:

1. Only reconstructed fixed HTTPS profile endpoints, no credentials or
   redirects. Require the exact requested public username and matching
   self profile ID URL, and a positive `player_id`. Retain neither profile's
   real name, location, follower list, current rating nor other unrelated
   profile fields.
2. Only the documented profile's own 200×200 JPEG image on
   `https://images.chesscomfiles.com/uploads/v1/user/` with its matching
   player-ID filename and a constrained JPEG thumbnail filename. Reject
   arbitrary hosts, including lookalike subdomains, usernames/passwords in
   URLs, port, query/fragment, redirects, unrecognized file layouts,
   SVG/HTML/PNG/WebP/GIF, wrong content type, malformed images, and
   excessive response bodies. The restriction deliberately favors supported
   documented JPEG thumbnails; other formats and CDN layouts remain absent
   rather than silently weakening validation.
3. At most two profile and two image GETs, serially, sharing the existing
   provider admission and `429` cooldown. Profile body ≤64 KiB, image body
   ≤128 KiB streamed. The 25-second resolver wall budget is unchanged;
   optional photos can time out without discarding a confirmed legal game.
   Respect explicit caller cancellation. Persist a provider `Retry-After`
   even when the overall game lookup succeeds.
4. Standalone worker-thread decode uses pinned `jpeg-js 0.4.4`, strict JPEG
   frame-marker precheck (8-bit baseline or progressive, one/three components,
   each dimension ≤512px), `tolerantDecoding:false`, decoder memory cap 12 MiB
   and decoded pixel limit. Worker resource limits: old-generation 32 MiB,
   young-generation 8 MiB, 1 MiB stack, 900ms deadline; await termination
   before starting another decoder. These are additional controls, not an
   assertion that arbitrary decoder bugs cannot exist.
5. Crop/resize and freshly encode 48×48 JPEG, only pixel data, with
   a 2,048-byte hard output ceiling (up to 2,732 base64 characters per image
   plus a short fixed data-URI prefix). No original image metadata, external
   URL, raw photo response, or third-party browser/widget image fetch. Photos
   absent on any failed optional check; no remote access needed at rendering.
6. Public status omits image bytes. The exact private game capability returns
   the bounded selected presentation to the trusted consumer review path.
   The temporary game/photo copy remains subject to existing bounded in-memory
   job lifetime, cancellation/deletion and process-restart behavior. Do not
   log or expose the raw image, profile or unrelated provider rows.

A current public avatar is not a historical photograph from the date of the
game. The public API surface does not guarantee an image's copyright or
redistribution rights; private review/image display and optional user share
publication have different rights/privacy considerations. Do not bundle the
photos in the repository or promise that public sharing of any third-party
photo is licensed. If the player's photo cannot safely be included, use the
neutral or anonymized presentation. No external publishing action is performed
by this module.

## Dependency review

`jpeg-js` is a pure-JS JPEG decoder and encoder, pinned to 0.4.4 with no
transitive dependencies. The official [npm record](https://www.npmjs.com/package/jpeg-js)
identifies BSD-3-Clause; the installed license/README/source headers include
upstream decoder and encoder notices. The package is not bundled directly
into OpenChess source. Lockfile registry integrity:

```
sha512-WZzeDOEtTOBK4Mdsar0IqEU5sMr3vSV2RqkAIzUEV2BHnUfKGyswWFPFwK5EeDo93K3FohSHbLAjj0s1Wzd+dg==
```

The GitHub-reviewed [CVE-2022-25851](https://github.com/advisories/GHSA-xvf7-4v9q-58w6)
DoS was patched in 0.4.4; [CVE-2020-8175](https://github.com/advisories/GHSA-w7q9-p3jq-fmhm)
affected versions before 0.4.0. The actual npm production-dependency audit on
18 December 2026 found zero currently reported vulnerabilities. The package's
long interval since release and historical decode risks motivate separate
worker isolation and strict bounds; an advisory scan is not a security proof.
No second unsupported image library or native image service was introduced.
See [third-party notices](../THIRD_PARTY.md).

## Actual verification — 18 December 2026

Two deliberately requested, legal selected completed games were obtained
through the **real documented public endpoints** (not fixtures or a Chess.com
research corpus). The sanitized PGN hashes matched prior resolver qualification.

| Game | Actual player metadata | Clock/results | Photo evidence / wall time |
| --- | --- | --- | --- |
| Lichess `EwHRkfas` | `Polisay` 2323, `akakiy` 2313; pre-game | 3+0, 0-1, 30 legal plies | No avatar request, one GET, 9.029s |
| Chess.com documented sample `daily/28103371` | `jsssuperstar` 1306, `erik` 2061; post-game | 3 days/move, 0-1, 178 legal plies | Explicit optional request, four total GETs, 24.172s; Black photo 1,497-byte 48×48 JPEG, White missing |

The two actual capture records additionally reported time classes `blitz` and
`daily` respectively (recorded on the outer provider game result; the
presentation projection was extended to carry that same validated class
afterward, and controlled tests cover recognized/unknown classes).

The successfully reencoded actual profile photo was independently decoded as
48×48 JPEG, with no EXIF marker. Its SHA-256 is retained in the
[metadata/digest receipt](../research/game-review/public-presentation-receipts.json),
not the image or PGN. These examples involve public game records, not the
project owner's chess history. No avatar bytes, original private profiles or
raw archive contents are included in Git.

A separate maximum-dimension synthetic 512×512, 7,779-byte JPEG was converted
twice sequentially in 186ms, with 128,260 KiB standalone Node 24 process peak
RSS (79,100 KiB before conversion). This includes the synthetic JPEG
construction and is **not** a complete AWS helper capacity qualification. The
actual ARM service has its own resource ceiling; independently test the
optional avatar path under that ceiling before broad deployment. Ordinary
resolver operations do not invoke this worker.

29 targeted tests passed, including prior resolver/provider tests plus nine
presentation/worker/helper tests: exact identities, rating-basis semantics,
missing/conflicting metadata, non-HTTP/SSRF/credential/redirect rejection,
actual bounded reencoding and metadata removal, optional rate limit preserving
a legal game, opt-in photos and no photo bytes in status.

```sh
node --test test/public-game-presentation.test.mjs \
  test/public-game-resolver.test.mjs test/platforms.test.mjs
```

To independently test one permitted sample against the official endpoints:

```sh
node research/game-review/qualify-game-presentation.mjs \
  '{"platform":"chess.com","game":"daily/28103371","username":"erik","yearMonth":"2009-10","permitted":true,"includeAvatars":true}'
```

The smoke emits sanitized metadata and image/PGN digests only. It must not be
used for repeated or bulk photo collection. Hosted DNS, consumer UI, live
provider service limits, and renderer behavior are separate acceptance gates.
