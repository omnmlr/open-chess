# OpenChess overnight engineering handoff

> Historical handoff: use the [current setup manifest](setup-manifest.json)
> for the approved connector address. The address below records this earlier
> qualification and is not the authoritative setup instruction.

Development candidate: [draft PR #25](https://github.com/omnmlr/open-chess/pull/25).
Stable public pilot is separate. This is not a release announcement or a
claim that named consumer clients have been qualified.

## What is working

- **Beginner journey:** 28 structured steps covering board orientation,
  piece movement, captures, legal choices, special moves, draws, development,
  tactics and basic endgames, followed by a seven-ply guided game. The learner
  makes actual verified moves; hints and worked examples remain separate
  from independent assessment. Diagnostic success can skip the particular
  demonstrated lesson, not certify general mastery.
- **Adaptive practice:** daily and seven-day plans, graduated hints, due
  recall, 42 verified practice drills including 24 independently cross-checked
  CC0 Lichess puzzle positions, targeted timed drills and exact familiar
  missed-mate exercises extracted from legal completed games with real
  engine evidence. Unhinted first assessments have counts and descriptive
  uncertainty; insufficient evidence stays unscored.
- **Career intelligence:** legal completed-game import from supplied PGN,
  public Lichess/Chess.com sources, or an owned local archive; separate rated
  pools, matched rapid/blitz comparisons, observed clock intervals, slow
  decisions/time trouble and explicit flag losses, sampled engine losses,
  missed immediate mates, advantage conversion, opening results, rating
  timelines and Chess Wrapped. Reports distinguish observed facts,
  hypotheses, sampled evidence and unknown latent skill.
- **Advanced analysis:** full consecutive move-page review with same-root
  legal MultiPV evidence and concrete tactical/board features; sparse
  comparison for larger career workloads, transposition-aware preparation
  from completed games, and complete local WDL50/rounded DTZ data for
  canonical K+P/R/Q versus K positions. Exact result at zero halfmove clock
  is distinct from arbitrary clock/repetition history. No remote tablebase
  request is required for the supported three-piece material.
- **Training opponent:** legal Stockfish play from the ordinary starting
  board or a custom position, either human color, three bounded policies
  (gentle, balanced, strong). These are not calibrated Elo numbers or a
  claim of human-like prediction. The board offers optional local training
  clocks with increments, pause/resume and flag handling, not rated clocks.
  An explicitly configured, separately installed Maia-3 CPU policy is also
  available to local agents. Nothing from Maia is bundled or hosted.
- **Consumer design:** responsive black/silver/white boards, tap/drag,
  keyboard, promotion, board flipping, move navigation, evaluation bars
  and lines, learning actions, training undo/restart, career tabs,
  skills, Wrapped, privacy toggle and text-copy fallback, daily/weekly
  plans and observed progress. The widgets are real implemented MCP
  resources; actual named-app rendering is still separate.
- **Accounts:** optional, separate protected service with scoped OAuth
  introspection, account-isolated SQLite, explicit enrollment and consented
  profile/game history/clock/repertoire/learning records, batch import,
  deduplication, private career analytics, versioned saved lessons,
  export/deletion, revocation and atomic session-free backup/restore.
  Basic anonymous analysis remains available without registration. The
  protected route is not publicly activated.

## Evidence and benchmarks

| Check | Observed |
| --- | --- |
| Native Stockfish full review | 219/219 plies, 28 pages, largest 32,894 bytes |
| Request-scoped engine reuse | Same score rows; median 9.03x on controlled local comparison |
| Sparse career engine reuse | 24 real recorded own moves, 37 searches; 37 processes/12.088s vs 4 processes/2.196s; matching aggregates |
| Public Lichess history | 10 actual games independently replayed, 201 rapid and 163 blitz clock intervals; not the founder's data |
| Public Chess.com history | Genuine public archive retrieved and legal records selected |
| Bounded 100-game historical provider sample | Native AWS job: 100 real Lichess games, 61 rapid/39 blitz, 3,281 clock intervals, 10.672s to result and 118.4MiB cgroup peak; statistical report, no engine moves. Earlier provider-filter behavior is not proof of global latest ordering. |
| Local Maia-3 move prediction | 30/48 recorded moves matched versus 23/48 for strong Stockfish in this small held-out comparison; Maia warm median 50ms, 1.19s cold, ~276MiB peak child RSS; no rating or learning conclusion |
| Historical teaching library | Four complete games, 182 independently verified plies, eight original teaching prompts; browser replay checked |
| Actual OpenCode v2.5.1 | Four real local tool calls (start/advance lesson, import, career) driven by a scripted loopback test provider, not live model inference |
| Account throughput | 100 synthetic legal games/7,824 plies; ~571ms batch import, ~838ms median report, 3,814 usable clock intervals, 495,616-byte DB |
| Account identity | Real isolated HTTPS Better Auth provider and S256 PKCE: 7/7 qualification phases; cross-client identity/restart/revocation, not a production provider |
| Local endgame pack | 261,828 canonical states; 64,891-byte compressed pack; 600 independently sampled roots and 6,499 child moves matched source-reader results |
| Opening example | 82 licensed historical games: four exact French Advance matches, one reached by a different move order |
| UI | Real Chromium sandbox exercised 320/390/800 CSS px, light/dark, actual engine and learning responses, clock controls, historical replay and public game analytics |
| Integrated acceptance | 11 independent journey gates passed (including actual stdio cross-process continuity and SQLite SIGKILL recovery); five focused final routes passed, including slow latest-100 status |
| Native AWS data-only import | Actual external public game API through private Unix socket, four games, 140 clock intervals |
| Native AWS shared-engine import | Four games, 12 actual native measured moves, 115 clock intervals; 5.525s engine tool, ~340MiB candidate cgroup peak under 350MiB cap |
| Native AWS contention | Three 4-way review bursts: 3 success/9 busy; concurrent learning successful 3/3; subsequent engine recovery 854ms; ~292MiB peak |

These are specific reproducible engineering observations (not live user
learning gains, causal estimates, an SLA, or unlimited concurrency).
See [learning](consumer-learning.md), [career methodology](career-analytics.md),
[account staging](account-staging.md), [capacity](consumer-capacity.md),
[independent acceptance](overnight-acceptance-review.md),
[opponent notes](../examples/overnight-engine-model-notes.md) and
[endgame provenance](../data/endgames/README.md).

## Personal testing

1. Use the current stable transport pilot at `https://16.170.51.127/mcp`
   in an eligible custom-connector client. This verifies the initial tool
   experience only; it does not yet advertise the overnight candidate.
   The existing HTTPS certificate is publicly trusted; automated renewal is
   configured and its dry-run passed. A domain and actual named assistant connection still need
   qualification. Do not enter passwords or credentials in tool arguments.
2. To run the development candidate locally, clone the candidate branch,
   install dependencies with `npm ci --ignore-scripts`, and configure a
   trusted native Stockfish path. The local CLI and MCP setup are documented
   in [compatibility](compatibility.md). Use the existing agent skill or
   ask the host to discover the tools rather than memorize commands.
3. Example natural-language requests after candidate activation:
   * “I've never played chess. Teach me from the beginning, and let me make
     each move before you explain.”
   * “I have 15 minutes. Make me a practice plan, and give hints rather than
     answers.”
   * “Compare my completed rapid and blitz games on Lichess. Explain the
     clock evidence and don't assume why I think slowly.”
   * “Give me a Chess Wrapped for my selected completed-game period.”
   * “Review this finished game from start to finish. Show the critical
     alternatives and evidence.”
   * “Help me practise this exact missed mate from one of my games.”
   * “Prepare me for this opening, including actual transpositions.”
4. The optional protected account endpoint needs a configured real
   identity provider and appropriate scoped authorization; do not use
   a name, public chess alias or chat ID as proof of account identity.

## Release gates and rollback

- Do not publish or announce before the owner's launch authorization.
- Keep current AWS pilot isolated and pinned to its working version. The
  temporary candidate tests had no public route and added no cloud resources.
  Existing monthly budget actions and one-engine concurrency remain in effect.
- The public IP certificate is a transport pilot, not a verified
  historical proposed `openchess.spiderzai.com` domain. **Superseded by the
  owner's Dec 18 correction: no SpiderzAI DNS changes.** See
  [future independent hostname migration](hostname-migration.md). External consumer app qualification
  is distinct from local/loopback protocol and Chromium host-harness tests.
- Optional accounts must stay staged until the actual identity provider,
  account data retention, direct management/delete UX and named-client OAuth
  are reviewed and qualified. Do not enable the protected route by simply
  forwarding bearer headers through the anonymous configuration.
- Open-source code and factual licensed data remain separately attributed.
  The product does not require another paid AI API. Do not advertise
  calibrated human-like strength or proven long-term pedagogical efficacy
  without supporting data.
- Keep the exact stable commit, lockfile and deployment settings as rollback
  assets. Promote only the exact independently reviewed candidate,
  validate on private loopback first, and run the HTTPS smoke check after
  any approved change. Maintain the existing budget; do not scale in secret.
