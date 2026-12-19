/** Internal assessment selection experiment. Never serialize this policy's
 * output or evidence mid-diagnostic; the host sees only its ordinary step.
 * All input rows and events must originate from the verified service.
 */
const LEVELS={foundations:1,intermediate:2,advanced:3};
const BAND=[1,2,3];
const TERMINAL=['correct','incorrect','skipped','abandoned','exposed'];
const TOPIC_ORDER=['board','defense','tactics','calculation','threat','positional','opening','endgame','material',
  'king-safety','legal-move','special','pawn','knight','bishop','rook','queen','king','mate','draw'];
const bounded=(n,min,max)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
const compareName=(a,b)=>a<b?-1:a>b?1:0;
const topicOf=r=>r.kind==='diagnostic'&&r.proof?.withinMoves===2?'calculation':r.topic;
export const ADAPTIVE_ASSESSMENT_LIMITS=Object.freeze({catalog:1000,history:240,sessionItems:12,minutes:120});

function catalogModel(catalog){
  if(!Array.isArray(catalog)||catalog.length>ADAPTIVE_ASSESSMENT_LIMITS.catalog)throw RangeError('Invalid internal assessment catalog.');
  const rows=new Map(),parent=new Map(),keyOwners=new Map();
  const root=id=>{let key=id;while(parent.get(key)!==key)key=parent.get(key);return key;};
  for(const r of catalog){
    if(!r||typeof r.id!=='string'||!r.id||typeof r.family!=='string'||!r.family||typeof r.topic!=='string'||!r.topic||rows.has(r.id))throw TypeError('Invalid internal assessment record.');
    if(r.kind==='diagnostic'&&(!BAND.includes(r.difficulty)||!bounded(r.minutes,1,120)))throw TypeError('Invalid authored assessment tier or minutes.');
    rows.set(r.id,r);parent.set(r.id,r.id);
    // Family metadata joins guided and diagnostic exposures. Identical
    // moves with the same raw topic & first four FEN fields also join.
    const family='family:'+r.family;
    const position=r.type==='move'&&typeof r.fen==='string'?'board:'+r.topic+':'+r.fen.split(' ').slice(0,4).join(' '):null;
    for(const key of [family,position].filter(Boolean)){
      if(keyOwners.has(key))parent.set(root(r.id),root(keyOwners.get(key)));
      else keyOwners.set(key,r.id);
    }
  }
  return {rows,root};
}

function observe(model,history){
  if(!Array.isArray(history)||history.length>ADAPTIVE_ASSESSMENT_LIMITS.history)throw RangeError('Invalid internal assessment history.');
  const seen=new Set(),byTopic=new Map(),currentOffers=new Map();
  let currentCount=0;
  for(const event of history){
    if(!event||!TERMINAL.includes(event.outcome))continue; // clarify/resume is not a completed observation
    const row=model.rows.get(event.itemId);if(!row)continue; // unknown historical revision is not evidence
    const family=model.root(row.id),fresh=!seen.has(family);seen.add(family);
    const topic=topicOf(row);
    if(row.kind==='diagnostic'&&event.session==='current'){
      currentCount++;
      currentOffers.set(topic,(currentOffers.get(topic)??0)+1);
    }
    if(row.kind!=='diagnostic'||!fresh||event.condition!=='independent'||event.firstAttempt!==true||event.hintsUsed!==0||
      !['correct','incorrect'].includes(event.outcome))continue;
    const byBand=byTopic.get(topic)??[[],[],[]];byBand[row.difficulty-1].push(event.outcome);
    byTopic.set(topic,byBand);
  }
  return {seen,byTopic,currentOffers,currentCount};
}
const recentAt=(signal,topic,difficulty)=>(signal.byTopic.get(topic)?.[difficulty-1]??[]).slice(-4);
const both=(recent,outcome)=>recent.length>=2&&recent.slice(-2).every(x=>x===outcome);
function requestedTarget(score,topic,anchor){
  const recent=recentAt(score,topic,anchor);
  if(anchor>1&&both(recent,'incorrect'))return {tier:anchor-1,basis:'repeated-comparable-misses'};
  const upper=anchor<3?recentAt(score,topic,anchor+1):[];
  if(anchor<3&&both(recent,'correct')&&!upper.includes('incorrect'))return {tier:anchor+1,basis:'adjacent-challenge'};
  return {tier:anchor,basis:'starting-band'};
}

/**
 * Chronological trusted ledger events: {itemId,outcome,condition,
 * firstAttempt,hintsUsed,session}. Mark session "current" only for spent
 * slots in the active assessment. Prior records may inform same-band
 * scheduling but never count toward this session's budget/time limits.
 * pendingItemId is the already-presented, unanswered item (including after
 * ambiguous responses or interruptions). minutesRemaining excludes a
 * pending item's already-reserved estimate; no real-time speed claim.
 */
export function selectAdaptiveAssessmentItem({catalog,history=[],knownExposedItemIds=[],pendingItemId=null,topics=null,startingLevel='intermediate',minutesRemaining=15}){
  const model=catalogModel(catalog),anchor=Object.hasOwn(LEVELS,startingLevel)?LEVELS[startingLevel]:null;
  if(anchor===null||!bounded(minutesRemaining,0,ADAPTIVE_ASSESSMENT_LIMITS.minutes)||topics!==null&&
    (!Array.isArray(topics)||topics.length>30||topics.some(t=>typeof t!=='string'||!t)))throw RangeError('Invalid assessment routing options.');
  if(pendingItemId!==null){
    const row=model.rows.get(pendingItemId);
    return row?.kind==='diagnostic'?{action:'resume',itemId:row.id}:{action:'stop',reason:'unknown-current-item'};
  }
  if(!Array.isArray(knownExposedItemIds)||knownExposedItemIds.length>ADAPTIVE_ASSESSMENT_LIMITS.catalog)
    throw RangeError('Invalid assessment exposure ledger.');
  const signal=observe(model,history);
  // The compact result ledger can evict old observations. Independently
  // authenticated, lifetime-known exposures still disqualify novelty; they
  // are not used to retroactively erase verified first attempts.
  for(const id of knownExposedItemIds)if(model.rows.has(id))signal.seen.add(model.root(id));
  if(signal.currentCount>=ADAPTIVE_ASSESSMENT_LIMITS.sessionItems)return {action:'stop',reason:'session-item-limit'};
  if(minutesRemaining===0)return {action:'stop',reason:'budget-exhausted'};
  const domains=new Map();
  for(const row of model.rows.values()){
    const topic=topicOf(row);
    if(row.kind!=='diagnostic'||topics!==null&&!topics.includes(topic))continue;
    const list=domains.get(topic)??[];list.push(row);domains.set(topic,list);
  }
  if(!domains.size)return {action:'stop',reason:'no-catalog-coverage'};
  const options=[];
  let available=0;
  for(const [topic,rows] of domains){
    const {tier,basis}=requestedTarget(signal,topic,anchor);
    const novel=rows.filter(r=>!signal.seen.has(model.root(r.id)));
    available+=novel.length;
    const launchable=novel.filter(r=>r.minutes<=minutesRemaining);
    const byTier=d=>launchable.filter(r=>r.difficulty===d).sort((a,b)=>a.minutes-b.minutes||compareName(a.id,b.id));
    let row=byTier(tier)[0],selectedBasis=basis;
    if(!row&&tier!==anchor){row=byTier(anchor)[0];selectedBasis='starting-band-fallback';}
    // An absent authored band is unknown, not mastery (or struggle). For an
    // experienced learner only, use an available adjacent catalog band to
    // sample a domain with no anchor coverage, excluding introductory
    // Tier 1 unless repeated actual misses justified it. Never do this on exhaustion
    // of already-exposed rows, nor use multiple-tier jumps.
    if(!row&&anchor>1&&tier===anchor&&!rows.some(r=>r.difficulty===anchor)){
      row=[...(anchor>2?byTier(anchor-1):[]),...byTier(anchor+1)].sort((a,b)=>a.minutes-b.minutes||a.difficulty-b.difficulty||compareName(a.id,b.id))[0];
      selectedBasis='adjacent-catalog-coverage';
    }
    if(row)options.push({row,topic,basis:selectedBasis,offered:signal.currentOffers.get(topic)??0});
  }
  // Breadth before a repeated probe; keep ability, skipping and missing
  // coverage distinct. Deterministic tie-breaks aid reproducing transcripts.
  const order=topic=>{const i=TOPIC_ORDER.indexOf(topic);return i<0?TOPIC_ORDER.length:i;};
  options.sort((a,b)=>a.offered-b.offered||Number(anchor===3&&a.row.difficulty<3)-Number(anchor===3&&b.row.difficulty<3)||order(a.topic)-order(b.topic)||a.row.minutes-b.row.minutes||compareName(a.topic,b.topic));
  const next=options[0];
  if(next)return {action:'present',itemId:next.row.id,estimatedMinutes:next.row.minutes,basis:next.basis};
  return {action:'stop',reason:available?'no-comparable-item-in-budget':'no-unseen-items'};
}

/** Completion-only evidence by authored band. Unknown is not a zero score;
 * support needs repeated comparable clean misses, not skipped items or hints.
 */
export function summarizeAdaptiveAssessmentEvidence({catalog,history=[]}){
  const model=catalogModel(catalog),signal=observe(model,history);
  const topics=[...new Set([...model.rows.values()].filter(r=>r.kind==='diagnostic').map(topicOf))].sort(compareName);
  return topics.map(topic=>{
    const bands=BAND.map(difficulty=>{
      const outcomes=signal.byTopic.get(topic)?.[difficulty-1]??[];
      const correct=outcomes.filter(x=>x==='correct').length;
      return {difficulty,independentAttempts:outcomes.length,correct,
        interpretation:!outcomes.length?'unknown':both(outcomes.slice(-4),'incorrect')?'repeated-comparable-misses':'observed'};
    }).filter(b=>[...model.rows.values()].some(r=>r.kind==='diagnostic'&&topicOf(r)===topic&&r.difficulty===b.difficulty));
    return {topic,bands};
  });
}
