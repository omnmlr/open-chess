# Same-root WDL saturation signal: frozen design (research only)

This experiment does not alter move labels, accuracy, skill assessment,
hosted behavior, operator budgets or calls. Existing classification can be
correct under its stated self-play model while hiding a finite evaluation
change when that model is saturated. This separate signal highlights a
possible review-worthy change, not the player's practical probability.

Freeze before ledger/private replay: require validated chronological same
root, more than one legal mover choice, distinct legal compared moves,
nonterminal root and outcomes, two exact CP and mover-perspective WDL
receipts at equal achieved depth ≥5, and consistent CP/WDL ordering. Never
promote a mate or a mate-distance change; no numeric result from bounds,
missing scores, reused moves, or wrong perspective. Position history is
used only for lawful validation and automatic terminal facts. Never infer
or substitute an opponent reply.

Using #70's already-pinned independent reference, clamp CP to
[-1000,+1000] and use the fixed index 1/(1+exp(-.00368208*CP)).
Compute Stockfish expected points as (2*win+draw)/2000, exactly at each
closed 1% extreme (both estimates ≥.99 or both ≤.01), require CP to have the
same sign as that extreme, and emit evidence only when the index drop is
at least .10. The 1% criterion is a deliberately narrow design definition
of near-degeneracy; 10 index points borrows a round materiality boundary
from the present review protocol (it does not equate the index to WDL).
Neither was fitted or chosen by searching a classified game. No thresholds
are calibrated and no rate is a human win likelihood. A floor flag means
the engine was already highly disfavored and is not coaching advice; a
ceiling flag indicates finite evaluation deterioration without claiming a
tactical cause, win thrown away, or changed expected result. Cause is
unconfirmed; independent legal tactical proofs may be available elsewhere.

Public ledger replay is numerical coverage only; sanitized rows cannot
independently revalidate move and history identity. The full helper checks
that binding. The ledger is a previously analyzed, selected licensed
annotation cohort, not a new holdout, and its absence of a glyph is not an
error negative. Private game anchor comparisons remain private. No
provider parity, precision/recall, publication-default or release claim.

## Reproduce the first ledger audit

Run `node --test test/wdl-saturation-evidence.test.mjs` and
`node research/game-review/audit-wdl-saturation.mjs` (no engine,
network or private fixtures). The script verifies the ledger hash.
On 35 games and 2,005 local rows, 1,011 distinct non-best rows with
existing classified eligible evidence entered the numeric gate; 32
were flagged (14 ceiling, 18 floor, all previously Excellent). Another
202 lacked equal achieved depth, 41 lacked exact CP+WDL, 622 did not
meet the same-sided saturated tail and 114 were below the fixed signal.
31 flags used a retained common exact frame and one used finals.
Where source glyphs exist: among ceiling flags, five Blunder, seven
Mistake, one Inaccuracy; among floor flags, eight Blunder, seven Mistake.
The remaining one ceiling and three floor rows had no observed glyph
(which is not a verified negative). These are coverage counts under
chosen gates, not error rates, classification gains or a call to ship.
