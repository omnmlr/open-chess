# Work on the OpenChess repository

OpenChess provides verified chess evidence, local and remote tool operations,
optional visuals, and interactive training to an existing AI assistant.
It is not a standalone chatbot.

## Consumer assistance

When a person asks to connect or use OpenChess, read
[the dedicated assistant guide](docs/assistant-guide.md) and
[INSTALL.md](INSTALL.md) first. The hosted route is the default for ordinary
chat when genuinely available; local installation is a separate path for
local coding agents or self-hosting. A repository link or installable skill
does not by itself configure or verify an MCP connection.

## Engineering

Use the same core rules and services for CLI and MCP. Keep stdout clean in MCP
mode. Use bounded inputs, time budgets and locally stored data. Exercise the
integrated workflow with meaningful chess fixtures and the real engine where
appropriate; report client and provider qualifications separately. Respect
platform fair-play policies and preserve the isolation of unassisted benchmarks.

Keep documentation and the live tool contract consistent. Never advertise
a staged capability or fixture as an established public integration. Use the
actual discovered schemas when checking the guide. Record data provenance
and uncertainty; preserve private user data and never commit credentials.

## Consumer design

Before changing consumer-facing UI, read [the OpenChess design skill](design/SKILL.md).
Conversation first, graphics on demand, interactive interfaces when needed.
Evidence tools should not force a dashboard. Keep a concise text fallback,
proper tool annotations, host contracts and verified chess behavior.
Use dedicated presentation operations for requested graphics where possible.
Review actual rendered output in both themes and on narrow screens.
The [offline review preview](design/preview.html) uses fictional fixtures and
is not a consumer deployment; download and open locally.
