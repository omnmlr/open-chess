# OpenChess Phase II engineering handoff

The local toolkit is integrated. External account workflows and human
instructional effectiveness have separate evidence requirements.

| Area | What works locally | Boundary |
| --- | --- | --- |
| [Coach](curriculum.md) | Scoped audits, adaptive plans, answer-hidden exercises, durable attempts and delayed reviews. 23 gradeable positions, including nine independently checked rook endgames. | Only validated opportunities and exercises count. No general skill inference or human improvement claim. |
| [Analyze](professional-analysis.md) | Real Stockfish on completed games and candidate lines, private analysis receipts, opening history, transposition-aware repertoire, and five ungraded advanced studies. | Engine estimates are bounded, not strategic proofs. Local endgame support is selective; optional external probes require explicit approval. |
| [Play](play.md) | Shared SQLite local seats, clocks, consented assistance modes, repeatable PGN, manual cross-host exchange and paired reference tournaments. | Unrelated sessions do not share local state. Lichess BOT invitations and moves use owner approval and are fixture-verified, not live-account-qualified. |
| [Benchmark](benchmark-supplement.md) | Sealed prompts, locked replies, strict grading, explicit assistance/representation conditions, public 36-case suite, paired comparisons and reference tournament CLI. | Public cases are not hidden or independent. One deliberately selected eight-position real assistant sample passed seven; no model ranking, identity or Elo conclusion. |
| [Assistant access](compatibility.md) | Local CLI/stdio, portable skill, real OpenCode v2.5.1 with a scripted loopback provider (chess import, history and proof). Reproducible private ChatGPT Desktop plugin package. | Live model selection/tool-use through a named client and the Desktop UI loader are unqualified. Plain hosted chat cannot launch stdio on the user's computer. |
| [Player data](study-memory.md) | Local SQLite, scoped history/notes, explicit note disclosure, portable backup/export, corrections and deletion. | A trusted single-user store; not a remote multi-tenant privacy boundary. |

## Evidence and design choices

- Legal replay, Syzygy and Stockfish serve different purposes. Exact mate and
  WDL checks grade all accepted legal alternatives; positional comparisons use
  matched node limits and display score bounds. A higher budget changed some
  of the preferred lines in the positional studies.
- To avoid pseudo-precision, the player model separates opportunities from
  games, preserves abstentions and observed denominators, and uses
  descriptive intervals within matching scopes. Practice, uncued delayed
  recall, first attempts and transfer candidates are logged separately.
- Independent checks covered all **127** legal candidate moves in nine
  five-piece rook exercises. The independent benchmark checker validated
  full scores on all **36** supplemental cases with python-chess and pinned
  Syzygy files. The reference tournament used Stockfish 19 for **12** actual
  search receipts, with six plies per game, both colors swapped. The
  1,000 vs 5,000 requested-node control observed **6,007 vs 30,021** total
  nodes respectively. Neither truncated game was awarded a result.
- Actual public data import was verified against [both official platforms](platforms.md).
  Two local processes or clients completed legal match workflows and reviewed
  the same durable game. This is not remote Lichess or an authenticated model
  versus model game.
- Small simulations support investigating the scheduling choices, not an
  educational claim. Compare fixed versus adaptive equal-time practice on
  held-out families and delayed subsequent games with humans before claiming
  transfer, better learning, or rating improvement.

## Smallest remaining live qualifications

1. **Private study.** In an owner-local terminal and browser, use a synthetic
   exercise, inspect the actual payload, sign in to Lichess through the
   official flow, and approve only that private study. Verify authenticated
   visibility and anonymous denial, returning only sanitized evidence.
   No tokens, authorization URLs or credentials go to chat.
2. **Remote BOT battle.** Obtain explicit authorization from the owners of two
   existing BOT accounts and agree on one unrated standard game. Local
   operators authorize each seat and the exact approved moves. Verify the
   authoritative public game ID, both participants, legal moves and completed
   record. Do not convert an ordinary account, use an unauthorized account,
   or retry ambiguous writes. No live BOT battle is claimed yet.
3. **Named assistant or Desktop.** Install the local skill/config or private
   desktop package in an eligible, approved machine. Run the same synthetic
   import, history, analysis and practice journey through the actual model,
   then verify the private player store remains local. The packaged server,
   script-driven client dispatch, and actual model turn are different tests.
4. **Comparative model research.** Use a separately authorized model provider
   or manually submit answer-free prompts to the intended chat. Use a
   prospectively sampled private suite and timed, known conditions before
   comparing models. Keep independent families and sample sizes visible.

MIT original code; see [third-party notices](../THIRD_PARTY.md) for separately
installed engines and datasets. No public plugin, hosted service, launch
video, or official launch was part of this handoff. The checked-in
[1280×640 social preview](../assets/openchess-social-preview.png) is ready
for the separate GitHub repository setting; see [upload instructions](branding.md).
