# Independent cold QA: transformation pre-integration

## Scope

Exact draft PR 27 commit `ba67614132c9d9ff9cea56cefd02a1d02bfae6d5` with tree `68c496778db31c6d805fe52f0ba3ba2e758fe51f` (local equivalent `cf5ff1044389f84a4e8130de59df6086c55b7b10`). Node 24.24.0. Tests use a real local MCP SDK/Streamable HTTP transport and actual headless Chromium, with the parent iframe emulating UI protocol. This is not a live ChatGPT, Claude, Gemini or Grok session. No commercial account, rate-limited external service, personal game data or production system is involved. The long replay consists of legal generated quiet moves, not a historical game.

## Findings

1. **Material replay transport/render mismatch.** Legal offline replay supports up to 400 half-moves at the server while review.html's normalizer accepts at most 257 positions. Reproduction via actual MCP call and browser:

| Legal plies | MCP result positions | Browser board | Browser status |
|---:|---:|---:|---|
| 256 | 257 | 64 squares, shown | visible summary states no new engine search |
| 257 | 258 | 0 squares, hidden | No valid replay positions were returned |
| 320 | 321 | 0 squares, hidden | No valid replay positions were returned |

The 256-ply comparison also describes the replay as “Engine review” despite explicitly no engine search. Recommended: deliberate legal-replay result kind, complete boundary-compatible renderer, factual source label, verify move highlighting via UCI.

2. **Explicit PGN overview loses prior filter selection.** A 12-game controlled fixture produces 6 games via `analyze_chess_history` with `timeClasses:['rapid']`; `show_career_overview` without filters reports 12, and `filters:{timeClasses:['rapid']}` produces an error. The explicit comprehensive view should maintain the user's selected scope and reject any unsupported filter explicitly rather than silently revert to the full sample.

3. **Conversation-first transport catalog passes.** Ordinarily analytical tools have neither `_meta.ui` nor `openai/outputTemplate`; explicit replay, review board, career overview and interactive lessons have UI metadata. This tests discoverable protocol contracts, not hosted assistant tool-selection behavior.

4. **Direct sealed visual receipt integrity passes.** The server-generated AES-GCM receipt defaults to hiding the synthetic player name on share-card; explicit opt-in reveals it. Tampered ciphertext, altered canonical encoding, wrong key, unknown view index and expiry are rejected. No player/opponent plaintext occurs in decoded ciphertext. The token is intentionally a bearer capability, not authentication. This cycle tests the receipt implementation directly; integration and rendered visuals need separate testing when enabled.

5. **Tactical edge cases pass.** The independent test confirms a checking castle is not labeled as a discovered check; en passant reveals a stationary rook check; underpromotion preserves material accounting and dead-position termination; 75-move and historical fivefold termination preclude extra moves. It does not prove general annotation quality or human skill calibration.

## Reproduction

```sh
OPENCHESS_TEST_CHROME=/absolute/path/to/chromium \
  node scripts/transformation-independent-qa.mjs --baseline
node --test test/transformation-independent-geometry.test.mjs
```

Use an eligible Chromium sandbox normally; only in an isolated, trusted synthetic fixture container where necessary may one set `OPENCHESS_TEST_TRUST_SANDBOX=containerized-fixture-only` to work around a disabled kernel browser sandbox. The baseline flag expects the observed failures. Remove it after fixing the product to exercise the acceptance assertions. No production changes are included in this QA work.

## Independent remediation recheck

Exact integrated candidate tested: `6b02ba7352fa939e83bc48b0a3b0711ef727ef64`, tree `8f6de841c3818e32ca246bddddea09065082ee85`. QA-only additions do not alter production code. Ran the script without `--baseline` through actual loopback MCP protocol and real Chromium. All assertions passed.

- 256, 257 and 320 legal half-moves respectively rendered 64 squares and 257, 258 and 321 timeline entries. The source now accurately says “Legal replay · No engine search”. The 390px frame had no horizontal overflow. Illegal moves, active/incomplete PGN, ambiguous replay inputs and missing permission were rejected.
- The filtered analytical report and explicit filtered overview now both return six rapid games (unfiltered: twelve).
- A requested outcomes chart derived from the actual six-game report returned 4 wins, 1 draw, 1 loss; it displayed 66.67%, 16.67%, 16.67% and explicitly noted that supplied history may be incomplete. No custom UI is associated with the analytical calls.
- Actual sealed share receipts generated live browser PNG canvases in square 1080×1080, portrait 1080×1920 and landscape 1600×900 layouts, with download enabled and no horizontal overflow. Card accessibility labels retain six games, eighteen moves, four wins, a two-win streak, selected 2026-01-01–2026-01-06 period, and incomplete-history qualification. No synthetic player name appears by default in tool response or card. Explicit name opt-in permits a local second opt-in toggle before name enters PNG content.
- Actual MCP `show_chess_visual` rejected tampered ciphertext, invented extra value payloads, and unknown visual indices without leaking the receipt/name. Direct module tests independently rejected noncanonical encoding, cross-secret token use and expiration.

These browser results establish renderer behavior and local PNG generation, not a successful export in a particular consumer AI host. The account-only authenticated MCP remains a separate disabled production path with its own qualification requirements; this result is specific to the anonymous consumer integration.

## Independent premium game review qualification

Tested pre-fix root `bb2d185dc818cbac9e28e6ca26380d6f1ec2fb4d` (tree `7228beabaef3df83c9878a4b5dbc28422ccff082`). An actual loopback MCP regression demonstrated that three cancelled jobs still occupied all three global queue slots: the fourth start returned status `unavailable` with “Review queue is full. Cancel an unused review or wait for expiry.” This occurred even though all cancellation responses confirmed zero retained details and no continuation.

Remediation independently qualified on exact integrated root `7aa6d4afb274c75588eb0920cd5876ab6b047cb3` (tree `30641d9710e87152f2e816f781ba68b7804b9904`). The fourth start now returns `queued` after three cancellations. Bounded terminal eviction is implemented; continued paused work deliberately holds a bounded queue slot. A global pilot queue with three paused/active owners can still be temporarily full; this is an explicit capacity limitation, not a claim of arbitrary-scale service.

Reproducible script: `OPENCHESS_TEST_STOCKFISH=/absolute/verified/stockfish node scripts/independent-premium-qa.mjs`. The `--baseline` flag expects the pre-fix cancellation finding. All post-fix assertions passed with native Stockfish 19 and actual local MCP SDK/HTTP. The game is a legal reconstructed seven-half-move Scholar's Mate example with synthetic clock annotations and canary names/comments; no personal game data or historical participant claim.

- **Complete background review:** paused with 3 of 7 half-moves committed, remained at exactly that verified checkpoint and unchanged continuation after a 3.5-second wait, resumed automatically to all 7, and exposed retained individual move evidence. Each reported played/best/scoring PV replayed legally from the source position in independent chess.js checks. The two players' RMS metrics were recomputed from the returned WDL receipts (98.16%, 68.91% respectively on this tiny fixture, not a calibrated skill rating). No game-rating estimate claimed.
- **Restart/checkpoint:** closing the original local server and opening another with the same test key allowed resumption of the saved 3-ply checkpoint to 7; four new exact detail records remained in the second job. Review fingerprint remained unchanged.
- **Review-to-practice:** found Black's preventable immediate mate at 3...Nf6. The initial practice presentation did not expose answer keys or PGN private canaries; attempted Nf6 was correctly rejected, and independently enumerated legal defense Qe7 accepted. Familiar completions = 1, independent/assessment attempts = 0.
- **Export:** annotated all 7 reviewed plies; legal main line, clocks and result round-tripped. Identifying headers and untrusted comment canaries removed. Selected offline FEN and exact Lichess link agree with independent replay. No upload made.
- **Quota/pause/cancel:** with fixed test clock, two engine admission tokens and one foreground reservation, background ran one page then waited; one foreground position analysis consumed the reserved token, the second was rate-limited and the background checkpoint remained unchanged. Cancellation removed temporary private job data.
- **Receipt integrity:** actual MCP rejects tampered continuations across review/export/practice. Native one-legal-move Black-to-move composed fixture classified as forced, with null accuracy and zero White plies. Direct service test rejected different key and exact expiry.
- **Public lookup to review:** real public-game resolver with an explicit synthetic Lichess HTTP response, actual MCP locator and status, exact private retrieval token forwarded into real Stockfish and all four legal plies analyzed. Cancelled token prevented export and provider prose/identifying names never appeared in review. Unix socket listener is blocked in this managed QA environment (EPERM), so used explicit private job adapter fixture as fallback; no live socket, provider or consumer-host behavior claimed.

Separate actual native module tests on the initial premium review integration (root `832c103`) passed 19/19, including key-preserving continuation, exact great/brilliant examples, defensive geometry, all quantized move-loss boundaries and side symmetry. These are software/engine checks, not human pedagogical or external platform qualification.

## Conversation-first, beginner and text-only acceptance

Initial exact integrated root inspected was `c583250` (tree `cec02edc2451c503ded8a0a940eaff69f306f25b`). Real anonymous MCP returned complete structured learning data, but the text content-only fallback contained a duplicated prompt and private continuation without choice IDs or legal board. A host that did not consume structured results could not reliably translate a learner response into the correct action. This is a protocol fallback issue, not proof that any particular consumer host drops structured content.

The independent actual MCP test passed after the text fallback remediation at `d42b3ea7e2bb539952c2c3444e0bbe22e5cc7171` (tree `0700d5d29a456726eb670488e11afe417e7b9134`):

- Fifteen predeclared user requests mapped manually from the live tool catalog to the appropriate analytical or deliberately interactive/presentation route. Ordinary opening, library, career, cohort comparison, skill evidence, training plans and review operations have no custom-render resource mapping. Explicit chart, board, puzzle and interactive training routes have it. This is a manual host-workflow simulation; actual LLM tool-choice quality remains unmeasured.
- Verified the documented setup smoke position using actual Stockfish 19 through MCP, with legal mate-in-one evidence (four legal mates in the test position). No custom UI mapped to this analysis. Tested local service only, not a hosted connector installation.
- Sent the stipulated learner sequence from the separate module acceptance scenario through actual MCP (not a module-level test): all 28 guided steps, illegal knight move and three requested hints, and a seven-ply legal checkmating guided game independently replayed. All available exact move board FEN/action guidance and all choice IDs/labels appeared in plain text. Feedback and requested hint text present. 28 guided completions, 0 independent attempts; plan for a requested 15 minutes used 12 minutes, no fictitious measured skill.
- Diagnostic answer remained withheld from structured and text views; unsolicited hint and premature planning denied. Actual output text includes required board information without grading/solution leaks.
- Actual career fixture 12 completed games, arbitrary White vs Black comparison 6/6, optional requested rating history chart six points, explicit legal offline board one position. No player name in the requested rating chart. Actual opening and endgame-library requests worked; no solution keys returned.
- Six actual fair-play gate checks denied missing or false permission, illegal active PGN review, false replay and false training permission. The host must still decide if outside assistance is permitted; backend cannot observe external game state from an arbitrary FEN. Text-only support is real protocol evidence but not a claim that any actual consumer host is configured or renders a widget.
- Readiness docs distinguish supported/eligible settings from verified connection, include optional mobile Incognito workaround, point to the authorized preview rather than guessing a domain, and separate public account handle from authentication. Current consumer account access and stable HTTPS domain remain distinct qualifications; no login or host-specific eligibility was tested.

Reproduce: `OPENCHESS_TEST_STOCKFISH=/absolute/verified/stockfish node scripts/independent-conversation-qa.mjs`. `--baseline-fallback` reproduces the pre-fix text gap. The scripted admission clock advances 2.5s per learner request to emulate a paced interaction, not a performance claim or altered production rate limit.

## Independent mathematical source and receipt audit

Read-only independent source checks reproduced the published 367-game manifest SHA, all three compressed/decoded SHA-256 pins, and actual Stockfish 19 binary hash. A chess.js PGN loader independent of OpenChess's frame parser (after stripping nonmove comments/NAGs) replayed all **367/367 legal** main lines with exact source-frame counts, source hashed identifiers, rating labels and pool/date tags. Verified 734 distinct normalized public handles, not 734 independently identified humans. No game or handle overlap across selection. Actual split counts: train 191 (96 blitz/95 rapid), validation 80 (40/40), final test 96 (48/48); chronology strictly disjoint.

Selected timestamps are much narrower than a month or even an hour: July 1 00:00:01–00:02:43 UTC; September 1 00:00:02–00:02:17; November 1 00:00:01–00:02:27. Even independent identities and temporal splits do not remedy this narrow sampling frame or convert pregame rating into a ground-truth individual-game performance rating. No production estimated game rating is justified by this pilot alone. At the time of audit, append-only primary native receipt snapshot had 186/367 unique games, each matching exact manifest metadata and receipt provenance; the run was incomplete, so these counts are not final fitted-model results.

Predetermined mate subset at indexes 0,14,29,30,44,59 from the preserved 60-control artifact: independently enumerated legal immediate mates and reconstructed legal one-ply retrospective PGNs, then used native SF19 via the integrated premium reviewer at 8k and 32k. **12/12** exact tactical agreement and **12/12** classification agreement with recorded benchmark, all scoreable; six positive Miss labels, four negative best labels, two negative blunder labels (negative controls were not labeled missed immediate mate). This does not generalize to deeper motifs, real-player strategic difficulty, or closed-source classifier equivalence.

Reproduce read-only from pinned source/receipt directories and engine path: `node scripts/independent-rating-ledger-qa.mjs RAW_DIR ARTIFACT_DIR /absolute/verified/stockfish`. No private usernames, PGNs or individual account data are printed/stored in this audit's output.

## Independent explanation, recurring-pattern and private search qualification

Initial integrated root `64e82f3132e16d40bf8b168f0cd130a1658eefcf` (tree `e65c234b9731fcc78211b5138360cbeb3cb7e1e2`). Native independent counterexamples distinguish the recorded PGN from hypothetical engine continuations. The career-investigator's plain text formerly returned only a high-level summary, omitting actual recurring-pattern evidence and safe resource search guidance even when structured data contained it. Confirmed via real MCP on a four-game native-measured archive. This is a text-content-only compatibility gap, not a known failure in any particular commercial host.

Rechecked exact root `1161c54bb3244a95e129e2baf3a39dcdcf63b7e0` (tree `c6693bda6b67626cb492fa4b1d24698794c79234`). All actual local MCP + Stockfish 19 + SQLite synthetic archive assertions passed. The private archive adapter in this test is explicitly a local fixture, not actual provider or Unix-socket qualification.

- **Fork explanation:** in a reconstructed completed position, recorded Ka2 left a winning-material fork available: Ng6+ Kh7 Nxe7; the returned target capture tracks the queen at e7, 900 nominal cp captured in the equal three-ply shown comparison. Actual PGN reply Qxe5 differs from the hypothetical engine Qe6+, correctly labeled engine continuation after the recorded move. Separate chess.js replay verified both legal lines and computed nominal material independently. Prior-page critical explanation persisted on exact authenticated continuation.
- **Exchange and defensive pattern:** actual Qxd4 Rxd4 loses 800 nominal cp; engine line and matching-horizon contrast legal. A separate recorded h3 Nd3+ Kg2 Nxb2 allowed a fork; the engine continuation used Kf3 rather than the recorded Kg2, correctly distinguished. No forced causation or mental-state claim.
- **Privacy and bounds:** malformed game, multiple-game PGN, missing permission and arbitrary forged explanation fields were denied. PGN identifying header and malicious comment canaries absent from analytical results. Exact private continuation and optional visual receipt appear intact in **separate MCP text content blocks**; the initial text block alone is intentionally not the whole protocol result. Late eight-half-move page (9–16 of 16 total) correctly reports only that partial coverage, 35,015 structured-result bytes, not an exhaustive game result.
- **Career evidence:** two committed games before import completion accurately marked partial; complete archive four games with eight actual measured player moves. Two distinct exchange-error games (both negative observed material across the same-square recapture) and two distinct actual-opponent-fork games. Below 60s one measured favorable→nonpositive decision out of one paired favorable decision, eventual loss and explicit time-forfeit label; at or above 60s one of one deteriorated, eventual loss, no explicit flag. These are descriptive synthetic controls, not a causal conclusion about time pressure.
- **Integrity:** a fresh identical local archive rejected maliciously changed exchange sign and incorrect opponent motif via semantic replay validations, not merely stale-checkpoint rejection; zero engine measurements committed. The public MCP catalog exposes no private engine-recording setter and strict tool schema rejects arbitrary caller-injected engine evidence.
- **Text-only fix:** the actual investigation response now includes recurring exchange/fork findings, clock bucket counts, measured scope, offline examples and specific practice guidance. Suggested position references correspond to actual returned evidence.
- **Opening resource privacy:** tested five games each with a malicious PGN opening label containing a synthetic email, a valid but wrong Sicilian Defense label and an accurate Scotch Game label. Only the packaged canonical Scotch Game corroborated by two representative legal replays entered its topic query (`chess Scotch Game white common plans pawn structures annotated games`); malicious/wrong labels both produced a generic reference. In text and structured content, source label display is expressly untrusted and separate from safe query. No external search or transmission made. Career investigation structured payload 25,452 bytes.

Reproduce: `OPENCHESS_TEST_STOCKFISH=/absolute/verified/stockfish node scripts/independent-explanations-career-qa.mjs`. `--baseline-fallback` expects the earlier investigator text omission. No actual consumer-host, representative human-game effectiveness, or live provider claim.
