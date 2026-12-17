# OpenChess in consumer chat: implementation and release gates

This is the shared, read-only preview. It runs the existing Stockfish
supervisor and chess replay, without mounting the local player database or
exposing play, saved history, or other local tools over HTTP. Desktop/CLI,
MCP stdio, and self-hosted local workflows remain available as before.

## What qualifies an integration

1. Discover and call the official Streamable HTTP endpoint in the named host.
2. Ask that host, in a real chat, to review a **synthetic completed game** or
   an offline FEN. Verify its actual tool call, a legal replay, the source
   Stockfish version, and mover-relative score. Refuse the same task as a live
   competitive game. A generic SDK probe, fixture provider, or a model's
   self-report does not qualify that host.
3. On phone builds where supported, verify the board opens inline, controls
   are usable without pinching or scrolling sideways, SAN and score align
   with the correct ply, and the plain-text fallback works. Record the app
   version, plan/region where relevant, and the exact assessed capabilities.
4. Only after those checks, prepare the required listing fields and reviewer
   receipts. Private tests do not authorize publication. Don't ask for a
   password, API key, consent-session token, or screenshots of credentials.

## Shared core, different distribution paths

| Surface | Official route | Gate / fallback |
| --- | --- | --- |
| ChatGPT consumer | [Remote MCP plugin](https://developers.openai.com/plugins/deploy/submission) with optional [MCP Apps UI](https://developers.openai.com/plugins/build/chatgpt-ui). After review, eligible users can install through the [Plugin Directory](https://help.openai.com/en/articles/20001256-plugins-in-chatgpt). | [Private custom connections](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) are documented for eligible Business/Enterprise/Edu on web, not on Android. A public listing and actual mobile UI qualification are separate. |
| Claude consumer | [Custom remote connector](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp) first, then [Connector Directory review](https://claude.com/docs/connectors/building/submission.md). | Directory docs support [inline interactive connectors on mobile](https://support.claude.com/en/articles/13454812-use-interactive-connectors-in-claude) but not desktop sidebar/pin on phones. Test after approved connection. |
| Gemini consumer | [Private custom apps](https://support.google.com/gemini/answer/17209137), then [Connected Apps Platform review](https://developers.google.com/connected-apps/gpc/perform-the-steps). | Documented personal custom-app access is U.S./English/18+ with activity enabled; web setup, then supported mobile use. [Transport](https://developers.google.com/connected-apps/mcp/server-optimization): version no newer than 2025-11-25, Streamable HTTP. Verify UI beta separately; text result is the fallback. |
| Grok consumer | [Custom connectors](https://docs.grok.com/grok/connectors) on Grok web with [publicly reachable MCP](https://docs.grok.com/grok/connectors/custom-mcp-tunneling). | No confirmed mobile custom-connector board in ordinary Grok and no documented public consumer catalog submission for this connector. [Grok Bot MCP UI](https://docs.grok.com/grok-bot/mcp) and Build Marketplace are separate surfaces. |
| Codex | [Direct MCP configuration](https://learn.chatgpt.com/docs/extend/mcp?surface=cli) for local stdio or remote HTTP. Public plugin listing is a separate route. | Do not conflate a Codex tool call with ChatGPT consumer Android. |
| Claude Code | [Local stdio or remote HTTP MCP](https://code.claude.com/docs/en/mcp.md). | Separate from Claude consumer directory, and its terminal needs no embedded board. |
| OpenCode | [Remote MCP](https://opencode.ai/docs/mcp-servers/) with conservative classic protocol negotiation, or existing local stdio. | [Desktop MCP Apps experimental feature](https://github.com/anomalyco/opencode/pull/68890); terminal gets text. Web/mobile rely on a running OpenCode engine; their board renderer is unqualified. |

## Phase 1: run privately

Install the pinned npm dependencies with `npm ci --ignore-scripts`. Run
`node bin/openchess-consumer.mjs` on a machine with native Stockfish. Set
`OPENCHESS_STOCKFISH` to the trusted absolute executable path if necessary.
Default server binds **only** `127.0.0.1:8787`; existing
`node bin/openchess.mjs mcp` continues to use stdio. The optional
`OPENCHESS_CONSUMER_ORIGIN` declares an operator-approved external HTTPS
origin behind a correctly configured reverse proxy; it does not open a
network interface or provision TLS by itself. No public endpoint is configured.

The service accepts a single bounded JSON request, no compressed request or
origin wildcards, does not trust caller forwarding headers, and limits total
requests and expensive reviews separately. Review only finished PGNs
included by explicit user choice, not live games. It makes no provider calls
and stores no games, but ChatGPT/Claude/Gemini/Grok may see submitted game data.
Disclose this before uploading any PGN. A direct local workflow can keep data
on-device. Proxies and host request logging must exclude payloads, cookies,
game texts, and tokens. Access and error logs are separate from data retention.

The service currently has single-process quotas. Public production also
requires edge request and CPU/concurrency budgets, no payload logging,
access controls for any future user-specific tool, an abuse contact and a
kill switch. Use a non-root, resource-limited, egress-restricted deployment
with read-only runtime files and a pinned separately supplied Stockfish.
Do not ship an unreviewed engine binary; review GPL distribution obligations
before bundling one. Maintain explicit upstream and operator references.

## Infrastructure decision gate

No paid hosting is authorized. Short-lived tunnels are test aids, not a
public submission endpoint. [Cloudflare Workers Free](https://developers.cloudflare.com/workers/platform/pricing/)
has real request/CPU caps but does not run a native Stockfish subprocess.
It is not a drop-in engine host. A WASM alternative needs a repeatable CPU,
memory, engine-accuracy and license check before claiming viability. A
user-supplied no-cost Linux host at a stable approved HTTPS hostname can run
the current server; check capacity, spend safeguards, support and DNS
ownership first. A process quota does not shield provider request charges or
solve cross-replica fairness. No service or domain has been purchased.

## Platform submission packet (no submission performed)

- ChatGPT: publisher verification, eligible global project and permissions,
  stable owned HTTPS MCP, proof-of-domain challenge, tool discovery/test
  outputs, privacy and support links, country selection, release notes, and
  a technical review recording. Public directory submission is not a
  launch video or approval to publish.
- Claude: prove the real custom connector, then eligible directory maintainer
  access with support/privacy links, app media, tool annotations, and replay
  steps. Authless bounded public tools differ from authenticated private history.
- Gemini: eligible developer/preview access, verified public HTTPS domain,
  icons and policies, scoped schemas, prompts, reviewer/tester account
  flow, review and separate release by product/region/language.
- Grok: qualify on the actual consumer custom connector. Keep marketplace
  publication claims scoped to what the relevant Grok product documents.

## Loopback release evidence

OpenCode **v2.5.1**, on Linux, connected to the exact remote HTTP interface
using `type:"remote"`, a loopback URL, `oauth:false`, `protocol:"legacy"`,
and its documented direct tool mode. A scripted loopback provider invoked
`analyze_offline_position` on
`7k/5K2/6Q1/8/8/8/8/8 w - - 0 1`; the actual remote server returned real
Stockfish output and a plain-text fallback `Mate +1 (white) · Qh5#`.
Independent legal replay confirmed that line. The endpoint's optional GET
returned 405 without breaking the client's POST discovery and call. No live
LLM inference, external network traffic, cloud login, or rendered UI was
involved in this particular check.

If an approved proxy needs an explicit non-browser client's Origin header,
configure a comma-separated allowlist of exact HTTPS origins with
`OPENCHESS_CONSUMER_ALLOWED_ORIGINS` alongside the public origin. This is
not a CORS-enabled public browser API. Absent Origin from provider servers
is allowed and is **not** authentication. The tool's `permitted:true` is
a caller assertion, not proof of game status or of how a standalone FEN
was obtained; the host must refuse declared outside assistance in live play.

`node scripts/prepare-consumer-plugin.mjs approved-config.json new-output-directory`
generates a portable plugin manifest, the remote endpoint definition,
the existing icon and **five positive / three negative** reviewer cases.
Supply the approved values for `endpoint`, `publisher`, `category`,
`websiteURL`, `supportURL`, `privacyPolicyURL`, `termsOfServiceURL`, and
`demoURL` (the review walkthrough). It makes no network calls, and cannot
verify the URLs, domain ownership, publisher eligibility, store approval,
or packaging by itself. ZIP the contents only when an owner-authorized
submission is ready. Never include local player files, credentials or a
secret. No public policy, terms, demo or publisher identity has been
invented for this preview.

### Browser layout evidence, not a consumer client test

Chrome for Testing 159.0.8154.107 displayed the real MCP resource inside an
opaque-origin sandboxed iframe. A local host shim sent the actual Stockfish
review through the MCP Apps message flow. The board had 64 squares, replay
reached `2… Qh4#`, and flipping worked at 320, 390, and 800 CSS px in light
and dark without horizontal overflow. This does not test the actual app's
renderer, install flow, conversation tool selection, or physical Android.

Run `node scripts/check-consumer-browser.mjs` with
`OPENCHESS_TEST_CHROME` set to a trusted Chrome Headless Shell path and
`OPENCHESS_TEST_STOCKFISH` to a trusted Stockfish binary. It uses synthetic
data and loopback MCP. Keep Chrome's sandbox enabled by default. Only the
isolated fixture container may explicitly opt out with
`OPENCHESS_TEST_TRUST_SANDBOX=containerized-fixture-only`.
