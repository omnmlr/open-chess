# OpenChess in consumer chat: implementation and release gates

The limited anonymous preview runs the final candidate, with Stockfish, chess
replay, opt-in guided learning, resumable public career synchronization and
progressive measured analysis through an isolated helper. It does not mount
a private account database. A separately protected account service is not
hosted yet. Desktop/CLI,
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
| ChatGPT consumer | [Remote MCP plugin](https://developers.openai.com/plugins/deploy/submission) with optional [MCP Apps UI](https://developers.openai.com/plugins/build/chatgpt-ui). After review, eligible users can install through the [Plugin Directory](https://help.openai.com/en/articles/20001256-plugins-in-chatgpt). | [Private custom connections](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) are documented for eligible Business/Enterprise/Edu on web, not on Android. Free/Go users can discover directory listings, but [official guidance](https://help.openai.com/en/articles/20001497-troubleshooting-plugins-and-apps-in-chatgpt) excludes plugin extensions on these plans. A visible custom-connection form or directory listing does not establish tool access. Test an eligible named account and supported surface; do not promise Free direct connections. |
| Claude consumer | [Custom remote connector](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp) first, then [Connector Directory review](https://claude.com/docs/connectors/building/submission.md). | The current custom connector help supports Free with one custom connector; for the anonymous preview choose **No sign in**. Directory docs support [inline interactive connectors on mobile](https://support.claude.com/en/articles/13454812-use-interactive-connectors-in-claude) but not desktop sidebar/pin on phones. Test after approved connection. |
| Gemini consumer | [Private custom apps](https://support.google.com/gemini/answer/17209137), then [Connected Apps Platform review](https://developers.google.com/connected-apps/gpc/perform-the-steps). | Documented custom-app access requires a personal Google account in the U.S., age 18+, English and History on; setup on web, then supported mobile use. Account/region eligibility is separate from transport. [Transport](https://developers.google.com/connected-apps/mcp/server-optimization): version no newer than 2025-11-25, Streamable HTTP. Verify UI beta separately; text result is the fallback. |
| Grok consumer | [Custom connectors](https://docs.grok.com/grok/connectors) on Grok web with [publicly reachable MCP](https://docs.grok.com/grok/connectors/custom-mcp-tunneling). | The consumer connector docs say connectors are available to all users, with admin provisioning for managed workspaces. Actual OpenChess sign-in and tool invocation are unverified; no confirmed mobile custom-connector board or public consumer catalog submission for this connector. [Grok Bot MCP UI](https://docs.grok.com/grok-bot/mcp) and Build Marketplace are separate surfaces. |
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
network interface or provision TLS by itself. The existing transport pilot runs the final candidate; it remains limited
to pre-launch testing and is not an official release.

The service accepts a single bounded JSON request, no compressed request or
origin wildcards, does not trust caller forwarding headers, and limits total
requests and expensive reviews separately. Review only finished PGNs
included by explicit user choice, not live games. The basic position/review path makes no provider calls and stores no games.
Explicit public career synchronization uses a separate provider helper and
bounded archive. ChatGPT/Claude/Gemini/Grok may see submitted game data.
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

The final candidate was privately staged and promoted on the existing isolated
AWS HTTPS transport pilot with budget and resource limits verified. A public
launch remains separate and requires authorization. See [the live pilot qualification](final-refinement-handoff.md#native-hosted-pilot-qualification-18-december-2026). See the
[isolated AWS pilot template and cost estimate](../examples/consumer-hosting/aws/README.md),
[Stockfish capacity runbook](consumer-capacity.md), and
[existing-domain and Gemini verification guide](../examples/consumer-hosting/gemini-domain-verification.md).
Use a permanent owned HTTPS hostname before wider distribution or submitting the connector. See [the protocol probe, current plan limits and isolated TLS diagnosis](consumer-connection-qualification.md). OpenAI's
[review rules](https://developers.openai.com/plugins/deploy/app-review#other-changes)
require a new plugin and review if the published MCP origin changes. Short-lived
tunnels are test aids, not publication endpoints. The template and docs make no
live AWS calls.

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

For the actual ChatGPT pilot, use an eligible existing workspace on web.
Then check the separately authorized consumer path on an Android Free account:
verify directory discovery/install and a real tool invocation; open a fresh
training board, tap a legal move and verify the Stockfish reply; replay a
finished game, compare one move, check a practice answer, inspect an opening
and confirm the refusal for live-game advice. Record app build, plan/region,
which bridge rendered, engine/version, and text fallback. Do not install unofficial
software or buy a subscription merely to run the test.

Run `node scripts/check-consumer-browser.mjs` with
`OPENCHESS_TEST_CHROME` set to a trusted Chrome Headless Shell path and
`OPENCHESS_TEST_STOCKFISH` to a trusted Stockfish binary. It uses synthetic
data and loopback MCP. Keep Chrome's sandbox enabled by default. Only the
isolated fixture container may explicitly opt out with
`OPENCHESS_TEST_TRUST_SANDBOX=containerized-fixture-only`.

## Practice and training play

- `start_practice` supplies one verified catalog exercise, its goal and a public
  item ID. No answer key, hints or engine lines enter the tool output or board.
  `check_practice_move` checks only the legal move the user actually named.
  It accepts all proven alternatives and saves no progress. This public
  practice catalog is not an unseen evaluation dataset.
- `open_training_board` starts a game without making an imaginary first move.
  `play_training_turn` lets a user play White against Stockfish. Each call
  replays the explicit UCI history and returns one verified Black reply.
  The board supports tap and keyboard input on hosts exposing widget tool
  calls; text-only hosts can pass moves through conversation. Moves made
  directly in the board stay in that widget's live state; don't assume every
  host syncs them back to the conversation.
  No user account, server-side game, scored match or competitive assistance
  is involved. Histories are replaceable variations. The 120-ply limit is
  an unfinished result, not a draw. A failed engine call saves nothing and
  returns no partial turn.
- `explore_chess_opening` replays a named legal reference line, with attribution
  to the packaged Lichess dataset. Its suggested continuations are names from
  the dataset, not frequencies, evaluations or up-to-date recommendations.
- `compare_offline_move` gives bounded, same-side scores for an actual move
  and the Stockfish alternative from the identical offline root. When reviewing
  a completed game, supply the starting FEN and chronological UCI moves before
  the candidate; the engine and replay preserve the supplied history. Without
  moves, earlier repetition history is unknown. The board evidence replays
  the alternative, rule-based endings are distinct from engine estimates, and
  the supplied history length is reported. It does not infer thoughts or
  classify every move in a game. In-chat coaching
  can use the current game and the player's stated goals; persistent adaptive
  profiles are still limited to the local toolkit.
- Engine-backed review and training share the same global concurrency and
  request budget. Practice does not spawn Stockfish. Read-only PGN/FEN tools,
  practice and training do not auto-import external data or contact a platform.

Authenticated cross-user games, durable player history, in-chat benchmark
grading with separate operator-only keys, public infrastructure, and actual
consumer install/Android qualification remain release gates for their
respective features. The existing local toolkit still supports those local
workflows independently of this preview.

## Public diagnostic

`make_chess_diagnostic` prepares reproducible answer-free prompts for a
**separate assistant session**. `score_chess_diagnostic` reconstructs the
exact public packet from its fixed fields and digest, then grades the
original attempt. It reports illegal moves, timeouts, and missing answers
as such. Unassisted packets do not include the legal-move list. This is
the public smoke suite, not the local sealed benchmark or a claim about a
model's rating or isolation. The server does not run competing models,
spend inference credits, or expose sealed evaluation keys.

## Operator-only pilot runbook

1. Keep the service on loopback, as a dedicated non-root user. Install
   pinned Node dependencies without lifecycle scripts and use a trusted
   native Stockfish build. Expose only `/mcp` (and a private health check)
   through an approved TLS reverse proxy. Restrict public routes, header and
   body sizes, request duration, IP/connection budgets and p95/rate alerts
   before opening access. Preserve the exact public Host expected by the app,
   never trust a client-supplied forwarded IP as an authentication claim, and
   do not log request or response payloads. There is no public state or
   cross-user privilege in this preview.
2. Apply OS memory, CPU, process-count and disk caps; disable outbound Internet
   access for the worker. Verify service shutdown, resource use with a
   full-size game and concurrent calls, short retention of any aggregate logs,
   engine-binary provenance, and quota exhaustion. A kill switch should close
   the proxy route without touching the on-device product. A request cap in
   the app is not a spending cap at the host.
3. Use known synthetic positions and an eligible test account. Prefer a
   properly authorized named-client pilot over publishing a public listing as
   a test. The managed environment discovered our endpoint through Codex
   App Server v0.172.0-alpha.2 over loopback HTTP, including tool and UI
   metadata. Direct tool invocation remained blocked by the managed app-server
   sandbox socket before it could start an ephemeral thread; this was not a
   token failure and is not a Codex live-call qualification.
4. Review expected peak usage and documented bill ceilings, obtain owner
   approval for a real public host and domain, then collect a real Android
   session with a completed game, drill, and training move before submission.
   Keep the preview in source; publish only after review and approval.

Three independently checked synthetic training turns on loopback took
**354–471 ms** wall time on the development machine. This is a small,
single-machine result, not public availability, a cloud cost projection,
nor a service guarantee.

### Operator files

The [hosting examples](../examples/consumer-hosting/) provide a loopback-only
Node service, a Caddy reverse proxy and explicit process budgets. Replace
the example domain and paths on an approved machine. The Caddy example
exposes only POST `/mcp`; no client authorization is expected for this
non-account preview. Do not reuse its authorization-header stripping for
future private/OAuth tools. Don't enable verbose request logging. Node's
`/healthz` only checks the process is listening, not that Stockfish is installed
or that any client integration works. Do a synthetic review to test readiness.
The files do not manage the operating system, TLS certificates or DNS, and
nothing in this repository starts the service automatically.

[Cloudflare Containers](https://developers.cloudflare.com/containers/platform/pricing/)
require a paid Workers plan and are not a zero-cost native-engine route.
[OCI Always Free instances](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm)
can run native Linux workloads in an eligible home region but have allocation
limits and can be reclaimed; actual availability and hard cost controls
are unverified. The [Google Cloud Compute Free Tier](https://docs.cloud.google.com/free/docs/free-cloud-features)
covers specific VM, disk and transfer quotas, not an unconditional cap on
associated services. No accounts or services were created. Prefer an
existing approved machine and domain over assuming free-tier eligibility
or open-ended operating costs.

The Caddy example passed configuration validation with the official Caddy
2.11.9 release (archive SHA-512 checked). An isolated derivative bound Caddy
and OpenChess to loopback only and used a disposable CA and localhost TLS
certificate. A normal verified HTTPS MCP client saw all seven tools and
received Stockfish 19's `Mate +1 · Qh5#`; hidden health, unsupported methods
and oversized bodies returned 404, 405 and 413. An untrusted TLS client was
rejected and fixture payloads were absent from both service logs. A separate
independent Node TLS proxy rehearsal also rejected wrong hostname, Host and
Origin and reviewed a finished game through mate. Temporary certificates and
servers were removed; neither probe was public.


## Overnight candidate (not activated on the stable endpoint)

The development candidate adds guided beginner lessons, diagnostic and
adaptive practice, one- and seven-day plans, evidence-based career insights
and Chess Wrapped, full paginated review, MultiPV and custom-position
training. See [operator qualification](overnight-candidate.md),
[career evidence](career-analytics.md), [learning](consumer-learning.md) and
[separate staged accounts](account-staging.md). Hosted account activation,
the final candidate's public HTTPS promotion and the actual named consumer
client experiences are separate gates. The prior stable anonymous pilot
remains accessible, but does not yet advertise the new tools.

For personal testing after the owner authorizes and enables the candidate:
choose a permitted completed-game or offline training scenario, provide a
public Chess.com/Lichess handle only if explicitly desired, and ask the
assistant to discover the listed tools before claiming a result. On hosts
that support custom remote MCP, enter the operator-provided HTTPS /mcp
endpoint; do not enter an API key or share a chess-account password. A
text-only client can use the structured result as an ordinary conversational
answer; a host that exposes MCP Apps may also render the supplied board.
The locally qualified MCP Apps bridge is not proof that any consumer chat
client supports a particular interaction.

The owner has confirmed Gemini's custom connector setup screen is
reachable on his account (More → Customize → Connectors → + → Connect to an
MCP server); successful real OpenChess connection still has to be witnessed.
The previously submitted Google Connected Apps developer preview waitlist
is independent of this direct setup route. Do not claim approval or imply
that region/account restrictions can be circumvented.
