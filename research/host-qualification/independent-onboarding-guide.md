# Independent consumer onboarding review

An independent assistant received only a simulated mobile user's request to
connect OpenChess on Claude Free and the repository link. The evaluator
followed the current draft README, llms.txt, assistant guide and INSTALL.md,
without inspecting implementation source or previous test findings. It
checked the official linked host documentation on December 18, 2026. No
endpoint call, account change, login or connector installation was attempted.

It correctly selected the hosted Claude route (one custom connector for Free,
web settings, no downloads or computer), private browsing only as a redirect
workaround, and no-sign-in for the currently authorized preview. Its proposed
verification required a real OpenChess Stockfish tool call on the prescribed
offline mate-in-one FEN, not a merely correct answer. It did not ask for private
game data before verification.

It correctly distinguished officially unavailable ChatGPT Free plugin extensions
from the unverified cause of the owner's observed server connection error.
It distinguished Gemini's currently documented eligibility from the discovered
interface and unverified OpenChess invocation, and Grok's documented custom
connectors from unqualified OpenChess consumer usage. No paid upgrade,
region workaround or invented compatibility claim was recommended.

The evaluator found three small actionable communication improvements:
explicitly restrict preview instructions before showing steps, use a real
engine verification link in README rather than a generic teaching prompt,
and include Claude's expected button/toggle labels without claiming that
every Free account uses identical controls. All three were addressed.
No public launch or independent live commercial host qualification is
implied by this document-only model evaluation.
