# Context-sensitive coaching: design rationale and evidence boundaries

## The distinction that matters

An engine evaluation is evidence about chess, not a recording of a person's thought process. A lost game may end on the clock even when the decisive error occurred much earlier. Conversely, a competitive or favorable terminal position deserves investigation of practical clock use. Neither the terminal result nor a long think by itself demonstrates a coaching weakness.

Separate four questions: (1) what was objectively available on the board, using legal moves and bounded engine evidence; (2) what happened in the game, including the later trajectory and clocks; (3) what might be difficult for a human, which requires separate empirical validation; and (4) what intervention, if any, is supported across several independent opportunities. Keep retrospective outcomes separate from evidence available before a decision. A coach may give credit for a sound choice and withhold judgment about time allocation rather than turn every long move into a negative lesson.

## Private reading and independent research

The following books were consulted in privately supplied editions. No source passages, diagrams, problem positions, scans or manuscripts are included in this repository. Book page locators are bibliographic references, not licensed datasets. These are interpretations used to motivate independent engineering, not claims that the authors endorse the product.

| Reference | Design implication |
|---|---|
| Dan Heisman, *The Improving Chess Thinker* (2009), ch. 10–12, pp. 143–185 | The number of legal moves and engine gap do not measure difficulty. Examine possible replies; evaluate clock use with the actual position, and separate independent decisions from guided exercises. |
| Dan Heisman, *A Guide to Chess Improvement* (2010), §§1-2, 1-3, 3-2, 5-3, 7-3–7-4 | Study real games, including earlier mistakes forgiven by subsequent opponent play. Protect substantive game practice; exercise safe conversion and threats in context. Clock allocation is situational rather than a fixed elapsed-time threshold. |
| Axel Smith, *Pump Up Your Rating* (2013), chapters on calculation and training, pp. 165+, 347–351 | Build a recurring mistake list from concrete games, with targeted practice and subsequent review. Long decisions require individual examination; not all should be shortened. |
| Willy Hendriks, *Move First, Think Later* (2012; complete 255-page PDF examined), pp. 122–126, 179–186 | A decisive moment visible in hindsight is not necessarily a moment a player could have anticipated. Strong engine selections do not establish human attainability; avoid universal thinking scripts. |

Smith and Hendriks differ in how much explicit thinking technique should be taught. Heisman's thought-process diagnostics and Hendriks' emphasis on practical chess patterns motivate a balanced approach: concrete position evidence first, selective prompts as hypotheses, and verification by unseen independent decisions rather than self-reported understanding. No universal play/practice ratio is implied. Start with a manageable routine and adapt to the learner.

## External evidence and competing approaches

- Anderson, Kleinberg & Mullainathan, [Assessing Human Error Against a Benchmark of Perfection](https://arxiv.org/abs/1606.04956) (KDD 2016): tablebase-grounded trials offer a particularly useful distinction between preserved and lost game-theoretic outcomes. The authors found difficulty-related features informative beyond skill/time. Their studied endgames do not establish a universal predictor for middlegames or a particular user's subjective difficulty. Use tablebase evidence when available and avoid turning a small centipawn difference into definitive failure.
- Van Harreveld, Wagenmakers & van der Maas, [The effects of time pressure on chess skill](https://pubmed.ncbi.nlm.nih.gov/17186308/) (2007): skill differences predicted outcomes less under faster controls in their two studies. This supports treating time control and available time as context, not diagnosing a person from a count of flags.
- [Time Spent Thinking in Online Chess Reflects the Value of Computation](https://pmc.ncbi.nlm.nih.gov/articles/PMC12553403/) (2025): computation can have value despite its time cost. Assess situation-specific alternatives and subsequent clock pressure rather than endorsing a blanket rapid-decision rule; this is a design hypothesis, not a per-move causal estimator.
- [Maia-2](https://arxiv.org/abs/2409.20553) and [Maia-3/Chessformer](https://arxiv.org/html/2605.19091v1): human move distributions and engine choice are different tasks. The project's own [native policy experiment](maia-fresh-policy-results.md) and [negative rating-proxy experiment](maia-rating-proxy-results.md) are preserved. Do not rebrand a likelihood as an ability, calibrated puzzle difficulty or human win probability. The optional local Maia engine remains separate; the current consumer memory/CPU budget does not qualify an extra model runtime.
- Bhaskar, Cheng & Chen, [Queen: Language Models that Play Chess and Explain Their Moves](https://arxiv.org/abs/2610.03695) (2026): the authors combine a chess encoder with a language model and evaluate explanation correctness, tactical substantiation and fluency. Their reported results are not OpenChess measurements. A 4B model is not a sensible dependency on our existing constrained EC2 instance. Independently apply the useful principle: verified candidate, legal reply/variation and position-specific explanation, with actual board facts supporting any claim. Preserve the engine/host distinction, do not train or copy a proprietary implementation.

## Engineering hypotheses to evaluate

1. Use a recent, explicitly dated window for current coaching where enough games exist; expand transparently for sparse activity. Career totals and recent findings are different questions. Report eligible vs analyzed games/moves, time-control pools and unmeasured records.
2. For flag losses, evaluate the *actual* position when the clock expired. Separate favorable, competitive, unfavorable and unknown bounded evidence. Prioritize these terminal positions within existing engine caps; do not treat the count of flags as a diagnosis. A bounded negative estimate is not proof of forced loss except genuinely proved terminal/tablebase cases. Examine earlier changes before recommending clock or conversion practice.
3. For long thoughts, join genuine consecutive same-player clocks to exact move positions. Look at alternatives, concrete threats, actual chosen quality, remaining time and earlier/later history when known. Credit sound play; abstain about the player's subjective thought or necessity of the time. Do not label a forced move "easy" from legal count alone.
4. Use repeated, independently measured relevant opportunities to motivate a practice hypothesis. Present one to three priorities with concrete examples, positive counterexamples and actionable, modest follow-up. Never guarantee rating improvement or infer internal thought from PGN.
5. Supply the assistant with exact ply and legal pre-move board context; distinguish the original game link from a replay of the exact position, and distinguish actual from hypothetical moves. Prefer validated provider navigation or legal replay; don't invent deep-link syntax.
6. Test old and new behavior on held-out completed games and authored edge cases, reporting abstention, false-causal-advice incidence, opportunity coverage, positive evidence and latency. An independent AI reviewer is not a qualified human coach. A human review and true learner transfer trial remain separate gates.

Thresholds and heuristics in code must be reported as engineering definitions and subjected to stability checks. These sources do not supply a calibrated individual clock-diagnosis classifier. No external API, model purchase, or new deployment resources are justified by this design.

## Archived clock examples

An archived long-think example counts legal choices from its verified pre-move board, just as a direct career report uses the analysis receipt's legal count. A forced reply is reported with its observed clock consumption but does not earn move-choice credit. Multiple legal choices are not evidence of human difficulty; a sound choice can earn credit without implying the time spent was necessary. The original game URL remains separate from the exact-position FEN link: the latter shows that board, not the original move timeline or repetition history.
