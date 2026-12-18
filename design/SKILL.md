---
name: openchess-consumer-design
description: Design and review OpenChess consumer chessboards, insights, training and shareable reports.
---

# OpenChess consumer design

## Direction
Conversation first. Graphics on demand. Interactive interfaces when interaction is necessary. An OpenChess visual is a quiet, single-purpose editorial inset in an AI conversation, not a standalone application or admin dashboard. The assistant interprets evidence, explains the game, and offers an optional visual when useful. Keep the existing knight mark, black/silver/white identity, and a restrained steel-blue data accent. For game-review graphics follow the owner’s final, exact reference layout: circular/oval badges with recognizable white symbols, sampled reference colors, pure black artwork, precise relative spacing. Do not replace this spec with a new visual language. Analytical charts retain restrained accents; labels and glyph shapes distinguish meaning independently of color.

## Rules
- Return analytical evidence as text/structured results without activating custom rendering. Only explicit chart, card, replay, board or practice requests select a corresponding presentation tool.
- Start with the one thing the user asked for: rating trend, results, move quality, game evaluation, a specific comparison, or an interactive activity. A rating trend must not include a training plan, tabs, unrelated statistics, or essays. If the host offers a suitable native chart, the assistant can use it. Keep a comprehensive dashboard as an explicit choice, never a default.
- Put supporting metadata underneath; print compact coverage and limitations where they change interpretation. A graph must distinguish missing samples from observed zeros. Use exact labels, units, data pool, date/phase/perspective as appropriate. Provide an accessible, locally paged fallback for dense chart data.
- Use typography and spacing rather than repeated cards. Headings 22–29px, primary numbers 34–50px, body 14px, supporting labels 12px. System font and tabular numbers. No tiny technical labels as the primary text.
- Light and dark colors are host-aware. Use the same tokens in both views; no remote font or asset requests. Dark mode uses pure black (`#000000`) for the main canvas, `#121212` for secondary surfaces and selected controls, `#222222` for subtle separators, `#FFFFFF` for primary typography, `#A1A1AA` for secondary text, and `#719BC1` for analytical chart accents. Do not substitute charcoal or obsidian backgrounds. Keep white light-mode surfaces, the knight mark, and clear chessboard contrast. Use accessible focus outlines independently of subtle separators.
- A single scroll boundary for long embeds. Never stack multiple vertical scrolling panels. Preserve bounded embed sizing; keep important controls visible.
- Keep the board large, square and responsive. Clock controls must not compete with the board. Preserve legal moves, promotion, focus, replay, engine output, orientation, and all host action contracts.
- Show a rating pool selector when multiple pools exist. Never combine unrelated pools or make fictional all-career claims. A comparison tab may contain only currently supported comparisons; do not imply arbitrary filters work until backend support exists.
- Skill indicators are observed measures or calibrated estimates, not decorative ratings. Missing evidence is unscored. Group repeated unmeasured dimensions behind expandable evidence rather than filling an empty dashboard. Separate adverse rates from mastery, and user data from preview fixtures.
- Retain material limitations and data coverage; place extended methodology and source metadata behind progressive disclosure. No raw technical copy as a substitute for helpful guidance.
- Share cards are standalone graphics, not screenshots of dashboards. One clear headline, one focal metric, at most three supporting metrics, essential scope/qualification and the actual knight mark. No coaching paragraphs on the image. Hide player identity by default, including in exported pixels; show only after a local explicit toggle. Include evidence qualifiers in the image, not only chat. Support square, portrait and landscape PNGs where feasible. Use a host-mediated download only when explicitly requested and supported; never bypass a declined host confirmation. Verify actual saved files where possible and give an honest fallback when the host's sandbox blocks downloads.
- See [Visual resource contract and browser acceptance](VISUALS.md) for payload shapes and export limits.
- Keep layouts usable at 320, 390, and 800 CSS px and in both themes; maintain keyboard access, focus, reduced motion and 44px touch targets outside board squares.

## Implementation boundary
The host AI remains responsible for explanation and presentation selection. These HTML resources provide stable, interactive components when requested. Preserve MCP initialization, resource identifiers, tool payloads, and local/remote fallback behavior. The purpose-specific visual resource accepts only normalized evidence-selected structured payloads; it is not a calculator, chess engine, or proof of provenance. No remote assets, data transmission, untrusted HTML, or direct analytical calls inside the view. The design branch does not change analytics, accounts, provider limits, hosting, or the release candidate itself.

## Review workflow
1. Inspect the reference screens and establish a visual hierarchy before writing CSS.
2. Render actual resource HTML with representative safe fixtures and review at mobile and desktop widths.
3. Independently critique clutter, contrast, truncation, controls and interaction states. Revise before merging.
4. Run the existing consumer widget, browser, and package tests; verify real host rendering separately.
5. Require actual screenshots and a reviewed PR. A passing DOM test is not a visual sign-off.

## Game review graphics — final approved reference direction
The owner’s two supplied sample graphics are the visual specification. Recreate their artwork, not the surrounding phone/chat chrome. Use the measured 899px relative artboard, a plain white existing knight glyph with OpenChess wordmark, exact reference hierarchy, circular colored badges with white glyphs, centered avatars, names, result/time and one-decimal accuracy. Do not add a Move quality heading, outer card borders, duplicate branding, chips, or a different interpretation. The single-player default 3:4 card preserves the reference's proportions; optional square, portrait and landscape exports center the same artwork. Keep truthful sample/partial coverage and rating provenance in concise scope text without inventing data. Profiles use source-authorized names/photos with opt-in on shared images and a neutral fallback where none is available; hide/show controls sit outside the artwork. Actual data remain independent OpenChess calculations, never official provider scores.
