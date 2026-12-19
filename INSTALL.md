# Connect to OpenChess

If you use a regular AI chat, start with the [connection chooser](README.md#choose-your-ai-assistant).
You can also send your assistant the repository link alone. It should show
the compact chooser from our [setup manifest](docs/setup-manifest.json) with
real settings links and the exact copyable address, not ask for a computer
or local software. You do not need to install Node.js, Stockfish or the source
code for a supported hosted connection. Plan, account, region and workspace
may determine whether you can add one.

## Connect from a hosted chat

Preview access is by invitation. Use the hosted address only if invited,
for completed games and permitted offline study.

```text
https://openchess.omnmlr.me/mcp
```

Include `/mcp`. Choose **No authentication** or **No sign-in** when offered.
The hosted connector uses HTTPS and needs no OpenChess credentials. Keep
certificate checks enabled. A custom connector requires a compatible host
account. Directory listings and availability vary.

Choose the assistant you actually use:

### Claude

1. Open [Claude Connectors](https://claude.ai/customize/connectors) in a browser.
2. Look for **+ Add → Add custom connector**, enter the full server address,
   and select **Continue**. Use the name **OpenChess**, choose **No sign-in**
   if offered, then **Add**. Exact button labels may vary by account.
3. In a new conversation, look for the composer’s **+ → Connectors** menu and
   enable OpenChess.
4. [Verify the engine](#verify-with-stockfish).

Custom remote connectors are [documented by Claude](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp)
for personal Free and paid plans. Free has a one-custom-connector limit; do
not remove an unrelated connector unless the user wants to. Team and Enterprise
may require an administrator to add it first. The project owner successfully
connected on Claude Free and displayed OpenChess analytical UI; this is an
actual owner-reported test, not independent certification of all clients and
regions. Anthropic's connection service requires public HTTPS on port 443.

### ChatGPT

1. Open [ChatGPT Plugins](https://chatgpt.com/plugins) in your browser.
2. If available, click **+**, choose **Add custom MCP server**, set the name
   **OpenChess** and enter the full HTTPS server address for the connection.
3. Choose **No authentication** for the anonymous service. Review the connection
   warning yourself, then create the plugin and check the discovered tools.
4. Install or select the resulting OpenChess plugin in a new chat (the
   `@` menu may appear). [Verify the engine](#verify-with-stockfish).

Some accounts use a legacy **Settings → Apps → Create** flow. Follow the
controls on your actual account, not screenshots of a different account.
[OpenAI's help article](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt)
documents eligible Business and Enterprise/Edu workspaces for full custom MCP
support on web; permissions can be workspace-controlled. The
[developer guide](https://developers.openai.com/api/docs/guides/custom-mcp-server)
documents personal plugin placement, streaming HTTP and no authentication as
supported configuration, not universal personal-account eligibility. The
project owner confirmed that OpenChess successfully connected on ChatGPT Free
on December 18, in addition to earlier main-account testing. This supersedes
the earlier Free reachability failure; it is an actual owner-reported
connection, not a blanket guarantee for every Free or Go account. Official
plan documentation is narrower than this observed route. If the controls
or connection are absent, check your actual account and the visible error.
Do not assume that buying a subscription or changing hostnames fixes it.

### Gemini

1. Open [Gemini Connected Apps](https://gemini.google.com/apps) on the web.
2. Look for **More → Customize → Connectors → + → Connect to an MCP server**
   (the owner's observed web path). Other accounts may show Connected Apps
   or Custom apps under Personal Intelligence.
3. Enter the trusted server address and follow the actual setup prompts.
   Do not invent OAuth credentials.
4. If added, select OpenChess with `@` in a new chat and verify an actual call.

[Google's personal custom app documentation](https://support.google.com/gemini/answer/17209137)
currently specifies an eligible personal Google account, English, US location,
age 18+ and History enabled; creation uses the web app. The project owner
accessed the custom connector interface using a VPN connected to the United
States. That is a potential interface-access workaround observed on the
owner's account, not proof that OpenChess connected; the actual tool call
and rendering are still unverified. A US VPN does not change Google's
underlying location or account eligibility requirements. Follow applicable
provider requirements rather than assuming changing the network grants access.

For consumer assistants not listed above, no additional verified OpenChess
connection route is offered at present. Do not guess a custom settings URL
or assume another host can attach this connector.

### Mobile setup

Use the host's official web settings for creating a connection. If tapping
the settings URL repeatedly opens the native app, copy that same URL into an
Incognito (Private) browser tab as an optional workaround, sign in yourself
if necessary, and confirm you are using the desired account. On returning to
the ordinary app, explicitly verify connector access in a new chat. Private
browsing does not grant entitlement or overcome a network or TLS error.

## Verify with Stockfish

After adding and enabling the connector in the same account and chat, ask:

> Use OpenChess to analyze this offline position with Stockfish:
> `7k/5K2/6Q1/8/8/8/8/8 w - - 0 1`. Report the engine result, then
> show a board only if I ask for one.

Check that the chat actually invoked a suitable OpenChess analysis tool,
returned a legal mate in one (for example, `Qh5#`), and identified Stockfish
in its evidence. The hosted tool is `analyze_offline_position`.
Correct-looking chat text without a tool call does not verify setup. A successful
tool call and successful interactive board rendering are different tests.
If you want, ask for a board afterward, or continue chatting by text.

## If something doesn't work

| What you see | What to do |
| --- | --- |
| No custom connection option | Confirm the intended account and web settings. Check the official eligibility source above. OpenChess cannot enable features on your assistant account. |
| The settings page redirects to the app | Try the mobile browser workaround above. |
| Server unreachable, could not scan tools, or HTTPS error | Check the precise endpoint, including `/mcp`, and normal HTTPS validation. Keep the actual error message; ask the OpenChess maintainer to check the operator-side endpoint and your client requirements. Do not relax security or use an unverified alternate URL. |
| Login, OAuth or API key required | This differs from anonymous service configuration. Check the documented endpoint, stop if no anonymous option is possible, and report the blocker. Never paste a real secret into a chat. |
| Connected but engine not called | Check that OpenChess is enabled in this conversation; explicitly request its tool using the smoke test. |
| Text works, board or chart absent | Continue with text evidence or supported host-native rendering. The chess engine does not depend on custom UI. |
| Old tools after an authorized upgrade | Follow the host's own refresh/discovery flow if available. Avoid removing connectors or changing settings without the user's approval. |
| Busy or rate limited | Wait for the indicated interval. Check the existing job token if one was issued. A queued exact game can wait up to two minutes for an archive checkpoint. Request a smaller recent sample for coaching or use a completed PGN you have permission to share. |
| Import/analysis still in progress | Ask the assistant to check the same job and report measured coverage. Don't create overlapping imports or invent a completed result. |

A failed connection is not reason to buy a subscription or install a local
runtime on a phone. If the hosted route is unavailable, an eligible remote
assistant remains a possible option; the local route is for people choosing it.

**Privacy:** The hosted service receives only what its tools are given, including
positions, completed games or explicitly selected public handles. A requested
full-career archive is a bounded stored dataset with seven-day inactivity
expiry and a private continuation for deletion. Basic anonymous analysis saves
no player account; hosted private accounts are disabled. Your chat provider
also sees tool arguments and results. Ask before transmitting private PGNs.
See the [privacy policy](PRIVACY.md) for scope, retention and deletion.

## Install locally

For a local coding agent or self-hosted setup, use Git and Node.js
**22.16 or newer**, and install a trusted [Stockfish](https://stockfishchess.org/download/)
binary separately for engine analysis. If needed, set `OPENCHESS_STOCKFISH`
to its absolute path.

```sh
git clone https://github.com/omnmlr/open-chess.git
cd open-chess
npm ci --ignore-scripts
node bin/openchess.mjs doctor
```

Authorization to examine a specific repository or PGN does not give an
assistant permission to change global client settings. Show the target location,
keep unrelated entries, use the pinned lockfile, and obtain consent before
sending data outside the device. For private review, run these commands on
the computer holding the games. A remote sandbox has separate storage.

[Local and coding-agent configuration](docs/compatibility.md) ·
[Self-hosting](docs/consumer-chat.md#phase-1-run-privately) ·
[AI assistant guide](docs/assistant-guide.md)

Platform setup documentation checked 18 December 2026. These links are to the
providers' own instructions; client changes and account-dependent eligibility
still require checking the actual UI.
