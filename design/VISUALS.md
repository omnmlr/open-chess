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
| `comparison` | `firstLabel,secondLabel,rows:[{label,first:number|null,second:number|null,unit?:string,firstN?:number|null,secondN?:number|null,sampleUnit?:"games"\|"moves"}]` | Up to 12 comparable rows, supplied unit retained, no mixed-unit common chart axis. Null distinct from zero; measured metric-specific counts shown beside available values. A time-management-only selection is offered when actual clock metrics are available. |
| `opening-performance` | `openings:[{label,eco?,games,wins,draws,losses,score}]` | Up to six most-played supplied lines. Score is (wins + half draws) / games, not opening strength or win rate. Actual W/D/L and sample count visible; a long opening name wraps. |
| `training-progress` | `assessmentFirstAttempts,assessmentFirstCorrect,practiceFirstAttempts,practiceFirstCorrect,guidedCompletions,assistedCompletions,familiarCompletions,delayedRecallSuccesses` | Service-graded retained learning record only. Distinct diagnostic and practice first attempts, separate activity counts that may overlap. No unfinished diagnostic results, future plan, rating, or learning-effect claim. |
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

## Personal game review design — exact reference revision

The owner’s latest correction explicitly requests recreating the two supplied
sample artworks as closely as possible, without the surrounding phone/app
chrome. This replaces the earlier interpretation of the visual design. The
reference is the visual specification; its player identities and statistics
are illustrative, not verified data. Both layouts use black artwork, an
unboxed white OpenChess knight lockup, sampled reference badge colors,
white vector glyphs, exact relative geometry and one-decimal displayed
accuracy. No new headings, borders, pills or alternate styling within the art.
The exported game card's default `reference` (1080×1440) preserves the measured
899×1200 artboard. Other PNG ratios center the exact same artwork instead of
reflowing it. The two-player SVG follows the measured 899px artboard and 91.5px
row pitch, adapting height only for additional actual classification rows.

Original badge vectors are generated from a single path system by
`scripts/sync-classification-icons.mjs`; `--check` verifies both embedded
resources and standalone SVG assets. The SVG and Canvas paths reproduce
recognized category symbols and sampled reference colors, using separate
legible category text as well as color. The official standalone logo asset
is unchanged. Only the in-art white knight lockup omits its enclosing square.
The analytical tool path remains unchanged and does not auto-render graphics.

`move-quality.data.match` supplies optional source player name, rating,
`ratingBasis` (`pre-game`, `post-game`, `pgn-header`), safe inline avatar,
`accuracy:{value,scored,eligible?,sampleBased?,tiny?}`, game result, time
class/control and anonymity state. Ratings use the reported digits in the
artwork and retain source-basis information in the adjacent scope. The
in-chat presentation can show explicitly selected identities with a local
control to hide names/photos. Ratings/result may still identify a game;
this is not a guarantee of complete anonymity. The share card uses the same
identity data in `data.player` and game metadata in `data.game`; local identity
visibility begins off and can be opted in when supplied. The exact
`accuracyScope` reports scored choices, eligibility, sample status and actual
partial-review status. Partial/tiny samples use a visible 'Sample accuracy'
label and print both estimate and reviewed-half-move scope in the artwork.
Complete reviewed-half-move scope remains accessible outside the graphic and
in its description. No rating, avatar, username, game result, time or metric
is invented. Inline bounded raster avatars must be valid server-selected
image bytes; no external requests are introduced. Missing photos receive
reference-style side-aware neutral placeholders. Unknown counts are dashes,
known zero counts muted, and actual unclassified results are retained.

### Private same-data layout comparison

The browser harness can render the two owner-supplied illustrative samples
from a controlled presentation-only fixture (not a real user's game):

```bash
OPENCHESS_TEST_CHROME=/absolute/path/to/chromium \
OPENCHESS_VISUAL_FIXTURE=exact \
OPENCHESS_VISUAL_SCREENSHOT_DIR=/absolute/path/to/private-qa \
node scripts/check-visuals-browser.mjs
```

Both art-only outputs are independently generated from HTML/SVG/Canvas, not
from screenshot pixels. At the measured 899px scale, the one-player score
bounding box differs from the sample by about 1–2px, avatar silhouette by
1px, wordmark by 1px, and the three focal counts by 0–2px. The ruler/badge
positions agree with the measured geometry. The private comparison crops
exclude obstructed phone chrome, and the actual art contains none of it.
Reference screenshots, private comparison files, photos and actual public
provider game captures are not committed. The synthetic sample values are
used solely for this controlled visual comparison; real data are provided
through the actual MCP review tools in the separate public-source harness.

### Native-source qualification of the exact revision

The exact renderer passed 38 focused widget/icon tests, both measured
reference-art-only comparison cases, and the 14 semantic browser fixture
cases covering long names, allowed raster/fallback, anonymization, and all
four PNG ratios. In a further 26 browser cases, the actual native Stockfish
review service used separately verified public-source captures: all 30
Lichess half-moves (pre-game ratings, blitz 3+0, no photo) and a deliberately
partial 8/178 Chess.com review (after-game ratings, daily 3 days/move, one
verified bounded public avatar). Both results were independent OpenChess
engine evaluations, not provider review results. In the partial-card artwork
actual side/result/time/rating context remained legible, the visible accuracy
label was 'Sample accuracy', and the footer retained 4/89 possible choices
and 8/178 reviewed half-moves. Native PNGs were checked for dimensions and
export, including default 1080×1440 (3:4), optional square, portrait and
landscape orientations; alternative orientations deliberately letterbox the
same exact artwork instead of changing the reference design. Local user
identity selection changed name/photo pixels together and hiding returned
to the anonymous rendering. No actual provider capture or avatar data,
reference screenshot or private comparison crop is stored in this commit.
The browser was a genuine sandboxed host-protocol harness, not a named
consumer AI platform or a new live provider request.


## Non-game optional visuals: actual, bounded acceptance

Opening performance appears only when an actual career analytical result
contains recorded opening results. The receipt supplies at most six of the
most-played opening lines; the chart displays the score formula and observed
W/D/L and sample count. The time-management-only view is a projection of a
chosen arbitrary cohort comparison, not a dedicated rapid/blitz dashboard.
Each recorded metric retains its own unit and reported games/moves observed;
an unmeasured cell remains a dash. The ordinary full comparison is still
available, and these routes don't repeat analysis.

Training progress is offered by `get_learning_evidence` only after actual,
service-graded activity exists in an authenticated anonymous continuation.
It is never offered during a withheld diagnostic, and `plan_chess_training`
remains plain analytical/advisory text, not a completed-progress visual.
The chart separates first independent diagnostic and practice success from
guided, hinted, familiar and delayed-review activity. Some counts overlap;
no aggregate score, transfer or improvement trend is inferred. Skill bars
are predictions for comparable diagnostic items, not skill ratings; measured
rows include authored-level context and the separately observed 95% Wilson
interval for success proportion. Mixed or unsupported evidence remains
unscored.

A shareable recorded rating high is offered only when the latest recorded
rating is strictly higher than every other recorded value in the selected
pool, at least two observations exist, and the complete dated observation
count from `ratingSummary` agrees with the unique unsampled chart records and
latest observation. No claim about the user's all-time peak, current live
rating, missing histories, ambiguous timestamps or omitted pool data. A
recorded career rating has no claimed pre-game/post-game timing unless the
source actually qualifies that timing. A
sampled/truncated series alone cannot produce a trophy card. An actual
Wrapped card still describes the selected completed games, and identity is
private by default. The exact game-review artwork is unchanged.

Use the actual loopback MCP service and genuine Chromium host-protocol
renderer to reproduce the independent non-game acceptance. Source data:
checked-in `test/fixtures/overnight-review/controlled-career.pgn` (synthetic,
hand-ledgered completed games) and synthetic scripted answers graded by the
actual anonymous learning service. These are **fixtures**, not Francis's
stats, not a human training history, and not evidence of a named AI client's
rendering. No external provider, private chess data, or model inference is
used.

```bash
OPENCHESS_TEST_CHROME=/absolute/path/to/chromium \
OPENCHESS_VISUAL_ACCEPTANCE_ROOT=/absolute/path/to/integrated/open-chess \
OPENCHESS_VISUAL_ACCEPTANCE_NON_GAME=1 \
OPENCHESS_VISUAL_SCREENSHOT_DIR=/absolute/path/to/actual-screens \
node scripts/check-visuals-browser.mjs
```

Ordinary analytics, skill, training plan and learning evidence have neither
modern nor legacy UI resource metadata. Each chart is selected later from an
authenticated short-lived receipt, never assistant-supplied numerical
values; there is no player-name exposure in default share output. The test
keeps the actual admission limit enabled and, if the unusually fast scripted
workflow hits it, waits 61 seconds before retrying the explicitly denied
request once. Real user gestures confirm actual PNG files in 1080×1080 with
additional pixel-verified 1080×1920 and 1600×900 variants (host download
permissions still apply).

Final controlled acceptance: 72/72 genuine browser cases (12 server-selected
outputs, widths 320/390/800 in both themes), three real PNG saves, and nine
verified PNG layout variants. All rendered cases had no horizontal or nested
vertical overflow. The fixture contains 12 games, 5W/2D/5L, an observed
opening score of 50%, and 12 adjacent clock samples per rapid/blitz cohort.
The independently service-graded scripted learning sequence had 3/5 correct
positional diagnostic first attempts, 2 guided completions, 0/1 correct
practice first attempts and 1 hinted correction. The comparable-item estimate
was 58.3%, with separately observed 95% interval 23.1–88.2%; these are the
controlled exercise outcomes, not a human skill rating. The test encountered
the configured real admission limit, waited and resumed successfully.
Independent visual review of actual rendered screenshots accepted the
single-purpose readable layout and requested the neutral recorded-rating
label for all source milestones; corrected without touching game artwork.
