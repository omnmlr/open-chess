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
