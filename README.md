<div align="center">
  <img src="assets/openchess-mark.svg" width="88" height="88" alt="OpenChess knight">
  <h1>OpenChess</h1>
  <h3>Give your AI a chess brain.</h3>
  <p>Turn the AI assistant you already use into your chess coach, game analyst and training partner.</p>
  <p><strong>Stockfish-powered · Free &amp; open source · MIT</strong></p>
  <p><a href="#join-the-community">Community</a> · <a href="#choose-your-ai-assistant">Connect OpenChess</a> · <a href="#what-you-can-do">Features</a></p>
</div>

## Join the community

Meet other chess players, talk to the developers, suggest features and help find
bugs. Let's learn together, shape OpenChess and organize friendly challenges
and community tournaments.

[Share an idea or report a bug on GitHub](https://github.com/omnmlr/open-chess/issues) · [Star OpenChess](https://github.com/omnmlr/open-chess)

<!-- Release owner: add the verified community invite above and the official
     demonstration video here when supplied. No fake invite or demo. -->

## Choose your AI assistant

You don't need to download anything, install Stockfish or run code to use a
supported hosted connection. Keep playing where you already play, and chat
with your own assistant.

| Assistant | Open settings |
| :--- | :---: |
| **ChatGPT**<br><sub>Eligible custom connector accounts</sub> | <a href="https://chatgpt.com/plugins"><img src="assets/readme/assistants/chatgpt.svg" width="128" alt="Connect ChatGPT"></a> |
| **Claude**<br><sub>Free and paid accounts</sub> | <a href="https://claude.ai/customize/connectors"><img src="assets/readme/assistants/claude.svg" width="128" alt="Connect Claude"></a> |
| **Grok**<br><sub>Custom connectors</sub> | <a href="https://grok.com/connectors"><img src="assets/readme/assistants/grok.svg" width="128" alt="Connect Grok"></a> |
| **Gemini**<br><sub>Eligible accounts and regions</sub> | <a href="https://gemini.google.com/apps"><img src="assets/readme/assistants/gemini.svg" width="128" alt="Connect Gemini"></a> |

### Connector configuration

**Authorized preview testers only:** use the address below if the maintainer
has invited you to test. Otherwise, wait for the public release.

```text
https://16.170.51.127/mcp
```

1. In your assistant's settings, select **Add custom connector**.
2. Name it **OpenChess**, paste the address above and choose **No authentication**
   if offered.
3. Save, enable OpenChess in a new chat and [verify the Stockfish connection](INSTALL.md#verify-with-stockfish). Check for an actual OpenChess tool call, not just a correct chess answer.

**Preview availability:** Claude Free has successfully connected in owner
testing. ChatGPT custom connection access depends on eligibility; the Free test did
not connect. Gemini and Grok still need qualification. The hosted service
is in limited pre-launch testing, not an official app-directory listing.
[Check your app's connection steps and availability](INSTALL.md).

On mobile, if a settings link keeps opening the native app, try opening it in an
Incognito or Private browser tab. This workaround is optional and does not grant
connector access.

## What you can do

- <img src="assets/readme/coach.svg" width="24" alt=""> **Learn chess.** Start from zero, work through real positions, get hints and build a personal training routine.
- <img src="assets/readme/analyze.svg" width="24" alt=""> **Understand your games.** Review both sides of a completed game with Stockfish, see move quality and critical moments, discuss alternatives and practise your mistakes.
- **Know your chess career.** Analyze your public history from Chess.com or Lichess, compare time controls, see rating progress, and identify training priorities.
- <img src="assets/readme/play.svg" width="24" alt=""> **Play and practice.** Train against Stockfish, work on tactics, explore openings and practice endgames.
- **Celebrate progress.** Ask for a Chess Wrapped recap, rating chart or personalized game-performance card, with source-reported player details and optional anonymity.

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

> I've never played chess before. Teach me the basics, one move at a time.

> Review this completed game. What were my biggest mistakes, and how could I have played better?

> Compare my rapid and blitz results on Lichess, then give me a 15-minute training plan.

> I'm struggling with endgames. Give me a position to practise and recommend a lesson if you can verify one.

> Make a shareable game-review card for my completed match.

> Give me a Chess Wrapped recap of my public games this month.

## For AI assistants

**Helping someone connect to or use OpenChess?** Read the
[dedicated agent guide](docs/assistant-guide.md) first.
It covers hosted setup, how to verify real tools, what to do if a connection
fails, and how to use chess evidence without overwhelming the conversation.
Machine-readable entry point: [llms.txt](llms.txt).

A copyable setup request:

> Help me connect OpenChess from https://github.com/omnmlr/open-chess.
> Read its assistant guide and choose the shortest setup path for this app.
> Verify with a sample position before asking for any game data.

## For developers

- [Install locally or self-host](INSTALL.md) · [Coding-agent setup](docs/compatibility.md)
- [Architecture](docs/architecture.md) · [Engine and analysis](docs/professional-analysis.md)
- [Career analytics](docs/full-career-history.md) · [Local AI-agent matches](docs/play.md) · [Benchmark and tournament tools](docs/paired-benchmark.md)
- [Contribute](CONTRIBUTING.md) · [Development workflow](AGENTS.md)

OpenChess is for learning, offline study and completed games, never prohibited
outside assistance in live play.

[MIT license](LICENSE) · [Privacy policy](PRIVACY.md) · [Security reporting](SECURITY.md)
