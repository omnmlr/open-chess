# Predeclared post-training Maia rating-proxy experiment

**Research only.** This predicts the reported Lichess pre-game **Blitz** rating from
several observed moves, not intrinsic single-game playing strength, official
game rating, a person's ability, or a competitive Elo estimate. No product score
or hosted service will change even if the empirical gates pass.

## Frozen source and selection

Use CC0 [Lichess standard rated PGN archives](https://database.lichess.org/)
for June 2026 (fit: 12 games per band), August 2026 (interval calibration:
6 games per band) and October 2026 (untouched test: 8 games per band). All
postdate July 2025 training cutoff and May 2026 checkpoint publication.
Fetch exactly initial bytes 0–4,194,303 per month, only HTTP 206 with matching
Content-Range and length. Reuse the prior verified August compressed bytes;
new network allocation at most 8 MiB (June and October), no expansion or
alternate source. October must match the prior compressed digest; the first
2,000,000 decoded bytes of October and August must match their prior recorded
digests. Decode at most 12,000,000 bytes/month from each range; discard the
final incomplete record. In August and October, select only complete records
whose first byte is at or beyond the previously decoded 2,000,000-byte prefix.
Record exact compressed/decoded byte counts, SHA-256 and range receipts.

Use only identities (SHA-256 of normalized NFC, trimmed, lower-case handles)
to exclude all 734 pilot and 960 broader-study participants supplied in a
private identity-only deny-set; do not read their rating labels, moves,
outcomes, or measurements. Also recover the 64 August and 48 October prior
diagnostic participant identities from their pinned source record ordinals
with matching old source digests. Exclude their identities everywhere and
their already published prior queried normalized EPD/first-eight-ply history
families. No previous experimental performance is used to choose records.
Publish counts and source/deny-set digests, not account names or hashes.

Eligible: default-start completed rated standard Blitz, 64–180 legal plies,
recorded mover pre-game integer rating in four bands
[1000,1399], [1400,1699], [1700,1999], [2000,2399]; opponent 600–3000 with
no imposed rating gap, provider BOT titles excluded. Both players globally
distinct across all new games/splits. Use first eligible source record order,
ascending rating-band priority if two bands are eligible in a game; each
band alternates subject White, Black from its own accepted count. Query exact
subject plies 21,27,33,39,45,51,57,63 (White) or 22,28,34,40,46,52,58,64
(Black); no substitutions. Require clock annotation for every ply through
the last queried ply, all >=30 seconds, and each queried legal root >=2 moves.
All side-to-move-normalized exact EPDs across new queries are distinct (also
distinct within the same game); exact first-eight-ply chronological UCI
prefix families distinct between games and prior diagnostics. Legal replay,
known complete result, source month verified. This selection excludes timed
pressure and short games and oversamples rating strata; not population
representative. If any quota is unavailable report actual counts, do not
expand data, modify filters, or replace records. Seal the source manifest,
selection hash and independent replay/identity audit before inference.

## Frozen model and scoring

Use the already qualified [official Maia-3 5M source and checkpoint](maia-fresh-policy-results.md),
source immutable commit 1e13597c42d4858b7cfd7cfdae01e297263364b2,
weight SHA ba14208b2992d85502f5fb501934abf6aaaeb355e9f3fdf90e326911f562524f.
No new model/runtime downloads; isolated private upstream AGPL research
wrapper, no redistribution in MIT toolkit. CPU one thread, weights-only,
original model/history/legal mask, local-only, no AMP. Verify full legal
vocabulary coverage and mass on each actual forward. Use float64
log-softmax of actual logits. Do not infer probability from UCI rank/WDL.

At each of eight observed moves, evaluate mover-rating grid
G = [1000,1200,1400,1600,1800,2000,2200,2400], always fixed opponent 1500.
Also query fixed 1500/1500 and recorded actual mover/opponent condition for
a separate choice-NLL diagnostic, never as primary features. A single warmup
position is outside the cohort. The primary receives neither actual player
rating: only legal history, recorded move and the fixed rating grid.

For rating r and eight moves, score S_r = sum(log p_r(observed move)).
The raw argmax grid diagnostic breaks ties toward lower rating. Primary
grid-center C = sum(r * exp(S_r - max S)) / sum(exp(S_r - max S)). This
is a normalized likelihood-weighted score; correlated positions and
unverified model calibration mean it is NOT a Bayesian posterior.
Fit intercept + slope C -> actual recorded mover rating on June only using
unweighted ordinary least squares (constant predictor falls back to fit
mean). Clip all numeric predictions to [1000,2399]. No hyperparameter
selection. Compare held-out against (1) June mover-rating median;
(2) fixed 1500 literal; (3) train-only OLS of fixed1500-policy mean NLL;
(4) train-only OLS of recorded opponent pre-game rating, a matchmaking-context
baseline not supplied to the primary. Raw opponent rating and raw
grid-argmax/center are separate diagnostic baselines, not rounded official
answers. Report both context baselines and whether policy adds useful
signal over them. Actual-conditioned vs fixed NLL is separate descriptive
evidence; never train on opponent/mover actual-conditioned likelihoods.

Aug calibration only: absolute residuals of *already frozen* primary
predictions, choose ceil((n+1)*0.9)-th ordered residual (if rank > n,
interval unavailable, not silently reduced). Symmetric nominal 90%
interval centered on clipped primary prediction, clip to label scope.
Report actual test coverage/width; chronological drift violates guaranteed
exchangeability. Predeclared abstain if max(mean log-likelihood) minus min
<0.05 nat per move, interval unavailable, or interval width >600 Elo.
Any model-invalid game must remain counted as failed, never replaced.
Report all valid test predictions and errors first, then coverage and
conditional errors of retained subset; not an attempt to hide error.

Report test MAE/RMSE/median absolute error/bias, per-band counts & MAE,
paired game-level 2,000 bootstrap resamples (LCG seed 0x6d616961)
of primary MAE improvement versus **each** baseline, empirical 2.5/97.5
percentiles. Prespecified meaningful signal requires full target quota
and no inference failure; primary test MAE <=200, >=50 Elo absolute and
>=10% relative improvement against strongest of the four baselines and
raw-opponent diagnostic, with paired lower improvement bound >0; nominal
interval empirical coverage >=85%, median width <=500, every band MAE
<=300, >=75% test games retained. Failure means negative/inconclusive
research; any pass still research only, no product game-rating claim.
No test-set tuning, no changes to thresholds after inference, no inference
from known pre-game ratings masquerading as intrinsic performance.

Resource bound: at most 104 x 8 x 10 = 8,320 root forward queries, one CPU
thread, firm 10-minute execution limit, existing qualified isolated model
environment and artifacts capped at 1.2 GiB in /tmp. No hosted deployment,
paid API, new model or spend. Private model-linked Python wrapper is not
redistributed through OpenChess; standalone selection/analysis code and
bounded anonymized evidence can be committed. Report complete time/RSS,
sample counts/failures and identities audit without naming participants.
