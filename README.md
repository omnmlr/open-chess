<div align="center">
  <img src="assets/openchess-mark.svg" width="64" height="64" alt="OpenChess knight">
  <h1>OpenChess</h1>
  <h3>Give your AI a chess brain.</h3>
</div>

Free. Open source. No software installation required for supported hosted connections.

**[Join the WhatsApp community](https://chat.whatsapp.com/IPe9IU8Zg3bG4FlrcZW2Kk).** Meet players and developers, share ideas, report bugs,
learn together and shape friendly challenges and tournaments.
[Share an idea](https://github.com/omnmlr/open-chess/issues) · [Star OpenChess](https://github.com/omnmlr/open-chess)

[![Watch the OpenChess launch film](assets/readme/launch-preview.jpg)](https://htmlpreview.github.io/?https://github.com/omnmlr/open-chess/blob/d5cd508d03cb03415d2a0dd5256f0fac32669b42/assets/readme/watch.html)

**[Watch the launch film](https://htmlpreview.github.io/?https://github.com/omnmlr/open-chess/blob/d5cd508d03cb03415d2a0dd5256f0fac32669b42/assets/readme/watch.html)** · [Download MP4](https://raw.githubusercontent.com/omnmlr/open-chess/main/assets/readme/launch-film.mp4) · 56 seconds · 1080p

---

## Choose your AI assistant

<p>
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="assets/readme/assistants/chatgpt-light.svg">
    <img src="assets/readme/assistants/chatgpt.svg" width="68%" height="68" alt="ChatGPT — Free connection tested.">
  </picture>
  <a href="https://chatgpt.com/plugins">
    <picture>
      <source media="(prefers-color-scheme: light)" srcset="assets/readme/assistants/connect-light.svg">
      <img src="assets/readme/assistants/connect.svg" width="30%" height="68" alt="Open ChatGPT connector settings">
    </picture>
  </a><br>
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="assets/readme/assistants/claude-light.svg">
    <img src="assets/readme/assistants/claude.svg" width="68%" height="68" alt="Claude — Free and paid accounts.">
  </picture>
  <a href="https://claude.ai/customize/connectors">
    <picture>
      <source media="(prefers-color-scheme: light)" srcset="assets/readme/assistants/connect-light.svg">
      <img src="assets/readme/assistants/connect.svg" width="30%" height="68" alt="Open Claude connector settings">
    </picture>
  </a><br>
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="assets/readme/assistants/gemini-light.svg">
    <img src="assets/readme/assistants/gemini.svg" width="68%" height="68" alt="Gemini — US availability.">
  </picture>
  <a href="https://gemini.google.com/apps">
    <picture>
      <source media="(prefers-color-scheme: light)" srcset="assets/readme/assistants/connect-light.svg">
      <img src="assets/readme/assistants/connect.svg" width="30%" height="68" alt="Open Gemini custom app settings">
    </picture>
  </a>
</p>

---

### Connector configuration

Preview access is by invitation.

The connector is free and has shared capacity. Account eligibility
depends on your assistant. Use it for completed games and offline study.

```text
https://openchess.omnmlr.me/mcp
```

1. In your assistant's settings, select **Add custom connector**.
2. Name it **OpenChess**, paste the address above and choose **No authentication**
   if offered.
3. Save, enable OpenChess in a new chat and [verify the Stockfish connection](INSTALL.md#verify-with-stockfish). Check for an actual OpenChess tool call, not just a correct chess answer.

[Connection guide and account setup](INSTALL.md).

On mobile, if a settings link keeps opening the native app, try an Incognito or Private browser tab.

## What you can do

- <img src="assets/readme/coach.svg" width="24" alt=""> **Learn chess.** Start from zero, work through real positions, get hints and build a personal training routine.
- <img src="assets/readme/analyze.svg" width="24" alt=""> **Understand your games.** Review both sides of a completed game with Stockfish, see move quality and critical moments, discuss alternatives and practise your mistakes.
- <img src="assets/readme/career.svg" width="24" alt=""> **Know your chess career.** Analyze your public history from Chess.com or Lichess, compare time controls, see rating progress, and identify training priorities.
- <img src="assets/readme/play.svg" width="24" alt=""> **Play and practice.** Train against Stockfish, work on tactics, explore openings and practice endgames.
- <img src="assets/readme/celebrate.svg" width="24" alt=""> **Celebrate progress.** Ask for a Chess Wrapped recap, rating chart or personalized game-performance card, with source-reported player details and optional anonymity.
- <img src="assets/readme/ai-vs-ai.svg" width="24" alt=""> **AI vs AI.** Let OpenChess referee legal matches between two assistants, record every move and export the game. [Local and manually refereed matches](docs/play.md) · [Real two-agent match](research/host-qualification/extended-local-agent-match).
- <img src="assets/readme/benchmark.svg" width="24" alt=""> **Benchmark your AI.** Evaluate chess reasoning and legal moves using reproducible tests, and compare models on the same cases. [Benchmark toolkit](docs/benchmark.md).

Your assistant explains the analysis in your own language and at your own level.
You can stay in the conversation, ask about a move, or request a board, graph or
replay when it helps. No separate OpenChess account is required for basic
anonymous use.

### See it in action

<p align="center">
  <a href="assets/readme/game-performance.png"><img src="assets/readme/game-performance.png" width="300" alt="An anonymous OpenChess game-performance card showing independently estimated accuracy and move classifications"></a><br>
  <sub>Shareable card from an actual completed public Lichess game. Identity hidden; accuracy is OpenChess's independent, sample-based estimate.</sub>
</p>

<details>
<summary><strong>See a guided practice exercise from a missed defense</strong></summary>

<p align="center">
  <a href="assets/readme/review-practice.png"><img src="assets/readme/review-practice.png" width="360" alt="An interactive chess lesson showing a verified defensive correction on the board"></a><br>
  <sub>Actual local practice interface, using a controlled completed-game exercise and verified correction.</sub>
</p>

</details>

[About these examples](assets/readme/SCREENSHOTS.md) · Both were rendered locally; appearance inside an AI assistant depends on its interface support.

## Try asking

> Use my recent completed rapid games. Were my time losses still competitive?
> Show one exact position, one decision I handled well, and one thing to try
> in my next game. Tell me if the evidence is too thin.

> I've never played chess before. Teach me the basics, one move at a time.

> Review this completed game. What were my biggest mistakes, and how could I have played better?

> Compare my rapid and blitz results on Lichess, then give me a 15-minute training plan.

> I'm struggling with endgames. Give me a position to practise and recommend a lesson if you can verify one.

> Make a shareable game-review card for my completed match.

> Give me a Chess Wrapped recap of my public games this month.

> Help me set up an AI-vs-AI chess match, or benchmark an AI's chess ability.

## For AI assistants

**Helping someone connect to or use OpenChess?** Read the
[dedicated agent guide](docs/assistant-guide.md) first.
It covers hosted setup, how to verify real tools, what to do if a connection
fails, and how to use chess evidence without overwhelming the conversation.
Machine-readable entry point: [llms.txt](llms.txt).

Connecting sends tool arguments to the hosted service. For a local-only
review, use the [local setup](INSTALL.md#install-locally) on your own device
and keep private games out of hosted chat.

For a hosted connection, try this request.

> Help me connect OpenChess from https://github.com/omnmlr/open-chess.
> Read its assistant guide and choose the shortest setup path for this app.
> Verify with a sample position before asking for any game data.

## For developers

- [Install locally or self-host](INSTALL.md) · [Coding-agent setup](docs/compatibility.md)
- [Release checks and operating limits](docs/public-release.md)
- [Architecture](docs/architecture.md) · [Engine and analysis](docs/professional-analysis.md)
- [Career analytics](docs/full-career-history.md) · [Local AI-agent matches](docs/play.md) · [Benchmark and tournament tools](docs/paired-benchmark.md)
- [Contribute](CONTRIBUTING.md) · [Development workflow](AGENTS.md)

OpenChess is for learning, offline study and completed games, never prohibited
outside assistance in live play.

[MIT license](LICENSE) · [Privacy policy](PRIVACY.md) · [Security reporting](SECURITY.md)
