# Connection row artwork

The owner-supplied onboarding layout uses a small identifier at the left, the
provider name and short eligibility in the middle, and an outlined oval action
on the right. These original rows preserve that structure with a separate identity SVG and linked pill SVG per route. The right-hand pill is
the actual accessible connection link, not a decorative button in a linked
screenshot; its image reserves 68px of touch height. GitHub's
Markdown renderer sanitizes arbitrary inline CSS, so the row spacing and pill are drawn into self-contained, aspect-preserving SVGs
with a native inline layout rather than relying on a styled HTML table.
The light variants use the supported native `picture` element. No external
images, scripts, fonts or screenshot pixels are embedded.

The letter identifiers are original neutral OpenChess navigation markers, not
third-party logos or claims of provider endorsement. Provider names are used
only to identify their actual settings. OpenAI's [plugin brand rules][openai],
Anthropic's [trademark guidance][anthropic] and Google's [brand guidance][google]
require appropriate permission for proprietary brand assets; no such permission
or official partnership is assumed. The rows deliberately do not reproduce
those marks. ChatGPT and Claude link to applicable connector settings; Gemini's
web custom-app settings were observed but actual connection is still unverified,
and Grok has no verified consumer connection route. Full eligibility and the
invitation-only server gate remain in [INSTALL.md](../../../INSTALL.md).

[openai]: https://openai.com/brand/#plugins
[anthropic]: https://www.anthropic.com/legal/trademark-guidelines
[google]: https://about.google/brand-resource-center/guidance/
