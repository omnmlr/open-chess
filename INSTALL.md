# Install OpenChess

Ask your assistant: “Help me set up [OpenChess](https://github.com/omnmlr/open-chess)
in this app. Use a sample position to check Stockfish, then ask before sharing
any of my games.”

## Connect from a hosted chat

You don't need a terminal or a public directory listing to add a direct connector
if your account supports one. You do need the **exact HTTPS MCP URL** supplied
by a trusted OpenChess operator. Use the URL including its `/mcp` path; the
GitHub link is not a connector URL. If no verified URL is supplied, use the
[local route](#install-locally) or ask the operator about
[self-hosting](docs/consumer-chat.md#phase-1-run-privately).

| Your chat app | Open its settings on the web | What to look for |
| --- | --- | --- |
| ChatGPT | [Plugins](https://chatgpt.com/plugins) | Open **+ → Add custom MCP server**, select an HTTPS connection, and enter the URL. Some eligible accounts use the older **Settings → Apps → Create** flow. [Official setup](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt). |
| Claude | [Connectors](https://claude.ai/customize/connectors) | Choose **Add → Add custom connector** (or your workspace's **Custom → Web**), then enable it in the conversation. [Official setup](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp) documents one custom connector on Free. Leave existing connectors intact unless the user wants a change. |
| Grok | [Connectors](https://grok.com/connectors) | Choose **New Connector → Custom**, then enter the URL. [Official setup](https://docs.grok.com/grok/connectors). Check tool invocation on web first; don't assume a mobile board. |
| Gemini | [Connected Apps](https://gemini.google.com/apps) | Find **Custom apps** on web. The [personal route](https://support.google.com/gemini/answer/17209137) is documented for eligible US users with a personal Google account, age 18+, English and History on. If an authentication screen cannot accept the operator's documented settings, stop; do not invent credentials. |

In ChatGPT, look for the custom-add control in **the account and workspace you
are testing**. If you previously connected another service, check where it was
added and whether the same control is present now. OpenAI documents the current
custom MCP creation route on eligible Business, Enterprise and Edu workspaces.
The [developer guide](https://developers.openai.com/api/docs/guides/custom-mcp-server)
also describes where a resulting personal plugin appears; it does not establish
which personal accounts have the custom-add control. Check the actual UI. Setup is documented on
web; run the mobile test separately after connecting. Finding a connector or
seeing the Add button is not proof that tools work.

Follow only the trusted operator's documented sign-in settings. For the
unauthenticated OpenChess consumer preview, choose no authentication **if the
client offers that setting**. Don't enter a fake key, install an unfamiliar
connector, upgrade a plan just to test, or publish a private connector. If
the custom option is missing, OpenChess can't enable it for that account.

**Privacy:** Hosted OpenChess receives only the positions or completed games
sent to its tools; it cannot access your local files or persistent training
history. Your chat provider also receives that game data. If it must stay on
your device, use the local CLI and check what your assistant itself sends to a
model before granting file or tool access.

## Verify with Stockfish

After adding the connector, select OpenChess in a new chat and try:

> Use OpenChess to analyze this offline position with Stockfish:
> `7k/5K2/6Q1/8/8/8/8/8 w - - 0 1`.
> Report OpenChess's engine result and show a board if supported.

Check that the chat actually invoked `analyze_offline_position`, returned a
legal mate in one (for example, `Qh5#`), and identified Stockfish in its
evidence. Correct-looking chat text without a tool call doesn't verify setup.
If a board appears, try it on the phone as a separate check. Only then try your
own completed game. Never ask for help in live play where it is forbidden.

## Install locally

Use Git and Node.js **22.16 or newer**. Install
[Stockfish](https://stockfishchess.org/download/) separately for engine analysis;
use a trusted binary. If needed, configure `OPENCHESS_STOCKFISH` with its
absolute path.

```sh
git clone https://github.com/omnmlr/open-chess.git
cd open-chess
npm ci --ignore-scripts
node bin/openchess.mjs doctor
node bin/openchess.mjs import games.pgn
```

Replace `games.pgn` with a completed game export. Only that import step needs
your file. See [client configuration](docs/compatibility.md) for Codex, Claude
Code, OpenCode, Gemini CLI and other hosts, and
[assistant instructions](AGENTS.md) for agent-assisted setup.

If OpenChess helps, an optional [GitHub star](https://github.com/omnmlr/open-chess)
helps others discover it.
