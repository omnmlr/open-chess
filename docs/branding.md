# OpenChess repository assets

The reusable knight mark, README hero and social-preview sources are SVG.
They use Obsidian `#0B0B0D`, Surface `#151518`, Silver `#A1A1AA` and White
`#F5F5F5`. The black knight sits inside a rounded white square. Export of
the social SVG produces the checked-in 1280×640 PNG under 1 MB.

The repository settings are separate from the asset in Git: if needed,
open GitHub repository **Settings → Social preview → Edit → Upload an image**
and select [openchess-social-preview.png](../assets/openchess-social-preview.png).
See [GitHub’s instructions](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/customizing-your-repositorys-social-media-preview).

## Connector icons and the separate formal plugin package

The original mark remains unchanged. The light SVG is an exact copy of the
official mark; the dark SVG preserves its silhouette, reversing the established
monochrome palette and adding a narrow silver border for visibility.

- **ChatGPT custom connection:** the [custom MCP settings guide](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt)
  documents management of custom app logos where editing is available. Use the
  existing connector's Manage/Edit controls to upload the
  [512px knight PNG](../plugins/openchess/assets/knight-512.png), if the
  account exposes the logo field. There is no promise that this updates every
  user's connector or produces an official directory listing. Editing
  a connector from the owner account and checking the icon in the composer
  requires actual client access.
- **ChatGPT formal plugin:** the [portable package format](https://developers.openai.com/plugins/build/plugins)
  and [submission metadata](https://developers.openai.com/plugins/deploy/submission)
  specify `logo`, `composerIcon`, `logoDark`, `composerIconDark`,
  `brandColor` and `brandColorDark`. Both local and hosted package builders
  now include the icon files. The hosted package uses remote Streamable HTTP
  and does not deploy, register or modify the MCP service. Local stdio
  packaging remains separate.
- **Claude:** [custom connector guidance](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp)
  describes branding from matching directory service domains; no custom
  icon upload or OpenChess directory appearance has been verified.
- **Gemini:** [registered Connected Apps branding](https://developers.google.com/connected-apps/gpc/perform-the-steps)
  accepts a 512×512 PNG/JPG of at most 1 MB. The prepared PNG meets those
  dimensions and size. [Direct custom MCP setup](https://developers.google.com/connected-apps/mcp/dev-mode/usage)
  documents a display name, not an equivalent icon upload. No OpenChess
  registration or rendered logo is claimed.
- **Grok:** [connector docs](https://docs.grok.com/grok/connectors) document
  the custom URL and authentication setup, not a custom branding field.
  No verified OpenChess consumer connection or branding is claimed.

To inspect the hosted package locally (use the actual authorized HTTPS MCP
endpoint, without a token):

```sh
node scripts/prepare-consumer-plugin.mjs --branding-preview \
  https://openchess.omnmlr.me/mcp /tmp/openchess-branding-preview
```

This outputs the portable manifest, MCP configuration and both SVGs, without
inventing terms or supplying unapproved reviewer details. It is **not a
public-review submission package**. The full generator requires an explicit
approved publisher, category, four public listing URLs and review video.
No developer account has been authorized by this build, no connector icon has
been changed, and no package has been submitted or published.

The PNG is also available separately for platforms that require raster files.
Actual host rendering must be checked within each eligible account. A local
render of the icons verifies only the assets themselves.
