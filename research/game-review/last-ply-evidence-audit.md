# Last half-move review: rules evidence is not a grading receipt

Code baseline: `ce5a8e85646249a8b7d399913d07180bfb55815a`. This checkpoint audits the current boundary; no runtime behaviour or scoring defaults change.

## Guard audit

- The position supplied for a last move is the legal **pre-move** root, not the game's completed destination board. In `analyzeSelectedMovesBatch`, both the full recorded move history and replay termination are checked. A same-root scored primary line matching the engine's returned move is required in the single-PV review path. A bare UCI bestmove without scored frames, a partial candidate pair, or an engine failure cannot become a premium scoring row. A terminal board after the played move is not a second search position or an imagined opponent move.
- `immediateTacticsAtRoot` enumerates legal immediate mates and explicitly ignores mating replies after a rule-terminal move. A missed available immediate mate can be a **flags-only observation** without comparison evidence; the **Miss grade** additionally needs meaningfully decreased comparable expected score and the operational threshold. The Scoring Frame alias `proved-immediate-mate` is a mixed-depth rescue using an actual exact mate receipt and a retained exact opposing-candidate measurement (not a score inferred from the terminal rule). The separate same-returned scored choice case can report zero **relative** deviation without exact absolute WDL, but not from an unscored bestmove.
- Forced means exactly one playable legal choice, never “leads to mate/draw” or “single catalog move.” Great/Brilliant require the existing alternative verification gates; a Brilliant designation additionally needs an observed voluntary, accepted sacrifice in a verified line. A mate on the next board has no opponent acceptance move. Historical resignation, time forfeit or agreement does not prove a board-terminal rule.

## Replayed aggregates and controls

| Retained holdout | Final selected / finished games | Received last-ply records | Accuracy eligible |
|---|---:|---:|---:|
| Narrow native | 96 / 96 | 96 | 91 |
| Broader native | 120 / 120 | 120 | 113 |
| Narrow depth repeat (subset, not independent) | 24 / 24 | 24 | 24 |

No final receipt in these samples was labeled Miss or Brilliant. The broader sample had two last-ply rescue rows tagged `proved-immediate-mate`, both Excellent with relative loss .004 and .0015 instead of the unclassified final frames. That status is **not proof that the actual final move delivered mate**, and the aggregate ledgers lack the actual terminal-rule annotation needed to audit coverage by mate/stalemate/resignation. Separate pinned mate benchmark evidence reported thirty proved immediate-mate omissions recovered at each tested budget with zero false-positive mate flags on thirty controls; it is not a last-ply-specific sample.

The compact receipt regenerates directly from the pinned anonymous ledgers and six synthetic no-frame classification guards, not a Stockfish replay. No new source downloads. The ten existing metrics tests also passed. The authored replay route below is available for a checkout with installed dependencies; this audit executor lacked chess.js / native Stockfish, so the new replay route wasn't independently run here. The fixtures use Fool's Mate, a one-move authored stalemate with a legal mating alternative, a previously verified knight underpromotion to dead material, and a repeated checking move copied from the repository's exact-history regression. No post-termination reply is authored.

```sh
node research/game-review/last-ply-evidence-audit.mjs | diff - research/game-review/evidence/last-ply-evidence-audit.json
node research/game-review/last-ply-evidence-audit.mjs --replay
```

## Remaining gap

No unsupported promotion from rules-only or no-frame data was found in this audit. When no candidate receipt exists, the premium page still cannot expose an independently validated terminal board **through the measured review lane**; report it via a separate explicitly rules-only view if needed, or leave the move unmeasured. Future full qualification should add one pinned same-root engine fixture each for played mate, stalemate, underpromotion-to-draw and automatic repetition, with per-ply source/terminal facts and exact authenticated denied/bounded/no-frame controls. The benchmark tables are historic subset observations, not current production, calibrated human labels or evidence of a better grading policy.
