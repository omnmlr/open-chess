# Independent annotated reference comparison (predeclared)

**Status before any new engine scoring:** frozen sample, offline selection and method-only inspection. Goal: test whether independently derived Lichess-style loss/accuracy broadly agrees or disagrees with the product's bounded same-root estimates; neither is chess truth, human rating or the other platform's proprietary analytics. No fit, calibration, threshold changes, model training or tuning on these outcomes.

## Reference sources and pinned methodology

- [Lichess Accuracy documentation](https://lichess.org/page/accuracy) explains logistic cp conversion and the exponential accuracy curve followed by volatility-weighted and harmonic averaging. Its [open database](https://database.lichess.org/) documents CC0 standard monthly games and White-perspective historical Stockfish post-move PGN eval tags. About 6% of games are annotated; analysis/version/depth/timing are not available from these fields. They are not a representative sample.
- Exact [Lila commit 9cf06b...](https://github.com/lichess-org/lila/blob/9cf06b07014e8f741ede548dca4be8625cac5f98/modules/analyse/src/main/AccuracyPercent.scala), file blob a46b4e6d9d80a100c2a617db8bbc558bcec918d5, documents precise constants, one-point uncertainty bonus, clamping and windows.
- Its declared scalachess 18.1.1 dependency [4bba462...](https://github.com/lichess-org/scalachess/blob/4bba46262eeac56734b1037f63e802aeaab13146/core/src/main/scala/eval.scala), blob e318e5ed9218140b37c344796592b18955d0e04d, confirms cp clamp ±1000 and mate sign handling.
- The same Lila revision [analysis record](https://github.com/lichess-org/lila/blob/9cf06b07014e8f741ede548dca4be8625cac5f98/modules/tree/src/main/Analysis.scala) uses a recorded initial score when available, else its [legacy initial](https://github.com/lichess-org/lila/blob/9cf06b07014e8f741ede548dca4be8625cac5f98/modules/tree/src/main/eval.scala) is +15 cp. These PGN prefixes preserve post-move evals, not the initial score. Do not silently treat it as observed.

Use an independent mathematical implementation, not a copy of Lila source. Convert source pawn values to cp, clamp to [-1000,1000], map nonzero mate sign to corresponding ±1000 cp. For source mate zero infer sign only if legal board is exactly checkmated: White to move loses, Black to move loses. If not rule-proven terminal mark score missing. Never impute absent annotation from result, even at checkmate. Use verified legal side-to-move and source White POV; mirror White probability on Black moves.

Reference logistic win% = 100/(1+exp(-0.00368208*cp)). Let D=max(0,mover-before minus mover-after) percentage points. Independently derived Lichess-style move accuracy is 100 if D=0, otherwise clamp(103.1668100711649*exp(-0.04354415386753951*D)-3.166924740191411+1,0,100). Exact constants and bonus are sourced above; no reproduction of official server output is asserted.

For secondary game-style scores, use volatility windows of size clamp(floor(number of evaluated covered plies / 10),2,8) over contiguous observed post-move sequence preceded by explicitly assumed +15 cp. Weight each window by population standard deviation of its win% values, clamped 0.5–12; prepend first window w-2 times. Weight matched per-side move accuracies by aligned window and average this weighted arithmetic mean with harmonic mean; zero accuracy maps to zero harmonic mean (conventional limit). Secondary sensitivity uses initial 0 cp and sample standard deviation. Actual initial score, scalalib numeric edge semantics and historical engine are unobserved; report these as independently derived Lichess-style scores, never official exact values. For missing final annotation use the covered prefix; never bridge a missing interior or invalid mate-zero value. If a segment cannot be covered, report unavailable rather than filling it.

## Frozen sample

Already retained local prefixes (no new download or provider request): three exact compressed 1 MiB range prefixes and decoded bytes for July, September, November 2026, hashes in selection.json. Reverify both prefix and decoded hashes, split game frames and cross-check old source frame keys. Exclude every prior pilot game and every normalized name among the 734 prior players. Broad study used different 2025 dates (no same-game overlap; no assertion of player disjointness against its raw data).

Eligibility: rated standard-start, legally replayed completed blitz/rapid, 18–100 plies, each pregame source rating 600–2600 and gap ≤400, no explicit bot title, abandoned/infraction or nonstandard initial position. Every ply except optional last must have one unambiguous source eval tag, attached to matching SAN and actual legal ply. No rating or source evaluation value used to select beyond coarse rating strata and presence/coverage. Group by month × pool × mean rating band (600–1599,1600–2600) × length (18–34,35–69,70–100); choose one lowest SHA-ranked candidate per cell excluding identities already selected. Empty cell stays vacant, no backfill. All game and normalized player identities globally disjoint within this cohort. No raw names/IDs/FENs/SAN/PGNs or exact ratings in published manifest; source frame index and SHA key permit reproduction against exact public input without publishing identity.

Selection executed once before engine work: **35/36 cells, 70 distinct players, 2,005 legal played plies, 1,996 actual tagged post-move positions, 1,961 potential adjacent eval pairs** (before malformed/terminal checks; nine games lack final source annotation). First ply has no source initial score; primary comparisons exclude it. Vacant cell July/high-rated rapid/short. Frozen selection row digest 0195a24effcc54878b5125d77a4bd2b3c8e6e95ebe970da2efda4fd4245adcbd. Exact JSON SHA256 42ab1b93161a0c3316f23e01a607f038fd7a192d94d711765733cc46eeb5c9d0. Executable selector SHA256 13bcaae3c9ae89c19690fe4fe1565d3f52546374f78ef0d86ddcbd6bfe740fbe. No new engine work executed during selection. Parent explicitly controls compute start/budget after separate 480-game run concludes.

## Scoring & outputs predeclared

Pin product source to actual checkpoint 71aab2101c73f1afcf8faa6c535569a35fa9a89a:
- engine SHA f8b2835f6435c902510621810df0b5447029356271fb3a179f579c1d34860483
- consumer-advanced-analysis SHA a67ade304639128dc1a6180d8c4674139ad969ac652793a593bea13ae63e0418
- review-metrics SHA 5d6c0c4bfd54efb1354fce423b2a0131da7ff209b6eaba9d132140eece9b4fe8
- history SHA f6e60da3fff4ef2fd40dcb9d8a37e38874c798d924233528a1884b8427bb0c44
- rules SHA 06bb611c562c780b96a0a914a8b9c2d9678536edd071fdc34a4377a50d71dd69
- Stockfish 19 SHA 0f83d24cc46d2c66c60f16001af5444873bc112b7d028594513426894c12da19

Proposed budget: 8,000 requested nodes per same-root search, all 2,005 played decisions (max 4,010 searches, ≈32.1M requested nodes worst case; engine reuse for identical returned choice permitted). Existing analyzeSelectedMovesBatch in chunks ≤8, historical PGN replay from identical root, exact evidence/common frame and immediate mate proof using shipped reviewer/metric functions. Report failed/incomplete searches and no outcome-driven replacements. Higher-budget repeat, if authorized, must be selected before viewing disagreement results or clearly designated exploratory control; not part of primary comparison.

Primary per-move comparison conditional on both source adjacent observed position evaluations and local metric eligible (non-forced, comparable or exact returned-choice zero relative loss). Report total attempted, measured, forced, source-only, local-only, complete matched coverage, and breakdown by source mate/cp type. Measure signed and absolute loss gap between reference D/100 (calibrated from source evals using separate win% definition) and OpenChess expected-score loss (Stockfish WDL expected points), rank association (Spearman), equal-game bootstrap (1,000 draws fixed seed) with sample-size and game clustering caveat. Compare both at common 0.10/0.20/0.30 loss thresholds descriptively, not as label equivalence. Report observed source SAN error glyphs against actual local severity categories separately; absence of source glyph ≠ verified good or best. Exclude first from primary, never invent last or missing interior results.

On matched nonforced side-specific moves report reference vs OpenChess loss RMS/proportional mean, isolating input loss versus aggregation differences. Separately report independently derived Lichess-style weighted/harmonic score (covered annotated prefix, initial +15 sensitivity) vs actual OpenChess whole-game RMS accuracy with explicit side sample sizes; and matched-decision subset comparison. Do not call paired differences bias against truth or declare one number more accurate. Compare short, middle and long predeclared bands; flag sparse sides and forced-move exclusion explicitly. Record how complete/eligible coverage and forced positions affect each score; never score excluded moves as automatically best in product. Report deterministic top absolute-gap cases anonymously by SHA game key and ply, both source and engine score types/bounds, observed coverage/status, no raw PGN/name/ID and no after-the-fact threshold changes. Investigate whether discrepancy is likely from input depth/history/score type, probability transform, or aggregation, not declare cause solely from pair. Source cp before/after is not a forced-move same-root search.

No test-loss optimization, no product release gate for numeric Elo, no claim of official Lichess/Chess.com accuracy or cheating detection.


### Pre-execution clarification (no engine scoring yet)

Baseline classification does not enable the additional independently confirmed
Great/Brilliant verification searches: those are separate tested product
capabilities, not part of this fixed-budget comparative baseline. Immediate
mate proof, equal-current-root comparisons, and common exact scoring frames
remain included. No assertion of special-label parity is intended.

Before scoring, the selector's source error glyph parsing was narrowed to
exactly the three error glyph suffixes (?!, ?, ??), rather than treating
an unrelated composite positive suffix as a mistake. This has no effect on
selection. The full selector was rerun and the frozen manifest reproduced
byte-for-byte; its final script SHA256 is
7665496f0e12242a2d9d8822706ca019bd0c80240a95b1e569eab91c4b104ccc.
The scorer SHA256 is 1d4f7ed9fdf2f7f19574dcd96716e8c50591c3b13111fc7c4fe80eaa143dc224
and aggregate script SHA256 f8de5f660de0673778f90cf239ac0d07d5d42ced79e46f7551747feb08d5a29e.
Independent pure mathematical synthetic controls (symmetry, bounds,
same-score, missing pairs, zero-loss score, ties, optional final omission,
interior-gap rejection) passed. No actual dataset outcomes or engine searches
were scored before protocol and manifest freeze.
