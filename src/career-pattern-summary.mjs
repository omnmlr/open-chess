// Internal SQL fragments and count shapes shared by the sampled-history
// investigation and single-profile player report. No caller-provided SQL.
export const FAVORABLE_ROOT='(e.best_cp>=200 OR e.best_mate>0)';
export const EXACT_PLAYED='(e.played_cp IS NOT NULL OR e.played_mate IS NOT NULL)';
export const NONPOSITIVE_PLAYED='(e.played_cp<=0 OR e.played_mate<0)';
export const FAVORABLE_LOST_ON_MOVE='('+FAVORABLE_ROOT+' AND '+NONPOSITIVE_PLAYED+')';
// Keep in sync with practicalDeterioration. The matched archive CTE and
// investigation use the same trusted alias. Missing legacy values abstain.
export const PRACTICAL_LOSS=`(
  ((${FAVORABLE_ROOT} AND (e.played_cp<200 OR e.played_mate<0)
    OR (e.best_cp>-200 AND e.best_cp<200) AND (e.played_cp<=-200 OR e.played_mate<0))
   AND (e.cp_loss>=100 OR e.expected_loss>=0.1 OR e.best_mate>0 AND coalesce(e.played_mate,0)<=0
    OR e.played_mate<0 AND coalesce(e.best_mate,0)>=0))
  OR (e.best_cp>0 AND e.best_cp<200 AND e.played_cp<0 AND e.played_cp>-200
    AND e.cp_loss>=100 AND e.expected_loss>=0.20))`;
export const COMPARABLE_DECISION=`((e.best_cp IS NOT NULL OR e.best_mate IS NOT NULL) AND ${EXACT_PLAYED})`;
export const SERIOUS_ERROR=`(${PRACTICAL_LOSS} OR e.immediate_defense_failure=1)`;
const percent=(n,d)=>d?Math.round(1000*n/d)/10:null;
const observedCount=key=>`coalesce(sum(CASE WHEN ${key} THEN 1 ELSE 0 END),0)`;
const observedGames=key=>`count(DISTINCT CASE WHEN ${key} THEN e.gkey END)`;
const v3='e.evidence_version>=3';
const exchange=`${v3} AND e.exchange_plies IS NOT NULL`;
const comparison='(e.cp_loss IS NOT NULL OR e.expected_loss IS NOT NULL OR (e.best_mate IS NOT NULL AND '+EXACT_PLAYED+'))';
const versionedReply=`${v3} AND e.reply_motifs_json IS NOT NULL`;

/** Aggregate real observed decision events with distinct-game recurrence and
 * explicit denominators. SQL aliases are fixed in these two trusted contexts;
 * no player input is used as an identifier or expression. */
export function collectPatternCounts(run,base,args,threshold,{archiveMatched=false}={}){
  const remaining=archiveMatched?'e.remaining':'c.remaining',outcome=archiveMatched?'e.outcome':'g.outcome',flagged=archiveMatched?'e.flagged':'g.flagged';
  const fullBase=base+' AND e.final=0';
  const cov=run(`SELECT count(*) sampled_decisions,${observedCount(v3)} v3_moves,${observedGames(v3)} v3_games,
    ${observedCount(versionedReply)} replies_checked,${observedGames(versionedReply)} reply_games
    `+fullBase,args)[0];
  const ex=run(`SELECT ${observedCount(exchange)} starts,${observedGames(exchange)} games,
    ${observedCount(exchange+' AND '+comparison)} comparisons,
    ${observedCount(exchange+' AND '+SERIOUS_ERROR)} errors,${observedGames(exchange+' AND '+SERIOUS_ERROR)} error_games,
    ${observedCount(exchange+' AND '+SERIOUS_ERROR+' AND e.exchange_truncated=0 AND e.exchange_material_cp<0')} negative_material_errors,
    ${observedGames(exchange+' AND '+SERIOUS_ERROR+' AND e.exchange_truncated=0 AND e.exchange_material_cp<0')} negative_material_games,
    ${observedCount(exchange+' AND e.exchange_truncated=1')} truncated
    `+fullBase,args)[0];
  // Favorable-root and played-score events are computed independently of v3;
  // old exact v2 root/played facts remain usable, v1 stays unknown.
  const favorable=FAVORABLE_ROOT,favorableWithPlayed=favorable+' AND '+EXACT_PLAYED,deteriorated=FAVORABLE_LOST_ON_MOVE;
  const clockRows=run(`SELECT CASE WHEN ${remaining} IS NULL THEN 'unknown' WHEN ${remaining}<? THEN 'below' ELSE 'at-or-above' END band,
    ${observedCount('e.best_cp IS NOT NULL OR e.best_mate IS NOT NULL')} root_moves,${observedCount(favorable)} favorable_moves,
    ${observedGames(favorable)} favorable_games,${observedGames(favorable+' AND '+outcome+"='loss'")} favorable_games_lost,
    ${observedGames(favorable+' AND '+outcome+"='loss' AND "+flagged+'=1')} favorable_flagged_games_lost,
    ${observedCount(favorableWithPlayed)} paired_moves,${observedCount(deteriorated)} deteriorated_moves,${observedGames(deteriorated)} deteriorated_games,
    ${observedGames(deteriorated+' AND '+outcome+"='loss'")} deteriorated_games_lost
    `+fullBase+' GROUP BY band',[threshold,...args]);
  const buckets={};
  for(const band of ['below','at-or-above','unknown']){
    const x=clockRows.find(r=>r.band===band)??{};
    buckets[band]={rootEvaluationMoves:x.root_moves??0,favorableMoves:x.favorable_moves??0,gamesWithFavorableRoot:x.favorable_games??0,
      suchGamesEventuallyLost:x.favorable_games_lost??0,suchGamesExplicitlyFlagged:x.favorable_flagged_games_lost??0,pairsWithExactPlayedEvaluation:x.paired_moves??0,
      favorableToNonpositiveMoves:x.deteriorated_moves??0,gamesWithFavorableToNonpositiveMove:x.deteriorated_games??0,suchGamesWithDeteriorationAndLoss:x.deteriorated_games_lost??0,
      favorableToNonpositivePercentage:percent(x.deteriorated_moves??0,x.paired_moves??0)};
  }
  const reply=run(`SELECT j.value motif,count(*) moves,count(DISTINCT p.gkey) games FROM (
    SELECT e.gkey,e.reply_motifs_json `+fullBase+` AND ${versionedReply} AND ${SERIOUS_ERROR}
    ) p JOIN json_each(p.reply_motifs_json) j GROUP BY j.value ORDER BY games DESC,moves DESC,j.value LIMIT 6`,args);
  return {coverage:{sampledDecisions:cov.sampled_decisions,playedPatternFactsMoves:cov.v3_moves,playedPatternFactsGames:cov.v3_games,
      decisionsWithoutPlayedPatternFacts:cov.sampled_decisions-cov.v3_moves,actualOpponentRepliesChecked:cov.replies_checked,actualReplyGamesChecked:cov.reply_games},
    exchanges:{observedCaptureRecaptureStarts:ex.starts,gamesWithCaptureRecapture:ex.games,startsWithComparableEngineSearch:ex.comparisons,
      startsWithMeasuredLossOrMateError:ex.errors,gamesWithSuchError:ex.error_games,errorsAndNegativeObservedMaterialChange:ex.negative_material_errors,
      gamesWithErrorAndNegativeMaterialChange:ex.negative_material_games,chainsLongerThanSixPlies:ex.truncated,
      meaning:'Contiguous same-square capture/recapture initiated by a sampled player move; nominal material change across the observed replay. A measured loss or rule-/bounded-score-based mate error at that starting decision does not prove the exchange caused it.'},
    actualReplyMotifs:reply.map(x=>({motif:x.motif,moves:x.moves,games:x.games,
      meaning:'Geometry in the actually played opponent reply following a sampled error, not all tactical opportunities or a forced gain.'})),
    conversionUnderClock:{thresholdSeconds:threshold,buckets,
      favorableRule:'Exact bounded mover-relative root >= +200cp or positive mate; played nonpositive means exact played root <= 0cp or negative mate.',
      meaning:'Observed sampled favorable and deterioration decisions joined to the actual pre-move clock. Distinct games can occur in multiple clock buckets. Eventual result and explicit time-forfeit labels are associations, not causal attribution. No unobserved clock or score is guessed.'}};
}
