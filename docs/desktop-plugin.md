# Private OpenChess desktop plugin preview

The private desktop bundle contains the real OpenChess runtime, its locked npm
dependencies, local opening data, documentation and portable OpenChess skill.
It has no hosted MCP endpoint, hooks, connected service configuration, bearer
tokens, player data, or engine binary. It launches the existing executable over
stdio, not a second implementation. The default on-device data location is the
same as for the CLI. Review local state/tool permissions before importing a
private game.

## Build locally from a trusted checkout

You need Git, Node **22.16+** on the desktop app's executable search path, its npm
and a trusted cache containing the committed package-lock dependencies.
A regular trusted installation using `npm ci --ignore-scripts` populates npm's
cache; that cache-warming step can access the registry and is separate from the
offline package build.

Run the builder from your trusted OpenChess checkout. Output must be a **new
directory outside** the checkout; its parent must already exist.

```sh
node scripts/build-desktop-plugin.mjs "/absolute/new/openchess-preview" --cache "/absolute/npm-cache"
```

Without `--cache`, the builder uses `~/.npm`. It copies only allowlisted paths
from the committed `HEAD` Git object, not edited working-tree runtime code,
environment files, credentials, user data or repository metadata. It installs
exact lockfile dependencies with offline npm and lifecycle scripts disabled.
The templates are taken from the trusted checkout containing the builder; use
an unchanged checkout to reproduce the package. If a package is missing,
populate the trusted cache separately and run again. The builder does not use a
network fallback, change host configuration, sign in, or install the plugin.

Output structure:

```text
openchess-preview/
  .agents/plugins/marketplace.json
  plugins/openchess/
    plugin.json
    mcp.json
    assets/knight.svg
    bin/ src/ data/ skills/ docs/ node_modules/
    BUILD-INFO.json  SHA256SUMS
```

Use the generated root as a **local marketplace** only. For transfer, keep its
directory structure intact when archiving or extracting; do not copy just
`plugin.json` or install dependencies into the desktop cache manually.
Verify the payload where desired with `sha256sum -c SHA256SUMS` from the
extracted `plugins/openchess` folder (GNU coreutils). `BUILD-INFO.json` identifies
the committed runtime, lockfile digest and build platform. The checksums let
you detect corruption after receiving a trusted bundle; they are not a
publisher signature.

## Private install and verification boundary

The [official packaging guide](https://developers.openai.com/plugins/build/plugins#install-a-local-plugin-manually)
documents local project and personal marketplaces. Where your client and
workspace support local marketplaces, point the supported launcher at the
generated marketplace root. For example, the documented Codex command is
`codex plugin marketplace add /absolute/new/openchess-preview`. Then use the
ChatGPT desktop Plugins Directory to select **OpenChess local preview** and
install **OpenChess**. Start a local thread and try “Check whether OpenChess is
available.” This is opt-in; the builder never runs that command for you.
If you only want the skill, copy the portable `skills/openchess` directory to
a skill location supported by your own assistant. Where ChatGPT desktop local
marketplace or `node` on its GUI launch path is unavailable, use the direct
CLI or the [local MCP configuration](compatibility.md).

We independently verify the exact manifest command through the official MCP
SDK without sign-in. That is not evidence of installation in the ChatGPT
desktop app or of model behavior. This local stdio package does not run in
ordinary browser or mobile chats. Stockfish remains an optional separate
local installation. [Public desktop-only MCP submission](https://developers.openai.com/plugins/deploy/desktop-only)
requires authorized eligibility; no package has been submitted, published,
connected to an account, or hosted.

Re-run protocol verification after preparing a trusted cache:

```sh
OPENCHESS_TEST_NPM_CACHE=/absolute/npm-cache node --test test/desktop-plugin.test.mjs
```
