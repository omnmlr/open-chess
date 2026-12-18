/** Conversation-first presentation of a trusted full archive report.
 * This does not query the archive, change computation, or issue visuals.
 * The caller must issue optional visual evidence from the full report first. */
export const CAREER_SUMMARY_PROFILE='career-conversation-summary-v1';
export const CAREER_SUMMARY_GUIDANCE='Exact selected game totals and observed aggregates are retained for the whole committed cohort. Omitted fields are presentation omissions: an omission does not establish whether evidence exists, is unavailable, or equals zero. Overall clock aggregates are unadjusted across selected time controls. Request analyze_full_chess_history with detail:"full" for the existing bounded detailed report and its chart lists; use investigate_full_chess_history for focused/paginated questions. Optional visual receipts, when present, were issued from the full report.';

export function projectCareerSummary(report,detail='summary'){
  if(detail==='full'||report?.kind!=='career-insights')return report;
  if(detail!=='summary')throw TypeError('Choose summary or full career detail.');
  const omitted=new Set();
  function omit(object,path,fields){
    if(!object||typeof object!=='object'||Array.isArray(object))return object;
    const out={...object};
    for(const key of fields)if(Object.hasOwn(out,key)){omitted.add(path+key);delete out[key];}
    return out;
  }
  const trimEngine=(engine,path)=>omit(engine,path,['examples','tacticalExamples','measuredOutcomeExamples']);
  const overall=omit(report.overall,'overall.',['openings','ratings','trends','notableWins']);
  if(overall?.clock)overall.clock=omit(overall.clock,'overall.clock.',['longestObservedMoves']);
  if(overall?.engine)overall.engine=trimEngine(overall.engine,'overall.engine.');
  const openingList=report.overall?.openings;
  if(Array.isArray(openingList)){
    overall.openingHighlights={
      rows:openingList.slice(0,3),availableRowsInBoundedReport:openingList.length,
      scope:'Up to three entries from the existing bounded most-played recorded opening list; not every opening.'
    };
  }
  const pools=(report.pools??[]).map(pool=>{
    // These pool-level detail lists and duplicated measurements remain
    // available in the explicit full report or a focused investigation.
    const p=omit(pool,'pools[].',['colors','openings','ratings','trends','notableWins','streaks','familiarity','styleMeasurements','engine']);
    if(p.clock)p.clock=omit(p.clock,'pools[].clock.',['longestObservedMoves','method','timeTroubleRule']);
    return p;
  });
  const wrapped=omit(report.wrapped,'wrapped.',['openings','trends','ratingSeries','color','styleMeasurements']);
  const out=omit(report,'',['trainingDrills']);
  return {...out,overall,pools,...(wrapped?{wrapped}:{}),detailProfile:CAREER_SUMMARY_PROFILE,
    omittedFields:[...omitted],detailGuidance:CAREER_SUMMARY_GUIDANCE};
}
