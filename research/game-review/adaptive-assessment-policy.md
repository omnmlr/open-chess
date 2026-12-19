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

## Stage 3: local-only integration candidate

Separate follow-up based on the pure-policy checkpoint. The shipped/default surface is unchanged: hosted consumer MCP and account MCP do not advertise any adaptive option, and local MCP also omits it unless the operator opts in. No external assistant or credentials were used in these checks.

- **Operator opt-in:** `OPENCHESS_LOCAL_ADAPTIVE_DIAGNOSTIC=1 node bin/openchess.mjs mcp`.
- **Per-session opt-in in that process:** `start_learning` with `{"mode":"diagnostic","diagnosticLevel":"intermediate","focus":"material","minutes":6,"adaptiveDiagnostic":true}`. The same local tools `advance_learning`/ `resume` continue normal interactive steps; this does not add a second assessment tool or affect ordinary fixed sessions. The assistant must retain the latest private continuation, not ask the learner to manage it.
- **State and revision:** the adaptive continuation has a distinct envelope and policy version. The disabled or legacy service rejects it, even when configured with the same key. A compatible enabled service can still use prior fixed continuations. Both ordinary curriculum revision and adaptive authoring metadata (item type, topic, family, difficulty, estimate, proof depth, etc.) must match for adaptive reuse; bump the adaptive policy version if future logic changes how adaptive sessions interpret durable state. Opt-in is limited to the normal anonymous expiry, never the long-lived account state option.
- **Judgment and consistency:** only the service’s verified chronology and familiarity flags can inform adaptation. External token replay/copy can fork an anonymous record: scores are descriptive for that lineage, not a globally authoritative account, user identity, assurance of independent performance elsewhere, or an Elo estimate. A stable `OPENCHESS_LEARNING_SECRET` is required to resume across local process restarts; tests used only a disposable fixture key. That is not hosted authorization.
- **Separation of novelty and scoring:** after 245 newer terminal interactions evicted the original actual first attempt, its previous score was no longer counted, but the exposure was still retained and that item and family could not be reused as fresh. Known exposure stays separate from the capped chronological score history; when verified private-position inventory is incomplete, do not select uncertain board questions as unseen. No permanent database, token lookup service or real player archive is required.
- **During a session:** only one new item is selected after a recorded response and explicit next action. A restart or clarification does not pick another item or score a response. Adaptive total is unknown until completion; at most 12 questions and the requested estimate budget apply. No private routing rationale, raw input, solution, grading flag or per-item correctness is returned during active or feedback steps. The next item's selection may be affected by earlier evidence, as in any adaptive assessment.
- **Verification:** `node --test test/adaptive-assessment-local.test.mjs test/adaptive-assessment-policy.test.mjs test/diagnostic-conversation.test.mjs test/assessment-expansion.test.mjs test/account-learning.test.mjs` passed 24/24. Actual SDK stdio launched the repository CLI, checked advertised opt-in/default tool schemas, triggered safe ambiguity recovery, restarted with a fixed synthetic key, recorded two verified incorrect answers, and selected the easier unseen follow-up with grades withheld until completion. Separately the pinned older release `5ff89f197a41df71ee8ab188f81ed388e5f53805` rejected the new envelope, and the enabled candidate resumed an ordinary continuation emitted by that release. No named external host, real account, hosted auth, production release, or pedagogical efficacy qualified.

### Duration and unfinished transitions
A comprehensive diagnostic without a level retains the legacy 57-item route
(140 authored minutes at a requested 15). That setting is not a duration
guarantee. An explicit foundations/intermediate/advanced level at 15 plans
13/7/5 fixed items totaling 15/14/15 authored minutes. The opt-in adaptive
all-skip paths deliver 12/7/5 items totaling 15/14/15 authored minutes.
These are design estimates rather than measured learner time or a timer.
The adaptive final count depends on actual answers and never exceeds the
budget and item cap. For a conversational quick diagnostic, select a known
level and explain the time as a plan. Do not promise a time-bounded legacy
full diagnostic or assign a tier from an unvalidated Elo conversion.

Until adaptive completion, cross-mode carry is blocked centrally. Continue
using the same latest token to finish (including skipping if desired), or
start separately without carrying the incomplete session. Evidence and
planning endpoints cannot reveal its interim score; completed results
may be carried normally. Old non-adaptive carry remains unchanged.
