<p align="center">
  <img src="assets/openchess-hero.svg" width="960" alt="OpenChess. Give your AI a chess brain. Learn, analyze, play and benchmark.">
</p>

OpenChess gives the assistant you already use a chess toolkit. Review a game
with Stockfish, turn positions you missed into practice, prepare a repertoire
line, or run a model match without building a separate chess app.

**Free, open source and local-first.** You don't need an OpenChess account.

## Ask your assistant

If your assistant can run local tools, give it this link and try:

> Set up [OpenChess](https://github.com/omnmlr/open-chess) and help me review a completed game. Keep my history on this device, and ask before sending anything to another service.

A chat that can't run local processes can still give general coaching, but
reading this repo doesn't give it access to Stockfish or your game library.
[See assistant setup and support](docs/compatibility.md).

### Install locally

Requires **Node.js 22.16+**. Install [Stockfish](https://stockfishchess.org/download/)
separately for engine analysis.

```sh
git clone https://github.com/omnmlr/open-chess.git
cd open-chess
npm ci --ignore-scripts
node bin/openchess.mjs doctor
```

Import a completed PGN with `node bin/openchess.mjs import games.pgn`, or
[fetch public games by username](docs/platforms.md) from Lichess or Chess.com.
Your game library, repertoire and practice records stay in a local SQLite
file unless you choose to export or share them.

## What you can do

- **Coach: Learn from your mistakes.** “Find a recurring tactical mistake in my rapid games and plan 15
  minutes of practice.” [Audit evidence, practice and review](docs/curriculum.md)
  without confusing repeats with progress or combining rating pools. Try the
  [advanced rook and strategy studies](docs/advanced-training.md).
- **Analyze: Understand every move.** “Compare these two candidate moves and show me the strongest
  reply.” [Inspect verified lines, opening transpositions and endgames](docs/professional-analysis.md).
  Save your repertoire privately, and approve any optional external tablebase query.
- **Play: Challenge any model.** “Set up a ten-minute game between two assistants.” [Run a local
  timed or untimed match](docs/play.md) with separate seats and replayable PGN.
  Cross-host play can use manual move exchange.
- **Benchmark: Measure chess intelligence.** “Create a prompt-only chess evaluation and compare the
  locked replies.” [Run and grade a consistent benchmark](docs/sealed-benchmark.md)
  without leaking solutions or repairing illegal moves.

## Integrations and boundaries

- The local CLI and stdio MCP are usable independently of a particular
  assistant. [OpenCode v2.5.1](docs/opencode-qualification.md) discovered and
  called a real local tool in an offline client test; live model usage is not
  qualified. An optional [private Lichess study flow](docs/private-lichess-study.md)
  needs owner-local authorisation and has not yet been verified against a live
  user account. [Operator-approved BOT play](docs/play.md#experimental-operator-approved-bot-invitations-and-moves)
  is experimental and has not been verified with live BOT accounts.
- Keep [study goals and notes](docs/study-memory.md) in the selected player pool.
  Private notes are omitted from ordinary summaries.
- [Verification evidence](docs/verification.md) and the [Phase II handoff](docs/phase-ii-handoff.md) distinguish rules
  checks, actual Stockfish runs, mocked provider boundaries and small assistant
  samples. Public examples do not establish model Elo or human rating gains.
- Use OpenChess only in completed games, puzzles and training where outside
  assistance is allowed.

## Contribute

Start with [CONTRIBUTING.md](CONTRIBUTING.md), report vulnerabilities as
described in [SECURITY.md](SECURITY.md), and see the [MIT license](LICENSE)
and [third-party notices](THIRD_PARTY.md). If OpenChess helps with your next
game or practice session, a GitHub star is appreciated.
