# Player intelligence — method and reproducibility

OpenChess distinguishes **observed chess decisions**, **diagnostic evidence**, and
**unknown ability**. A host model explains the evidence; neither the name of a
chess account nor a successful exercise is proof of a human's identity or of
independent chess skill.

## What an estimate means

The skill profile presents fifteen dimensions: rules, tactics, calculation,
opening knowledge, positional understanding, defense, threat recognition,
strategic planning, exchanges, endgames, clock management, decision quality,
advantage conversion, pressure and consistency. Each contains the current
service diagnostic results, separate completed-game observations if available,
and a next practice suggestion. Missing evidence is unknown, not zero.

Only the first service-graded, unhinted diagnostic result for each recorded item
family contributes to a diagnostic estimate. Familiar, guided, hinted, ordinary
practice, repeated and archived snapshot totals do not improve it. Outside
assistance and familiarity outside the record cannot be observed. A one-move
choice on a proven mate-in-two is evidence of finding its candidate move, not
demonstration of the player's mental calculation of every defense. Other
diagnostics are criterion-specific legal or verified choices, not a validated
psychological instrument.

For k correct among n comparable items, report k/n and a nominal Wilson 95%
interval, following the [NIST technique](https://itl.nist.gov/div898/handbook/prc/section2/prc241.htm).
With n >= 3, a weak symmetric Beta(1/2,1/2) model gives the one-step posterior
predictive probability (k + 0.5)/(n + 1). It avoids assigning certain mastery
after a few successes or certain failure after a few misses. Display the
denominator and interval; below three items do not display the prediction.
Under ten observations the status remains limited. Difficulty bands are
author-assigned ordinal task classes, not calibrated item parameters. The
prediction assumes the next item comes from a similar mix; Wilson intervals do
not account for item selection, correlations, hidden help or selective retries.

This is not an Elo estimate, population percentile, latent skill scale or
overall ability score. [Glicko](https://www.glicko.net/ratings.html) measures
head-to-head relative performance with rating reliability. A multidimensional
item-response model would require a diverse response matrix of calibrated
items across independent participants (e.g. the [Rasch measurement
framework](https://eric.ed.gov/?id=ED415281)), equating across difficulty,
retest reliability and evidence of transfer. Neither a public puzzle's
difficulty nor a provider's pregame rating supplies that response matrix.
Consequently we do not relabel the observed diagnostic fraction as chess Elo,
or manufacture a number for an unsupported domain.

When actual diagnostic observations accumulate, the calibration diagnostic
predicts each future first-family observation from strictly earlier outcomes
with the same topic/difficulty. It compares the shrunk prediction, raw earlier
rate and constant 0.5 using binary Brier score, alongside reliability bins.
Tied timestamps predict before updating; no future leakage. No result is
described as population calibration. Progress compares earlier and later
distinct item families only within recorded topic/difficulty. Success on
unmatched sets or after practice does not prove a causal learning gain.

## Comparing completed games

The general comparison accepts independent left/right filters: UTC period,
source, time class, rated state, exact opening label/ECO, color, absolute
opponent rating bounds or opponent-minus-player bounds. Multiple filters
intersect. Cohorts can overlap; bounded replay comparisons count exact shared
game IDs. Archive aggregate comparisons do not invent overlap counts.
Unknown ratings or dates cannot match a requested bound. A phase limits move
measurements (opening/middle/endgame) while wins, losses, draws and score
remain whole-game results. Existing rapid/blitz analysis is retained for
compatibility, not a dedicated required user workflow.

Within one rated provider/time-class pool, the logistic score reference
E=1/(1+10^(opponentMinusPlayer/400)) provides context for observed results.
Draws are half a point. This is an explicitly identified mathematical baseline,
not a claim that the platform uses exactly this expected-score mapping, and
not a probability of human victory. We report observed minus expected score
only across two cohorts within the same single rated pool; never merge raw
ratings across source/time classes or treat unknown PGN ratings as verified.

Game-derived patterns report direct legal SAN capture/check frequencies,
castling by move ten in standard-start games that reached twenty plies,
low-material phase reached, distinct opening labels, score by color, and
recorded clock pressure. Each has its actual denominator and does not infer
psychological personality or strategic intent. Repeated measured misses
(e.g. verified immediate mate opportunities, explicit flag losses, exact
engine score-loss decisions) feed practice suggestions. Diagnostic practice selection ranks the conservative Wilson lower bound on observed miss probability rather than raw miss counts, which favor frequently sampled topics. No tactical motif is
inferred from a centipawn loss alone.

## Reproduce the evaluation

Run the deterministic test and simulation locally:

```sh
node --test test/player-intelligence.test.mjs test/career.test.mjs
node scripts/evaluate-player-intelligence.mjs
```

The seeded heterogeneous Bernoulli simulation (256 synthetic learners, twenty
items each, common topic/difficulty, 4,352 strictly future predictions) gave
Brier scores 0.203361 for the shrunk estimate, 0.208294 for the previous raw
rate and 0.25 for constant half. This demonstrates the smoothing behavior in
the stipulated synthetic model; it neither demonstrates real-player learning
nor estimates real population calibration.

A separate genuine public-game validation reused the independent qualification
reviewer's authorized standard completed NDJSON export from
[Lichess's public user API](https://lichess.org/api#operation/apiGamesUser),
account thibault, with clocks, opening metadata and one completed PGN per row.
The capture's SHA-256 was
02c1b82ee045c96ca667dae1d23788a451db46770455f61d255848075402e8f1.
No raw player records were committed. Reproduce on the same lawful snapshot:

```sh
node scripts/evaluate-player-intelligence.mjs path/to/captured-250.ndjson thibault
```

On December 18, 2026 (UTC), all 250 completed standard games replayed legally,
zero rejected, 8,747 selected-player moves and 8,495 estimated adjacent clock
intervals. The reviewer independently counted 2,471 forcing moves and
150/239 eligible opening castlings. The report computed 101/250 games reaching
the low-material phase and 115 distinct opening labels. White (126 games)
scored 48.8%, Black (124 games) 52.8%; nominal score intervals overlapped.
Opening time was median 3 seconds in both groups (1,105 and 1,097 valid clock
intervals). The +100-or-more opponent rating gap cohort (13 games) scored
23.1%; the -100-or-less group (21 games) scored 81.0%, with wide uncertainty.
No engine searches or diagnostic grades were manufactured for this account.
The aggregate evaluation (including three legally replayed cohort reports)
took about 2.2 s locally after the snapshot was available, final report
70,682 bytes. This is not a latency guarantee or an entire career.

A chronological held-out result-model check used 223 rated games after ten
earlier observations per same provider/time pool, with ties held out together.
Mean squared **game score** error was 0.224250 for fixed logistic pregame
ratings, 0.239945 for an earlier same-pool empirical mean, and 0.233184 for a
constant half baseline. Those results justify keeping the logistic reference
as an interpretable descriptive comparator on this sample, not a guarantee of
generalization to other players or an empirical calibration of the diagnostic
skills. Draws are scored 0.5; this is not binary win-probability Brier score.
The tests also exercise real service diagnostic grading, malformed cohort and
receipt rejection, duplicated family suppression, no score for sparse evidence,
and a known synthetic rapid/blitz and phase ledger.

## Integration boundary

Use buildPlayerSkillProfile only on trusted reports generated by the service
for the current authenticated profile or explicitly scoped completed-game
selection. Do not define a tool accepting client-provided aggregate grades.
The bounded replay cohort adapter deliberately reuses normalized legal
replays; for a larger persisted collection compare two exact archive aggregate
reports with compareCareerReports, and sample engine work separately.

