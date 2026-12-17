# Use OpenChess in your assistant

Start with: **“Set up OpenChess from https://github.com/omnmlr/open-chess and
review one of my completed games. Ask me before changing your settings or
sending my data to another service.”**

The easiest route is a terminal-enabled assistant on the same machine as the
checkout. Use the repository's installation instructions, then run
`openchess doctor`. If an assistant can't start local processes, it can't run
the local toolkit just from reading a link. You can still ask it for general
coaching, or move the workflow to an environment with execution and file access.
Don't commit a private game export to obtain access from a cloud environment.

## Local MCP setup (optional)

Use a client eligible to launch local stdio servers. Use absolute paths to
Node and the installed CLI entry as separate command/argument fields; don't
depend on the assistant inheriting an interactive shell's PATH. The command
and arguments are equivalent to `node /absolute/path/to/cli.mjs mcp`. Use the
actual entry path for your checkout. The CLI by itself does not change client
configuration.

| Client | Setup route | Boundary |
| --- | --- | --- |
| [Claude Code](https://code.claude.com/docs/en/mcp) | `claude mcp add --transport stdio openchess -- /absolute/node /absolute/openchess/bin/openchess.mjs mcp` | Choose the scope explicitly if needed; this is not Claude Desktop or claude.ai. |
| [Codex CLI](https://developers.openai.com/codex/mcp) | `codex mcp add openchess -- /absolute/node /absolute/openchess/bin/openchess.mjs mcp` | CLI setup isn't proof of shared local files in cloud or another executor. |
| [OpenCode](https://opencode.ai/docs/mcp-servers/) | Use the local-server entry and a command array | [V2](https://opencode.ai/docs/migrate-v1/) places it under `mcp.servers.openchess`; V1 under `mcp.openchess`. |
| [Google Antigravity](https://antigravity.google/docs/mcp/) | Local stdio in workspace `.agents/mcp_config.json` or use its server manager | Confirm the selected executor can see the checkout and data. |
| [Gemini CLI](https://geminicli.com/docs/tools/mcp-server/) | Add an `mcpServers.openchess` local command entry | Distinct from ordinary Gemini chat. |
| [Claude Desktop](https://modelcontextprotocol.io/docs/develop/connect-local-servers) | Add an `mcpServers.openchess` local command entry | Different config and workspace from Claude Code; approval and availability depend on the local client. |

These are documented client paths, not a claim that every client/version has
been tested with OpenChess. Where JSON config is used, merge the named entry
instead of replacing the file:

```json
{
  "mcpServers": {
    "openchess": {
      "command": "/absolute/path/to/node",
      "args": ["/absolute/path/to/openchess/bin/openchess.mjs", "mcp"]
    }
  }
}
```

The hello/doctor flow in the MCP protocol can be exercised locally without any
model or account. Review tool permissions and confirm that session can see the
right state before calling write tools. SQLite data only persists in the place
it is stored; another machine or ephemeral executor does not share it unless
you explicitly transfer an export or authorize durable storage.

## ChatGPT and hosted chat

[ChatGPT custom MCP](https://developers.openai.com/plugins/quickstart) and
[Secure MCP Tunnel](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels)
are different from a plain chat URL. A documented [desktop-only plugin
route](https://developers.openai.com/plugins/deploy/desktop-only) also supports
local stdio with the necessary packaging and eligibility. OpenChess provides
the local stdio interface, not a hosted MCP service, a public ChatGPT plugin
or an automatically exposed server. None of those ChatGPT plugin flows is
qualified for this repository.

## Agent skill

Copy the entire `skills/openchess` folder to a [supported skill
location](https://agentskills.io/specification) in the client you actually
use. Use project scope if in doubt. Claude Code commonly reads
`.claude/skills`; [Antigravity](https://antigravity.google/docs/skills/) uses
workspace `.agents/skills`; [OpenCode](https://opencode.ai/docs/skills/) reads
`.opencode/skills`. Verify the chosen client's own documentation. The skill
teaches tool use; it does not install the runtime or grant new permissions.
