# Stage 2: adaptive assessment selection experiment

**Status:** candidate-only, pure policy and regression transcript, no service integration. Base: diagnostic PR #50 at `2b9462ad9493915b1d184f9c84a0e45f69899ea5`. Command: `node --test test/adaptive-assessment-policy.test.mjs`.

## What the existing authored bank can measure

The pinned bank has 15 foundation questions and 43 focused questions, 58 by authored (domain, family). The table below is inventory, not counts of independent observations or comparable psychometric items. The policy still removes known repeats and board equivalents.

| Domain | Tier 1 | Tier 2 | Tier 3 | Observable scope |
|---|---:|---:|---:|---|
| Board, pieces, basic legality and draws (combined) | 14 | 0 | 0 | Rules, legal moves and recognition |
| Mate recognition/short mates | 3 | 0 | 0 | Specific mate examples, not all calculation |
| Defense | 0 | 3 | 0 | Authored defensive move problems |
| Tactics | 0 | 4 | 0 | A small set of verified motifs |
| Calculation | 0 | 0 | 4 | Four authored items, including bounded mate-in-two examples |
| Threat recognition | 0 | 3 | 0 | Chosen concrete threats, not overall awareness |
| Positional play | 0 | 5 | 0 | Authored positional choices |
| Opening | 3 | 4 | 0 | Recognition or exact positions, not repertoire play |
| Exchange/material | 1 | 4 | 0 | Chosen tactical and exchange decisions |
| Endgames | 0 | 4 | 6 | Bounded verified endings |
| Time management | 0 | 0 | 0 | Unmeasured here; practice target timers and service elapsed times are not independent clock skill |

For move-associated items, a declared mate-in-two proof gets the calculation domain instead of being counted again as a mate item. A diagnostic that requests one full line cannot be promoted based on a half-solved first move; this experiment does not extend the present evaluator’s response contract or claim that every calculation item grades a complete line.

## Selection and evidence

- A host-approved starting band is an authored challenge preference, never a mapping from Elo. Keep an already-presented item during clarification, interruption or budget exhaustion; its estimate has already been reserved. Expired or unknown session state stops with a reason, not a silent restart.
- Only terminal observations consume novelty. A valid scheduled or previous presentation/skip can make that family familiar even without a grade. Earlier guided or hinted exposure, later retries, duplicate families and same-topic identical move positions cannot be counted again as independent evidence. Records without explicit authoritative first-attempt, zero hints and independent status do not count. Exposure outside the service may be unknown. Unknown historical catalog IDs do not become evidence.
- In an authored topic and tier, two most recent distinct independent misses can suggest one easier candidate; two comparable successes can suggest one higher candidate if no recent independent failure at the higher band contradicts it. This is a routing policy, not calibrated difficulty or a claim of mastery. Lower-tier successes cannot jump two bands. Hard misses do not imply low-band failure.
- Prefer breadth of this session’s offered topics, then deterministic domain order. Prefer an available target tier fitting the remaining estimate; fall back to the original challenge tier if appropriate. An experienced learner may encounter an adjacent non-introductory tier only when their chosen anchor tier has zero authored coverage in that domain. Familiar exhaustion is not a reason to jump levels. A beginner facing a domain with no foundation inventory is not automatically pushed to tier 3.
- Return only private routing state from the new module; no evaluator answers, correctness, category labels, or rule reason should appear in active terminal error/learning step payloads. Completion-only report explicitly distinguishes unknown from observed and from repeated comparable misses, without an Elo estimate. Cap a diagnostic at 12 terminal items and 120 minutes of declared study budget. Attempts/share of correct responses are descriptive only.

## Integration proposal and acceptance gates

The state owner supplies its current item, consistent budget/estimate reservations, and authoritative finalized chronological history, maps private output to the existing response, and preserves account version checks and legacy default onboarding/band behavior. Pending item state must remain in the service’s normal continuation; do not add a second user-facing token. Re-check novelty after restoring an older curriculum state; preserve already answered history without manufacturing grades. Do not pass policy internals through MCP PII/raw answers. Activation needs paired exact-revision isolated HTTP and account-store tests plus an actual named ChatGPT/Claude check; this file is not wired to any production route.

Synthetic transcript tests use the real compiled item bank. A valid test suite establishes deterministic eligibility, not pedagogical efficacy. The next needed evidence is a small within-subject reviewed set of resumed diagnostics for true beginners and experienced players; sample by topic, report exposure, refusals and qualifying observations, and add authored verified items for missing difficulty bands before drawing stronger coaching conclusions.
