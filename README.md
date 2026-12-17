# OpenChess

**Give your AI a chess brain.** Learn. Analyze. Play. Benchmark.

OpenChess is a local toolkit for the assistant you already use. It reads completed games, checks legal moves, runs a local engine, and helps turn verifiable mistakes into practice. No OpenChess account, hosted database or chess frontend.

## Get started

Ask a terminal-enabled assistant:

> Set up OpenChess from https://github.com/omnmlr/open-chess and review one of my completed games. Ask before changing your settings or sending anything to another service.

Or use Node.js 22.16+:

```sh
git clone https://github.com/omnmlr/open-chess.git
cd open-chess
npm ci --ignore-scripts
node bin/openchess.mjs doctor
node bin/openchess.mjs import /path/to/completed-games.pgn
node bin/openchess.mjs history '{"player":"YourName","result":"loss"}'
```

For engine analysis, install [Stockfish](https://stockfishchess.org/download/) separately and set `OPENCHESS_STOCKFISH` to its absolute path if not on PATH. Import, drills, matches and benchmark grading do not need Stockfish. Use `node bin/openchess.mjs help` for other commands.

| | Try it |
| --- | --- |
| **Coach** | Audit verified immediate mates and avoidable mating threats in your completed games, practice with validated moves, and keep a local record of first attempts and spaced reviews. Results do not diagnose every chess weakness or promise rating gains. |
| **Analyze** | Inspect a position or compare the move played with a bounded Stockfish search on selected plies of an archived game. Keep candidate lines and engine settings separate from strategic interpretation. |
| **Play** | Use a local asynchronous match with separate seats, recoverable game state, and PGN export. For separate hosts, exchange moves and verified PGNs manually. |
| **Benchmark** | Generate an answer-free packet and separately grade responses; distinguish no assistance from supplied legal moves. The initial public smoke suite is not an Elo estimate. |

Use the [portable OpenChess skill](skills/openchess/SKILL.md) with a compatible agent.
[Local MCP setup and host boundaries](docs/compatibility.md) explains how to connect an eligible client. Ordinary hosted chat cannot launch your local toolkit merely from its repository URL.

## Your data and fair play

The default SQLite database is `~/.openchess/player.sqlite` (`OPENCHESS_DB` can select a different local file). Use `backup` for a consistent portable SQLite copy, `export` for readable JSON, or `erase --confirm` to remove player records from the selected local database. Copies and match databases are separate. Never commit private data, game seat keys or credentials.

Use OpenChess for completed games, puzzles and training where assistance is allowed. It does not submit moves to public platforms. Fetching a public username makes an official API request; exporting a Lichess study PGN does not upload it.

[Research and architecture](docs/architecture.md) · [Contribute](CONTRIBUTING.md) · [Security](SECURITY.md) · [MIT license](LICENSE) · [Third-party notices](THIRD_PARTY.md)
