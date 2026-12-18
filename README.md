<div align="center">
  <img src="assets/openchess-mark.svg" width="78" height="78" alt="OpenChess knight">
  <h1>OpenChess</h1>
  <h3>Give your AI a chess brain.</h3>
  <p>From your very first move to your best game yet.<br>Learn, play and improve with the AI assistant you already use.</p>
  <p><strong>Powered by Stockfish · Free · Open source · MIT</strong></p>
  <p><a href="#get-started">Get started</a> · <a href="#what-you-can-do">Explore features</a> · <a href="#supported-assistants">Supported assistants</a></p>
</div>

OpenChess brings a chess coach, game analyst and training partner into your
existing AI assistant. Your AI explains the game in a way that makes sense to
you; OpenChess gives it legal moves, engine analysis, interactive boards and
evidence from your own games.

No additional AI API key or OpenChess account is required for basic use.
Your assistant may have its own access requirements.

## Get started

**Already using an AI assistant? Send it this:**

> Set up OpenChess from https://github.com/omnmlr/open-chess.
> Help me connect it in this app, then teach me chess or analyze my completed games.

Your assistant can read the [installation instructions](INSTALL.md) and choose
the appropriate route. A GitHub link alone won't connect a chat app.

### Connect to your chat app

Open connector settings in your browser, add a custom connection named
**OpenChess**, enter the HTTPS MCP server URL supplied by the maintainer or
your own server, and select OpenChess in a new conversation.

| Assistant | Where to connect |
| --- | --- |
| Claude | [Connectors](https://claude.ai/customize/connectors) → add a custom connector |
| Gemini | [Connected Apps](https://gemini.google.com/apps) → Custom apps |
| Grok | [Connectors](https://grok.com/connectors) → New Connector → Custom |
| ChatGPT | [Plugins](https://chatgpt.com/plugins) → add a custom MCP server, where available |

For authorized preview testers, the current HTTPS endpoint is:

```text
https://16.170.51.127/mcp
```

The preview uses no OpenChess login. If an app requires credentials, rejects the
URL or doesn't offer custom connections, don't enter invented credentials;
use the [client-specific setup guide](INSTALL.md#connect-from-a-hosted-chat)
or the local route below. The hosted service is in limited pre-launch testing,
not an official directory listing.

**Try it:** “Use OpenChess to teach me how the knight moves.”

### Install locally

For Codex, Claude Code, OpenCode, Antigravity, Gemini CLI and compatible local
assistants, clone the repository and run the doctor check. Requires Git,
Node.js 22.16+ and a trusted [Stockfish](https://stockfishchess.org/download/)
installation for engine analysis.

```sh
git clone https://github.com/omnmlr/open-chess.git
cd open-chess
npm ci --ignore-scripts
node bin/openchess.mjs doctor
```

Before the release candidate is merged, authorized testers can check out
`final/release-candidate` instead of the default branch.

[Complete setup guide](INSTALL.md) · [Configure your coding agent](docs/compatibility.md) · [Self-host the server](docs/consumer-chat.md#phase-1-run-privately)

<div align="center">
  <img src="assets/readme/guided-lesson.png" width="275" alt="OpenChess guided beginner lesson with a chessboard, feedback and continue button">
  <img src="assets/readme/chess-wrapped.png" width="275" alt="OpenChess Wrapped card with completed games, moves, streak, outcomes and share controls">
  <p><sub>Actual OpenChess interfaces rendered with an example lesson and synthetic completed-game history.</sub></p>
</div>

## What you can do

### <img src="assets/readme/coach.svg" width="30" height="30" alt=""> Learn chess, at your own pace

You don't need to know a single chess move. Start with the board and pieces,
work through captures, checkmate, castling and tactics, then play a guided game.

- Interactive lessons with progressive hints and checked answers.
- Beginner, focused practice and independent diagnostic modes.
- Personal training plans, timed exercises and spaced review.

> I've never played chess before. Teach me from the beginning, and let me try the moves myself.

[Explore the learning journey](docs/consumer-learning.md)

### <img src="assets/readme/analyze.svg" width="30" height="30" alt=""> Understand your game

A bad move is more useful when you understand why it was bad. Review completed
games with real Stockfish, inspect alternate lines, replay critical positions
and turn mistakes into exercises.

- Position analysis, MultiPV alternatives and paginated full-game reviews.
- Opening preparation, legal variations and selected exact endgame references.
- Interactive replay, evaluations and evidence the assistant can explain.

> Review my last game. Show me where I lost the advantage and give me a better plan.

[Explore game analysis](docs/professional-analysis.md) · [Endgames](docs/endgames.md)

### Know your chess career

Import publicly available completed games from Lichess or Chess.com, or
bring your own PGN files locally. Full-career synchronization is resumable;
it isn't permanently capped at the last 100 games.

- Compare periods, openings, colors, time controls and opponent strengths.
- Track results, rating history, clock patterns, openings and recurring mistakes.
- Get a skill profile backed by observed performance and independent assessments.
- Generate a personalized training plan or a shareable **Chess Wrapped**.

> Why do I perform better in rapid than blitz? Compare my games and give me a fifteen-minute training plan.

Statistics can become available while synchronization continues. Deeper
Stockfish measurements advance separately and show their actual coverage;
unmeasured skills remain unknown.

[Career analysis](docs/full-career-history.md) · [Player intelligence](docs/player-intelligence.md)

<img src="assets/readme/coach-flow.svg" width="620" alt="Import completed games, review important positions, practice and reassess.">

### <img src="assets/readme/play.svg" width="30" height="30" alt=""> Play and practice

Play a training game against Stockfish, practice a particular opening or
endgame, or challenge another compatible AI model in a validated local match.
Adjust difficulty, replay a game and ask your assistant to explain decisions.

> Play a training game with me. Give me a hint if I get stuck, but don't reveal the best move immediately.

[Play and local matches](docs/play.md) · [Advanced training](docs/advanced-training.md)

### <img src="assets/readme/benchmark.svg" width="30" height="30" alt=""> Test an AI's chess intelligence

Benchmark models on identical positions, preserve their original replies,
and score them against separate answer keys without silently correcting
illegal moves. Run local tournaments with recorded results.

[Model benchmarking](docs/benchmark-supplement.md) · [Tournament protocol](docs/tournament.md)

## Supported assistants

OpenChess uses a shared chess engine and tool interface rather than a separate
AI model. Your assistant handles explanation and conversation; the toolkit
checks chess moves, provides analysis and maintains the relevant study data.

| Experience | Assistants |
| --- | --- |
| Hosted custom connector preview | Claude, Gemini, Grok, ChatGPT (eligible accounts) |
| Local CLI / MCP | Codex, Claude Code, OpenCode, Google Antigravity, Gemini CLI, compatible clients |
| Self-hosting | Run your own OpenChess MCP backend |

Custom connector access varies by client, account and region. Real client
testing is still underway; the service and local Stockfish workflows have
been tested, but native board rendering and live integration are **not yet
verified in every named consumer app**. Where embedded boards aren't
supported, the assistant can use structured text results.

[Compatibility and setup](docs/compatibility.md) · [Test evidence](docs/final-refinement-handoff.md)

## Built for players and developers

<details>
<summary>How it works</summary>

<img src="assets/readme/architecture.svg" width="600" alt="A compatible assistant connects to OpenChess through its local CLI or MCP, with Stockfish for engine analysis and local SQLite history.">

OpenChess uses Stockfish for engine evidence, chess.js for legal chess rules,
local SQLite for optional persistent data, and MCP to expose chess tools and
interactive resources to compatible assistants. The assistant provides the
language, pedagogy and reasoning; OpenChess provides the chess-specific
evidence.

The local toolkit works without an OpenChess-operated server. The hosted
preview supports anonymous learning and explicit public career archives.
Hosted private accounts and cross-client sign-in are not enabled yet.
See [architecture](docs/architecture.md), [privacy](PRIVACY.md) and
[the hosting guide](docs/consumer-chat.md).

</details>

<details>
<summary>Contribute or run the tests</summary>

```sh
npm ci --ignore-scripts
npm test
```

See [CONTRIBUTING.md](CONTRIBUTING.md), the [verification record](docs/final-refinement-handoff.md)
and [security reporting](SECURITY.md). Contributions that improve chess
correctness, coaching, client integration, accessibility or reproducible
evaluations are welcome.

</details>

Use OpenChess for learning, offline analysis and completed games. Don't use it
for outside assistance in live competitive games where it is prohibited.

<div align="center">
  <p><strong>Better chess starts with better understanding.</strong></p>
  <p>If OpenChess helps you, <a href="https://github.com/omnmlr/open-chess">leave a star</a> to support the project.</p>
  <p><a href="LICENSE">MIT License</a> · <a href="PRIVACY.md">Privacy</a> · <a href="https://github.com/omnmlr/open-chess/issues">Community &amp; issues</a></p>
</div>
