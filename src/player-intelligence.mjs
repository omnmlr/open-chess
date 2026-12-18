import {buildCareerReport,careerCohortFacts} from './career.mjs';
import {careerGameKey,selectCareerGames} from './career-history.mjs';
import {CAREER_TIME_CLASSES,CAREER_TROUBLE_RULE} from './career-clocks.mjs';
import {wilson95} from './evidence-model.mjs';
import {assessmentBandKey,groupAssessmentBands,rankObservedMissBands} from './assessment-strata.mjs';

const n=x=>typeof x==='number'&&Number.isFinite(x)?x:null;
const int=x=>Number.isSafeInteger(x)&&x>=0;
const r=(x,d=1)=>Number.isFinite(x)?Math.round(x*10**d)/10**d:null;
const pct=(a,b)=>b>0?r(100*a/b):null;
const text=(x,max=160)=>typeof x==='string'?x.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,' ').trim().slice(0,max):'';
const normal=s=>typeof s==='string'?s.trim().normalize('NFC').toLowerCase():'';
const validId=s=>typeof s==='string'&&s.length>0&&s.length<=256&&s.trim()===s&&!/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(s);

/** Conditional prediction for another comparable diagnostic item, not Elo,
 * a percentile or a rating on an unobserved chess ability. Beta(1/2,1/2)
 * shrinkage prevents extreme small-sample predictions. The Wilson interval
 * describes the observed success proportion, not the Bayes posterior. */
export function assessmentEstimate(correct,attempts){
  if(!int(correct)||!int(attempts)||correct>attempts)throw new RangeError('Invalid assessment counts.');
  const ci=wilson95(correct,attempts);
  return {attempts,correct,observedSuccessPct:pct(correct,attempts),
    estimatePct:attempts>=3?r(100*(correct+0.5)/(attempts+1)):null,
    interval95:ci?[r(100*ci.lower),r(100*ci.upper)]:null,
    status:attempts<3?'insufficient-evidence':attempts<10?'limited-sample':'observed'};
}
const dimensions=[
 ['foundations','Rules and board fundamentals',['board','pawn','knight','bishop','rook','queen','king','special','draw','legal-move'],'beginner','Take the fundamentals diagnostic or continue your beginner lesson.'],
 ['tactical-awareness','Tactical awareness',['tactics','fork','pin','skewer','mate'],'tactics','Attempt new tactical positions without hints, then review missed motifs.'],
 ['calculation','Calculation',['calculation'],'calculation','Work through unseen multi-move candidate lines before reviewing replies.'],
 ['opening-knowledge','Opening knowledge',['opening','repertoire','move-order'],'opening','Check development, king safety and central control in unfamiliar opening positions.'],
 ['positional-understanding','Positional understanding',['position','positional','positional-understanding','pawn-structure','piece-activity'],'positional','Compare candidate plans in new middlegame positions with verified evidence.'],
 ['defensive-awareness','Defensive ability',['defense','king-safety'],'defense','Use new defensive exercises; identify the opponent’s threat before choosing a reply.'],
 ['threat-recognition','Threat recognition',['threat-recognition','threat'],'threat','Identify opponent checks, captures and quiet threats in unfamiliar positions.'],
 ['strategic-planning','Strategic planning',['strategy','planning','strategic-planning'],'positional','Practice selecting a plan, then check whether its consequences support it.'],
 ['exchange-evaluation','Exchange evaluation',['exchange','exchange-evaluation','material'],'material','Compare exchanges, legal recaptures and resulting positions.'],
 ['endgame-technique','Endgame technique',['endgame'],'endgame','Practise verified win/draw preservation against a training opponent.'],
 ['time-management','Time management',['time-management','clock'],'time-pressure','Use a timed training game and review clock decisions afterwards.'],
 ['decision-quality','Decision quality',[],'calculation','Review measured decisions and alternative lines from completed games.'],
 ['advantage-conversion','Advantage conversion',['conversion'],'endgame','Practise verified winning positions without immediately revealing the solution.'],
 ['pressure-performance','Performance under pressure',[],'time-pressure','Compare matched timed and untimed practice.'],
 ['consistency','Consistency',[],'balanced','Reassess comparable unfamiliar tasks across multiple dates and game samples.']
];
const supportedAssessmentFoci=new Set(['balanced','beginner','tactics','defense','endgame','opening','time-pressure','calculation','material','positional','strategy','threat','comprehensive']);
function cleanAvailability(evidence){
 if(evidence?.assessmentAvailability===undefined)return null;
 const source=evidence.assessmentAvailability;
 if(!source||!Array.isArray(source.bands)||source.bands.length>100||!['not-known-exposed','exposure-uncertain'].includes(source.noveltyStatus))throw new TypeError('Invalid diagnostic catalogue availability.');
 const seen=new Set(),bands=source.bands.map(x=>{
  if(!x||!validId(x.topic)||![1,2,3].includes(x.difficulty)||!int(x.totalFamilies)||!int(x.unseenFamilies)||x.totalFamilies>5000||x.unseenFamilies>x.totalFamilies||x.currentRecordedFamilies!==undefined&&(!int(x.currentRecordedFamilies)||x.currentRecordedFamilies>x.totalFamilies)||
   !Array.isArray(x.foci)||x.foci.length>13||x.foci.some(f=>!supportedAssessmentFoci.has(f)))throw new TypeError('Invalid diagnostic catalogue band.');
  const key=assessmentBandKey(x.topic,x.difficulty);if(seen.has(key))throw new TypeError('Duplicate diagnostic catalogue band.');seen.add(key);
  return {topic:x.topic,difficulty:x.difficulty,totalFamilies:x.totalFamilies,unseenFamilies:source.noveltyStatus==='exposure-uncertain'?0:x.unseenFamilies,currentRecordedFamilies:x.currentRecordedFamilies??null,foci:[...new Set(x.foci)]};
 });
 return {bands,noveltyStatus:source.noveltyStatus};
}
function cleanAssessment(evidence){
 if(evidence==null)return {records:[],topics:[],recorded:false,excluded:0,availability:null};
 if(typeof evidence!=='object'||Array.isArray(evidence))throw new TypeError('Expected current service-graded learning evidence.');
 // Never sum archived snapshots, practice totals, host-supplied scores or assisted completions.
 if(evidence.assessmentRecords!==undefined){
  if(!Array.isArray(evidence.assessmentRecords)||evidence.assessmentRecords.length>30000)throw new RangeError('Invalid assessment record collection.');
  const sorted=evidence.assessmentRecords.map(row=>{
   if(!row||!validId(row.itemId)||!validId(row.family)||!validId(row.topic)||!int(row.occurredAt)||row.occurredAt>253402300799999||typeof row.correct!=='boolean'||
     row.difficulty!==undefined&&row.difficulty!==null&&![1,2,3].includes(row.difficulty))throw new TypeError('Invalid service diagnostic record.');
   return {itemId:row.itemId,family:row.family,topic:row.topic,difficulty:row.difficulty??null,occurredAt:row.occurredAt,correct:row.correct,afterRelatedPractice:row.afterRelatedPractice===true};
  }).sort((a,b)=>a.occurredAt-b.occurredAt||a.itemId.localeCompare(b.itemId));
  const seen=new Map(),families=new Set(),records=[];
  for(const row of sorted){
   const key=JSON.stringify([row.itemId,row.occurredAt]);
   if(seen.has(key)&&JSON.stringify(seen.get(key))!==JSON.stringify(row))throw new Error('Conflicting diagnostic receipts.');
   seen.set(key,row);
   if(families.has(row.family))continue;
   families.add(row.family);records.push(row);
  }
  return {records,topics:[],recorded:true,excluded:sorted.length-records.length,availability:cleanAvailability(evidence)};
 }
 // Legacy aggregate evidence has no item-level family or chronology.
 const rows=evidence.topics??[];
 if(!Array.isArray(rows)||rows.length>1000)throw new TypeError('Invalid diagnostic topic totals.');
 const seen=new Set();
 const topics=rows.map(row=>{
  const topic=text(row?.topic),attempts=row?.assessmentFirstAttempts,correct=row?.assessmentFirstCorrect;
  if(!topic||seen.has(topic)||!int(attempts)||!int(correct)||correct>attempts||attempts>30000)throw new TypeError('Invalid service diagnostic topic counts.');
  seen.add(topic);return {topic,attempts,correct};
 });
 return {records:[],topics,recorded:false,excluded:0,availability:cleanAvailability(evidence)};
}
function assessment(topics,data){
 const wanted=new Set(topics),rows=data.records.filter(x=>wanted.has(x.topic)),totals=data.topics.filter(x=>wanted.has(x.topic));
 const counts=data.recorded?{attempts:rows.length,correct:rows.filter(x=>x.correct).length}:
   totals.reduce((a,x)=>({attempts:a.attempts+x.attempts,correct:a.correct+x.correct}),{attempts:0,correct:0});
 const result=assessmentEstimate(counts.correct,counts.attempts);
 const byStratum=groupAssessmentBands(rows).map(({topic,difficulty,attempts,correct})=>{
  const a=assessmentEstimate(correct,attempts);if(difficulty===null){a.estimatePct=null;a.interval95=null;}
  const matching=rows.filter(x=>x.topic===topic&&x.difficulty===difficulty);
  const condition=flag=>{const m=matching.filter(x=>x.afterRelatedPractice===flag);return {attempts:m.length,correct:m.filter(x=>x.correct).length};};
  return {topic,difficulty,...a,relatedPracticeObservations:{withoutRecordedRelatedPractice:condition(false),afterRecordedRelatedPractice:condition(true),
    meaning:'Separate selected observations, not randomized or equated pre/post learning evidence.'},
    predictionStatus:difficulty===null?'unknown-difficulty':a.estimatePct===null?'insufficient-comparable-items':'comparable-item-estimate'};
 });
 const single=data.recorded&&byStratum.length===1&&byStratum[0].difficulty!==null;
 if(!single){result.estimatePct=null;result.interval95=null;}
 const byDifficulty=[1,2,3,null].map(difficulty=>{
  const rr=rows.filter(x=>x.difficulty===difficulty),observed=assessmentEstimate(rr.filter(x=>x.correct).length,rr.length);
  const topics=new Set(rr.map(x=>x.topic));if(difficulty===null||topics.size!==1){observed.estimatePct=null;observed.interval95=null;}
  return {difficulty,topicsObserved:topics.size,...observed};
 }).filter(x=>x.attempts);
 const predictionStatus=!data.recorded?'legacy-or-no-item-records':!counts.attempts?'no-observations':byStratum.length>1?'mixed-strata':byStratum[0].difficulty===null?'unknown-difficulty':result.estimatePct===null?'insufficient-comparable-items':'comparable-item-estimate';
 return {...result,predictionStatus,byDifficulty,byStratum,
  ...(single?{predictionScope:{topic:byStratum[0].topic,difficulty:byStratum[0].difficulty}}:{}),
  source:data.recorded?'first diagnostic attempt per distinct recorded item family':'legacy current service topic totals',
  meaning:'Aggregate observed counts describe only the selected item mix. A prospective estimate is shown only for a single known topic/difficulty; inspect individual comparable strata when the mix differs. Not a general skill rating or percentile.',
  confidence:'A Wilson 95% interval describes observed success within a known comparable band, not a predictive interval. Mixed/unknown bands have no pooled interval. Item difficulties are authored, not empirically equated; selection, dependence and outside assistance are not controlled.'};
}
function nextAssessmentFor(topics,data,focus,assessment){
 const wanted=new Set(topics);
 if(!topics.length)return {status:'no-direct-assessment-dimension',meaning:'This dimension requires other observed evidence; do not invent a direct skill score.'};
 if(!data.availability)return {status:'catalogue-coverage-unavailable',meaning:'Use appropriate existing diagnostic focus if new families are available; this record does not establish novelty.'};
 if(data.availability.noveltyStatus==='exposure-uncertain')return {status:'novelty-uncertain',meaning:'Recorded exposure is incomplete; do not claim unseen assessment evidence.'};
 const available=data.availability.bands.filter(x=>wanted.has(x.topic)),eligible=available.map(b=>{
  const current=assessment.byStratum.find(s=>s.topic===b.topic&&s.difficulty===b.difficulty);
  const attempts=current?.attempts??0;
  // Authenticated profiles may merge first-family evidence from older
  // continuations. Subtract the earlier distinct observations conservatively
  // from current-session not-known-exposed counts; never promise that
  // repeating a family after account reset creates new evidence.
  const earlier=b.currentRecordedFamilies===null?0:Math.max(0,attempts-b.currentRecordedFamilies);
  const unseenFamilies=Math.max(0,b.unseenFamilies-earlier),canReach=attempts+unseenFamilies>=3,
    partiallyComplete=attempts>0&&attempts<3&&canReach;
  const width=current?.interval95?current.interval95[1]-current.interval95[0]:100;
  return {...b,unseenFamilies,attempts,canReach,partiallyComplete,width};
 }).filter(x=>x.unseenFamilies>0&&x.foci.length);
 if(!eligible.length)return {status:available.length?'no-unencountered-family':'no-direct-catalogue-band',meaning:'No matching new family can be conservatively established in this catalogue/retained continuation evidence. Practice, review completed games, or collect new verified items; familiar repeats do not establish independent ability.'};
 eligible.sort((a,b)=>Number(b.partiallyComplete)-Number(a.partiallyComplete)||Number(b.canReach)-Number(a.canReach)||
  (a.partiallyComplete&&b.partiallyComplete?b.attempts-a.attempts:a.attempts-b.attempts)||b.width-a.width||a.difficulty-b.difficulty||a.topic.localeCompare(b.topic,'en'));
 const x=eligible[0],selected=x.foci.includes(focus)?focus:(x.foci.find(f=>!['balanced','comprehensive'].includes(f))??x.foci[0]);
 return {status:'available',topic:x.topic,difficulty:x.difficulty,recordedAttemptsInBand:x.attempts,newFamiliesAvailable:x.unseenFamilies,
  focus:selected,canReachMinimumComparableCount:x.canReach,completingComparableSample:x.partiallyComplete,
  startArguments:{mode:'diagnostic',focus:selected,assessmentBand:{topic:x.topic,difficulty:x.difficulty}},
  reason:x.partiallyComplete?'Complete a small comparable band rather than mixing unlike exercises.':x.attempts>=3?'Collect more distinct observations in this already measured comparable band.':x.canReach?'Begin a comparable band with enough available families to potentially reach the initial three-observation threshold.':'Try the distinct available items; this sparse catalogue band cannot yet reach the initial comparable estimate.',
  meaning:'The count is a conservative current-continuation availability bound, accounting for older recorded first families where known; older practice exposure after a reset and outside familiarity may still be unknown. The exact assessmentBand in startArguments selects only this authored band and excludes known exposed families in the current continuation; saved profiles also exclude earlier recorded diagnostic families. Outside exposure is unknown. Only unhinted first families count. Difficulty labels are authored, not equated.'};
}
function observation(label,value,unit,sampleSize,meaning,interval95=null){
 const v=n(value);return v===null||!int(sampleSize)||!sampleSize?null:{label,value:v,unit,sampleSize,meaning,interval95};
}
const obs=(...xs)=>xs.filter(Boolean);
function gamesFor(id,g){
 if(!g)return [];
 const e=g.engine??{},c=g.clock??{},phase=e.byPhase??{},mate=e.mateInOne??{},win=e.winningPositionOutcomes??{},d=e.recoverableDisadvantageOutcomes??{};
 switch(id){
  case 'tactical-awareness':return obs(observation('Mate-in-one opportunities found',mate.handledPercentage,'%',mate.games,'First verified immediate mate opportunity per sampled completed game.',mate.interval95));
  case 'endgame-technique':return obs(observation('Median measured endgame loss',phase.endgame?.medianCpLoss,'cp',phase.endgame?.moves,'Sampled low-material decisions, not mastery.'));
  case 'defensive-awareness':return obs(observation('Score after modest disadvantage',d.scorePercentage,'%',e.recoverableDisadvantageGames,'Completed game score after first measured modest disadvantage; not proof of correct defense.',d.scoreInterval95));
  case 'advantage-conversion':return obs(observation('Wins after measured advantage',win.winPercentage,'%',e.winningPositionGames,'Sampled +200cp or positive mate estimate; not a guaranteed win.',win.winInterval95));
  case 'decision-quality':return obs(observation('Large measured losses',e.largeLossPercentage,'%',e.comparableMoves,'Among comparable sampled decisions; >=100cp loss, not human accuracy.'),observation('Median measured loss',e.medianCpLoss,'cp',e.comparableMoves,'Exact bounded engine searches.'));
  case 'pressure-performance':return obs(observation('Large losses in time trouble',e.underTimeTrouble?.largeLossPercentage,'%',e.underTimeTrouble?.moves,'Engine and clock measured decisions; position and time selection confound results.'),observation('Large losses outside time trouble',e.outsideTimeTrouble?.largeLossPercentage,'%',e.outsideTimeTrouble?.moves,'Measured decisions outside the clock-trouble threshold.'));
  case 'time-management':return obs(observation('Games reaching recorded time trouble',c.timeTroubleGamePercentage,'%',c.observedClockGames,'Only games with observed pre-move clocks; lower is not intrinsically better. '+CAREER_TROUBLE_RULE,c.timeTroubleGameInterval95),observation('Median observed move time',c.medianSeconds,'s',c.moves,'Adjacent annotated intervals. Mixing time controls changes the unadjusted median; not a measure of thinking ability.'),observation('Explicit time-forfeit losses',c.flaggedLosses,'games',g.games,'Recorded termination labels; no inference from an empty clock.'));
  case 'opening-knowledge':return obs(observation('Median opening move time',c.openingMedianSeconds,'s',c.phases?.opening?.moves,'Clock evidence, not opening knowledge.'),observation('Median measured opening loss',phase.opening?.medianCpLoss,'cp',phase.opening?.moves,'Sampled engine decisions, not repertoire mastery.'));
  default:return [];
 }
}
function profilePatterns(report){
 const g=report?.overall;if(!g||!g.games)return [];
 const result=[],add=(id,label,value,unit,sampleSize,description)=>{
  if(n(value)!==null&&int(sampleSize)&&sampleSize>0)result.push({id,label,value,unit,sampleSize,description});
 };
 const style=g.styleMeasurements;
 if(style){
  add('forcing-moves','Checks or captures',style.forcingMovePercentage,'%',style.playerMoves,'Recorded move choices, not an aggression rating.');
  add('castling','Opening castling',style.openingCastlingPercentage,'%',style.openingEligibleGames,'Standard-start games reaching ten full moves; castling by then.');
  add('endgame-reached','Low-material phase reached',style.endgameGamePercentage,'%',style.games,'Material-threshold phase; not an endgame preference.');
  add('opening-breadth','Recorded opening variety',style.distinctOpenings,'openings',style.openingLabeledGames,'Distinct opening labels; sensitive to source names and sample size.');
 }
 const top=g.openings?.[0];if(top)add('most-played-opening','Most recorded opening',pct(top.games,g.games),'%',g.games,top.name+'; '+top.games+' games in the selected set.');
 const c=g.clock??{};
 add('clock-pressure','Observed time trouble',c.timeTroubleGamePercentage,'%',c.observedClockGames,'Recorded clock threshold; unobserved clocks excluded.');
 for(const [key,label] of [['white','White'],['black','Black']])if(g.colors?.[key])add('score-'+key,label+' score',g.colors[key].scorePercentage,'%',g.colors[key].games,'Win=1, draw=½, loss=0; opponent and control mixes may differ.');
 return result;
}
function mistakes(report){
 const e=report?.overall?.engine,c=report?.overall?.clock,g=report?.overall;
 if(!g)return [];
 const out=[],mate=e?.mateInOne;
 if(mate?.missed>=1)out.push({id:'missed-mate-in-one',title:'Missed immediate checkmates',count:mate.missed,denominator:mate.games,recurrence:mate.missed>=2?'repeated':'one-observed',focus:'tactics',meaning:'First sampled exact mate-in-one opportunity per completed game.',examples:(e.tacticalExamples??[]).slice(0,3).map(({gameId,ply,played,reason})=>({gameId,ply,played,reason}))});
 if(c?.flaggedLosses>=1)out.push({id:'flagged-losses',title:'Losses on time',count:c.flaggedLosses,denominator:g.games,recurrence:c.flaggedLosses>=2?'repeated':'one-observed',focus:'time-pressure',meaning:'Explicit recorded time-forfeit losses.'});
 if(e?.games>=2&&e.largeLosses>=2)out.push({id:'measured-large-losses',title:'Repeated large engine losses',count:e.largeLosses,denominator:e.comparableMoves,recurrence:'multiple-observed-moves',focus:'calculation',meaning:'Sampled completed-game moves losing at least 100cp. Multiple moves may share a game; no tactical motif inferred.'});
 const patterns=e?.patterns;
 if(patterns?.exchanges.gamesWithSuchError>=2)out.push({id:'exchange-start-errors',title:'Repeated measured errors when initiating capture sequences',count:patterns.exchanges.gamesWithSuchError,
   denominator:patterns.exchanges.gamesWithCaptureRecapture,recurrence:'repeated-across-games',focus:'calculation',
   meaning:'Sampled actual same-square capture/recapture starts with a measured engine loss or mate error. Not proof that exchanging caused the loss.'});
 for(const m of (patterns?.actualReplyMotifs??[]).slice(0,3))if(m.games>=2)out.push({id:'opponent-'+m.motif,title:'Recurring opponent '+m.motif+' after measured errors',count:m.games,
   denominator:patterns.coverage.actualReplyGamesChecked,recurrence:'repeated-across-games',focus:'tactics',
   meaning:'Geometry in actual opponent replies selectively examined after sampled errors, not a miss percentage across all tactical opportunities.'});
 const low=patterns?.conversionUnderClock.buckets.below;
 if(low?.suchGamesEventuallyLost>=2)out.push({id:'favorable-under-clock-loss',title:'Favorable sampled positions with low observed clock followed by losses',count:low.suchGamesEventuallyLost,
   denominator:low.gamesWithFavorableRoot,recurrence:'repeated-across-games',focus:'time-pressure',
   meaning:'Sampled favorable root at less than 60 seconds, followed by a completed loss. Exact sampled transitions and separate flags are in the career investigation; no time-pressure causal diagnosis.'});

 return out.sort((a,b)=>Number(a.id==='measured-large-losses')-Number(b.id==='measured-large-losses'));
}
function learningProgress(records){
 const groups=new Map();
 for(const x of records){const k=JSON.stringify([x.topic,x.difficulty]);if(!groups.has(k))groups.set(k,[]);groups.get(k).push(x);}
 const result=[];
 for(const rr of groups.values()){
  if(rr.length<6)continue;
  const earlier=rr.slice(0,Math.floor(rr.length/2)),recent=rr.slice(earlier.length);
  if(earlier.at(-1).occurredAt>=recent[0].occurredAt)continue;
  const a=assessmentEstimate(earlier.filter(x=>x.correct).length,earlier.length),b=assessmentEstimate(recent.filter(x=>x.correct).length,recent.length);
  if(rr[0].difficulty===null){a.estimatePct=null;b.estimatePct=null;a.interval95=null;b.interval95=null;}
  result.push({topic:rr[0].topic,difficulty:rr[0].difficulty,earlier:{...a,through:earlier.at(-1).occurredAt},recent:{...b,from:recent[0].occurredAt},differencePoints:r(b.observedSuccessPct-a.observedSuccessPct),
   interpretation:rr[0].difficulty===null?'unknown-difficulty':a.attempts>=10&&b.attempts>=10&&b.interval95[0]>a.interval95[1]?'higher-observed-success':a.attempts>=10&&b.attempts>=10&&b.interval95[1]<a.interval95[0]?'lower-observed-success':'inconclusive',
   meaning:'Different recorded item families in the same topic/difficulty; not equated items or proof of learning transfer.'});
 }
 return result;
}
/** Chronological, no-lookahead calibration diagnostic on selected first attempts.
 * Actual user observations required for an empirical statement. */
export function evaluateAssessmentCalibration(learningEvidence){
 const data=cleanAssessment(learningEvidence),past=new Map(),pooled=new Map(),topicPooled=new Map(),evaluated=[];
 let unknownDifficulty=0,insufficientPrior=0;
 const familyDimension=topic=>dimensions.find(x=>x[2].includes(topic))?.[0]??'topic:'+topic;
 const predict=p=>(p.correct+.5)/(p.count+1);
 const add=(map,key,row)=>{const p=map.get(key)??{count:0,correct:0};p.count++;p.correct+=Number(row.correct);map.set(key,p);};
 for(let i=0;i<data.records.length;){
  let j=i+1;while(j<data.records.length&&data.records[j].occurredAt===data.records[i].occurredAt)j++;
  for(const row of data.records.slice(i,j)){
   if(row.difficulty===null){unknownDifficulty++;continue;}
   const p=past.get(assessmentBandKey(row.topic,row.difficulty)),dimension=pooled.get(familyDimension(row.topic)),topic=topicPooled.get(row.topic);
   if(p?.count>=3)evaluated.push({y:Number(row.correct),prediction:predict(p),raw:p.correct/p.count,
     pooledDimension:predict(dimension),pooledTopic:predict(topic)});
   else insufficientPrior++;
  }
  for(const row of data.records.slice(i,j)){
   add(past,assessmentBandKey(row.topic,row.difficulty),row);add(pooled,familyDimension(row.topic),row);add(topicPooled,row.topic,row);
  }
  i=j;
 }
 const mean=xs=>xs.length?r(xs.reduce((a,b)=>a+b,0)/xs.length,6):null;
 const bins=Array.from({length:5},(_,i)=>{const x=evaluated.filter(z=>Math.min(4,Math.floor(5*z.prediction))===i);return {from:i/5,to:(i+1)/5,attempts:x.length,meanPrediction:mean(x.map(z=>z.prediction)),observedRate:mean(x.map(z=>z.y))};}).filter(x=>x.attempts);
 return {heldOutAttempts:evaluated.length,totalDistinctFirstAttempts:data.records.length,unknownDifficultyExcluded:unknownDifficulty,insufficientComparablePrior:insufficientPrior,
  coveragePct:pct(evaluated.length,data.records.length),posteriorBrier:mean(evaluated.map(x=>(x.prediction-x.y)**2)),rawRateBrier:mean(evaluated.map(x=>(x.raw-x.y)**2)),
  pooledDimensionBrier:mean(evaluated.map(x=>(x.pooledDimension-x.y)**2)),pooledTopicBrier:mean(evaluated.map(x=>(x.pooledTopic-x.y)**2)),
  constantHalfBrier:evaluated.length?0.25:null,bins,
  status:evaluated.length<30?'insufficient-calibration-data':'descriptive-calibration-check',meaning:'Chronological one-step prediction on the same eligible outcomes, using prior distinct known-topic/difficulty families only; pooled descriptive baselines are evaluated on that same subset. Same-time receipts do not train each other. Coverage and calibration reflect the observed selection, not equated items or population skill.'};
}
/** Use trusted internal service reports only; never accept client grades. */
export function buildPlayerSkillProfile({learningEvidence,careerReport}={}){
 if(careerReport!==undefined&&careerReport?.kind!=='career-insights')throw new TypeError('Expected internal career report.');
 const data=cleanAssessment(learningEvidence),game=careerReport?.overall;
 const dims=dimensions.map(([id,label,topics,focus,action])=>{
  const a=assessment(topics,data),gameObservations=gamesFor(id,game);
  const status=a.status==='observed'?'observed':a.attempts||gameObservations.length?'limited-sample':'insufficient-evidence';
  return {id,label,status,assessment:a,gameObservations,nextAction:action,assessmentFocus:focus,nextAssessment:nextAssessmentFor(topics,data,focus,a)};
 });
 const recurringMistakes=mistakes(careerReport),recommendations=[];
 for(const m of recurringMistakes.filter(x=>x.count>=2))recommendations.push({title:m.title,reason:m.count+'/'+m.denominator+' observed. '+m.meaning,focus:m.focus,
   ...(careerReport?.archiveCoverage?{followUp:{tool:'investigate_full_chess_history',suggestedArguments:{focus:m.focus==='time-pressure'?'clock':'mistakes'},lookForPatternId:m.id,meaning:'Reuse the current archive continuation and same filters. Look for the indicated pattern in returned position references; it is not an input argument.'}}:{})});
 // Prefer conservative evidence of a missed goal over raw miss counts,
 // which systematically prioritize heavily-sampled topics. This is a
 // practice selection heuristic, not an ordering of latent skill levels.
 const ranked=rankObservedMissBands(data.records),usedDims=new Set();
 for(const band of ranked){
  const d=dimensions.find(x=>x[2].includes(band.topic)),x=d&&dims.find(x=>x.id===d[0]);
  if(!x||usedDims.has(x.id)||usedDims.size>=3)continue;
  usedDims.add(x.id);
  recommendations.push({title:'Practise '+x.label.toLowerCase(),reason:`${band.correct}/${band.attempts} first answers met the selected ${band.topic}${band.difficulty===null?' (unspecified difficulty)':' authored difficulty '+band.difficulty} goal. `+
    (band.repeated?'Repeated misses in this comparable band.':band.difficulty===null?'Difficulty is unspecified; use these observed errors for practice without inferring a comparable band.':'A single observed miss or sparse band suggests practice, not a generalized weakness.'),
    focus:x.assessmentFocus,practice:x.nextAction,observedBand:{topic:band.topic,difficulty:band.difficulty,attempts:band.attempts,misses:band.misses}});
 }
 // Reuse verified completed-game coaching observations. These are practice
 // suggestions, not causal diagnoses; avoid the old rapid/blitz fallback.
 const focusByTitle={'Clock discipline':'time-pressure','Opening fluency':'opening','Expand opening familiarity':'opening','Immediate mating patterns':'tactics','Candidate-move discipline':'calculation','Advantage conversion':'endgame'};
 for(const idea of careerReport?.trainingPlan??[]){
  const focus=Object.hasOwn(focusByTitle,idea.title)?focusByTitle[idea.title]:null;
  if(focus&&!recommendations.some(x=>x.focus===focus))recommendations.push({...idea,focus});
 }
 const c=game?.clock;
 if(c?.observedClockGames>=3&&c.timeTroubleGames>=2&&c.timeTroubleGamePercentage>=30&&!recommendations.some(x=>x.focus==='time-pressure'))recommendations.push({
  title:'Clock discipline',reason:c.timeTroubleGames+'/'+c.observedClockGames+' games with recorded clocks reached the observed time-trouble threshold.',focus:'time-pressure',
  practice:'Try a timed training game. Scan checks, captures and threats; review recorded phase timings afterwards.'});
 if(!recommendations.length)recommendations.push({title:'Build an evidence-based training plan',reason:'Not enough comparable repeated observations to rank weaknesses reliably.',focus:'balanced',practice:'Try a short unhinted diagnostic and review several completed games.'});
 const assessmentPlan=dims.filter(d=>d.nextAssessment.status==='available').sort((a,b)=>Number(b.nextAssessment.completingComparableSample)-Number(a.nextAssessment.completingComparableSample)||Number(b.nextAssessment.canReachMinimumComparableCount)-Number(a.nextAssessment.canReachMinimumComparableCount)||
   (a.nextAssessment.completingComparableSample&&b.nextAssessment.completingComparableSample?b.nextAssessment.recordedAttemptsInBand-a.nextAssessment.recordedAttemptsInBand:a.nextAssessment.recordedAttemptsInBand-b.nextAssessment.recordedAttemptsInBand)||a.nextAssessment.difficulty-b.nextAssessment.difficulty).slice(0,4).map(d=>({dimension:d.id,...d.nextAssessment}));
 const progress={diagnostic:learningProgress(data.records),careerByPool:(careerReport?.pools??[]).filter(x=>x.trends?.length||x.ratings?.length).map(x=>({source:x.source,timeClass:x.timeClass,rated:x.rated,trends:(x.trends??[]).slice(-12),ratings:(x.ratings??[]).slice(-12)}))};
 return {schemaVersion:1,kind:'player-skill-profile',dimensions:dims,patterns:profilePatterns(careerReport),recurringMistakes,progress,assessmentPlan,recommendations:recommendations.slice(0,6),
  coverage:{careerGames:game?.games??0,diagnosticFamilies:data.recorded?data.records.length:null,assessmentAttempts:data.recorded?data.records.length:data.topics.reduce((s,x)=>s+x.attempts,0),duplicateOrRelatedRecordsExcluded:data.excluded,engineMoves:game?.engine?.moves??0,clockMoves:game?.clock?.moves??0,historyTruncated:learningEvidence?.historyTruncated===true},
  calibration:evaluateAssessmentCalibration(learningEvidence),limitations:[
   'Diagnostic estimates refer only to comparable authored topic/difficulty strata. Mixed counts are observed descriptions, not prospective success estimates. No population calibration, Elo, ability percentile or universal mastery index is asserted.',
   'Only unhinted first service-graded diagnostics enter estimates. Outside help and prior exposure cannot be verified. Practice, guided, hinted and recall completions do not raise estimates.',
   'Game observations are separate from diagnostic estimates. Engine results are bounded samples; unknown clocks, rating pools, opposition and conditions confound results.',
   'Unobserved dimensions remain unknown. Progress across unmatched item sets is descriptive only.']};
}

const filters=new Set(['label','from','through','timeClasses','source','rated','opening','color','opponentRatingMin','opponentRatingMax','relativeRatingMin','relativeRatingMax']);
export function validateCareerCohort(input={}){
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!filters.has(k)))throw new TypeError('Unknown cohort filter.');
 const f={...input};
 if(f.label!==undefined&&(!text(f.label)||f.label.length>120))throw new TypeError('Invalid cohort label.');
 for(const key of ['from','through'])if(f[key]!==undefined&&(!int(f[key])||f[key]>253402300799999))throw new RangeError('Use UTC millisecond cohort dates.');
 if(f.from!==undefined&&f.through!==undefined&&f.from>f.through)throw new RangeError('Cohort period is reversed.');
 if(f.source!==undefined&&!['lichess','chess.com','pgn'].includes(f.source))throw new RangeError('Unknown source.');
 if(f.rated!==undefined&&f.rated!==null&&typeof f.rated!=='boolean')throw new TypeError('rated must be true, false or null.');
 if(f.color!==undefined&&!['white','black'].includes(f.color))throw new TypeError('Choose white or black.');
 if(f.opening!==undefined&&(!text(f.opening)||f.opening.length>160))throw new TypeError('Choose exact opening name or ECO.');
 if(f.timeClasses!==undefined&&(!Array.isArray(f.timeClasses)||!f.timeClasses.length||new Set(f.timeClasses).size!==f.timeClasses.length||f.timeClasses.some(x=>!CAREER_TIME_CLASSES.includes(x))))throw new TypeError('Unknown distinct time classes.');
 for(const [a,b,min,max] of [['opponentRatingMin','opponentRatingMax',1,10000],['relativeRatingMin','relativeRatingMax',-9999,9999]]){
  for(const k of [a,b])if(f[k]!==undefined&&(!Number.isSafeInteger(f[k])||f[k]<min||f[k]>max))throw new RangeError('Invalid opponent rating bounds.');
  if(f[a]!==undefined&&f[b]!==undefined&&f[a]>f[b])throw new RangeError('Rating range is reversed.');
 }
 return f;
}
function matches(x,f){
 return (f.from===undefined||x.at!==null&&x.at>=f.from)&&(f.through===undefined||x.at!==null&&x.at<=f.through)&&(!f.timeClasses||f.timeClasses.includes(x.timeClass))&&
  (f.source===undefined||x.source===f.source)&&(f.rated===undefined||x.rated===f.rated)&&(f.color===undefined||x.color===f.color)&&
  (f.opening===undefined||x.opening&&[x.opening.name,x.opening.eco].some(y=>normal(y)===normal(f.opening)))&&
  (f.opponentRatingMin===undefined||x.opponentRating!==null&&x.opponentRating>=f.opponentRatingMin)&&(f.opponentRatingMax===undefined||x.opponentRating!==null&&x.opponentRating<=f.opponentRatingMax)&&
  (f.relativeRatingMin===undefined||x.relativeRating!==null&&x.relativeRating>=f.relativeRatingMin)&&(f.relativeRatingMax===undefined||x.relativeRating!==null&&x.relativeRating<=f.relativeRatingMax);
}
export function selectCareerCohort({games,player,filters={}}={}){
 const f=validateCareerCohort(filters);
 return selectCareerGames({games,player}).games.filter(game=>matches(careerCohortFacts(game,player),f));
}
export function compareCareerGames({games,player,left={},right={},phase,engineEvidence}={}){
 if(phase!==undefined&&!['opening','middle','endgame'].includes(phase))throw new TypeError('Phase must be opening, middle or endgame.');
 const a=validateCareerCohort(left),b=validateCareerCohort(right);
 const picked=selectCareerGames({games,player}).games.map(game=>({game,facts:careerCohortFacts(game,player)}));
 const l=picked.filter(x=>matches(x.facts,a)).map(x=>x.game),rr=picked.filter(x=>matches(x.facts,b)).map(x=>x.game),ids=new Set(l.map(careerGameKey));
 const leftReport=buildCareerReport({games:l,player,engineEvidence}),rightReport=buildCareerReport({games:rr,player,engineEvidence});
 return {...compareCareerReports({leftReport,rightReport,leftLabel:a.label??'Group A',rightLabel:b.label??'Group B',phase}),filters:{left:a,right:b},
  overlappingGames:rr.filter(g=>ids.has(careerGameKey(g))).length,selectedDistinctGames:picked.length,limitations:['The same underlying collection was filtered into both cohorts; overlap is reported.',...compareLimitations]};
}
const compareLimitations=[
 'Scores are win=1/draw=½/loss=0. Raw ratings from different source/time-control pools are not interchangeable.',
 'Differences are descriptive, not causal. Opposition, selection, clock annotations, opening difficulty, period and overlapping games may change conclusions.',
 'A phase selects observed move-level clock/engine measurements; game totals and outcomes describe whole games.',
 'Missing measurements remain null, not zero. Engine estimates require comparable sampled conditions, and repeated moves within a game are dependent.',
 'Clock time is observed elapsed consumption, not pure thinking time. The median is not adjusted for source/control mix; even the same broad time class can include different initial times and increments.'];
function slim(report,label,phase){
 if(report?.kind!=='career-insights'||!report.overall||!int(report.overall.games))throw new TypeError('Expected trusted internal career cohort report.');
 const x=report.overall;
 const poolClock=p=>{
   const c=p.clock??{},observed=phase?c.phases?.[phase]:c;
   const count=v=>int(v)?v:null;
   return {elapsedMoves:count(observed?.moves),medianSeconds:n(observed?.medianSeconds),
     ...(!phase?{budgetObservedMoves:count(c.budgetObservedMoves),medianBudgetPercent:n(c.medianBudgetPercent),
      observedPreClockGames:count(c.observedClockGames),troubleGames:count(c.timeTroubleGames),troubleGamePercentage:n(c.timeTroubleGamePercentage)}:{})};
 };
 return {label:text(label,120)||'Group',games:x.games,wins:x.wins,draws:x.draws,losses:x.losses,scorePercentage:x.scorePercentage??null,scoreInterval95:x.scoreInterval95??null,
  pools:(report.pools??[]).map(p=>({source:p.source,timeClass:p.timeClass,rated:p.rated,games:p.games,scorePercentage:p.scorePercentage,latestRating:p.ratingSummary?.latest?.rating??null,ratingBaseline:p.ratingBaseline??null,clock:poolClock(p)}))};
}
export function compareCareerReports({leftReport,rightReport,leftLabel='Group A',rightLabel='Group B',phase}={}){
 if(phase!==undefined&&!['opening','middle','endgame'].includes(phase))throw new TypeError('Phase must be opening, middle or endgame.');
 const left=slim(leftReport,leftLabel,phase),right=slim(rightReport,rightLabel,phase);
 const a=leftReport.overall,b=rightReport.overall,ca=a.clock??{},cb=b.clock??{},ea=a.engine??{},eb=b.engine??{},metrics=[];
 function add(id,label,x,y,unit,ln,rn,meaning,leftInterval=null,rightInterval=null,comparable=true){
  const l=n(x),rr=n(y);if(l===null&&rr===null)return;
  metrics.push({id,label,left:l,right:rr,unit,leftN:int(ln)?ln:null,rightN:int(rn)?rn:null,delta:l===null||rr===null||!comparable?null:r(l-rr,2),leftInterval,rightInterval,meaning});
 }
 add('score','Game score',a.scorePercentage,b.scorePercentage,'%',a.games,b.games,'Entire selected completed games.',a.scoreInterval95??null,b.scoreInterval95??null);
 add('wins','Win rate',a.winPercentage??pct(a.wins,a.games),b.winPercentage??pct(b.wins,b.games),'%',a.games,b.games,'Whole-game wins.',a.winInterval95??null,b.winInterval95??null);
  // Compare rating-adjusted descriptive residual only when both cohorts are
  // from the same single rated pool. Never merge raw ratings across pools.
  if(left.pools.length===1&&right.pools.length===1){
    const p=left.pools[0],q=right.pools[0],same=p.source===q.source&&p.timeClass===q.timeClass&&p.rated===true&&q.rated===true;
    if(same&&p.ratingBaseline&&q.ratingBaseline)add('rating-baseline','Score above rating baseline',p.ratingBaseline.differencePoints,q.ratingBaseline.differencePoints,'pp',p.ratingBaseline.games,q.ratingBaseline.games,'Within the same rated provider pool; observed score minus logistic expected score. Model and sample dependent.');
  }
 const mixedPools=left.pools.length>1||right.pools.length>1,singlePools=left.pools.length===1&&right.pools.length===1;
 const sameBroadPool=singlePools&&['source','timeClass','rated'].every(k=>left.pools[0][k]===right.pools[0][k]);
 const canShowRawClockDelta=singlePools;
 const clockScope={mixedPools,sameBroadPool,compositionAdjusted:false,clockDeltaShownForSinglePoolsOnly:true,
   leftPoolCount:left.pools.length,rightPoolCount:right.pools.length,phase:phase??null,relativeTroubleRule:CAREER_TROUBLE_RULE,
   meaning:mixedPools?'At least one cohort mixes broad source/time-class/rating-status pools. Pooled clock medians and relative trouble rates are unadjusted descriptions of each selection; no pooled difference is shown. Inspect each side’s pool clock evidence. The pool mixture itself can change these values.':'Clock metrics describe each selection; a displayed raw difference is descriptive only. Even the same broad pool can combine different base times and increments. No exact-control, position or opponent matching is implied.'};
 const clockMeaning=' Seconds reflect observed clock consumption, not pure thinking time. Exact controls may differ even within a broad pool.'+(mixedPools?' Unadjusted pooled values; no pooled delta.':'');
 const ap=phase?ca.phases?.[phase]:ca,bp=phase?cb.phases?.[phase]:cb;
 const clockLabel=label=>mixedPools?'Unadjusted pooled '+label:label[0].toUpperCase()+label.slice(1);
 add('move-time',clockLabel(phase?'median '+phase+' move time':'median move time'),ap?.medianSeconds,bp?.medianSeconds,'s',ap?.moves,bp?.moves,'Valid adjacent same-color post-move clock observations.'+clockMeaning,null,null,canShowRawClockDelta);
 if(!phase){
  add('budget-share',clockLabel('median estimated budget consumed per move'),ca.medianBudgetPercent,cb.medianBudgetPercent,'%',ca.budgetObservedMoves,cb.budgetObservedMoves,'Initial time plus forty increments; normalization heuristic, not exact game budget.'+(mixedPools?' Unadjusted pooled values; no pooled delta.':''),null,null,canShowRawClockDelta);
  add('time-trouble',clockLabel('games reaching relative clock trouble'),ca.timeTroubleGamePercentage,cb.timeTroubleGamePercentage,'%',ca.observedClockGames,cb.observedClockGames,'Only games with observed pre-move clocks. '+CAREER_TROUBLE_RULE+' Example: 180s initial => <=18s; 600s initial => <=60s.'+(mixedPools?' Unadjusted pooled rates; no pooled delta.':''),ca.timeTroubleGameInterval95??null,cb.timeTroubleGameInterval95??null,canShowRawClockDelta);
  add('flag','Time-forfeit loss rate',pct(ca.flaggedLosses,a.games),pct(cb.flaggedLosses,b.games),'%',a.games,b.games,'Only explicit recorded flags; whole selected games, not a clock-threshold rate.');
 }
 const ex=phase?ea.byPhase?.[phase]:ea,ey=phase?eb.byPhase?.[phase]:eb,en1=phase?ex?.moves:ex?.comparableMoves,en2=phase?ey?.moves:ey?.comparableMoves;
 // A durable sample may come from different engine versions or search
 // budgets. Preserve both descriptions, but do not manufacture a comparison.
 const lp=leftReport.engineProgress,rp=rightReport.engineProgress;
 const comparableEngine=!lp&&!rp||lp?.groups?.length===1&&rp?.groups?.length===1&&lp.groups[0].engine===rp.groups[0].engine&&lp.groups[0].nodes===rp.groups[0].nodes;
 const engineScope=comparableEngine?'':' Engine search profiles differ or are missing; no cross-profile difference is calculated.';
 add('engine-loss','Median measured centipawn loss',ex?.medianCpLoss,ey?.medianCpLoss,'cp',en1,en2,'Sampled exact engine comparisons only.'+engineScope,null,null,comparableEngine);
 add('large-engine-loss','Large measured loss rate',phase?pct(ex?.largeLosses,en1):ex?.largeLossPercentage,phase?pct(ey?.largeLosses,en2):ey?.largeLossPercentage,'%',en1,en2,'At least 100cp loss among comparable decisions, not human accuracy.'+engineScope,null,null,comparableEngine);
 if(!phase)add('mate-in-one','First sampled mate-in-one found',ea.mateInOne?.handledPercentage,eb.mateInOne?.handledPercentage,'%',ea.mateInOne?.games,eb.mateInOne?.games,'Verified immediate mates, one selected opportunity per game.'+engineScope,ea.mateInOne?.interval95??null,eb.mateInOne?.interval95??null,comparableEngine);
 const profiles=p=>(p?.groups??[]).slice(0,4).map(x=>({engine:x.engine,nodes:x.nodes,measuredGames:x.games,measuredMoves:x.moves}));
 const engineScopeInfo=lp||rp?{compatibleSearchProfiles:comparableEngine,leftProfiles:profiles(lp),rightProfiles:profiles(rp),meaning:'Matching engine/search budgets permit descriptive comparisons, not matched sampling or causal attribution.'}:undefined;
 return {schemaVersion:1,kind:'career-comparison',left,right,phase:phase??null,metrics,clockScope,overlappingGames:null,...(engineScopeInfo?{engineScope:engineScopeInfo}:{}),limitations:compareLimitations};
}

