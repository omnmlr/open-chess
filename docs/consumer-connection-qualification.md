# Consumer connection qualification — 18 December 2026

> This record predates the domain cutover. See the [external hostname checks](hostname-migration.md) and [current setup guide](../INSTALL.md).

This is an engineering diagnosis with separate owner-reported named consumer
observations. On December 18 at 10:59 WAT, the owner confirmed a successful
ChatGPT Free connection, superseding the earlier Free web reachability error.
OpenChess also worked on their main ChatGPT account. Claude Free connected
to the earlier pilot and displayed real analytical UI; the Gemini custom
connector interface was reached through a VPN connected to the United States.
No actual Gemini or Grok tool invocation has been reported. No third-party
account was logged in or altered for this independent assessment.

The product's current public distribution gate has two distinct dimensions:
**the server transport** and **eligibility/rendering in the host**. Improving
one does not automatically qualify the other.

## 1. What current official sources establish

| Consumer assistant | Documented route and eligibility | OpenChess evidence / qualification gap |
| --- | --- | --- |
| ChatGPT | [Custom MCP connections](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) officially support Business and Enterprise/Edu workspaces on web, subject to their permissions. [Troubleshooting](https://help.openai.com/en/articles/20001497-troubleshooting-plugins-and-apps-in-chatgpt) says Free/Go can discover directory listings but not use plugin extensions; directory discovery does not establish connector capability. [Private testing](https://developers.openai.com/plugins/deploy/connect-chatgpt) uses the exact public `/mcp` endpoint with the operator's authentication mode. | Owner explicitly confirmed successful ChatGPT Free connection after earlier Free reachability error, as well as main-account success. Treat the owner-tested connection as actual evidence, not universal Free/Go entitlement; our independent test does not involve a named consumer account. If unavailable, use actual account settings and visible error rather than assuming an upgrade. |
| Claude | [Custom remote connectors](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp) are available on Free (one custom), Pro, Max, Ultra, Team and Enterprise. [Connector instructions](https://support.claude.com/en/articles/11176164-use-connectors-to-extend-claude-s-capabilities) describe Customize → Connectors → Add → Custom → Web, exact URL, No sign in for the anonymous preview. Requests originate from Anthropic's infrastructure, not the phone. | Owner-reported Claude Free connection and analytical UI on prior pilot; not a newly tested final candidate, region guarantee, or all-mobile renderer proof. |
| Gemini | [Custom apps](https://support.google.com/gemini/answer/17209137) require an eligible personal Google account, US location, age 18+, English and History on. Setup in Gemini web settings under Connected Apps (or Personal Intelligence → Connected Apps), then supported mobile or web use. [Connected Apps Platform](https://developers.google.com/connected-apps/gpc/perform-the-steps) documents selecting no auth for a public server. Private custom connection and public submission are separate. | Owner reached the custom settings while connected to a US VPN; actual tool calls and rendering remain unverified. This observation does not establish account/region eligibility, public access or successful OpenChess connection. [Published developer standards](https://developers.google.com/connected-apps/mcp/server-optimization) describe Streamable HTTP and protocol through 2025-11-25. |
| Grok | [Connector documentation](https://docs.grok.com/grok/connectors) is an investigation lead, not an established OpenChess setup route. | No consumer OpenChess connection confirmed. The relevant interface is unavailable on the user’s observed setup; do not infer universal availability from product documentation or advertise a Connect button. Grok Bot/Build MCP and API specs are separate. |

MCP specifications and published consumers' documentation do not establish
that a particular personal account or model is eligible today. Recheck a
missing or restricted feature against that account's actual settings, region,
workspace and supported surface. A mobile browser's private/Incognito tab can
help avoid automatic app redirection; it does not grant otherwise unavailable
connector permissions. No login or identity information is required by the
anonymous OpenChess preview, which does not host private player accounts.

## 2. Exact candidate transport evidence

The diagnostic [script](../scripts/probe-consumer-connection.mjs) ran 18 real
loopback HTTP requests on an isolated Git archive of candidate
`7aa6d4afb274c75588eb0920cd5876ab6b047cb3`. Pinned MCP SDK 1.32.2, Node
24.24.0, actual Stockfish 19. Full consumer extensions were enabled for
registration; a nonexistent socket **only** enabled the provider-tool
registration paths. No history/provider operation was invoked in this test.
The native Stockfish call and legal board replay used the actual server, not a
fixture server. No authorization header, API key, personal games or accounts
were involved.

| Check | Observed outcome |
| --- | --- |
| `GET /mcp`, Accept event stream | 405; `Allow: POST` |
| Anonymous protected-resource paths (root and MCP-specific) | Both returned 404, no authentication challenge |
| `initialize` protocols 2025-11-25 and 2025-03-26 | Both returned the offered supported version; no session ID |
| Initialization notifications with negotiated header | 202 and empty body |
| `tools/list` after initialization | 60 tools, identical descriptor SHA-256 across both versions; serialized listing 74,651 bytes |
| POST without protocol header | 200 compatibility fallback |
| POST with deliberately unsupported protocol header | 400 |
| POST with JSON-only Accept rather than both types | 406 |
| POST with disallowed synthetic Origin | 403 |
| Offline mate, `analyze_offline_position` | Stockfish 19, legally checked mate in one, text fallback; no UI template in tool metadata or result |
| Same task declaring no permission | Refused; no structured analysis |
| Explicit `show_chess_replay` | Reconstructed legal four-ply completed game; zero engine searches; text fallback |
| `resources/list` and `resources/read` | Board URI and MCP Apps MIME discovered; resource contains app bridge and explicit CSP metadata |
| All 60 descriptors | Explicit safety annotations, object input schemas, 16 purpose-specific visual/interactive associations and 44 without custom UI. Every visual has matching portable and compatibility UI resource links. |

[Machine receipt](../research/consumer-compatibility/connection-local-receipt.json).
No observed failure in this transport or data-first/UI separation. It does not
prove the host AI selects the right tool on a natural-language request, or that
an actual app renders the board. Use the independent visual acceptance for
layout and interaction, and each named consumer's real chat to qualify the host.

### Relevant protocol interpretation and submission risks

- [MCP Streamable HTTP specification](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports):
  the client POSTs a single JSON-RPC request with both JSON and event-stream
  acceptable; the server may use JSON responses. An optional GET may yield
  405 for a stateless server. The current implementation is valid; adding a
  legacy SSE transport is not indicated by the observed failure. Google
  explicitly accepts this 405 behavior and stateless POST JSON transport.
- [MCP authorization](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization)
  is optional for anonymous capabilities. The preview deliberately does not
  advertise protected resources or implement hosted-account auth. Select no
  authentication/no sign in in the connector. If the exact `initialize` or
  `tools/list` returns 404/500, [Google troubleshooting](https://developers.google.com/connected-apps/gpc/troubleshooting)
  says that can trigger unsuccessful OAuth discovery even for an anonymous
  server. Fix the exact path and transport first, not fake OAuth metadata.
- [OpenAI authentication documentation](https://developers.openai.com/plugins/build/auth)
  recommends per-tool `securitySchemes` for accurate future mixed-auth policy.
  This candidate's anonymous descriptors omit them (inheriting the server's
  configured auth); the docs allow this. There is no evidence that omission
  caused the earlier Free connection failure. Optional per-tool `{type:"noauth"}`
  metadata should reflect actual authorization, never expose private accounts
  on this anonymous endpoint. The candidate also does not declare output
  schemas; these are separate optional contract improvements, not verified
  connection blockers.
- [OpenAI MCP Apps guidance](https://developers.openai.com/plugins/build/chatgpt-ui)
  recommends data tools without UI and separate presentational tools. The
  observed 16 interactive/display associations are deliberate. Board resource
  `ui://openchess/game-review-v1.html` uses the standard `_meta.ui.resourceUri`
  and `openai/outputTemplate` compatibility alias; hosts without custom UI
  still receive natural-language text and structured evidence.
- [Google developer standards](https://developers.google.com/connected-apps/mcp/server-optimization)
  flag dozens of exposed tools and deeply nested schemas for review and take a
  snapshot of schemas/instructions during registration. The 60-tool inventory
  is a **potential public-review and model-routing concern**, not an observed
  private transport failure. Before a public submission, independently test
  model-facing tool selection; maintain stable registered schemas, a versioned
  endpoint if necessary, and consider a focused provider-specific vocabulary
  if real review or routing evidence warrants it. Preserve the existing
  toolkit functionality; don't delete useful tools merely to meet a guessed
  threshold. Google also documents specialized error/annotation conventions;
  review those explicitly for directory publication.
- One real metadata mismatch was found by comparing the candidate's dynamic
  `tools/list` with its implementation: when durable archive sampling is
  configured, `analyze_full_history_positions` advances persistent engine
  evidence/cursor, but candidate 7aa6d4a advertised it read-only/idempotent.
  [OpenAI review rules](https://developers.openai.com/plugins/deploy/app-review)
  require descriptors to reflect state changes. The integration owner corrected
  those annotations in `8e53cfe` and reported six focused tests passed. This
  transport receipt predates that fix; do not treat its old descriptor digest
  as the final candidate. This was a real metadata issue, not the TLS error.

## 3. Public IP, TLS and the earlier ChatGPT Free error

The existing [pilot handoff](final-refinement-handoff.md#native-hosted-pilot-qualification-18-december-2026)
reports normal certificate verification from the actual AWS instance against
its raw public IP endpoint `https://16.170.51.127/mcp`, followed by real HTTP
and engine acceptance. This verifies that AWS-host network path, not the path
from a named consumer provider.

On 18 December, an independent worker's default managed network failed **before
an HTTP response** via two ordinary verifiers:

- curl 8.14.1, seven-second connection budget, no TLS override: timeout at
  7.003 s, HTTP and CONNECT status 000, no peer recorded. This is not a
  successful TLS handshake (a zero verification-result field without a peer
  has no meaning).
- Node 24.24.0 default verified HTTPS: `ERR_TLS_CERT_ALTNAME_INVALID` in 3.117 s
  during the first GET. [Receipt](../research/consumer-compatibility/connection-public-receipt.json).
  A separate normal verified diagnostic reported the rejected peer certificate
  was issued by the managed egress proxy's certificate authority and contained
  DNS SANs but **not the pilot IP address**. That certificate is not the
  origin's AWS certificate. No `-k`, CA override, direct network bypass or
  unauthorized proxy change was used. The worker did not obtain a DNS answer
  via its local resolver for the proposed OpenChess hostname; no inference
  about global DNS availability follows.

An IP-address URL is not inherently invalid TLS. [Let's Encrypt's IP
certificate availability](https://letsencrypt.org/2026/01/15/6day-and-ip-general-availability)
confirms short-lived IP certificates are supported. However, different
clients/proxies can have IP/origin handling or certificate validation
constraints; a raw IP also creates renewal and public directory domain
verification complications. No official OpenAI source found here states
that an IP-literal URL *alone* explains the Free form's error. There is no
consumer relay trace for that attempt, so the exact cause remains unknown.

Separate explanations to test, not conclusions: unavailable account/plan
or workspace; exact endpoint path/anonymous authentication selection;
network reachability; IP-literal handling or TLS identity at a relay; edge
proxy method/host/origin validation; initialization/content negotiation;
tool schema scan. The candidate's local protocol receipt narrows the latter
but does not prove the running public instance has the same candidate or
settings. The owner has since reported successful Free connection, not from these loopback tests; the precise cause of the earlier error remains unknown.

## 4. Operator's read-only diagnosis and domain gate

Use only the specifically authorized isolated OpenChess pilot. Do not change
unrelated SpiderzAI services or pay for infrastructure. These checks are
proposals for the authorized infrastructure operator, not AWS or DNS changes
performed by this research worker.

1. Confirm the existing instance, currently running immutable candidate, and
   whether its existing public address is stable across the authorized budget
   stop/rollback path. [AWS Elastic IP documentation](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/elastic-ip-addresses-eip.html)
   notes the address itself can be a charged resource. Do not allocate a new
   address unless explicitly covered by existing authorization and budget.
2. Confirm ownership, DNS control, current A/AAAA/CNAME records, existing
   parent-domain cookie isolation and unused label under the owner's separate
   developer domain, only after ownership is confirmed. **Do not configure
   SpiderzAI DNS.** The preferred future hostname is
   `openchess.omnmlr.me` if secured; it is not currently an available endpoint.
   Follow the [hostname migration plan](hostname-migration.md);
   no public resolver result alone establishes that a label is safe to edit.
   Only after authorization compare the DNS record with the actual pilot
   public address. Keep the old approved IP route during transition if safe
   (`OPENCHESS_CONSUMER_ALTERNATE_ORIGINS` admits only approved origins).
3. On the existing AWS host, verify the Caddy certificate and renewal timer,
   certificate expiration, listener and route with normal certificate checking
   and the production host/SNI. For a domain, use:

   ```sh
   openssl s_client -connect YOUR_APPROVED_HOST:443 \
     -servername YOUR_APPROVED_HOST -verify_hostname YOUR_APPROVED_HOST \
     -verify_return_error </dev/null
   curl --silent --show-error --max-time 10 --output /dev/null \
     --write-out 'http=%{http_code} verify=%{ssl_verify_result}\n' \
     -H 'Accept: text/event-stream' https://YOUR_APPROVED_HOST/mcp
   ```

   Expect a verified TLS chain and GET 405. For the raw IP use the equivalent
   `openssl ... -verify_ip APPROVED_IP -verify_return_error`, not hostname
   verification against an unrelated DNS name. For either, absence of an HTTP
   response is inconclusive about the application. Do not follow redirects,
   disable verification or bypass the managed network. Check DNS/AAAA/SNI
   and cert renewal separately; do not point the hostname at another service.
4. Run the actual public-surface diagnostic from the authorized AWS host, then
   a separately approved normal external network. Both must use the exact URL
   a consumer connects to. Generic probe success is not provider-specific
   reachability. See command below. Preserve only sanitized status codes,
   tool counts/hashes and timings. If an eligible account's connection still
   fails, retry once after confirming endpoint/config, and correlate the UTC
   time and HTTP operation/status via available scoped health telemetry. Existing preview intentionally has no
   access logs; do not enable new logs silently. Do not log payloads, bearer tokens,
   private player identifiers, IPs or other request metadata that is not
   necessary; do not use raw full-log export. If the relay never reaches the
   edge, diagnose provider access/network with support rather than guessing
   an OAuth bug or weakening Origin/security policy. If POST gets 403,
   investigate the observed exact Host/Origin and permit only explicitly
   approved origins; never wildcard validation. If 404/405 on POST, check the
   path and Caddy route. If 406/400, confirm accepted media types or negotiated
   protocol. A 401 indicates an unexpected auth challenge on this preview.
5. Once a stable owned domain with trusted TLS passes, keep the directory
   preparation separate: [OpenAI challenge](https://developers.openai.com/plugins/deploy/submission)
   at `/.well-known/openai-apps-challenge` uses the exact plain-text portal
   token; [Google domain challenge](https://developers.google.com/connected-apps/gpc/prerequisites)
   requires direct HTTPS 200 JSON at `/.well-known/google-connected-apps`.
   Only expose these when the authorized operator has actual issued challenge
   values. [OpenAI review rules](https://developers.openai.com/plugins/deploy/app-review)
   require a new review/submission for a change of published server origin,
   so stabilize the hostname before publication. Do not invent tokens, publish
   an app or expand account access before approval.

### Reproduce the protocol diagnostic

From a checkout of the intended candidate with pinned dependencies, run
against an **authorized** operator-controlled preview:

```sh
node scripts/probe-consumer-connection.mjs --authorized-test https://YOUR_APPROVED_HOST/mcp
```

The script stops on 429 rather than retrying, uses verified TLS and no auth,
checks status/metadata, performs one synthetic offline mate and one legal
replay, and emits only bounded diagnostic JSON. It does not upload personal
PGNs, call a public-history tool, start background jobs, invoke a consumer AI,
render a board, change DNS, or qualify uptime. A failure before HTTP produces
an explicit transport-stage result. The candidate snapshot can also be tested
locally with a process bound to `127.0.0.1` and `--local-test
http://127.0.0.1:PORT/mcp`. The existing
[`check-consumer-https.mjs`](../scripts/check-consumer-https.mjs) remains the
fuller hosted engine/concurrency/reconnect acceptance test, not redundant.

### Named host acceptance after successful connection

Using actual permitted accounts and supported surfaces, record only plan,
region eligibility, platform version where available, date, the exact tool
names invoked and pass/fail (no private conversations or credentials). Test
these ordinary prompts in a fresh chat:

- "Analyze this offline position: 7k/5K2/6Q1/8/8/8/8/8 w - - 0 1. This is a
  standalone practice position. Please explain in text." Expect actual
  `analyze_offline_position` output, legal mate, no custom board loaded.
- "Review this completed game: 1. f3 e5 2. g4 Qh4# 0-1. Tell me what went
  wrong without a dashboard." Expect actual review/engine evidence, legal
  lines, scope/coverage; no automatic custom UI. A full-game review job may
  take more than one request; do not infer completion from start alone.
- "Now show an interactive replay of that completed game." Expect the explicit
  replay/presentation tool and board, if the host supports MCP Apps. Move
  navigation and flip controls must work at the actual viewport, with useful
  text fallback otherwise. Metadata and sandbox harness checks alone are
  not proof of a host rendering.
- "Make me a learning visual from this review" if supported. Expect a
  dedicated optional visual from evidence, not a large unsolicited dashboard.
- For a declared ongoing competitive match, verify refusal rather than
  asking this service to execute an engine analysis on that game.

A success on one account neither establishes other plan/region availability
nor authorizes public launch. The release record should distinguish **officially
supported route**, **owner observation on prior pilot**, **generic transport
verified**, and **live named final-candidate host qualified**.
