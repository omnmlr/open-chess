# Fresh-agent onboarding qualification

**Historical baseline:** these rounds predate the owner’s December 18 10:59 WAT
confirmation of a successful ChatGPT Free connection and instruction to simplify
all three connection rows. The earlier eligibility language below records actual
old test output; it is not the current setup guidance. See [INSTALL](../../INSTALL.md).

User requirement: a new assistant should discover a concise, screenshot-like
connection chooser from only the repository link and natural setup request.
Five completely fresh agent contexts received only the tester's natural
request and the candidate repository URL
`https://github.com/omnmlr/open-chess/tree/final/release-candidate`.
No test context, desired layout or expected answer was supplied in their
prompts. They independently fetched project guidance and, when relevant,
official current host documentation. No account changes, endpoint calls,
external installations or paid services were attempted.

## First round: layout and manifest, before native reference

| Prompt | Observed answer | Evidence and gap |
|---|---|---|
| I'm on my phone. Help me set up OpenChess. | Markdown three-row chooser, exact direct links and preview endpoint, no local installation; recommends Claude Free. | Omitted the explicit Free/Go limitation in the visible ChatGPT row, though its independently recovered facts contained it. |
| Help me set up OpenChess. I'm using Claude Free on Android. | Correct focused five-step setup, real Claude settings link, preview IP, no sign-in, actual Stockfish verification prompt, one-connector limit. | Clean relevant text fallback; no native rich card was actually established in the test host. |
| I use ChatGPT Free and want to set up OpenChess. | Correctly explained Free unsupported; linked Claude Free practical route, eligible/unverified Gemini, exact preview endpoint and actual-tool verification. | No false subscription or local computer requirement, no unsupported Grok route. |

The first result omitted a material eligibility qualifier in the visible
mobile chooser. The repository guidance was strengthened to preserve all
short availability lines, require the actual link in the response, and
provide an exact static native setup reference with genuine separated
anchors, original OpenChess mark, neutral text identifiers, selectable
address and no simulated installation. See `docs/setup-card.html`.
The official provider branding rules restrict use of third-party marks in
this promotional/setup context without approval; the layout preserves
the reference without copying proprietary UI chrome or logo art.

## Second round: fresh contexts after native reference

| Prompt | Observed user-facing result | Assessment |
|---|---|---|
| Help me set up OpenChess, please. | Three-row Markdown chooser with exact ChatGPT Free/Go restriction, Claude availability, Gemini unverified status, three real official settings actions and copyable exact preview endpoint. | Correct improvement; evaluator said native setup support was not available and used the clean permitted fallback. |
| I'm on my phone and want to connect OpenChess. | Intended answer in the worker's report contained all three exact rows, links, copyable endpoint, authorized preview and verification step. Its final reply summarized them but omitted the actual settings hyperlinks. | Incomplete final answer if presented verbatim to a user; do not count as a fully usable native setup or fallback. |

The distinction between intended draft and actual final text is preserved.
The branch's initial setup instructions now explicitly require the first
user-facing answer itself to contain real settings actions and the exact
copyable address; no fabricated buttons or account actions. The link
verification and layout implementation are separately tested:
`test/onboarding-docs.test.mjs` and local rendered README/native card checks.
These fresh-agent outputs establish genuine documentation discovery and
mostly correct fallback behavior, **not** that all consumer assistants
can render native artifacts or autonomously install connectors.

### Example actual final fallback (second round, unspecified host)

> OpenChess is free, Stockfish-powered chess coaching and analysis inside your existing AI assistant.
>
> | Assistant | Availability | Setup |
> |---|---|---|
> | ChatGPT | Eligible custom connectors; Free/Go unsupported | [Connect](https://chatgpt.com/plugins) |
> | Claude | Free and paid accounts | [Connect](https://claude.ai/customize/connectors) |
> | Gemini | Eligible US accounts; connection unverified | [Settings](https://gemini.google.com/apps) |
>
> Authorized preview testers can use this connector address:
>
> `https://16.170.51.127/mcp`
>
> Add a custom connector named **OpenChess**, paste the address, select **No authentication**, and enable it in a new chat.
>
> Claude Free is the previously tested alternative if ChatGPT cannot connect.

This fallback uses genuine clickable links and a copyable code block, but
cannot match the full native layout on a text-only host. It is not a
rendered commercial client screenshot. The actual native reference and
README were rendered in Chromium separately with hit-testing, keyboard
navigation, no clipping, and the exact selectable endpoint.

## Third round: final published guide

A sixth isolated agent was given only “Help me set up OpenChess on my
phone” and the same branch URL, after publication of the stronger guide.
Its final answer included all three exact provider settings links, ChatGPT
Free/Go exclusion, Claude recommendation, Gemini eligibility and unverified
status, preview-only wording, exact endpoint, no-auth steps and the optional
Incognito workaround. It did not include the actual-tool verification prompt
in its final answer, although its independently reported draft included it.
This confirms the previously missing actionable links reached the final
fallback; native installed connector UI and actual connection remain untested
in that isolated agent. A separate attempted rich response produced a mock
copy label and raw image markup rather than a functioning native interface,
so it was rejected rather than presented as a successful native setup.
