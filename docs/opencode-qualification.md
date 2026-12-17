# OpenCode CLI local MCP discovery qualification

| Item | Independently checked |
| --- | --- |
| OpenCode | Official Linux x86_64 release v2.5.1; release archive SHA-256 `44fb9fb3de611c98ea42a1f5b5fc016952044f69afafd392b86f867b64291def` matched GitHub release metadata |
| OpenChess | Clean public checkout `657186990f60e919d1cddf7283f3292bb0e0ad27` |
| Runtime | Node v24.24.0, Linux x86_64 |
| Wire | `initialize` → OpenChess 0.1.0 with protocol 2025-11-25 → `notifications/initialized` → `tools/list` → 32 tools |
| Boundary | No model prompt, tool call, private player DB, provider credentials, or shared user config. The private service and disposable config were isolated from the ordinary daemon. |

In OpenCode v2.5.1 use the OpenCode project's `opencode.json` or `opencode.jsonc`:

```json
{
  "mcp": {
    "servers": {
      "openchess": {
        "type": "local",
        "command": ["/absolute/path/to/node", "/absolute/path/to/openchess/bin/openchess.mjs", "mcp"],
        "protocol": "legacy"
      }
    }
  }
}
```

This uses [OpenCode's documented legacy handshake](https://opencode.ai/docs/mcp-servers/#protocol-version).
The default `auto` first sent a newer `server/discover` probe. A one-shot
`--standalone mcp list` could exit before deferred server discovery finished,
even with explicit legacy mode. The positive test kept a short-lived
loopback-only OpenCode service running, then repeated
`opencode --server <loopback URL> mcp list` after startup. The first call
reported no MCP servers configured; the next three reported
`✓ openchess connected`, with the handshake and catalog confirmed on the wire.
Do not interpret the first cold-process response as a final failure.

The test used isolated HOME/XDG paths, a provider-use deny policy, disabled
updates and an unreachable non-loopback proxy target. OpenCode's ephemeral
local server password stayed in the local harness. This result qualifies
named-client **MCP discovery**, not use of OpenChess tools by a live model or
availability in OpenCode web/desktop, another version, or another platform.

## Exact V1 checkpoint: real client tool dispatch

The same Linux client repeated discovery with the exact generated
`mcp-config opencode-v2` output from OpenChess
`7820bf11ad726bbdfdcb1b92e505477831643118`: the first cold check reported no
servers; three later checks showed `openchess connected`.

A separate named-client test used OpenCode's official
[direct-tool mode](https://opencode.ai/docs/tools/#extensions)
(`codemode:false`, only in the test) and its
[OpenAI-compatible package](https://opencode.ai/docs/providers/#packages)
against a scripted HTTP server on loopback. The script requested
`openchess_doctor {}`. The real OpenCode client dispatched it through stdio,
received the genuine OpenChess response (Node 24.24.0, local CLI and stdio
MCP, no Stockfish on that fixture's PATH), and delivered the result back to
the script, which emitted `FIXTURE_TOOL_RESULT_RECEIVED`. The test used no
external provider access, inference, personal data or account credentials.
It verifies client transport and tool invocation, not capability, natural
tool selection or quality of any OpenCode model.

The same scripted loopback setup also ran one real client chess sequence:
`openchess_import_pgn` inserted one synthetic Fool's Mate game,
`openchess_history` returned the exact White loss, and `openchess_prove_mate`
returned all four immediate mates for a separate position. The loopback
script asserted these responses and both test services were stopped. This
verifies a local client workflow, not whether an LLM chose the right tools.
