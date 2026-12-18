# Personalized resources from chess evidence — 18 December 2026

## What this experiment verifies

OpenChess is an evidence/learning extension, not a generic search engine.
An assistant should read actual chess findings, formulate an appropriately
narrow and nonpersonal search intent, verify current resources from credible
sources and explain how to use them. The user need not copy PGNs into a video
search, navigate a separate dashboard or pay for a separate LLM or search API.
No resource list is hardcoded into the product. These links are dated research
examples, not mandatory recommendations or warranties of future availability.

Three isolated user scenarios were exercised through **real loopback MCP**
against the integrated candidate `16f189a` (actual Stockfish 19, 8,000 requested
nodes per search, ordinary MCP initialization/notifications and tool calls,
no external-data helper). The script also independently tests input privacy
for locally archived career recommendations. The web-research step used
current official/creator sources separately, without sending personal game
metadata or using OpenChess as the search provider.

This is not a live conversation in a named ChatGPT/Gemini/Claude/Grok account,
human learning-transfer study, benchmark of recommendation efficacy or proof
of that account's free web/video playback. The simulated users are examples,
not the project owner. Two games were constructed as controlled training
examples; the third is a permitted actual anonymized historical game.

## Scenario 1: a player misses an immediate mating move

**Example question:** “What should I practise after missing this finish? Any
video or exercises?”

- **Actual evidence:** a strictly legal constructed two-ply completed game
  starting from CC0 Lichess puzzle `086WA`'s board. The chosen alternate `Qc3`
  and resulting `Qxh2#` are controlled moves, **not a claim about the original
  player's historical decisions**. Independently enumerating legal moves
  confirms the sole immediate mate was `Ra8#`. The native review returned
  `Mate +1` vs `Mate -1`, `miss`, rule-proven `missed-mate-in-one` and exact
  1.0 engine expected-score loss. Two of two plies reviewed. The tactical
  outcome is verified by chess legality, not inferred from centipawns.
- **Specific need:** scan all available checks and recognize a rook's
  long-range mating opportunity, while checking the opposing forcing replies.
  One observed decision is not proof of a general tactical deficiency.
- **Host search intent (no personal data):** `chess mate in one scan every check
  rook mating patterns beginner exercises`.
- **Verified relevant lesson:** NM Robert Ramirez's own public video listing,
  [Checkmates in 1 move — typical patterns](https://www.youtube.com/watch?v=nNpfWy4yWdg).
  The creator's indexed description identifies beginner exercises, rook and
  back-rank motifs, and a method of inspecting checks. It is advertised as
  part of the free course. Direct YouTube open was not available in this
  research environment, so actual playback and the full audiovisual lesson
  were not independently verified. A reachable alternative with relevant
  educational metadata on the official Lichess video library is ChessNetwork's
  [Basic Checkmate Patterns, part 1](https://lichess.org/video/xdC7bZo2STg),
  which includes back-rank and related mating patterns. No claim to have
  watched either video.
- **Verified practice:** [Lichess mate-in-one puzzles](https://lichess.org/training/mateIn1)
  is a currently accessible official themed page and public indexed examples
  confirm the goal is immediate mate. An account may be required to retain
  personal puzzle history, not to explain the theme.
- **No host web search?** Actual `search_learning_library` (focus `tactics`,
  `mate in one`, beginner) returned **10** verified eligible exercises, not
  their solutions. Explicit `practice_reviewed_chess_mistake` with the exact
  review continuation opened a familiar exercise without exposing `Ra8#`.
  Have the learner attempt it first, then independently attempt a new puzzle;
  distinguish familiar replay from an independent assessment.

Suggested conversational response for this example: Explain that `Qc3`
missed a forced win and allowed an immediate reply. Recommend five minutes
of check scanning and a short mate-pattern lesson, then offer to replay the
exact position or try an unseen puzzle. Avoid promising that this fixes a
recurring tendency without more observations.

## Scenario 2: a won simple rook ending becomes a draw

**Example question:** “I keep messing up winning rook endings. What should I
learn from this one?”

- **Actual evidence:** a constructed legal K+R vs K training game. White
  played `Rb7` from the exact start position; independent legal replay ends
  immediately in stalemate, not checkmate. Stockfish 19's bounded comparison
  returned `Kb6` with mate in two (`Kb6 Kb8 Rd8#`), versus `Rb7` with 0.00
  evaluation. Review classified blunder, 0.5 engine expected-score loss; all
  one recorded decision reviewed. This example does not establish the
  frequency of mistakes in the player's real career. A career conversion rate
  would require genuine accumulated comparable decision evidence.
- **Specific need:** king-and-rook checkmating technique and the distinction
  between eliminating legal moves with and without check. Not an advanced
  rook-and-pawn endgame or a memorized Lucena/Philidor lesson, which would not
  match the material on this board.
- **Host search intent:** `king and rook versus lone king checkmate avoid
  stalemate beginner practice`.
- **Verified relevant lesson:** ChessNetwork's
  [How to Checkmate with King and Rook](https://lichess.org/video/R0gzvT0IO0M)
  is listed by Lichess under free beginner fundamentals. The educational
  description specifically addresses containing the king, forcing it to the
  edge, and delivering mate. This source is the hosted video listing, not a
  full playback examination. [Lichess's official rook mate practice](https://lichess.org/practice/checkmates/piece-checkmates-i/BJy6fEDf/VeKiltmx)
  is a direct free drill; its indexed instructional text describes using the
  rook and king together, and the current page resolves. Learn the stalemate
  rule in [Lichess's beginner lessons](https://lichess.org/learn) if necessary.
- **No host web search?** Actual `search_learning_library` (`beginner`,
  `stalemate`) returned an appropriate verified mate-not-stalemate exercise.
  An explicit `play_endgame_training_turn` request with the exact permitted
  start FEN and no move opened a real local Syzygy training state waiting for
  White's move, not an unrelated dashboard. Let the human choose the next
  move; use the returned verified legal state and feedback. Exact tablebase
  outcomes are subject to the tool's documented clock/history limits.

Suggested response: “The rook removed Black's remaining moves, but didn't
put the king in check. That's why the position was drawn. Practice the
king-rook mating technique first, especially checking whether the final move
actually gives check.” Then offer the specific interactive drill, not generic
endgame videos or advanced theory. If a real career truly shows repeated
rook-endgame conversion failures, separately narrow the search to their actual
material and move patterns.

## Scenario 3: opening decisions need context, not a forced repertoire change

**Example question:** “Was my opening the issue here? What lesson should I
watch to play it better?”

- **Actual evidence:** archive ordinal 6 of the existing CC0 Lichess January
  2013 public completed-game fixture, anonymized PGN, SHA-256
  `6ab604f96bed28f3221e52135acb329338dd1303d3504c342ad36ef3c74d71bb`.
  Legal 63-ply game. The actual review examined plies 1–8 only and independently
  recognized Owen Defense B00 from the legal first two plies using the pinned
  CC0 opening index. Focus on Black's `3...Nh6`; the bounded engine evidence
  preferred `...e6`, classified it a mistake and reported 0.1675 expected-score
  loss using a bound-aware method (not exactly 16.75 human win-probability
  points). See the receipt's score and quality details. Do not extrapolate the
  unreviewed later plies or assume the move caused the final result. The actual
  game is one example, not the owner or a particular user's career. The old
  fixture source, ordinal and rating-band selection are recorded in
  [the fixture manifest](../../examples/overnight-public-game-fixtures.json).
- **Specific need:** typical central pressure and coherent development as
  Black in that defense. Compare the measured candidate move with the actual
  position; don't tell the learner the entire opening is unsound based on
  this one game or a limited engine bound.
- **Host search intent:** `chess Owen Defense Black b7 bishop central e-pawn
  pressure piece development plans`.
- **Verified relevant resource:** GM Igor Smirnov's own published lesson and
  embedded video, [Owen's Defense for Black](https://chess-teacher.com/owens-defense-opening-for-black/).
  The creator page and linked title are accessible and explicitly cover the
  b7 bishop's central-pawn pressure and responses to different White plans.
  Its embedded video is the free public example (the site separately markets
  paid courses, which we are not recommending). The direct video playback was
  not checked. Avoid copying the page's marketing claims about the opening's
  strength or rating gains. This is a general opening-plan resource, not proof
  that it covers `3...Nh6` exactly. Pair it with the actual reviewed position.
- **Free reference:** the [Lichess opening page for 1.e4 b6](https://lichess.org/opening/Owen_Defense/e4_b6)
  is live, correctly identifies Owen Defense and offers continuation/game
  exploration. It has no explanatory opening description; use it for
  inspecting reference continuations, not as a standalone teaching essay.
- **No host web search?** Real `explore_chess_opening` returned a legal Owen
  Defense opening reference and the named-line qualification. `search_learning_library`
  (`opening`, `knight`) returned one elementary central knight-development
  exercise. This exercise is for White, so use it only as an introductory
  general principle, not a specific course on Black's Owen repertoire.
  The host can instead compare the actual Black candidates against the same
  completed-game root and explain their effects. For a career claim, evaluate
  matched source/color/time/rating cohorts and opening-phase decisions before
  recommending a repertoire change.

## Search privacy and resource quality boundary

The implementation review found an actual issue: the old career investigation
concatenated an untrusted `Opening` PGN tag directly into its search query.
A source label can be false, personally identifying, or contain arbitrary
instructions. The history worker corrected it in `19609ec` (integrated as
`16f189a`), limiting opening-specific suggestions to canonical, pinned names
corroborated by representative legal standard-start replays. Uncorroborated
labels yield a generic topic rather than a source-supplied search string.

The independent script used 20 separate controlled legal PGN records. Arbitrary
private-token-like metadata, a false known opening name, and a mixed French
label group with the latest game actually Italian all gave the safe generic
query; the exact private canary was absent from the recommendation. Correct
Italian labels corroborated two representative legal games and yielded the
canonical query. This is not validation of **every** record in a grouped
career cohort. The group label remains untrusted display data. Do not copy
that field, raw PGN/FEN, identities, archive/game IDs or private continuations
into external web queries. Only the safe topic or known canonical chess name
and color should leave the conversation for a resource lookup.

A suitable recommendation requires relevance **and** access. Verify the
actual linked creator or provider page, prefer a public lesson over a paid
course or search-results page, check when required sign-in affects ability to
use the resource, and distinguish what's established by visible metadata from
watched/read content. The search index and direct web page titles/content
were inspected during this run; no video was downloaded, transcribed, played
or copied into OpenChess. For a named consumer that lacks web search, use a
precisely matched internal exercise, actual chess evidence and host teaching;
provide safe search terms if the user wants to find videos themselves. Never
invent links or pretend generic advice is personalized by an unmeasured
player profile.

## Reproduce

From the integrated candidate with pinned dependencies and trusted native
Stockfish:

```sh
OPENCHESS_TEST_STOCKFISH=/absolute/stockfish \
  node scripts/qualify-personalized-learning-resources.mjs
```

[Machine receipt](workflow-receipt.json) records the actual three loopback
reviews (11 measured plies total), verified local fallback tools and 20-record
privacy test. The full workflow took about 9.868 seconds on the development
machine; this is a single observed local run, not consumer latency or
teaching-effectiveness evidence. To reproduce the independent web phase, use
the three safe topic queries in a host with authorized web search, confirm
publisher page and access as of the date needed, and do not treat these
historical example links as a permanent catalogue. The script uses no
external web resources or network providers; references are deliberately
recorded in research rather than injected into product tool outputs.
