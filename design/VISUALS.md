# OpenChess: conversation-first visuals

**Conversation first. Graphics on demand. Interactive interfaces when interaction is necessary.**

The new single-purpose resource is `ui://openchess/visuals-v1.html`
(`assets/consumer/visuals.html`). Only a presentation tool should associate
this resource. Analytical calls should give the host normal text and structured
evidence, without attaching a UI resource. Keep the existing replay, board,
lesson and full overview resources available for explicit requests, not as
automatic results of analytical questions.

## Reference principles

The design draws selectively on documented interaction patterns, not copied
UI implementation or proprietary algorithms:

- [Chess.com Game Review, mobile help](https://support.chess.com/en/articles/10328363-how-do-i-use-game-review-on-the-app)
  separates the game evaluation graph, move classifications and move navigation.
  We preserve those useful concepts as distinct assistant-selected views, and
  do not force a coach avatar, overlay or replay panel into an ordinary chat.
  OpenChess classifications and accuracy are independently calculated; the
  reference is for communication, not metric equivalence.
- [Apple Human Interface Guidelines: Charts](https://developer.apple.com/design/human-interface-guidelines/charts)
  discusses chart density, visual hierarchy and accessibility. The practical
  result is one short chart, restrained axes, a natural-language summary and
  a keyboard-accessible table instead of multiple competing widgets.
- [Lichess analysis board](https://lichess.org/analysis) is a distinct destination
  for interactive chess exploration. OpenChess keeps the board and replay
  functional but separate from ordinary answers.
- The existing [OpenChess design skill](SKILL.md) is authoritative for the
  actual knight, #000000 canvas, steel-blue analytical accent and quiet
  typography. Neither an exported image nor an illustration is evidence of
  consumer host support. We also reviewed the owner's actual launch-design
  reference: small OpenChess mark and category, one large white focal metric,
  a slim divider and short supporting data, and quiet coverage text. A record
  card can use an original trophy outline above its focal metric. The reference
  remains private; its illustrative figures are not verified player records.

## Normalized payload

A server-selected presentation tool should return:

```json
{
  "kind": "openchess-visual",
  "visual": {
    "type": "rating-history",
    "title": "Rating history",
    "subtitle": "Recorded pre-game ratings",
    "coverage": "Three displayed observations",
    "data": {
      "pool": "Lichess · Rapid",
      "points": [
        {"at": 1791763200000, "rating": 1390},
        {"at": 1794441600000, "rating": 1450},
        {"at": 1797552000000, "rating": 1514}
      ]
    }
  }
}
```

This is an illustrative fixture, not a player's verified history. The server is
responsible for selecting, validating and normalizing actual results; do not
offer a generic tool that accepts arbitrary model-invented statistics as if
they were verified. UI validation is a second defensive boundary, not proof
that a value is true.

All views accept an optional compact `title` (max 100), `subtitle`
(max 120) and `coverage` (max 180). Coverage must describe the scope when the
input is partial or sampled. Strings are inert text and reject control /
direction override characters. Tools should use headings and data labels
rather than arbitrary user-generated prose.

| `visual.type` | `data` | Rendering / constraints |
|---|---|---|
| `rating-history` | `pool:string`, `points:[{at:epochMs,rating:number}]` | Up to 160 strictly chronological unique observations in a single pool. Axis dates UTC; headline latest recorded rating and first-to-last displayed change. A single point is one observation, not a trend. No crossing rating systems. |
| `outcomes` | `wins,draws,losses:number` | Counts nonnegative integers, bounded. The visual computes only literal percentages of the supplied total. Zero games has no bar. |
| `move-quality` | `white,black:[{label,count}]`, optional `unreviewed:{white?,black?}`, `match?` | Up to 16 distinct labels per side. Missing counts are not fabricated as zero; use a real zero when measured. Incomplete review coverage explicit. |
| `evaluation` | `perspective:"White"`, `points:[{ply,value:number|null,mate?:signedInteger}]` | `value` is centipawns, not pawns or WDL. Up to 160 strictly ascending plies. Positive favors White; non-consecutive plies and null observations create chart gaps. Triangles mark mate or scores larger than display cap ±600cp. Exact scores available in data table. |
| `skill-profile` | `items:[{label,value:number|null,max?:number,unit?:string,detail?:string}]` | Up to 12 observed dimensions; no invented ratings. Bars only with explicit positive maximum, value within [0,max]. `null` is Not measured. Show at most six measured areas initially; collapse additional measured dimensions or more than two unmeasured dimensions into expandable tables. Include denominator and method in detail/coverage where relevant. |
| `comparison` | `firstLabel,secondLabel,rows:[{label,first:number|null,second:number|null,unit?:string}]` | Up to 12 comparable rows, supplied unit retained, no mixed-unit common chart axis. Null distinct from zero. |
| `share-card` | `headline,primary:{value:string,label:string},secondary?:[{value,label}],period?,playerName?,qualification?,layout?,emblem?,player?,game?` | One primary metric, up to three supporting metrics. `layout`: square, portrait, landscape. Essential scope/qualification printed into PNG itself. Name hidden by default. `emblem:'trophy'` is optional, only for actual verified records, never inferred by the renderer. |

The resource neither estimates ratings nor derives tactical classification from
a graph; it only communicates the results of independent analysis. A
`move-quality` count reflects reviewed positions, not a judgement about an
unreviewed move. A `skill-profile` should never label a narrow observation as
global skill or Elo. When multiple observations are reduced to 160 points, the
server needs to retain scope and specify sampling. The chart data table is
collapsed by default and locally paged in groups of 16; there is one outer
scroll surface and no nested panel.

## Share cards

The same local Canvas bitmap is displayed and exported. It does not use remote
fonts, assets, a screenshot service, clipboard exfiltration, or a browser
network call. The knight path matches the checked-in logo. Export layouts:

- Square **1080 × 1080**.
- Portrait **1080 × 1920**.
- Landscape **1600 × 900**.

The render is intentionally short: one focal metric, at most three supporting
metrics, time/rating pool if applicable, the OpenChess mark, and essential
qualifiers. Useful scenarios include an independently calculated individual
game review, rating milestone, winning streak, annual recap or validated
opening result. The player name must appear only in `data.playerName`, never
hidden in a title, metric, period or qualification. It is not rendered in
pixels or in the accessible canvas description unless the user presses
**Show player name**. New payloads reset the toggle.

Use short values/labels (primary value max 32, primary label max 52, secondary
value max 24, secondary label max 38), headline max 76, period max 70, player
name max 80, qualification max 140. The joined qualification and coverage has
a 180-character limit. If a layout cannot accommodate the supplied essential
text legibly it disables export, does not silently clip, and offers switching
layouts or asking the assistant for a shorter verified summary.

**Download PNG** first uses the host-mediated `ui/download-file` request,
only if the connected chat advertises `hostCapabilities.downloadFile`. The
[optional MCP Apps draft extension](https://github.com/modelcontextprotocol/ext-apps/blob/main/specification/draft/apps.mdx#requests-view--host)
allows an inline PNG resource; a response confirms host acceptance, not
physical disk persistence. It runs only after explicit user interaction, pins
the transport to the initialized host, and never automatically bypasses a
rejection or unclear timeout. If the capability is absent, the resource uses
a user-gesture local data URL download. It truthfully says a file should open
or save only if the host permits downloads. If blocked, the preview remains
available for a screenshot. **Copy image**
appears only where the browser exposes the API; its success depends on host
permissions and it catches rejection. Never claim a saved/downloaded file
merely from button invocation. These controls do not transmit account data.
Native file delivery on ChatGPT, Gemini, Claude and Grok remains host-dependent
and must be separately qualified.

## Verification

`node --test test/consumer-visuals.test.mjs` exercises the actual resource's
message handling and inert text, scope, malformed data, no-network boundary,
null-versus-zero distinction, graph gaps, close/cancel, and legacy host bridge.

For actual Chromium fixture acceptance:

```bash
OPENCHESS_TEST_CHROME=/absolute/path/to/chromium \
OPENCHESS_VISUAL_SCREENSHOT_DIR=/absolute/path/to/screens \
node scripts/check-visuals-browser.mjs
```

Only an isolated container may expressly set
`OPENCHESS_TEST_TRUST_SANDBOX=containerized-fixture-only` if the Chromium
sandbox is unavailable. The script uses a genuine browser with an
opaque-origin iframe and real local MCP Apps-style message exchange, but
synthetic display fixtures. It does not contact external hosts or represent an
actual consumer app login. It checks all seven visual types at 320, 390 and
800 CSS px in light and dark; the actual Canvas bitmap; default-name privacy
and reversible toggling; all three layouts; accessible keyboard targets/focus;
the PNG signature and exact size from a real user-gesture download on an
allow-downloads host; and the absence of a written file when that permission
is blocked. It also verifies capability-gated host-mediated accept and deny
flows, the actual sent PNG bytes, and no automatic direct download on denial.
It checks record, game-review and recap card examples in all aspect ratios.
It additionally checks invalid evidence, chronology, missing
entries, inert HTML-looking labels, rating single-point behavior and local
data pagination. The operator's actual server must separately verify that
each visualization tool is normalized from authoritative evidence rather
than model-fabricated chart data and only intentional presentation operations
attach the resource.

### Real server acceptance

The same browser harness can exercise a separate integrated checkout (after
its dependencies have been installed):

```bash
OPENCHESS_TEST_CHROME=/absolute/path/to/chromium \
OPENCHESS_VISUAL_ACCEPTANCE_ROOT=/absolute/path/to/integrated/open-chess \
OPENCHESS_VISUAL_SCREENSHOT_DIR=/absolute/path/to/actual-screens \
node scripts/check-visuals-browser.mjs
```

The harness starts the actual loopback HTTP server, connects with the MCP SDK,
inspects the tool registry, reads the resource and calls real analytics before
selecting the server's evidence receipt and index. Against integrated commit
`7dbf6685912df7aef7467a3129759ce02348e914`, it obtained 12 controlled fixture
games (5 wins, 2 draws, 5 losses), six per rapid/blitz cohort. All eight
inspected analytical tools had neither modern nor legacy UI metadata; four
explicit UI routes remained available. It confirmed a bad receipt index was
rejected and the fixture player name was absent in default presentation
responses. Six outputs (outcomes, two rating histories, a share card, a
comparison, skill evidence) rendered at 320, 390 and 800 CSS px in both
themes: 36/36 browser cases. The checked-in PGN contains deliberately controlled
fixture games, not an imported human's demonstrated career. No named AI
consumer host or premium game review was connected in this test.

Initial visual review found all twelve unmeasured skill dimensions were
needlessly displayed as repeated rows; this revision groups them behind
progressive disclosure, keeping every underlying evidence entry available.
Browser acceptance separately tests the compact unknown state.

### Native engine review and interactive evidence

With an operator-supplied Stockfish binary, the same harness can select the
native review flow instead of the controlled-career comparison:

```bash
OPENCHESS_TEST_CHROME=/absolute/path/to/chromium \
OPENCHESS_VISUAL_ACCEPTANCE_ROOT=/absolute/path/to/integrated/open-chess \
OPENCHESS_VISUAL_ACCEPTANCE_STOCKFISH=/absolute/path/to/stockfish \
OPENCHESS_VISUAL_SCREENSHOT_DIR=/absolute/path/to/review-screens \
node scripts/check-visuals-browser.mjs
```

On integration commit `bc3c040d29b382a3eb9d2c387127a11fb496e9d4`, Stockfish 19
(16,000 requested nodes per search) reviewed all 33 half-moves of the
repository's sourced 1858 Opera Game, in pages of 8, 8, 8, 8 and 1. White's
OpenChess accuracy was 99.49% (17/17 potentially eligible scored choices),
Black's 91.47% (14/15); these are bounded independent expected-score retention
estimates, **not** official Chess.com results or an estimated Elo. One Black
choice was forced, one unclassified. Neither player has a qualified game
rating estimate. The move quality table and graph were taken from the actual
MCP server's results; the graph retains null scores rather than connecting
unmeasured positions, and the card prints sample scope. These values describe
this specific bounded run, not stable properties of the players.

All 26 browser visual scenarios passed: four actual receipt-selected outputs
(move quality, evaluation and one card per side), 320/390/800 CSS px in both
themes, plus actual PNG downloads for both cards including all three sizes.
No UI metadata was attached to the analytical premium tool. In a further 18
browser cases, the actual legal replay, review-derived personal practice and
Stockfish training results render with 64 square boards, no horizontal or
nested vertical overflow, and pure black in dark mode. The Opera Game replay
supports jumping to the mating position, navigating backward to the queen
sacrifice, flipping and returning to the start. An explicitly controlled
Fool's Mate game yields a checked defensive opportunity; the sandboxed browser
submits `g2g4` and then `g2g3` from real clicks, forwards the exact tool requests
to a live local MCP server, and shows actual failure and correction. The
training board presents a real Stockfish response to `e2e4`. This proves the
local engine, MCP transport and sandboxed app interaction, not rendering in a
named consumer AI host or a completed review on the owner's own chess account.

In the pagination refinement, the replay's 34-position timeline is now limited
to 12 visible positions per page, with earlier/later page controls, direct
move selection, First/Previous/Next/Last and keyboard navigation. Legal-only
replay deliberately omits redundant unscored-position UI while retaining the
no-engine-search source label. With the same game, the dark 390px view's
measured natural height decreased from 1,254px to 1,005px. All prior 26 visual
and 18 interactive browser cases still passed. A focused follow-up verified
actual offline replay of 320 generated legal half-moves (321 positions),
through the real loopback MCP tool and rendered at 390px/dark and 800px/light.
Only 12 positions mount per page, last-page count is 9, and genuine Chromium
mouse focus then `Home`/`End` successfully jump to the endpoints while
retaining focus; earlier/later page navigation is functional. The 320-ply
sequence is deterministic synthetic legal movement, not a personal or
competitive game. The broader legacy browser harness also passed all its
scenarios, including retrospective anonymity, opt-in name and hide again.

### Final card readability pass

The footer uses 40px square, 44px portrait and 54px landscape native Canvas
type, with higher-contrast text and separate qualification and coverage lines.
At 390 CSS px, real Chromium measured effective preview type of 13.11, 11.87
and 11.95 CSS px respectively. A redundant subtitle identical to the title
is suppressed; meaningful, distinct subtitles remain. The same footer is
part of the exported PNG, never a tiny unqualified overlay. The harness
measures actual Canvas text and bounds, compares the complete painted scope
with the server-selected strings, and refuses an overfull but otherwise
valid qualification rather than clipping or silently shrinking it.

Against engine/card-projection commit `26682b69c3b2d2c71308e03c42626fa3117b75ed`,
with this renderer applied, all fourteen targeted native-review card browser
cases passed (`OPENCHESS_VISUAL_ACCEPTANCE_CARDS_ONLY=1`). Both sides' cards
were obtained from the real Stockfish 19 Opera Game review. White displayed
99.49%, 15 best, 1 excellent, 1 good and 17/17 potential choices; Black
showed 91.47%, 1 blunder, 5 best, 6 excellent and 14/15 potential choices
(sample-based); both displayed 33/33 reviewed half-moves. All three native
layout bitmaps for both players were saved as PNGs; the square cards also
passed actual user-gesture download. No numbers were supplied by the
renderer or generated for this appearance check. These are independently
calculated, bounded scores for a sourced historic game, not official ratings
or consumer platform screenshots. The 69 existing synthetic browser cases
and separate unfit-scope refusal case passed, alongside 11 widget tests.

## Personal game review design

The later owner-provided references call for an expressive classification
comparison and a shareable, personal game card rather than a generic technical
diagnostic. The reference screenshots contain illustrative identities and
metrics, not real source data. We also reviewed the publicly documented
[Chess.com Game Review](https://support.chess.com/en/articles/8584089-how-does-game-review-work)
and [mobile presentation](https://support.chess.com/en/articles/10328363-how-do-i-use-game-review-on-the-app)
for the general design principle that shape, color, score and label jointly
communicate move quality. No proprietary artwork, source code, or grading
rules were copied.

`scripts/sync-classification-icons.mjs` defines original 32×32 OpenChess
rounded badges with vibrant colored fills, strongly contrasting vector
glyphs, distinct star/check/double-check/punctuation/arrow/book shapes and
semantic text labels. It generates standalone SVGs under
`assets/classifications/` and embeds the same path data in both MCP resources.
Canvas shares use those exact paths. `--check` verifies the assets and both
resources agree. A board review renders a badge only if a validated supplied
move classification is present; an engine loss flag by itself is not a grade.

`move-quality.data.match` may supply:

- `white`, `black`: optional `name` (source-reported), `rating`,
  `ratingBasis` (`pre-game`, `post-game`, `pgn-header`), `avatar` (safe inline
  raster only), `accuracy:{value,scored,eligible?,sampleBased?,tiny?}`. Values
  are calculated upstream and never reconstructed in the renderer.
- `result`: `1-0`, `0-1`, or `1/2-1/2`; `timeClass`, `timeControl` (label or
  object containing `label`), `anonymous`. Unknown fields are omitted.

Player colors remain secondary labels. Ratings show their source basis,
including post-game ratings rather than implying historical pre-game values.
Zero counts are subdued but visible; missing counts use a dash. The matchup
can hide names and photos together and restore only what was provided; this
does not guarantee anonymity from remaining ratings, results and game data.
Long names show two visible lines with ellipsis when needed, retaining exact
source text for accessibility.

`share-card.data.player` may contain the same identity fields and mandatory
`side`; `data.game` supplies actual result/time; secondary metrics may include
canonical `category` keys. The card is centered around one player, sampled
OpenChess accuracy, and up to three measured colorful badges. It starts with
side-aware neutral portrait and color label, even when a name/photo was
provided: an explicit Show identity action reveals both available identity
fields in pixels and accessible text; Hide restores the initial anonymous
image. Legacy non-game cards preserve their prior user-name toggle. No
duplicate host-side branding or coverage text is displayed around a valid
self-contained card. The exact essential qualification remains in the PNG in
readable native type. If text cannot safely fit, export is disabled. Avatar
input accepts only bounded inline PNG/JPEG/WebP with checked binary magic;
images outside the supported decoded dimension limit fail to a neutral
portrait. No remote image or font request, no fabricated photo, no third-
party account access, and no avatar cache outside the view.

### Actual public-source review acceptance

The visual harness also accepts an operator-provided, previously captured
array of source-verified `public-completed-game` records from the public game
resolver. The capture must be a local qualification input, not a checked-in
profile photograph or private player game:

```bash
OPENCHESS_TEST_CHROME=/absolute/path/to/chromium \
OPENCHESS_VISUAL_ACCEPTANCE_ROOT=/absolute/path/to/integrated/open-chess \
OPENCHESS_VISUAL_ACCEPTANCE_STOCKFISH=/absolute/path/to/stockfish \
OPENCHESS_VISUAL_PUBLIC_CAPTURE=/absolute/path/to/public-source-capture.json \
OPENCHESS_VISUAL_SCREENSHOT_DIR=/absolute/path/to/actual-screens \
node scripts/check-visuals-browser.mjs
```

On the provider-validation commit `102a363e9c4794e48abcdb660222ae3288d3d33a`
with the final renderer applied, two independently retrieved public provider
records were passed through an isolated source adapter and the actual local
MCP HTTP service. The Lichess sample (30 half-moves) was fully reviewed by
Stockfish 19; source pre-game ratings, blitz 3+0, identities and game result
matched the returned visual projections. A Chess.com daily-game sample (178
half-moves, 3 days/move) was deliberately reviewed for just the first 8
half-moves, rather than falsely claimed as full analysis; source after-game
ratings and a verified, provider-obtained, bounded 48×48 JPEG avatar for one
player were available. The other player used a neutral portrait. The captured
provider files and images were not committed. The harness makes no fresh
provider request, does not claim a consumer-platform login, and avoids
publishing player photo bytes in repository fixtures.

All 26 real browser cases passed: both actual matchup cards at 320, 390 and
800 CSS px in light and dark, separate identity hide/restore, both sides'
named phone/desktop share previews, verified name/photo opt-in and removal,
all three aspect-ratio PNG bitmaps in anonymous and opted-in states, and
real user-gesture anonymous square downloads. The server's actual move counts,
ratings and rating bases were checked against the source/review, not invented
for these screenshots. The actual partial sample's share card displayed
**Partial review**, the supplied **Tiny sample · 4/89 potential choices**
next to OpenChess accuracy, and **8/178 half-moves reviewed · partial review**
under the badge row. Full-but-sampled accuracy similarly remains qualified.
`data.accuracyScope` supplies scored, eligible, sample-based, tiny and partial
flags; the renderer does not derive accuracy. W/L/D chips are derived only
from an actual result and player's side. The coverage type remains at the
measured 13.11 CSS px square, 11.87 portrait and 11.95 landscape at 390px.
The 9:16 card redistributes spacing to avoid an unnecessarily empty middle,
and the matchup puts side/rating on one line and explicit rating basis on a
second line. An independent visual reviewer inspected the actual rendered
screens before these final targeted changes.

The semantic implementation passed 38 focused widget/icon tests and the full
84-scenario browser suite, including legacy share-card name/ratio export and
host download acceptance/denial; the final targeted chip/scope refinement
passed the 14 semantic browser cases and all 26 above real-source cases.
