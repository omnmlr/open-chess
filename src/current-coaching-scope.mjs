/** Purpose-specific selection for a current coaching question, not a career total.
 * No source IO, engine work, or automatic retry occurs in this policy. */
const DAY=86_400_000;
export const CURRENT_COACHING_MIN_GAMES=10;
export const CURRENT_COACHING_DAYS=30;
export const CURRENT_COACHING_FALLBACK_DAYS=90;
const validDate=n=>Number.isSafeInteger(n)&&n>=0&&n<=Date.UTC(9999,11,31);
const window=(filters,now,days)=>({...filters,from:Math.max(0,now-days*DAY),through:now});
export function initialCoachingFilters(filters={},now=Date.now()){
  if(!validDate(now))throw new TypeError('Invalid current coaching date.');
  return filters.from!==undefined||filters.through!==undefined?{...filters}:window(filters,now,CURRENT_COACHING_DAYS);
}
const sameArchive=(a,b)=>a&&b&&['snapshotAt','imported','providerRecordsSeen','lastCompletedAt','status'].every(k=>a[k]===b[k]);
const describePeriod=f=>[f?.from,f?.through].map(n=>validDate(n)?new Date(n).toISOString():null);
const eligible=r=>Number.isSafeInteger(r?.coverage?.eligibleGames)&&r.coverage.eligibleGames>=0?r.coverage.eligibleGames:null;

/** readReport must read the selected immutable committed archive cohort.
 * Expand at most once, only on a completed, genuinely sparse automatic window.
 * Do not silently widen explicitly requested periods or incomplete imports. */
export async function readCurrentCoachingReport({filters={},purpose,now=Date.now(),readReport}){
  if(purpose!=='current-coaching')return readReport(filters);
  const explicit=filters.from!==undefined||filters.through!==undefined;
  const initial=initialCoachingFilters(filters,now);
  let report=await readReport(initial),selected=initial,expanded=false,blockedExpansion=false;
  const firstN=eligible(report);
  if(!explicit&&firstN!==null&&firstN<CURRENT_COACHING_MIN_GAMES&&report.archiveCoverage?.complete===true){
    const wider=window(filters,now,CURRENT_COACHING_FALLBACK_DAYS);
    const fallback=await readReport(wider);
    if(eligible(fallback)!==null&&sameArchive(report.archiveCoverage,fallback.archiveCoverage)){
      selected=wider;report=fallback;expanded=true;
    }else blockedExpansion=true;
  }
  const selectedN=eligible(report),coverage=report.archiveCoverage;
  const [from,through]=describePeriod(selected);
  const summary=(explicit?'Explicit requested coaching period.':expanded?
    `Expanded from the last ${CURRENT_COACHING_DAYS} days (${firstN} eligible games) to ${CURRENT_COACHING_FALLBACK_DAYS} days because the complete recent sample was sparse.`:
    `Current coaching defaults to the last ${CURRENT_COACHING_DAYS} days; this is not a lifetime career report.`)+
    ` Requested range: ${from??'unbounded'} — ${through??'unbounded'}. ${selectedN??'Unknown number of'} eligible committed games.`+
    (blockedExpansion?' Archive changed or wider evidence was unavailable; retained original scope.':coverage?.complete!==true?' Import incomplete; do not infer sparse player activity or widen automatically.':'')+
    (selectedN!==null&&selectedN<CURRENT_COACHING_MIN_GAMES?' Sparse for diagnosis: treat as exploratory, not a ranked weakness.':'');
  return {...report,coachingScope:{purpose,requestedFilters:selected,from,through,expanded,blockedExpansion,initialGames:firstN,
    selectedGames:selectedN,minimumExploratoryGames:CURRENT_COACHING_MIN_GAMES,sparse:selectedN===null||selectedN<CURRENT_COACHING_MIN_GAMES,
    dateBasis:coverage?.dateBasis??'source-specific game dates',completeArchive:coverage?.complete===true,summary}};
}
export function currentQuickHistoryArgs({purpose,...args},now=Date.now()){
  if(purpose!=='current-coaching'||args.since!==undefined||args.through!==undefined)return args;
  const bounds=initialCoachingFilters({},now);
  return {...args,since:bounds.from,through:bounds.through};
}

export function planChessTraining(learning,{playAndReview,playMinutes,...args}){
  if(!playAndReview){
    if(playMinutes!==undefined)throw TypeError('Choose playAndReview for a play-time budget.');
    return learning.plan(args);
  }
  if(args.session&&learning.getEvidence({session:args.session}).withheld)
    throw TypeError('Complete the diagnostic before planning.');
  return buildPlayAndReviewPlan({...args,playMinutes});
}

/** General improvement is distinct from a drill-only request. Work with the
 * user's chosen game duration; no universal play/practice ratio or claim
 * that a given time control necessarily finishes within a fixed budget. */
export function buildPlayAndReviewPlan({minutes=15,playMinutes,focus='balanced',days=1}={}){
  if(![1,7].includes(days)||!Number.isInteger(minutes)||minutes<1||minutes>120||playMinutes!==undefined&&(!Number.isInteger(playMinutes)||playMinutes<0||playMinutes>minutes))
    throw new TypeError('Invalid training time budget.');
  const budget=playMinutes??null;
  const remaining=budget===null?null:minutes-budget;
  const actions=[];
  if(budget===null||budget>0)actions.push({kind:'play',minutes:budget,
    action:'Play a meaningful completed game in your preferred time control if it fits; protect your normal playing time. If the available session is too short, use your next ordinary game instead.'});
  if(remaining===null||remaining>0)actions.push({kind:'review',minutes:remaining,
    action:'Review one consequential decision: choose a candidate and an opponent reply yourself, then verify the actual lines. Use a recent completed game; praise good decisions as well as investigate errors.'});
  if(remaining===null||remaining>=5)actions.push({kind:'optional-practice',minutes:null,
    action:'If time remains, try one answer-hidden exercise targeting a demonstrated theme, or one neutral diagnostic if evidence is sparse. Recheck a different position later; familiar recall is not transfer.',
    focus});
  return {kind:'coaching-play-and-review-plan',days,minutes,playMinutes:budget,remainingMinutes:remaining,actions,
    ...(days===7?{weekNotice:'Repeat the flexible cycle on days when you play this week. Reassess one actual decision each session; no unplayed game or completed exercise is assumed.'}:{}),
    summary:`Simple improvement ${days===7?'cycle for the coming week':'session'}, up to ${minutes} minutes per session. ${budget===null?'Fit game and review to your actual schedule; no fixed play/practice split was assumed.':`${budget} minutes reserved for playing; up to ${remaining} for review and optional practice.`}`,
    limitations:'Do not treat a proposed plan as completed training, a guarantee of rating gain, or proof of a measured weakness. A game can take longer than its planned budget.'};
}
