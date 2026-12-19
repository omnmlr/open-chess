# OpenChess 1.0

Use the [public setup guide](../INSTALL.md) for the anonymous HTTPS connector
or the optional local installation. Only use OpenChess for completed games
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

Build from the tagged commit with the locked dependencies and separately
verified Stockfish 19 binary. Run the Node 22 and 24 workflow and the coaching
checks before promotion. Stage on a separate synthetic archive and verify that
the prior version can reopen it. Switch the application and history service
together in a quiet window. Verify running working directories, commit and
file hashes, service limits, certificate renewals and the external MCP
identity. On failure restore the previous application paths and restart both
services without replacing player data or changing routing and TLS.
