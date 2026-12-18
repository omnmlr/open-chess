# Model-driven conversation-first route qualification

December 18, 2026; source checkpoint `8cfcd4f`. An independent AI worker
received only four natural-language user scenarios and the generic
`scripts/blinded-host-harness.mjs` command interface. It was instructed not to
inspect sources, tests, existing agent guides, expected names or previous
workers' findings. It discovered the actual live MCP catalog and used actual
MCP SDK calls backed by native Stockfish 19 (6,000 requested nodes per search).
The controlled host stores opaque continuations locally and resolves exact
references, rather than displaying them in chat. It does not implement a
named consumer app's tool selection or graphics behavior.

| Scenario | Actual selected route | Result |
| --- | --- | --- |
| First beginner on a host without custom UI | start_learning, advance_learning | First exercise, learner's selected second choice graded incorrect; no answer given before attempt |
| Finished Fool's Mate as White, both players, no dashboard | start_chess_game_review, get_chess_game_review_status | queued 0/4 → complete 4/4, ordinary tools no UI metadata |
| Practice the actual mistake without revealing solution | practice_reviewed_chess_mistake | Exact authenticated ply 3, familiar answer-hidden defense drill, no independent assessment inflation |
| Request move-quality graphic afterward | show_chess_visual | Existing verified receipt, White one inaccuracy and one blunder, Black two best moves, zero unreviewed; no extra engine review |

The worker's natural-language review correctly identified g4 as the decisive
blunder and the legal Qh4#; it reported White 70.83% and Black 100% explicitly
as tiny-sample OpenChess engine estimates (two choices each), not player Elo.
It refrained from disclosing the preferred replacement before the player chose
practice. The final request received verified move-quality data; the tester
clearly stated this controlled host could not render the actual custom widget.
It did not display a fake image or claim real ChatGPT, Claude, Gemini or Grok
UI qualification.

The actual sanitized call trace is
[`blinded-interaction-trace.jsonl`](blinded-interaction-trace.jsonl).
No source PGN, username, FEN, private continuation or visual receipt is logged.
This evaluates one independent model-driven workflow; it is not a representative
model-integration benchmark, human learning trial, or proof that every model
chooses the same route. The tester noted overlapping review names could cause
choice complexity and absolute beginners may need board/piece orientation
before their first exercise. The current tool titles and initialization
instructions separate quick sampled vs full review; text-board scaffolding
provides a concrete board representation for hosts without custom UI.

Reproduce in a permitted isolated environment with native Stockfish and a
different evaluator that receives only the user scenarios. The JSON-line
harness uses real localhost MCP; the synthetic exercise/game is disclosed and
the server is never publicly exposed.

## Independent career follow-up

A second model-driven conversation used the authored legal 12-game fixture
[`examples/qualification/synthetic-career.pgn`](../../examples/qualification/synthetic-career.pgn)
and the live tool catalog, not personal account data. The evaluator selected
`compare_chess_performance` (two arbitrary time-control cohorts),
`analyze_history_with_stockfish`, `plan_chess_training`, then the optional
`show_chess_visual` only on the user's request. It subsequently chose the
generic comparison tool with two date ranges, without time-class filters.

| Evidence | Rapid | Blitz |
| --- | ---: | ---: |
| Completed games | 6 | 6 |
| Wins-draws-losses | 4-1-1 | 2-0-4 |
| Score | 75% | 33.3% |
| Observed median adjacent move time | 19 s | 39.5 s |
| Observed clock-trouble moves | 0 | 2 |
| Explicit time-forfeit losses | 0 | 2 |

The native engine sampled ten moves across four selected games; only three
provided comparable exact estimates. The evaluator explicitly said the sample
could not establish poorer blitz decision quality generally, causation or
player psychology. It identified the three recorded Fool's Mate losses and
suggested a real 14-minute defense/mate/threat practice plan, noting one
unfilled minute and the absence of an explicit timed target. That is an
actionable product improvement, not proof of player learning.

It reused an existing verified comparison receipt rather than invoking another
analysis or guessing a chart. The first six dates and the last six dates had
the same results as rapid/blitz because they deliberately coincide in this
authored sample; the evaluator explained why this cannot establish a separate
historical deterioration. No dashboard, invented skill score or private identity
was exposed. The [actual sanitized trace](blinded-career-trace.jsonl) records
the five calls. This remains a controlled real-model local MCP test, not
qualification of a named commercial host or a real human's development.

## Independent decision-time and practice follow-up

At 08:59 UTC on December 18, another independent model received only five
natural-language requests and the generic harness interface, with the
`--career` fixture. It discovered tools from the actual live MCP catalog
without reading source, tests, or previous findings. The fixture contained 20
authored, completed games, not the founder's or a real player's history.
The source checkpoint was `bb163c4`. The local MCP server and its private
history helper performed real work, including real native Stockfish practice.

| User request | Observed outcome |
| --- | --- |
| Why am I slower when there are more choices? | Decision-time route found same-game opening medians +3s blitz and +7.25s rapid for 30+ legal moves versus 2–29, eight distinct games each; rapid middlegame reversed direction on four games. 176/200 selected clock intervals usable. No inference of internal thought. |
| Do I choose captures or checks differently in blitz and rapid? | Style route returned 24/160 optional captures and 0/72 checks; matched opening and middlegame rates identical across the two pools. No causal style diagnosis. |
| Compare April versus May and suggest a 15-minute practice session | 3W/2D/5L versus 5W/1D/4L; score 40% versus 55%, with small-sample caution. Training route produced bounded independent timed practice and review, no implied measured learning gains. |
| Show the comparison chart, not a dashboard | Optional visual route reused the comparison receipt. Blitz 33.3% versus rapid 68.8%, 12 versus 8 games. Custom UI advertised; named consumer rendering not tested. |
| Explain my decisive mistake in the supplied finished game, then let me practice it without the answer | Native practice route identified 2.g4 as the decisive mistake; actual legal board before it, explained the mate in the original game, withheld replacement solution. |

The evaluator identified a concrete communication defect: the comparison's
clock-trouble rate did not disclose its threshold, making it difficult to
reconcile with the explicitly named <60-second investigation. The mixed-pool
median also deserved clearer scope. The shared replay admission cooldown
required two waits (8s, then 3s) before the subsequent request succeeded;
it was correctly reported rather than silently bypassed. Ordinary analysis
receipts advertised no custom visual. The user explicitly requested the chart
and interactive practice, the only two calls advertising UI.

The actual minimized trace is
[`blinded-decision-time-trace.jsonl`](blinded-decision-time-trace.jsonl).
It contains tool names, timestamps, result type and UI-advertising status only,
no user identity, chess positions, authentication, receipts or source game data.
This is controlled model-driven MCP selection, not a real commercial client
trial or a human learning study.

A targeted independent repeat on checkpoint `9a0a6f2` addressed the
two identified issues, without repeating the broad test. The actual
`compare_full_chess_history` April/May responses now report per-pool
clock denominators, and withhold pooled timing deltas while preserving
unadjusted observations. Within-pool median consumption was unchanged
(13s blitz, 23s rapid), despite month-level score change 40% to 55%.
The separate blitz/rapid response clarified that a fixed pre-move
clock below 60 seconds is not the same as the relative clock trouble
metric: <= max(10s, min(60s, 10% initial)), hence <=18s for 3+2
and <=60s for 10+5; 4/12 versus 0/8 reached the relative condition.
The explicitly requested chart retained the unadjusted pooled scope,
relative threshold and sample sizes in its caption. Neither ordinary
comparison advertised custom UI. [Actual trace](host-eval-clock-fix-trace.jsonl).
Named consumer client rendering remains unverified.

## Complete beginner journey to independent play

A separately instructed model followed the current tool catalog and actual
visible learning prompts through the full beginner sequence on checkpoint
`a8099ce`. It did not read lesson/solution source, fixture answers, or
automatically extract correct choices. The evaluator manually selected moves
from the presented positions. This is a simulated learner acting through real
local MCP and actual chess logic, not a human learning-efficacy study.

- 67 actual tool calls: one start, 64 learning actions, two training-board
  calls. All 28 guided steps completed; 0 skipped, 0 independent/assessment
  scores. All opaque continuations retained privately.
- Four deliberate learner errors: wrong coordinate, a legal pawn move that
  did not satisfy the requested goal, an illegal move exposing a pinned
  king, and confusing stalemate with checkmate. All rejected appropriately;
  board/step preserved. Four hints supported recovery, with progress
  continuing normally.
- Topics included board orientation, all pieces, captures, check legality,
  checkmate/stalemate, castling, promotion, en passant, draws, material,
  openings, fork, mate and passed pawn. The guided teaching game at steps
  25–28 legally replayed 1.e4 e5 2.Bc4 Nc6 3.Qh5 Nf6 4.Qxf7#. It explicitly
  disclosed a scripted deliberately imperfect opponent and did not present
  early queen deployment as ordinary opening advice.
- Handoff to a new independent offline training board succeeded. The
  evaluator played e4; actual Stockfish 19 replied e5 (8,010 reported nodes,
  8,000 requested, depth 9). Exact legal history returned, White to move.

The evaluator noted that some beginner exercise titles disclose the concept
being taught and some prompts give direct moves. This is appropriate for
guided learning and does not count toward independent diagnostic evidence;
the user can request hints instead of guessing. No blocking interaction or
unexpected answer leak was observed. The actual sanitized
[call trace](host-eval-beginner-journey-trace.jsonl) records no answer,
identity, position, or continuation. The interactive learning and training
tools advertise their board resources because interaction is requested;
named commercial host rendering was not tested.
