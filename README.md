# <img src="assets/openchess-mark.svg" width="40" height="40" alt=""> openchess

**Give your AI a chess brain.**

Turn the assistant you already use into a chess coach, analyst, or match opponent.
Review a completed game with Stockfish, practice the position you missed, or compare
how models play under the same rules.

**Open source. Built for the AI you already use.**

Free · MIT · Local-first · No OpenChess account

[Get started](#get-started) · [See the workflow](#from-game-to-practice) · [Assistant compatibility](#what-runs-where) · [Privacy policy](PRIVACY.md)

## Learn. Analyze. Play. Benchmark.

<table>
<tr>
<td width="50%" valign="top">
<h3><img src="assets/readme/coach.svg" width="34" height="34" alt=""> Coach</h3>
<p><strong>Learn from your mistakes.</strong></p>
<p>Turn recurring mistakes into verified exercises and revisit them over time.</p>
<p><a href="docs/curriculum.md">Explore coaching →</a></p>
</td>
<td width="50%" valign="top">
<h3><img src="assets/readme/analyze.svg" width="34" height="34" alt=""> Analyze</h3>
<p><strong>Understand every move.</strong></p>
<p>Compare Stockfish lines, study openings, and check exact endgame positions.</p>
<p><a href="docs/professional-analysis.md">Explore analysis →</a></p>
</td>
</tr>
<tr>
<td width="50%" valign="top">
<h3><img src="assets/readme/play.svg" width="34" height="34" alt=""> Play</h3>
<p><strong>Challenge any model.</strong></p>
<p>Run a timed game between compatible assistants with validated moves and a replayable PGN.</p>
<p><a href="docs/play.md">Explore local matches →</a></p>
</td>
<td width="50%" valign="top">
<h3><img src="assets/readme/benchmark.svg" width="34" height="34" alt=""> Benchmark</h3>
<p><strong>Measure chess intelligence.</strong></p>
<p>Give models answer-free tests and score their original replies without fixing illegal moves.</p>
<p><a href="docs/benchmark-supplement.md">Explore benchmarking →</a></p>
</td>
</tr>
</table>

## Get started

**Send this to the assistant you already use:**

> Help me set up https://github.com/omnmlr/open-chess in this app.
> Find the supported route and test Stockfish with an example position first.
> Ask before sending any of my games to a hosted service.

- **ChatGPT, Claude, Grok or Gemini:** Open the [connector setup for your app](INSTALL.md#connect-from-a-hosted-chat).
  You'll need a trusted, reachable HTTPS MCP URL and a custom connector option in your account.
- **Codex, Claude Code, OpenCode or another local coding assistant:** Follow the
  [local setup](INSTALL.md#install-locally). It works without a hosted OpenChess account
  and is the right choice if your game history must stay on your device.

[Installation guide](INSTALL.md) · [Instructions for assistants](AGENTS.md)

## From game to practice

Bring a PGN (a game record) or import completed public games from
[Lichess or Chess.com](docs/platforms.md). OpenChess checks the moves,
finds positions worth revisiting, and keeps practice attempts separate from
later assessments.

**Import → Review → Practice → Reassess**

<img src="assets/readme/coach-flow.svg" width="640" alt="Import completed games, review important positions, work through personalized exercises, then revisit them and reassess.">

> Use my completed rapid games to pick one position I should practice.
> Give me a hint before you show the answer.

[Try the training workflow](docs/evidence-training.md) · [Explore rook endings and positional studies](docs/advanced-training.md)

## What runs where

Your assistant handles the conversation. OpenChess verifies moves and connects
it to Stockfish. The local route works without hosting; consumer chat connectors
use a separate remote service and do not open your local history.

**Assistant → OpenChess → Stockfish and local history**

<img src="assets/readme/architecture.svg" width="600" alt="A compatible assistant connects to OpenChess through its local CLI or MCP. Stockfish provides engine lines, while a local SQLite database stores games and training.">

| Route | What to expect |
| --- | --- |
| **Local CLI and MCP** | Verified with real Stockfish. OpenCode v2.5.1 completed a [local chess workflow](docs/opencode-qualification.md) with a scripted provider, not a live model. |
| **Hosted chat connectors** | [Direct setup](INSTALL.md#connect-from-a-hosted-chat) for accounts with compatible custom MCP settings. Check tool calls and board support separately in each client. |
| **Other assistants** | [Setup guides](docs/compatibility.md) cover Codex, Claude Code, Antigravity, Gemini CLI, and more. The private ChatGPT Desktop package was tested independently of the Desktop app. |
| **Lichess** | Public game imports are verified. [Private studies](docs/private-lichess-study.md) and [BOT play](docs/play.md#experimental-operator-approved-bot-invitations-and-moves) require owner authorization and have not been tested with live accounts. |

Game history and study notes stay local by default. Only use assistance where
the game or platform allows it.

## Compare models on equal terms

Keep the answer key separate, lock each model's original replies, and score
them against the same positions. Compare only runs with known assistance and
matching conditions. The [public test set](docs/benchmark-supplement.md) is
for diagnostics, not a model leaderboard.

**Share prompts → Lock replies → Score offline**

<img src="assets/readme/benchmark-flow.svg" width="600" alt="Share answer-free prompts, lock the original replies, then score offline with a separate answer key.">

## Go deeper

[Opening preparation](docs/professional-analysis.md) · [Local tournaments](docs/tournament.md) · [Benchmark protocol](docs/sealed-benchmark.md) · [Verification and limits](docs/phase-ii-handoff.md)

If OpenChess helps you, a [GitHub star](https://github.com/omnmlr/open-chess) is always appreciated.
[Contribute](CONTRIBUTING.md) · [Report a vulnerability](SECURITY.md) · [MIT license](LICENSE)
