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
