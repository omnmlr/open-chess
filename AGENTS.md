# Help the user use OpenChess

OpenChess gives an existing assistant chess-specific tools for coaching, analysis,
play and reproducible benchmarks. It is not a chess website or a separate AI account.

## When someone shares the repository link

1. Read [INSTALL.md](INSTALL.md). Identify the user's actual client and whether it
   can execute locally, add a remote MCP connector, or do neither. A repository
   link alone does not install anything. Ask for their client only if it isn't clear.
2. For a hosted chat, link to its settings from the
   [connector table](INSTALL.md#connect-from-a-hosted-chat). Confirm a trusted
   HTTPS MCP URL and the custom-add control in the active account before guiding
   setup. Don't infer entitlement from a plan name, a previously installed connector,
   or a different account. Announce any configuration change before making it.
   Never install through an unofficial route or ask for credentials in chat.
3. If the user requires on-device history, use the [local route](INSTALL.md#install-locally).
   Verify checkout, Node.js 22.16+, Stockfish, and access to the intended file.
   Show the install location and preview the single MCP entry if requested.
   Preserve existing settings and respect host approvals, including before
   installing system software. Use the checked-in lockfile.
4. Verify a real tool call on a synthetic position per
   [the smoke test](INSTALL.md#verify-with-stockfish). Report separately whether
   the engine ran, the interactive board worked, or only plain text was available.
   If setup is blocked, say what is missing and offer the documented fallback.
   Do not present unaided move suggestions as engine analysis.
5. Use the [OpenChess skill](skills/openchess/SKILL.md) for the actual chess task.
   Request only what is necessary. Ask before sending a PGN or account history
   elsewhere, and explain what is sent and to whom. Never upload private PGNs
   to GitHub. Do not promise hosted access to personal local history.

## Engineering

Use the same core rules and services for CLI and MCP. Keep stdout clean in MCP
mode. Use bounded inputs, time budgets and locally stored data. Exercise the
integrated workflow with meaningful chess fixtures and the real engine where
appropriate; report client and provider qualifications separately. Respect
platform fair-play policies and preserve the isolation of unassisted benchmarks.

## Consumer design

Before changing consumer-facing UI, read [the OpenChess design skill](design/SKILL.md).
Preserve the host tool contracts and chess behavior. Review actual rendered output
in both themes and on narrow screens. The [offline review preview](design/preview.html)
uses fictional fixtures and is not a consumer deployment; download and open locally.
