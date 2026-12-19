# OpenChess 1.0

Check the [setup guide](../INSTALL.md) for current access to the anonymous
HTTPS connector or the optional local installation. Only use OpenChess for completed games
and permitted offline study. Host directory listings, private accounts and
unrestricted simultaneous access are outside this release.

## Coaching

Ask for your recent games in one time control. OpenChess can separate the
board at a flag from decisions earlier in the game. A missed opportunity
and an equally sound alternative need different explanations. For a short
review, ask for one exact position, try your move, then compare replies.
Choose one idea to try in your next game. Opening a Lichess analysis link
shares that board with Lichess. The original game retains repetition history.

The [coaching study](../research/game-review/coaching-qualification/README.md)
describes the original benchmark. The [additional tests](../test/coaching-release.test.mjs)
check counterexamples and the advice delivered through the tool contract.
These are automated engineering checks. No qualified coach graded this release.
We have no measured learning gains, rating calibration or universal host
compatibility. Voluntary feedback on [GitHub](https://github.com/omnmlr/open-chess/issues)
is welcome. Please omit private games, identifying details and job tokens.

## What travels with a report

The hosted connector processes the supplied board or game. For a private
local review, use the [local runtime](../INSTALL.md#install-locally) and
keep the PGN on that machine. A public game lookup contacts the chosen
provider. A full synchronization stores completed games in a separate
archive with a seven-day inactivity expiry. Keep the continuation private
so the same archive can be resumed or deleted.

For a recent archive report or skill profile, pass
`purpose: "current-coaching"`. A complete archive with fewer than ten
eligible games in the last 30 days can expand once to 90 days. Explicit
date bounds stay fixed. Reuse `coachingScope.requestedFilters` for each
follow-up. Quick public samples use the recent window without automatic
expansion. Local and hosted plans accept `playAndReview: true` and optional
`playMinutes` within the total minutes chosen by the player.

## Operating limits

The shared service admits up to 30 requests and five engine operations per
minute with bounded concurrency. Public retrieval has one worker, two network
starts per minute and a 30-second spacing rule. There are four temporary
result slots. An exact game lookup can wait for a committed archive checkpoint
for up to two minutes. Respect provider cooldowns and poll the existing job.
A paused synchronization needs its existing continuation to resume.
Cancelling your own temporary lookup releases its result slot. See the
[privacy policy](../PRIVACY.md) for separate full archive retention and deletion.

A hosted history page has up to four games and twelve sampled positions.
A complete archive scan does not imply every move received engine analysis.
Check the actual engine receipt and the dates. Stockfish scores and the
±200 centipawn bands describe a specific search budget. A favorable evaluation
cannot establish that a win was forced or easy.

## Operator verification

Use the [deployment handoff on main](https://github.com/omnmlr/open-chess/blob/main/HANDOFF.md)
for the exact source commit, verification evidence, native staging instructions,
service switch and rollback. The release tag and announcement follow production
confirmation. The [hostname cutover](hostname-migration.md) is historical.
Preserve the existing domain, IP compatibility route, certificates, renewal
timers, provider limits, player data and spending controls.
