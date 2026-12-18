---
name: openchess-consumer-design
description: Design and review OpenChess consumer chessboards, insights, training and shareable reports.
---

# OpenChess consumer design

## Direction
Chess first, interface second. A quiet editorial layout that belongs inside an AI conversation, not a standalone admin dashboard. Keep the existing knight mark, black/silver/white identity, and a restrained steel-blue data accent. Use semantic green/red only for genuine positive/negative outcomes; distinguish with text as well as color.

## Rules
- Start with the one thing the user asked for: board, rating trend, insight, or next lesson. Put supporting metrics underneath.
- Use typography and spacing rather than repeated cards. Headings 22–29px, primary numbers 34–50px, body 14px, supporting labels 12px. System font and tabular numbers. No tiny technical labels as the primary text.
- Light and dark colors are host-aware. Use the same tokens in both views; no remote font or asset requests. Dark mode uses pure black (`#000000`) for the main canvas, `#121212` for secondary surfaces and selected controls, `#222222` for subtle separators, `#FFFFFF` for primary typography, `#A1A1AA` for secondary text, and `#719BC1` for analytical chart accents. Do not substitute charcoal or obsidian backgrounds. Keep white light-mode surfaces, the knight mark, and clear chessboard contrast. Use accessible focus outlines independently of subtle separators.
- A single scroll boundary for long embeds. Never stack multiple vertical scrolling panels. Preserve bounded embed sizing; keep important controls visible.
- Keep the board large, square and responsive. Clock controls must not compete with the board. Preserve legal moves, promotion, focus, replay, engine output, orientation, and all host action contracts.
- Show a rating pool selector when multiple pools exist. Never combine unrelated pools or make fictional all-career claims. A comparison tab may contain only currently supported comparisons; do not imply arbitrary filters work until backend support exists.
- Skill indicators are observed measures or calibrated estimates, not decorative ratings. Missing evidence is unscored. Separate adverse rates from mastery, and user data from preview fixtures.
- Retain material limitations and data coverage; place extended methodology and source metadata behind progressive disclosure. No raw technical copy as a substitute for helpful guidance.
- Wrapped is editorial and shareable, not an administrative dashboard. Respect the user's choice to hide their name and make limitations clear.
- Keep layouts usable at 320, 390, and 800 CSS px and in both themes; maintain keyboard access, focus, reduced motion and 44px touch targets outside board squares.

## Implementation boundary
The host AI remains responsible for explanation and presentation selection. These HTML resources provide stable, interactive components when requested. Preserve MCP initialization, resource identifiers, tool payloads, and local/remote fallback behavior. The design branch does not change analytics, accounts, provider limits, hosting, or the release candidate itself.

## Review workflow
1. Inspect the reference screens and establish a visual hierarchy before writing CSS.
2. Render actual resource HTML with representative safe fixtures and review at mobile and desktop widths.
3. Independently critique clutter, contrast, truncation, controls and interaction states. Revise before merging.
4. Run the existing consumer widget, browser, and package tests; verify real host rendering separately.
5. Require actual screenshots and a reviewed PR. A passing DOM test is not a visual sign-off.
