import {choosePracticeDifficulty} from './assessment-strata.mjs';
const DAY=86_400_000;
const KINDS=new Set(['diagnostic','worked-example','guided-practice','independent-practice','delayed-review','transfer']);
const GOALS={
  balanced:[],
  beginner:['legal-move','mate','endgame'],
  tactics:['mate','tactics','fork','pin','skewer','defense','back-rank-mate-in-one'],
  calculation:['calculation','tactics','mate','defense','endgame'],
  opening:['opening','repertoire','move-order','pawn-structure'],
  strategy:['strategy','position','pawn-structure','initiative','conversion'],
  endgame:['endgame','conversion','defense'],
  defense:['defense','king-safety','check-evasion-concedes-mate'],
  tournament:['calculation','defense','endgame','time-management','repertoire']
};
const LEVELS={novice:1,intermediate:2,advanced:3};
export const curriculumSupports=(goal,skill)=>Object.hasOwn(GOALS,goal)&&(goal==='balanced'||GOALS[goal].includes(skill));
const rate=(a,b)=>b?a/b:null;
const cmp=(a,b)=>a<b?-1:a>b?1:0;
function id(v){ return typeof v==='string' && v.length>0 && v.length<=180 && v.trim()===v && !/[\u0000-\u001f\u007f]/u.test(v); }
function instant(value){
  if(typeof value==='number' && Number.isSafeInteger(value) && Math.abs(value)<=8.64e15) return value;
  if(typeof value==='string' && /^\d{4}-\d{2}-\d{2}T\d\d:\d\d:\d\d(?:\.\d{3})?Z$/u.test(value)){
    const n=Date.parse(value), candidate=value.includes('.')?value:value.replace('Z','.000Z');
    if(Number.isFinite(n)&&new Date(n).toISOString()===candidate)return n;
  }
  throw new TypeError('Use an integer UTC epoch-millisecond timestamp or a UTC ISO timestamp');
}
function inputArray(x,name,max){
  if(!Array.isArray(x)||x.length>max)throw new TypeError(name+' must be an array with at most '+max+' entries');
  return x;
}
function prepare(items) {
  const all=new Map();
  for(const item of inputArray(items,'items',5000)){
    const {id:key,skill,family,kind,difficulty,minutes,prerequisites=[],evidenceSkills=[]}=item??{};
    if(!id(key)||!id(skill)||!id(family)||!KINDS.has(kind)||![1,2,3].includes(difficulty)||!Number.isSafeInteger(minutes)||minutes<1||minutes>60)throw new TypeError('Invalid curriculum item');
    if(!Array.isArray(prerequisites)||prerequisites.length>12||prerequisites.some(p=>!id(p)||p===skill)||new Set(prerequisites).size!==prerequisites.length)throw new TypeError('Invalid curriculum prerequisites');
    if(!Array.isArray(evidenceSkills)||evidenceSkills.length>8||evidenceSkills.some(k=>!id(k)))throw new TypeError('Invalid curriculum evidence mapping');
    if(all.has(key))throw new Error('Duplicate curriculum item ID');
    all.set(key,{id:key,skill,family,kind,difficulty,minutes,prerequisites:[...prerequisites],evidenceSkills:[...new Set(evidenceSkills)]});
  }
  return all;
}
function evidence(report) {
  const bySkill=new Map();
  if(report==null)return bySkill;
  if(report.modelVersion!=='evidence-v1')throw new TypeError('Assessment must be an evidence-v1 report');
  for(const s of inputArray(report.strata,'strata',5000)){
    const f=s.firstEligible, key=s.skill;
    if(!id(key)||!id(s.detectorVersion)||!id(s.settingsHash)||!id(s.condition)||!f||
      ![f.candidates,f.evaluated,f.misses].every(Number.isSafeInteger)||
      f.candidates<0||f.evaluated<0||f.misses<0||f.misses>f.evaluated||f.evaluated>f.candidates)throw new TypeError('Invalid curriculum evidence stratum');
    const lower=f.interval?.lower??0;
    if(!Number.isFinite(lower)||lower<0||lower>1)throw new TypeError('Invalid curriculum interval');
    const candidate={games:f.evaluated,misses:f.misses,coverage:rate(f.evaluated,f.candidates),
      sourceCondition:s.condition,detectorVersion:s.detectorVersion,settingsHash:s.settingsHash,
      coverageDenominator:'evaluated first-eligible opportunities divided by selected first-eligible candidates',
      lower,stance:f.evaluated>=10&&f.misses>=2&&f.evaluated/f.candidates>=0.75?'usable-sample':'limited-sample'};
    const prior=bySkill.get(key);
    const tie=x=>JSON.stringify([x.sourceCondition,x.detectorVersion,x.settingsHash]);
    // Prefer a comparable usable stratum over a high-count low-coverage
    // stratum; never pick the one with the highest miss rate.
    const quality=x=>Number(x.stance==='usable-sample');
    if(!prior||quality(candidate)>quality(prior)||quality(candidate)===quality(prior)&&
      (candidate.games>prior.games||candidate.games===prior.games&&
      (candidate.coverage>prior.coverage||candidate.coverage===prior.coverage&&cmp(tie(candidate),tie(prior))<0)))bySkill.set(key,candidate);
  }
  return bySkill;
}
function attemptState(items,attempts,exposures,cutoff,scopeId){
  const byItem=new Map(), perSkill=new Map(), seen=new Set(), coveredItems=new Set(), events=[];
  let excluded=0;
  const scopeCheck=event=>{
    if(scopeId===null?event.scopeId!==undefined:event.scopeId!==scopeId)throw new Error('Curriculum events must use the selected scope');
  };
  for(const [kind,stream] of [['attempt',attempts],['exposure',exposures]]){
    for(const [sequence,row] of inputArray(stream,kind+'s',30_000).entries()){
      if(!row||!id(row.itemId))throw new TypeError('Invalid curriculum '+kind);
      scopeCheck(row);
      const time=instant(row.occurredAt);
      const item=items.get(row.itemId);
      if(!item||time>cutoff){excluded++;continue;}
      if(kind==='attempt'&&(!['correct','incorrect'].includes(row.result)||!Number.isSafeInteger(row.hintsUsed)||row.hintsUsed<0||row.hintsUsed>100||row.laterHintsUsed!==undefined&&(!Number.isSafeInteger(row.laterHintsUsed)||row.laterHintsUsed<0||row.laterHintsUsed>100)))throw new TypeError('Invalid curriculum attempt outcome');
      if(kind==='exposure'&&((row.answerSeen!==undefined&&typeof row.answerSeen!=='boolean')||(row.cueSeen!==undefined&&typeof row.cueSeen!=='boolean')))throw new TypeError('Invalid exposure answerSeen');
      events.push({kind,item,time,sequence,result:row.result,hintsUsed:row.hintsUsed,laterHintsUsed:row.laterHintsUsed??0,evidence:row.evidence,answerSeen:row.answerSeen===true||row.cueSeen===true});
    }
  }
  // Same-time recorded exposures win ties, conservatively. Exact duplicated
  // receipts cannot create extra practice evidence.
  events.sort((a,b)=>a.time-b.time||Number(a.kind==='attempt')-Number(b.kind==='attempt')||a.sequence-b.sequence||cmp(a.item.id,b.item.id));
  const answers=new Set(), attemptedFamilies=new Set(), inspectedFamilies=new Map(), unique=new Set();
  for(const event of events){
    const {item}=event, k=item.family;
    const u=JSON.stringify([event.kind,item.id,event.time,event.result,event.hintsUsed,event.laterHintsUsed,event.evidence,event.answerSeen]);
    if(unique.has(u))continue;
    unique.add(u);
    if(!perSkill.has(item.skill))perSkill.set(item.skill,{uncued:[],correctFamilies:new Set(),latest:null,recentByDifficulty:new Map(),familyCount:0});
    const p=perSkill.get(item.skill); p.latest=event.time;
    coveredItems.add(item.id);
    if(event.kind==='exposure'){
      if(event.answerSeen)answers.add(k);
      if(!inspectedFamilies.has(k))inspectedFamilies.set(k,item.id);
      seen.add(k);
      continue;
    }
    const independentReceipt=event.evidence===undefined||['uncued-practice','unseen-assessment'].includes(event.evidence);
    const uncued=independentReceipt&&!attemptedFamilies.has(k)&&!answers.has(k)&&event.hintsUsed===0&&
      (!inspectedFamilies.has(k)||inspectedFamilies.get(k)===item.id)&&
      ['diagnostic','independent-practice','transfer'].includes(item.kind);
    const entry={...event,uncued};
    const recent=p.recentByDifficulty.get(item.difficulty)??[];
    recent.push(entry);if(recent.length>6)recent.shift();p.recentByDifficulty.set(item.difficulty,recent);
    if(uncued){
      p.uncued.push(entry);
      if(event.result==='correct')p.correctFamilies.add(k);
    }
    if(!attemptedFamilies.has(k))p.familyCount++;
    attemptedFamilies.add(k); seen.add(k); byItem.set(item.id,entry);
  }
  return {byItem,perSkill,seen,coveredItems,excluded};
}
function reviewAfter(last){
  if(last.hintsUsed>0||last.laterHintsUsed>0||last.result==='incorrect')return DAY;
  return 3*DAY;
}

/**
 * Activities are a short suggested programme, not predetermined test scores.
 * Call again after actual observations; a recommendation does not write a receipt.
 */
export function planCurriculum({
  items,historicalItems=[],assessment,attempts=[],exposures=[],goal='balanced',minutes=20,now=Date.now(),
  level='intermediate',scopeId=assessment?.scopeId??null,strategy='adaptive',dueByItem
}={}){
  if(!Object.hasOwn(GOALS,goal)||!Object.hasOwn(LEVELS,level)||!['adaptive','fixed','miss-frequency'].includes(strategy))throw new TypeError('Unknown curriculum goal, level or strategy');
  if(!Number.isSafeInteger(minutes)||minutes<1||minutes>120)throw new RangeError('Practice budget must be 1–120 minutes');
  if(scopeId!==null&&!id(scopeId))throw new TypeError('Invalid curriculum scope');
  if(assessment?.scopeId!=null&&assessment.scopeId!==scopeId)throw new Error('Assessment must use the selected scope');
  const cutoff=instant(now), prepared=prepare(items), reference=prepare(historicalItems), catalogue=new Map(reference);
  for(const [id,item] of prepared){
    if(reference.has(id)&&JSON.stringify(reference.get(id))!==JSON.stringify(item))throw new TypeError('Candidate and historical curriculum descriptors disagree.');
    catalogue.set(id,item);
  }
  if(catalogue.size>5000)throw new RangeError('Combined curriculum catalogue is too large.');
  if(assessment?.asOf!=null&&instant(assessment.asOf)>cutoff)throw new RangeError('Assessment was not available at the planning cutoff');
  const report=evidence(assessment), state=attemptState(catalogue,attempts,exposures,cutoff,scopeId);
  const wanted=new Set(GOALS[goal]);
  const goalAvailable=goal==='balanced'||[...prepared.values()].some(item=>wanted.has(item.skill));
  // Include prerequisites transitively, never fill an unavailable goal with
  // unrelated drills merely to use up the requested time.
  if(goal!=='balanced'){
    const queue=[...prepared.values()].filter(item=>wanted.has(item.skill));
    for(let j=0;j<queue.length;j++){
      for(const skill of queue[j].prerequisites){
        if(!wanted.has(skill)){
          wanted.add(skill);
          queue.push(...[...prepared.values()].filter(item=>item.skill===skill));
        }
      }
    }
  }
  const candidates=[], blocked=new Set(), tooLong=new Set(),difficultyBySkill=new Map();
  for(const item of prepared.values()){
    if(item.minutes>minutes){tooLong.add(item.id);continue;}
    if(goal!=='balanced'&&!wanted.has(item.skill))continue;
    const gaps=item.prerequisites.filter(skill=>(state.perSkill.get(skill)?.correctFamilies.size??0)<2);
    if(gaps.length){for(const g of gaps)blocked.add(g);continue;}
    const practice=state.perSkill.get(item.skill), last=state.byItem.get(item.id);
    const known=state.seen.has(item.family);
    const independentCount=practice?.uncued.length??0;
    const correctFamilies=practice?.correctFamilies.size??0;
    if(!difficultyBySkill.has(item.skill)){
      const recent=[...(practice?.recentByDifficulty?.values()??[])].flat().map(x=>({difficulty:x.item.difficulty,hintsUsed:x.hintsUsed+x.laterHintsUsed,result:x.result}));
      difficultyBySkill.set(item.skill,choosePracticeDifficulty({baseDifficulty:LEVELS[level],independent:(practice?.uncued??[]).map(x=>({difficulty:x.item.difficulty,result:x.result})),recent}));
    }
    const difficulty=difficultyBySkill.get(item.skill);
    const target=difficulty.target,hintCount=difficulty.evidence.hintedRecentAttempts,scaffold=difficulty.scaffold;
    const due=dueByItem instanceof Map?dueByItem.get(item.id)===true:last&&cutoff-last.time>=reviewAfter(last);
    let activity=item.kind;
    if(due)activity='delayed-review';
    else if(last)continue;
    else if(item.kind==='delayed-review')continue;
    // A repeat/seen family is never presented as transfer; require prior
    // uncued evidence on at least two distinct families for that skill.
    else if(item.kind==='transfer'&&(known||correctFamilies<2))continue;
    else if(item.kind==='independent-practice'&&known)activity='familiar-practice';
    if(state.coveredItems.has(item.id)&&!last&&item.kind==='worked-example')continue;

    const mapped=[item.skill,...item.evidenceSkills].map(skill=>report.has(skill)?{skill,...report.get(skill)}:null).filter(Boolean);
    const game=mapped.sort((a,b)=>b.games-a.games||(b.coverage??0)-(a.coverage??0)||cmp(a.skill,b.skill))[0]??null;
    const reasons=[];
    let score=0;
    if(strategy==='adaptive'){
      if(GOALS[goal].includes(item.skill)){ score+=8; reasons.push('Matches your selected goal.'); }
      if(game?.stance==='usable-sample'&&game.lower>0){score+=10+15*game.lower;reasons.push(game.misses+' misses in '+game.games+' evaluated game opportunities; this is observed play, not an ability score.');}
      if(!game||game.stance==='limited-sample') {
        if(activity==='diagnostic'){score+=8;reasons.push('Sample this skill before inferring a recurring weakness.');}
      }
      if(activity==='worked-example'&&(level==='novice'||scaffold)){score+=14;reasons.push('A worked example comes before another unaided attempt.');}
      if(activity==='guided-practice'&&(scaffold||level==='novice'&&independentCount<2)){
        score+=scaffold?16:5;reasons.push(hintCount>=2?'Recent attempts often needed hints; practice with guidance.':'Use guided practice before increasing difficulty.');
      }
      if(activity==='delayed-review'){
        score+=18;reasons.push('A same-item recall check is due; success will not count as transfer.');
      }
      if(activity==='transfer'){
        score+=15;reasons.push('New family in this record, after uncued success on other families; outside exposure is unknown.');
      }
      if(activity==='independent-practice'){
        score+=6;reasons.push('Use a first attempt without help to check application.');
      }
      if(activity==='familiar-practice'){score-=8;reasons.push('Related material was seen before; this is practice, not a transfer check.');}
      if(difficulty.basis==='matched-band-hints'||difficulty.basis==='matched-band-misses'||difficulty.basis==='observed-easier-band-needs-support')
        reasons.push('Observed difficulty '+difficulty.evidence.difficulty+' in this same skill needs support; prefer the adjacent easier category, without assigning a skill score.');
      if(difficulty.basis==='adjacent-challenge'||difficulty.basis==='observed-harder-band-success')
        reasons.push('Recent comparable first attempts support trying one adjacent challenge, not assuming mastery.');
      score-=Math.abs(item.difficulty-target)*5;
      if(practice?.latest!==null&&practice?.latest!==undefined&&cutoff-practice.latest<DAY&&activity!=='delayed-review')score-=5;
    }else if(strategy==='miss-frequency'){
      score=game?.misses??0;
      reasons.push('Baseline: ranks by raw observed miss count only.');
    } else reasons.push('Baseline: stable catalogue order.');
    if(!reasons.length)reasons.push('Fits the selected time budget and available catalogue; no strong evidence for a narrower recommendation.');
    candidates.push({item,activity,score,target,game,reasons,difficulty});
  }
  candidates.sort((a,b)=>b.score-a.score||cmp(a.item.id,b.item.id));
  const activities=[], present=new Set();
  let remaining=minutes;
  for(const c of candidates) {
    const item=c.item, family=item.family;
    if(item.minutes>remaining||present.has(family))continue;
    remaining-=item.minutes; present.add(family);
    activities.push({itemId:item.id,skill:item.skill,family:item.family,activity:c.activity,difficulty:item.difficulty,
      plannedMinutes:item.minutes,reason:c.reasons.join(' '),
      ...(c.game?{gameEvidence:c.game}:{}),estimatedDifficultyTarget:c.target,practiceDifficultyBasis:{reason:c.difficulty.basis,authoredBand:c.difficulty.evidence.difficulty,attempts:c.difficulty.evidence.attempts,correct:c.difficulty.evidence.correct,hintedRecentAttempts:c.difficulty.evidence.hintedRecentAttempts}});
    if(remaining===0||activities.length>=6)break;
  }
  return {version:'curriculum-v1',scopeId,goal,level,strategy,budgetMinutes:minutes,plannedMinutes:minutes-remaining,unfilledMinutes:remaining,
    activities,notices:{
      goalAvailable,missingPrerequisites:[...blocked].sort(cmp),excludedFutureOrUnknownEvents:state.excluded,itemsOverBudget:tooLong.size,
      limits:'Selection and scheduling thresholds are heuristics, not calibrated chess ratings or evidence of mastery. Re-plan after recording actual results.'
    }};
}

/** Split an already chosen exercise slot into a soft challenge target and
 * actual review time. Inputs are trusted authored catalogue descriptors, not
 * inferred player speed. No timer or observation is written by planning. */
export function timePressurePracticeTiming({difficulty,minutes,kind,multiMove=false}={}){
  if(![1,2,3].includes(difficulty)||!Number.isSafeInteger(minutes)||minutes<1||minutes>60||!KINDS.has(kind)||typeof multiMove!=='boolean')
    throw new TypeError('Invalid authored timed-practice descriptor.');
  const plannedSeconds=minutes*60;
  if(kind==='guided-practice'||kind==='worked-example')return {mode:'untimed',untimedSeconds:plannedSeconds,
    reason:'Learn the method and review with guidance before a timed challenge. This is practice, not an independent assessment.'};
  const difficultyLabel=['','Beginner','Intermediate','Advanced'][difficulty];
  // Harder authored problems get a little more thinking time, not a claim
  // that stronger players are faster or that this time is empirically ideal.
  const starter=[0,45,60,90][difficulty]+(multiMove?30:0);
  const minimumReviewSeconds=Math.min(60,Math.max(30,Math.floor(plannedSeconds/3)));
  const maxWithinSlot=Math.min(300,plannedSeconds-minimumReviewSeconds);
  const targetSeconds=Math.max(10,Math.min(starter,maxWithinSlot));
  return {mode:'timed',targetSeconds,reviewSeconds:plannedSeconds-targetSeconds,minimumReviewSeconds,
    adjustableTargetSeconds:{minimum:10,maximumWithinPlannedSlot:maxWithinSlot},
    basis:`${difficultyLabel} authored exercise starter: ${[0,45,60,90][difficulty]}s${multiMove?' plus 30s for the multi-move challenge':''}, bounded by the chosen slot and minimum review reserve. Not calibrated to the player's decision speed.`,
    review:'After the first attempt, review the legal goal, opponent checks/captures/threats and what the chosen move overlooked. Use the reserved time for reflection before a new exercise.',
    interpretation:'Soft practice target. Service-observed time includes tool and network delay; a late answer can still be completed and reviewed. Adjust the target or use a local clock if helpful; this is not an independent assessment or measurement of player speed.'};
}
