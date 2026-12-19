import {createCipheriv,createDecipheriv,createHash,randomBytes} from 'node:crypto';
import {learningBank} from './learning-bank.mjs';
import {planCurriculum,timePressurePracticeTiming} from './curriculum-plan.mjs';
import {wilson95} from './evidence-model.mjs';
import {assessmentBandKey,rankObservedMissBands} from './assessment-strata.mjs';
import {checkedBoard,pushUci,toUci} from './rules.mjs';
import {ADAPTIVE_ASSESSMENT_LIMITS,selectAdaptiveAssessmentItem} from './adaptive-assessment-policy.mjs';
import {verifiedPersonalMates,verifiedReviewPracticeDrills,personalLesson,personalPositionKey,PERSONAL_LEARNING_LIMIT} from './personal-learning.mjs';

export const DIAGNOSTIC_LEVELS=Object.freeze(['foundations','intermediate','advanced']);
export const LEARNING_MODES=Object.freeze(['beginner','diagnostic','practice']);
export const LEARNING_ACTIONS=Object.freeze(['move','answer','hint','next','skip','resume']);
export const LEARNING_FOCI=Object.freeze(['balanced','beginner','tactics','defense','endgame','opening','time-pressure','calculation','material','positional','strategy','threat','comprehensive']);
export const LEARNING_TOKEN_LIMIT=16384;
export const LEARNING_MAX_MINUTES=120;
export const LEARNING_MAX_HISTORY=80;
const UCI=/^[a-h][1-8][a-h][1-8][qrbn]?$/;
const ITEM=/^[0-9a-f]{32}$/;
const DAY=86_400_000;
const DEFAULT_TTL_DAYS=31;
const VERSION=1;
const AAD=Buffer.from('openchess-consumer-learning-v1');
const ADAPTIVE_AAD=Buffer.from('openchess-local-adaptive-learning-v1');
const ADAPTIVE_VERSION=1;
const INTERVALS=[1,3,7,14,30];
const scoreKinds=['independent','guided','hinted','familiar'];
const outcomes=['correct','incorrect','abandoned','skipped'];
const firsts=[null,'correct','incorrect'];
// Bounded compact wire tuples keep the encrypted continuation below the
// anonymous JSON body limit even with the maximum retained history.
function packRecord(r){
  return [r.id,LEARNING_MODES.indexOf(r.mode),r.at,outcomes.indexOf(r.outcome),scoreKinds.indexOf(r.condition),
    r.hints,r.tries,firsts.indexOf(r.first),Number(r.firstIndependent),r.elapsedMs,r.targetSeconds??null,Number(r.afterRelatedPractice)];
}
function unpackRecord(a){
  if(!Array.isArray(a)||a.length!==12)throw Error();
  const [id,mode,at,outcome,condition,hints,tries,first,independent,elapsedMs,targetSeconds,afterRelatedPractice]=a;
  return {id,mode:LEARNING_MODES[mode],at,outcome:outcomes[outcome],condition:scoreKinds[condition],hints,tries,
    first:firsts[first],firstIndependent:independent===1,elapsedMs,
    ...(targetSeconds!=null?{targetSeconds}:{}),afterRelatedPractice:afterRelatedPractice===1};
}
export class ConsumerLearningError extends Error{
  constructor(code,message){super(message);this.name='ConsumerLearningError';this.code=code}
}
const bad=(code,message)=>new ConsumerLearningError(code,message);
const invalid=()=>bad('INVALID_LEARNING_REQUEST','Provide a supported learning action or option.');
const noToken=()=>bad('INVALID_LEARNING_SESSION','This learning session is missing, invalid or expired. Start a new session or provide the latest saved continuation.');
const boundedInt=(value,min,max)=>Number.isSafeInteger(value)&&value>=min&&value<=max;
const oneOf=(value,choices)=>choices.includes(value);
const shape=(input,keys)=>input!==null&&typeof input==='object'&&!Array.isArray(input)&&Object.keys(input).every(k=>keys.includes(k));
const validId=value=>typeof value==='string'&&ITEM.test(value);
const validMove=value=>typeof value==='string'&&UCI.test(value);
const base64=x=>Buffer.from(x).toString('base64url');
const ISO=t=>new Date(t).toISOString();
const answerText=value=>typeof value==='string'&&value.trim().length>0&&value.length<=160&&!/[\u0000-\u001f\u007f]/u.test(value);
const ambiguousAnswer=()=>bad('LEARNING_CLARIFY_ANSWER','I could not identify one answer. Give a single move, square, or choice as requested, or say skip.');
const normalizedText=t=>t.normalize('NFKC').toLowerCase().replace(/[‘’]/g,"'").trim();
function unwrapAnswer(text){
  return normalizedText(text)
    .replace(/^(?:(?:i (?:think|choose|pick|would play|play|would choose)(?: it(?: is|'s))?|my answer is|it is|it's|isn't it|maybe)\s+)/u,'')
    .replace(/(?:\s+or (?:something|sth))?[.?!]+$/u,'').replace(/\s+or (?:something|sth)$/u,'').trim();
}
function resolveChoice(row,answer){
  const raw=normalizedText(answer),value=unwrapAnswer(answer);
  const byId=row.choices.find(c=>c.id===raw);if(byId)return byId.id;
  const option=raw.match(/^option\s+([a-z]|[0-9]{1,2})[.?!]?$/u);
  if(option){
    const key=option[1];const choice=/^[a-z]$/u.test(key)?row.choices[key.charCodeAt(0)-97]:row.choices.find(c=>c.id===key);
    if(choice)return choice.id;
  }
  const labels=row.choices.filter(c=>normalizedText(c.label).replace(/[.?!]+$/u,'')===value);
  if(labels.length===1)return labels[0].id;
  // The displayed choices are distractors, not the domain of chess squares.
  // A single definite square outside the options is a real wrong attempt.
  if(row.choices.every(c=>/^[a-h][1-8]$/iu.test(c.label))&&/^[a-h][1-8]$/u.test(value))return null;
  throw ambiguousAnswer();
}


function resolveTypedMove(row,answer){
  const value=unwrapAnswer(answer).replace(/[–—]/g,'-');
  const coordinates=value.replace(/[-\s]/g,'');
  const legalMoves=()=>checkedBoard(row.fen).moves({verbose:true});
  const multiplePromotions=moves=>new Set(moves.map(move=>move.promotion).filter(Boolean)).size>1;
  if(validMove(coordinates)){
    if(coordinates.length===4&&/[18]$/u.test(coordinates)&&multiplePromotions(legalMoves()
      .filter(move=>move.from+move.to===coordinates)))throw ambiguousAnswer();
    return coordinates;
  }
  const sanKey=m=>m.toLowerCase().replace(/0/g,'o').replace(/[+#]$/u,'').replace(/([a-h][18])=?([qrbn])$/u,'$1=$2');
  const wanted=sanKey(value);
  if(!/^(?:o-o(?:-o)?|[kqrbn]?[a-h]?[1-8]?x?[a-h][1-8](?:=?[qrbn])?)$/u.test(wanted))throw ambiguousAnswer();
  const moves=legalMoves();
  const candidates=moves.filter(move=>sanKey(move.san)===wanted);
  if(candidates.length===1)return toUci(candidates[0]);
  if(candidates.length>1)throw ambiguousAnswer();
  // A legal promotion destination does not specify which piece to promote
  // to. Compare the exact pre-suffix SAN, so e.g. a8 does not silently turn
  // into a different move like bxa8.
  if(multiplePromotions(moves.filter(move=>move.promotion&&sanKey(move.san).replace(/=[qrbn]$/u,'')===wanted)))throw ambiguousAnswer();
  // An incomplete SAN file/rank qualifier can refer to more than one
  // legal piece. Do not choose a move or count the ambiguity as wrong.
  const pieceTarget=wanted.match(/^([kqrbn])x?([a-h][1-8])$/u);
  if(pieceTarget&&moves.filter(move=>move.piece===pieceTarget[1]&&move.to===pieceTarget[2]).length>1)throw ambiguousAnswer();
  return null;
}

function focusItems(items,focus){
  const wanted={
    balanced:null,comprehensive:null,beginner:['legal-move','mate','material','opening'],
    tactics:['mate','tactics','defense','threat'],defense:['defense','king-safety','threat'],
    endgame:['endgame'],opening:['opening'],'time-pressure':['mate','tactics','defense','material','threat'],
    calculation:['mate','tactics','endgame','defense','threat'],material:['material'],
    positional:['positional'],strategy:['positional'],threat:['threat','defense','king-safety']
  }[focus];
  return items.filter(x=>wanted===null||wanted.includes(x.skill??x.topic));
}
function sameFamily(a,b){
  return a.id===b.id||a.family===b.family||
    (a.type==='move'&&b.type==='move'&&a.fen.split(' ').slice(0,4).join(' ')===b.fen.split(' ').slice(0,4).join(' ')&&a.topic===b.topic);
}
function observed(state,row,bank){
  return state.seen.some(id=>sameFamily(bank.all.get(id),row))||row.type==='move'&&
    (state.personalExposureUnknown===true||state.personalExposureKeys?.includes(personalPositionKey(row.fen)));
}
const practiceTimingForRow=row=>timePressurePracticeTiming({difficulty:row.difficulty,minutes:row.minutes,kind:row.kind,
  multiMove:row.proof?.status==='exhaustive-forced-mate'&&row.proof.withinMoves===2});
function startQuestion(state,at,bank){
  const row=bank.all.get(state.queue[state.index]);
  // Only new, automatically timed sessions use per-item defaults. Explicit
  // timers and older signed continuations (whose 60s may have been explicit
  // or the old default) remain untouched. Advance resets the timer for the
  // next activity; resume and multi-move replies never reset it.
  if(state.autoTimedPractice===true){
    const timing=practiceTimingForRow(row);
    state.timedSeconds=timing.mode==='timed'?timing.targetSeconds:null;
  }
  state.question={startedAt:at,hints:0,tries:0,first:null,familiar:row.personal===true||observed(state,row,bank)};
  if(!state.seen.includes(row.id))state.seen.push(row.id);
  state.stage='active';
}
function playsThrough(state,row){return state.mode==='practice'&&row.proof?.status==='exhaustive-forced-mate'&&row.proof.withinMoves===2;}
function historyEntry(state,row,at,outcome,bank){
  const q=state.question;
  const triesForCleanSolve=playsThrough(state,row)?2:1;
  // A beginner lesson may contain explicit instructions or a scripted
  // opponent. Never count those as independent assessment, even before hints.
  const condition=state.mode==='beginner'||row.kind==='worked-example'||row.kind==='guided-practice'?'guided':
    q.familiar?'familiar':q.hints>0||q.tries>triesForCleanSolve?'hinted':'independent';
  const first=q.first;
  const old=state.reviews[row.id];
  const schedule=state.mode==='practice'&&row.skill!=null&&(outcome==='correct'||outcome==='incorrect'||q.first!==null||q.hints>0||outcome==='skipped');
  // Match the durable training evidence ledger's spacing logic: first
  // practice schedules day one. Early repeats never postpone or advance
  // a review. Only a new assignment after its due date can advance it.
  if(schedule&&!old)state.reviews[row.id]={interval:0,dueAt:at+DAY,credited:0};
  else if(schedule&&q.startedAt>=old.dueAt){
    const credit=outcome==='correct'&&q.hints===0&&q.tries===triesForCleanSolve&&row.kind!=='guided-practice';
    const interval=credit?Math.min(INTERVALS.length-1,old.interval+1):0;
    state.reviews[row.id]={interval,dueAt:at+INTERVALS[interval]*DAY,credited:old.credited+Number(credit)};
  }
  const normalizedTopic=t=>t==='legal-move'?'special':t==='defense'?'king-safety':t;
  const afterRelatedPractice=state.mode==='diagnostic'&&!q.familiar&&state.history.some(r=>r.mode!=='diagnostic'&&
    (r.tries>0||r.outcome==='correct')&&normalizedTopic(bank.all.get(r.id).topic)===normalizedTopic(row.topic)&&
    !sameFamily(bank.all.get(r.id),row));
  const rec={id:row.id,mode:state.mode,at,outcome,condition,hints:q.hints,tries:q.tries,
    first:first?.correct===true?'correct':first?'incorrect':null,firstIndependent:first?.uncued===true&&state.mode!=='beginner'&&!q.familiar&&row.kind!=='guided-practice'&&row.kind!=='worked-example',
    elapsedMs:Math.max(0,at-q.startedAt),afterRelatedPractice,
    ...(state.timedSeconds!=null?{targetSeconds:state.timedSeconds}:{})};
  state.history.push(rec);
  if(state.history.length>LEARNING_MAX_HISTORY){state.history.splice(0,state.history.length-LEARNING_MAX_HISTORY);state.historyTruncated=true}
}
function onboardSkip(state,bank){
  const successes=new Set();
  for(const r of state.history.filter(r=>r.mode==='diagnostic')){
    if(r.firstIndependent&&r.first==='correct')successes.add(r.id);
    else if(r.first==='incorrect')successes.delete(r.id);
  }
  return new Set(bank.assessment.filter(r=>successes.has(r.id)).flatMap(r=>r.assesses));
}
const measuredTopic=row=>row.proof?.withinMoves===2?'calculation':row.topic;
// These are authored difficulty tiers, not Elo bands or calibrated scores.
// Pick at most one item per covered topic and prefer the shortest item at
// the selected authored tier, so an overview samples more than two skills.
function selectLevelItems(rows,level,minutes){
  const topics=new Map();
  for(const row of rows){
    if(level==='foundations'?row.difficulty!==1:row.difficulty<2)continue;
    const key=measuredTopic(row);
    if(!topics.has(key))topics.set(key,[]);
    topics.get(key).push(row);
  }
  const selected=[];
  for(const group of topics.values()){
    group.sort((a,b)=>(level==='advanced'?b.difficulty-a.difficulty:a.difficulty-b.difficulty)||a.minutes-b.minutes);
    if(group[0].minutes<=minutes){selected.push(group[0]);minutes-=group[0].minutes;}
  }
  return selected;
}
const validAssessmentBand=b=>shape(b,['topic','difficulty'])&&typeof b.topic==='string'&&b.topic.length>=1&&b.topic.length<=80&&boundedInt(b.difficulty,1,3);
const matchesAssessmentBand=(row,b)=>measuredTopic(row)===b.topic&&row.difficulty===b.difficulty;
/** Availability describes this finite, trusted bank, not access to test
 * answers. Do not expose item IDs, boards, solutions or private family keys.
 * Use the same seen/familiarity gate as actual assessment admission. */
function assessmentAvailability(state,bank){
  const all=[...bank.assessment,...bank.focusedAssessment],unique=[],groups=new Map(),recorded=[];
  for(const r of state.history)if(r.mode==='diagnostic'&&r.firstIndependent){
    const row=bank.all.get(r.id);if(!recorded.some(x=>sameFamily(x,row)))recorded.push(row);
  }
  for(const row of all)if(!unique.some(x=>sameFamily(x,row)))unique.push(row);
  for(const row of unique){
    const topic=measuredTopic(row),key=assessmentBandKey(topic,row.difficulty),b=groups.get(key)??{topic,difficulty:row.difficulty,totalFamilies:0,unseenFamilies:0,currentRecordedFamilies:0,foci:new Set()};
    b.totalFamilies++;if(!observed(state,row,bank))b.unseenFamilies++;
    if(recorded.some(x=>sameFamily(x,row)))b.currentRecordedFamilies++;
    for(const f of LEARNING_FOCI){
      if(['balanced','beginner'].includes(f)?bank.assessment.some(x=>sameFamily(x,row)):focusItems([row],f).length>0)b.foci.add(f);
    }
    groups.set(key,b);
  }
  return {bands:[...groups.values()].map(b=>({...b,foci:[...b.foci]})),noveltyStatus:'not-known-exposed',...(state.personalExposureUnknown?{personalBoardExposureUnknown:true}:{}),
    meaning:'Finite authored diagnostic family availability within this continuation. Board rows with uncertain personal exposure are conservatively familiar; outside exposure and item equivalence are not established.'};
}
function assessmentObservation(correct,count){
  const interval=wilson95(correct,count);
  const percent=x=>Math.round(x*1000)/10;
  return {attempts:count,correct,observedSuccessPct:count?percent(correct/count):null,
    wilson95Pct:interval?{lower:percent(interval.lower),upper:percent(interval.upper)}:null,
    status:count<3?'insufficient-evidence':count<10?'limited-sample':'observed-sample',
    limitation:'Selected unhinted first diagnostic items only; Wilson interval assumes independent Bernoulli trials and does not account for selection, outside help or correlation. Not a calibrated player-skill interval.'};
}
function evidence(state,bank){
  const perTopic=new Map();
  let attempted=0,correct=0,assistedCompletions=0,familiarCompletions=0,guidedCompletions=0,skipped=0,personalPracticeCompletions=0;
  let assessmentFirstAttempts=0,assessmentFirstCorrect=0,practiceFirstAttempts=0,practiceFirstCorrect=0,postPracticeAssessmentAttempts=0,postPracticeAssessmentCorrect=0;
  for(const r of state.history){
    const row=bank.all.get(r.id);
    const topic=measuredTopic(row);
    if(!perTopic.has(topic))perTopic.set(topic,{topic,samples:0,firstAttemptCorrect:0,
      assessmentFirstAttempts:0,assessmentFirstCorrect:0,practiceFirstAttempts:0,practiceFirstCorrect:0,postPracticeAssessmentAttempts:0,postPracticeAssessmentCorrect:0,
      guidedOrHintedCompletions:0,familiarCompletions:0,skipped:0});
    const s=perTopic.get(topic);
    if(r.firstIndependent){
      attempted++;s.samples++;const ok=Number(r.first==='correct');
      correct+=ok;s.firstAttemptCorrect+=ok;
      if(r.mode==='diagnostic'){
        assessmentFirstAttempts++;s.assessmentFirstAttempts++;assessmentFirstCorrect+=ok;s.assessmentFirstCorrect+=ok;
        if(r.afterRelatedPractice){postPracticeAssessmentAttempts++;s.postPracticeAssessmentAttempts++;postPracticeAssessmentCorrect+=ok;s.postPracticeAssessmentCorrect+=ok}
      }else if(r.mode==='practice'){
        practiceFirstAttempts++;s.practiceFirstAttempts++;practiceFirstCorrect+=ok;s.practiceFirstCorrect+=ok;
      }
    }
    if(r.outcome==='correct'&&r.condition==='guided'){guidedCompletions++;s.guidedOrHintedCompletions++}
    if(r.outcome==='correct'&&r.condition==='hinted'){assistedCompletions++;s.guidedOrHintedCompletions++}
    if(r.outcome==='correct'&&r.condition==='familiar'){familiarCompletions++;s.familiarCompletions++;if(row.personal)personalPracticeCompletions++}
    if(r.outcome==='skipped'){skipped++;s.skipped++}
  }
  return {independentFirstAttempts:attempted,independentFirstCorrect:correct,
    assessmentFirstAttempts,assessmentFirstCorrect,practiceFirstAttempts,practiceFirstCorrect,
    postPracticeAssessmentAttempts,postPracticeAssessmentCorrect,
    delayedRecallSuccesses:Object.values(state.reviews).reduce((sum,r)=>sum+r.credited,0),
    guidedCompletions,assistedCompletions,familiarCompletions,personalPracticeCompletions,skipped,
    assessmentRecords:state.history.filter(r=>r.mode==='diagnostic'&&r.firstIndependent).map(r=>{
      const row=bank.all.get(r.id);return {itemId:r.id,family:row.family,topic:measuredTopic(row),difficulty:row.difficulty,
        occurredAt:r.at,correct:r.first==='correct',afterRelatedPractice:r.afterRelatedPractice};
    }),
    assessmentAvailability:assessmentAvailability(state,bank),
    topics:[...perTopic.values()].map(x=>({...x,assessmentObservation:assessmentObservation(x.assessmentFirstCorrect,x.assessmentFirstAttempts),
      interpretation:x.assessmentFirstAttempts===0?'no independent diagnostic observations':x.assessmentFirstAttempts<3?'insufficient assessment evidence':
        'Observed performance on selected diagnostic items; not a chess-skill rating'})),
    ...(state.historyTruncated?{historyTruncated:true}:{}),
    ...(state.personalExposureUnknown?{noveltyConservative:true}:{}),
    limitation:'Observed first attempts in this saved learning record, not a calibrated skill score. Independent means no cue was requested here; outside help, other sessions and familiarity are unknown. A distinct assessment after recorded practice is not by itself proof that learning caused improvement.'};
}
function rowPositions(row,acceptedMove=null,sequence=null){
  if(!row.fen)return [];
  const board=checkedBoard(row.fen);
  const pos=(ply,extra={})=>({ply,fen:board.fen(),turn:board.turn()==='w'?'white':'black',...extra});
  const positions=[pos(0)];
  const moves=sequence??(acceptedMove?[acceptedMove,...(row.reply?[row.reply]:[])]:[]);
  for(const uci of moves){const played=pushUci(board,uci);positions.push(pos(positions.length,{uci,san:played.san}));}
  return positions;
}
// The catalog independently proves all defenses permit mate. Choose an actual
// legal defense that leaves the fewest mating answers, so the worked branch
// is not chosen merely because it happens to be the published solution.
function mateTwoDefense(row,first){
  const board=checkedBoard(row.fen);pushUci(board,first);
  const branches=board.moves({verbose:true}).map(m=>{
    const uci=toUci(m);pushUci(board,uci);
    const mates=board.moves({verbose:true}).filter(x=>x.san.endsWith('#')).map(toUci).sort();
    board.undo();return {uci,mates};
  });
  if(!branches.length||branches.some(x=>!x.mates.length))throw Error('The proven mate-in-two exercise no longer holds.');
  branches.sort((a,b)=>a.mates.length-b.mates.length||a.uci.localeCompare(b.uci,'en'));
  return {defense:branches[0].uci,defenses:branches.length};
}
function activeRow(state,row){
  if(!playsThrough(state,row)||state.question?.line?.length!==2)return row;
  const board=checkedBoard(row.fen);for(const uci of state.question.line)pushUci(board,uci);
  const solutions=board.moves({verbose:true}).filter(m=>m.san.endsWith('#')).map(toUci).sort();
  if(!solutions.length)throw Error('Missing proven mating continuation.');
  return {...row,fen:board.fen(),solutions,goal:'Finish the forcing sequence. Deliver checkmate now.',
    hints:['Look at the king’s new square and which of its escape squares are covered.',
      'Test every legal reply after your candidate check. The defender must have no legal escape.']};
}
function questionHint(state,row){return userHint(activeRow(state,row),state.question.stepHints??state.question.hints);}

function currentItem(state,bank){return bank.all.get(state.queue[Math.min(state.index,state.queue.length-1)])}
function userHint(row,level){
  const count=row.hints?.length??0;
  if(level<=count)return {level,text:row.hints[level-1]};
  const target=row.solutions[0];
  if(row.type==='choice')return {level,text:'The suggested answer is “'+row.choices.find(c=>c.id===target).label+'”.'};
  const board=checkedBoard(row.fen),played=pushUci(board,target);
  return {level,text:'Try '+played.san+'. Then check that it meets the goal.',
    highlights:[target.slice(0,2),target.slice(2,4)],arrows:[{from:target.slice(0,2),to:target.slice(2,4)}]};
}

/** A compact, authenticated/encrypted continuation; no account identity or
 * server-side user history. Pass an operator-controlled secret (>=32 bytes)
 * to preserve sessions across restarts. Otherwise use a process-local key.
 * A saved token can be copied or branched deliberately; it is not an identity
 * credential or evidence that work occurred outside this record. */
export function createConsumerLearning({secret,now=Date.now,sessionTtlDays=DEFAULT_TTL_DAYS,enableLocalAdaptiveDiagnostic=false}={}){
  if(secret!==undefined&&(typeof secret!=='string'&&!Buffer.isBuffer(secret)||Buffer.byteLength(secret)<32))
    throw new TypeError('Learning session secret must contain at least 32 bytes.');
  if(typeof now!=='function')throw new TypeError('Invalid clock.');
  // A longer lifetime is an operator-only option for encrypted account-owned
  // records never exposed as anonymous bearer tokens. Require a stable key.
  if(!boundedInt(sessionTtlDays,DEFAULT_TTL_DAYS,3650)||sessionTtlDays!==DEFAULT_TTL_DAYS&&secret===undefined)
    throw new TypeError('Learning continuation lifetime must be 31–3650 days; longer lifetimes require a configured secret.');
  if(typeof enableLocalAdaptiveDiagnostic!=='boolean'||enableLocalAdaptiveDiagnostic&&sessionTtlDays!==DEFAULT_TTL_DAYS)
    throw new TypeError('Experimental adaptive assessment uses only the local anonymous lifetime.');
  const ttl=sessionTtlDays*DAY;
  const key=secret===undefined?randomBytes(32):createHash('sha256').update(secret).digest();
  const baseBank=learningBank();
  const revisionOf=rows=>createHash('sha256').update(JSON.stringify([...rows.values()].map(x=>[x.id,x.fen,x.family,x.topic,x.goal,x.solutions,x.hints,x.reply,x.choices]))).digest('hex');
  const revision=revisionOf(baseBank.all),priorRevision=revisionOf(baseBank.priorAll),legacyRevision=revisionOf(baseBank.legacyAll);
  // The adaptive route depends on item timing and tier metadata in addition
  // to the legacy checker revision. Fail closed when either changes.
  const adaptiveRevision=enableLocalAdaptiveDiagnostic?createHash('sha256').update(JSON.stringify(
    [...baseBank.all.values()].map(r=>[r.id,r.kind,r.type,r.skill,r.topic,r.family,r.difficulty,r.minutes,r.proof?.withinMoves]))).digest('hex'):null;
  const priorRevisions=new Map([[legacyRevision,baseBank.legacyAll],[priorRevision,baseBank.priorAll]]);
  function bankFor(state){
    const descriptors=state.personal??[];
    if(!Array.isArray(descriptors)||descriptors.length>PERSONAL_LEARNING_LIMIT)throw Error('Too many personal cases.');
    if(!descriptors.length)return baseBank;
    const personal=descriptors.map(personalLesson);
    const all=new Map(baseBank.all);
    for(const row of personal){if(all.has(row.id))throw Error('Duplicate personal exercise.');all.set(row.id,row);}
    return {...baseBank,all,library:[...baseBank.library,...personal]};
  }
  const at=()=>{const t=now();if(!boundedInt(t,0,8e15-ttl))throw Error('Invalid learning clock.');return t};
  function encode(state,t){
    state.expiresAt=t+ttl;
    const ids=[...bankFor(state).all.keys()],indexes=new Map(ids.map((id,index)=>[id,index]));
    const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);
    const adaptive=state.adaptiveVersion===ADAPTIVE_VERSION;
    cipher.setAAD(adaptive?ADAPTIVE_AAD:AAD);
    const data=Buffer.concat([cipher.update(JSON.stringify({...state,revision,...(adaptive?{adaptiveRevision}:{}),queue:state.queue.map(id=>indexes.get(id)),seen:state.seen.map(id=>indexes.get(id)),
      reviews:Object.entries(state.reviews).map(([id,r])=>[indexes.get(id),r.interval,r.dueAt,r.credited]),
      history:state.history.map(r=>{const a=packRecord(r);a[0]=indexes.get(r.id);return a})}),'utf8'),cipher.final()]);
    const token=[adaptive?'oclearn2':'oclearn1',base64(iv),base64(data),base64(cipher.getAuthTag())].join('.');
    if(token.length>LEARNING_TOKEN_LIMIT)throw Error('Learning continuation exceeds configured bound.');
    return token;
  }
  function decode(token,t){
    if(typeof token!=='string'||token.length>LEARNING_TOKEN_LIMIT||!/^oclearn[12]\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{22}$/.test(token))throw noToken();
    try{
      const [envelope,i,d,g]=token.split('.'),adaptive=envelope==='oclearn2';
      if(adaptive&&!enableLocalAdaptiveDiagnostic)throw Error();
      const iv=Buffer.from(i,'base64url'),encrypted=Buffer.from(d,'base64url'),tag=Buffer.from(g,'base64url');
      if(base64(iv)!==i||base64(encrypted)!==d||base64(tag)!==g)throw Error();
      const decipher=createDecipheriv('aes-256-gcm',key,iv);
      decipher.setAAD(adaptive?ADAPTIVE_AAD:AAD);decipher.setAuthTag(tag);
      const state=JSON.parse(Buffer.concat([decipher.update(encrypted),decipher.final()]).toString('utf8'));
      if(state.revision!==revision&&!priorRevisions.has(state.revision))throw Error();
      if(adaptive?(state.adaptiveVersion!==ADAPTIVE_VERSION||state.revision!==revision||state.adaptiveRevision!==adaptiveRevision):
        (state.adaptiveVersion!==undefined||state.adaptiveRevision!==undefined))throw Error();
      const exposures=state.personalExposureKeys??[];
      if(!Array.isArray(exposures)||exposures.length>LEARNING_MAX_HISTORY||
        new Set(exposures).size!==exposures.length||!exposures.every(validId)||
        state.personalExposureUnknown!==undefined&&typeof state.personalExposureUnknown!=='boolean')throw Error();
      const bank=bankFor(state),original=priorRevisions.get(state.revision),ids=original?[...original.keys(),...(state.personal??[]).map(x=>x.id)]:[...bank.all.keys()];
      state.queue=state.queue.map(i=>ids[i]);state.seen=state.seen.map(i=>ids[i]);
      state.history=state.history.map(a=>{const r=unpackRecord(a);r.id=ids[r.id];return r});
      if(Array.isArray(state.reviews)){
        if(state.reviews.length>bank.library.length||state.reviews.some(x=>!Array.isArray(x)||x.length!==4))throw Error();
        const entries=state.reviews.map(([i,interval,dueAt,credited])=>[ids[i],{interval,dueAt,credited}]);
        if(new Set(entries.map(([id])=>id)).size!==entries.length)throw Error();
        state.reviews=Object.fromEntries(entries);
      }
      if(state.autoTimedPractice!==undefined&&(state.autoTimedPractice!==true||state.mode!=='practice'||state.focus!=='time-pressure'||
        state.stage==='transition'||state.timedSeconds!==null&&!boundedInt(state.timedSeconds,10,300)))throw Error();
      if(state.version!==VERSION||!oneOf(state.mode,LEARNING_MODES)||!oneOf(state.focus,LEARNING_FOCI)||
        !boundedInt(state.expiresAt,t,t+ttl)||!Array.isArray(state.queue)||!state.queue.length||state.queue.length>bank.all.size||
        !state.queue.every(id=>bank.all.has(id))||!boundedInt(state.index,0,state.queue.length)||
        !['active','feedback','transition','complete'].includes(state.stage)||!Array.isArray(state.history)||state.history.length>LEARNING_MAX_HISTORY||
        !state.history.every(r=>bank.all.has(r.id)&&scoreKinds.includes(r.condition)&&oneOf(r.mode,LEARNING_MODES)&&outcomes.includes(r.outcome))||
        !state.reviews||typeof state.reviews!=='object'||Array.isArray(state.reviews)||
        Object.keys(state.reviews).length>bank.library.length||!Object.entries(state.reviews).every(([id,r])=>bank.library.some(x=>x.id===id)&&boundedInt(r.interval,0,INTERVALS.length-1)&&boundedInt(r.credited,0,Number.MAX_SAFE_INTEGER)&&boundedInt(r.dueAt,0,8e15))||
        !Array.isArray(state.seen)||state.seen.length>bank.all.size||new Set(state.seen).size!==state.seen.length||!state.seen.every(id=>bank.all.has(id))||state.stage==='active'&&(!state.question||state.index>=state.queue.length))throw Error();
      if(state.diagnosticLevel!==undefined&&(!oneOf(state.diagnosticLevel,DIAGNOSTIC_LEVELS)||state.mode!=='diagnostic'||state.stage==='transition'||state.assessmentBand!==undefined))throw Error();
      if(state.assessmentBand!==undefined&&(!validAssessmentBand(state.assessmentBand)||state.mode!=='diagnostic'||state.stage==='transition'||state.queue.some(id=>!matchesAssessmentBand(bank.all.get(id),state.assessmentBand))))throw Error();
      if(adaptive&&(
        state.mode!=='diagnostic'||!oneOf(state.diagnosticLevel,DIAGNOSTIC_LEVELS)||state.focus==='time-pressure'||
        state.stage==='transition'||state.queue.length>ADAPTIVE_ASSESSMENT_LIMITS.sessionItems||
        new Set(state.queue).size!==state.queue.length||state.queue.some(id=>bank.all.get(id).kind!=='diagnostic'||!state.seen.includes(id))||
        !boundedInt(state.minutes,1,ADAPTIVE_ASSESSMENT_LIMITS.minutes)||adaptiveSpent(state,bank)>state.minutes||
        state.index!==(state.stage==='complete'?state.queue.length:state.queue.length-1)))throw Error();
      return state;
    }catch{throw noToken()}
  }
  function planState(state,minutes,t,focus=state.focus,exclude=new Set()) {
    const bank=bankFor(state);
    const suitable=focusItems(bank.library,focus).filter(x=>!exclude.has(x.id));
    const latestById=new Map();
    for(const rec of state.history)latestById.set(rec.id,rec);
    const missedTopics=new Set(state.history.filter(r=>r.mode==='diagnostic'&&r.first!=='correct'&&bank.all.get(r.id).difficulty===1).map(r=>bank.all.get(r.id).topic));
    const practiceRemediation={ 'legal-move':'special','defense':'king-safety' };
    for(const rec of [...latestById.values()]){
      if(rec.mode==='practice'&&(rec.first==='incorrect'||rec.hints>0)&&bank.all.get(rec.id).difficulty===1){
        const topic=bank.all.get(rec.id).topic;
        missedTopics.add(practiceRemediation[topic]??topic);
      }
    }
    const lessonScopes={tactics:['tactics','mate'],defense:['king-safety','mate'],endgame:['endgame','draw'],opening:['opening'],material:['material'],positional:[],strategy:[],threat:['king-safety','mate'],'time-pressure':['tactics','mate','king-safety'],calculation:['tactics','mate','endgame']};
    const topicAllowed=x=>!lessonScopes[focus]||lessonScopes[focus].includes(x.topic);
    const wantedRows=(state.mode==='beginner'||state.mode==='diagnostic'&&['balanced','beginner'].includes(state.focus)||focus==='beginner'?bank.lessons:bank.lessons.filter(x=>missedTopics.has(x.topic))).filter(topicAllowed);
    const skip=onboardSkip(state,bank);
    const lessonCandidates=wantedRows.filter(x=>{
      if(exclude.has(x.id)||skip.has(x.key)&&!missedTopics.has(x.topic))return false;
      const last=latestById.get(x.id);
      if(!last)return true;
      if(last.outcome!=='correct')return true;
      // Don't endlessly repeat a completed lesson just because a mistake
      // exists in older history. A later miss can justify one fresh review.
      return state.history.some(r=>r.at>last.at&&r.mode==='practice'&&(r.first==='incorrect'||r.hints>0)&&
        (practiceRemediation[bank.all.get(r.id).topic]??bank.all.get(r.id).topic)===x.topic);
    });
    const activities=[];
    let remaining=minutes;
    const used=new Set(),selectedRows=[];
    function add(row,activity,reason,extra={}){
      if(used.has(row.id)||selectedRows.some(x=>sameFamily(x,row))||row.minutes>remaining||activities.length>=6)return;
      used.add(row.id);selectedRows.push(row);remaining-=row.minutes;
      // Library checks run via start_learning in practice mode, even if
      // their authored curriculum kind is diagnostic. Do not advertise
      // them as independently graded diagnostic items.
      const practiceCheck=activity==='diagnostic',item={exerciseId:row.id,title:row.title,topic:row.topic,activity:practiceCheck?'practice-check':activity,
        plannedMinutes:row.minutes,difficulty:row.difficulty,reason:reason+(practiceCheck?' This library check runs in practice mode, not as an independent diagnostic.':''),...extra};
      if(focus==='time-pressure'){
        const practiceTiming=practiceTimingForRow(row);
        item.practiceTiming=practiceTiming;
        // These are exactly the existing start_learning fields. For an
        // actual guided lesson omit timedSeconds AND avoid the time-pressure
        // default timer. Keep the latest session separately.
        item.startArguments={mode:'practice',focus:practiceTiming.mode==='timed'?'time-pressure':'balanced',exerciseId:row.id,minutes:row.minutes,
          ...(practiceTiming.mode==='timed'?{timedSeconds:practiceTiming.targetSeconds}:{})};
      }
      activities.push(item);
    }
    // Due reviews come first; a learner who struggled gets targeted guided
    // remediation, then a new family when the budget permits.
    const due=suitable.filter(x=>state.reviews[x.id]?.dueAt<=t).sort((a,b)=>state.reviews[a.id].dueAt-state.reviews[b.id].dueAt);
    for(const row of due)add(row,'delayed-review','A recall check is due. This familiar item will not count as new assessment evidence.',{dueAt:ISO(state.reviews[row.id].dueAt)});
    for(const row of suitable.filter(x=>x.personal&&!latestById.has(x.id)&&!state.reviews[x.id]))
      add(row,'personal-practice','A verified tactical mistake from a completed game you reviewed. This is familiar practice, not an independent test.');
    for(const row of lessonCandidates)add(row,'guided-lesson',missedTopics.has(row.topic)?'The recent diagnostic did not establish this topic; learn it with a practical example.':'Continue the beginner progression.');
    // Route recent independent assessment misses to a distinct practical
    // example of comparable or easier difficulty, before filling the rest of
    // the budget. Do not infer ability in a domain we have not tested.
    // Rank each authored topic/difficulty separately. A one-off missed
    // exercise can justify exploratory remediation, but raw volume from a
    // much larger unrelated or easier band must not dominate the priority.
    const topicKey=topic=>topic==='legal-move'?'special':topic==='king-safety'?'defense':topic;
    const diagnosticRecords=state.history.filter(r=>r.mode==='diagnostic'&&r.firstIndependent).slice(-30).map(rec=>{
      const row=bank.all.get(rec.id);return {topic:measuredTopic(row),difficulty:row.difficulty,correct:rec.first==='correct',occurredAt:rec.at};
    });
    for(const signal of rankObservedMissBands(diagnosticRecords).slice(0,3)){
      const matching=suitable.filter(x=>topicKey(measuredTopic(x))===topicKey(signal.topic)&&x.difficulty<=signal.difficulty&&!latestById.has(x.id)&&!state.reviews[x.id]&&!used.has(x.id)&&
        !selectedRows.some(r=>sameFamily(r,x))&&!observed(state,x,bank)&&x.minutes<=remaining);
      const easier=signal.repeated&&signal.misses>=signal.correct?matching.filter(x=>x.difficulty<signal.difficulty):[];
      const choices=easier.length?easier:matching;
      choices.sort((a,b)=>b.difficulty-a.difficulty||a.minutes-b.minutes||a.id.localeCompare(b.id,'en'));
      if(choices.length)add(choices[0],'targeted-practice',`Recent independent ${signal.topic} assessment, authored difficulty ${signal.difficulty}: ${signal.misses} misses in ${signal.attempts} observed first attempts. `+
        (signal.repeated?'Use a distinct exercise for repeated comparable misses.':'Use a distinct exercise to practise this specific missed goal; no generalized weakness inferred.'));
    }
    // Supply trusted historical catalogue descriptors, not candidate-only
    // rows, to the planner. This preserves diagnostic and guided observations
    // without accidentally scheduling a private assessment as a practice item.
    const historyRows=[...bank.all.values()],parents=historyRows.map((_,i)=>i);
    const find=i=>{while(parents[i]!==i){parents[i]=parents[parents[i]];i=parents[i];}return i;};
    for(let i=0;i<historyRows.length;i++)for(let j=0;j<i;j++)if(sameFamily(historyRows[i],historyRows[j]))parents[find(i)]=find(j);
    const familyById=new Map(historyRows.map((r,i)=>[r.id,historyRows[find(i)].family]));
    const descriptor=x=>({id:x.id,skill:measuredTopic(x),family:familyById.get(x.id)??x.family,kind:x.kind,difficulty:x.difficulty,minutes:x.minutes,prerequisites:[],evidenceSkills:[]});
    const historicalItems=historyRows.map(descriptor);
    const attempts=state.history.filter(r=>r.first!==null).map(r=>({
      itemId:r.id,occurredAt:r.at,result:r.first,hintsUsed:r.firstIndependent?0:r.hints,
      laterHintsUsed:r.firstIndependent?r.hints:0,
      evidence:r.firstIndependent?(r.mode==='diagnostic'?'unseen-assessment':'uncued-practice'):r.condition==='hinted'?'assisted-practice':r.condition==='guided'?'guided-practice':'familiar-practice'
    }));
    const exposures=state.history.filter(r=>!r.firstIndependent&&(r.hints>0||r.outcome==='abandoned')).map(r=>({itemId:r.id,occurredAt:r.at,cueSeen:true}));
    // Known prior exposure with no retained attempt must still prevent a
    // repeat family from being promoted as new. Record a conservative cue
    // at planning time without modifying the stored learner session.
    const recordedFamilies=new Set(state.history.map(r=>familyById.get(r.id)));
    for(const row of historyRows)if(!recordedFamilies.has(familyById.get(row.id))&&observed(state,row,bank)){
      exposures.push({itemId:row.id,occurredAt:t,cueSeen:true});recordedFamilies.add(familyById.get(row.id));
    }
    const normalized=suitable.filter(x=>!used.has(x.id)&&!selectedRows.some(r=>sameFamily(r,x))&&(!state.reviews[x.id]||state.reviews[x.id].dueAt<=t)).map(descriptor);
    if(normalized.length&&remaining>0){
      const focusSkillSet=new Set(focusItems([...bank.library,...bank.focusedAssessment,...bank.assessment],focus).map(measuredTopic));
      const independent=state.history.filter(r=>r.firstIndependent&&focusSkillSet.has(measuredTopic(bank.all.get(r.id))));
      // Start from an explicit coaching category; comparable per-skill
      // evidence inside the planner may shift it one category. Do not
      // elevate unrelated skills from mixed last-four success.
      const level=state.mode==='beginner'||focus==='beginner'?'novice':'intermediate';
      const rec=planCurriculum({items:normalized,historicalItems,attempts,exposures,goal:'balanced',minutes:remaining,
        level,now:t,dueByItem:new Map(due.map(x=>[x.id,true]))});
      for(const c of rec.activities){
        const row=bank.all.get(c.itemId);
        const matching=independent.filter(r=>measuredTopic(bank.all.get(r.id))===measuredTopic(row)&&bank.all.get(r.id).difficulty===row.difficulty);
        const missed=matching.filter(r=>r.first==='incorrect').length;
        const rationale=missed?(' Recorded '+missed+' first-attempt misses across '+matching.length+' same-topic, same-authored-difficulty exercise or assessment observations; this sample is not a skill rating.'): '';
        add(row,c.activity,c.reason+rationale,{practiceDifficultyBasis:c.practiceDifficultyBasis});
      }
    }
    const nextReviews=suitable.map(x=>({row:x,last:state.reviews[x.id]})).filter(x=>x.last?.dueAt>t)
      .sort((a,b)=>a.last.dueAt-b.last.dueAt).slice(0,6).map(({row,last})=>({exerciseId:row.id,title:row.title,dueAt:ISO(last.dueAt)}));
    const timePressureSummary=focus==='time-pressure'?activities.reduce((totals,a)=>{
      const p=a.practiceTiming;
      if(p.mode==='timed'){totals.timedActivities++;totals.attemptTargetSeconds+=p.targetSeconds;totals.reservedReviewSeconds+=p.reviewSeconds;}
      else totals.untimedInstructionAndReviewSeconds+=p.untimedSeconds;
      return totals;
    },{timedActivities:0,attemptTargetSeconds:0,reservedReviewSeconds:0,untimedInstructionAndReviewSeconds:0,
      plannedSeconds:(minutes-remaining)*60,unallocatedSeconds:remaining*60,
      howToStart:'Start each selected exercise with its startArguments, or start practice in the time-pressure focus without timedSeconds to apply the per-item defaults automatically. An explicitly supplied timer applies to the selected practice session. Reuse the latest continuation; saved learning uses the same options and current saved-session version. Review before the next challenge. Targets are adjustable, not a hard stop.'}):null;
    return {kind:'learning-plan',budgetMinutes:minutes,plannedMinutes:minutes-remaining,unfilledMinutes:remaining,
      focus,activities,nextReviews,evidence:evidence(state,bank),...(timePressureSummary?{timePressureSummary}:{}),
      summary:activities.length?(timePressureSummary?'Start a suggested challenge with its individual target; leave the reserved time to review. Guided activities are untimed.':'Choose a recommended exercise, or keep working through the guided lessons.'):'No suitable new or due exercise fits this plan. Try another focus, time budget, or return when a review is due.',
      limitations:'Review intervals (1, 3, 7, 14, 30 days) and difficulty selection are coaching heuristics; no claim of personal rating, mastery, or empirically optimized chess learning.'};
  }
  function adaptiveSpent(state,bank){return state.queue.reduce((sum,id)=>sum+bank.all.get(id).minutes,0);}
  function adaptiveNext(state,bank){
    const scope=focusItems([...bank.assessment,...bank.focusedAssessment],state.focus);
    const history=state.history.map(record=>({
      itemId:record.id,
      outcome:record.mode==='diagnostic'&&record.firstIndependent?record.first:record.outcome,
      // Never let practice serve as assessment evidence. The sealed history
      // and core familiarity gate are authoritative, not host-supplied grades.
      condition:record.mode==='diagnostic'&&record.firstIndependent?'independent':record.condition==='independent'?'familiar':record.condition,
      firstAttempt:record.mode==='diagnostic'&&record.firstIndependent,
      hintsUsed:record.hints,
      session:state.queue.includes(record.id)?'current':'previous',
    }));
    return selectAdaptiveAssessmentItem({catalog:[...bank.all.values()],history,
      // Older terminal rows can be compacted, but known novelty exclusions
      // do not age out. observed() also abstains on move candidates when
      // verified personal exposure inventory overflowed.
      knownExposedItemIds:scope.filter(row=>observed(state,row,bank)).map(row=>row.id),
      topics:[...new Set(scope.map(measuredTopic))],startingLevel:state.diagnosticLevel,
      minutesRemaining:state.minutes-adaptiveSpent(state,bank)});
  }
  function response(state,t,{feedback,hint,positions,receipt}={}){
    const bank=bankFor(state);
    const row=currentItem(state,bank);
    const isTransition=state.stage==='transition',done=state.stage==='complete';
    const adaptive=state.adaptiveVersion===ADAPTIVE_VERSION;
    // Terminal history owns the outcome; resume and routing no longer
    // need the old adaptive question's transient state.
    if(adaptive&&state.stage!=='active')delete state.question;
    const active=state.stage==='active',hasBoard=!done&&!isTransition&&!!row.fen;
    const diagnosticInProgress=state.mode==='diagnostic'&&!isTransition&&!done;
    const ev=diagnosticInProgress?{withheld:true,limitation:'Results appear at the end of the diagnostic.'}:evidence(state,bank);
    const levelQuestion=state.mode==='diagnostic';
    const playThrough=playsThrough(state,row);
    const mateSequence=playThrough?(state.question?.line??(state.stage==='feedback'&&state.acceptedMove?[state.acceptedMove]:[])):null;
    const interaction={type:done?'complete':isTransition||!active?'next':row.type,
      ...(active&&row.type==='choice'?{choices:row.choices}:{}),
      canHint:active&&!levelQuestion,canSkip:active,
    };
    const progress={mode:state.mode,completed:Math.min(state.index+(state.stage==='feedback'?1:0),state.queue.length),
      total:state.queue.length,step:Math.min(state.index+1,state.queue.length),topic:done||isTransition?null:(state.assessmentBand||state.diagnosticLevel)?measuredTopic(row):row.topic};
    if(done||isTransition)progress.completed=state.queue.length;
    if(adaptive&&!done)progress.total=null;
    const last=state.history.at(-1);
    const timing=state.timedSeconds==null?undefined:{targetSeconds:state.timedSeconds,
      elapsedSeconds:Math.floor((active?Math.max(0,t-state.question.startedAt):last?.elapsedMs??0)/1000),
      expired:active?t-state.question.startedAt>=state.timedSeconds*1000:(last?.elapsedMs??0)>=state.timedSeconds*1000,
      interpretation:'Service-observed elapsed time includes tool and network delay; this is a practice target, not a player-speed measurement.'};
    const skipped=isTransition?[...onboardSkip(state,bank)].map(id=>bank.beginnerByKey.get(id).title):undefined;
    const remaining=isTransition?bank.lessons.length-skipped.length:undefined;
    const remainingMinutes=done?0:isTransition||adaptive?undefined:state.queue.slice(state.index+(active?0:1)).reduce((sum,id)=>sum+bank.all.get(id).minutes,0);
    const title=done?(state.mode==='diagnostic'?'Assessment complete':'Learning session complete'):isTransition?'Diagnostic complete':row.title;
    const goal=done?'Keep practicing or play independently.':isTransition?'Continue with the lessons not demonstrated in this diagnostic.':playThrough&&active?(mateSequence.length?'Finish the forcing sequence. Deliver checkmate now.':'Find the first move of a forced mate in two, then finish the mate after the defender replies.'):row.goal;
    const summary=done?((state.mode==='diagnostic'?'Assessment complete. ':'Session complete. ')+(state.mode==='beginner'?'You have reached the end of the guided sequence. Try your first independent game against Stockfish, or revisit missed lessons. ':'Plan another practice session or review later. ')+ev.limitation):
      isTransition?('Your diagnostic recorded '+ev.independentFirstCorrect+' correct independent first attempts across '+ev.independentFirstAttempts+' in the saved record. '+skipped.length+' individually demonstrated introductory lessons can be skipped; '+remaining+' lessons remain before the guided game. This is not a mastery test.'):
      feedback?.message??hint?.text??(levelQuestion?'Answer without a hint. ':row.guided?'Scripted teaching game with a deliberately imperfect opponent. ':'')+goal;
    return {kind:'learning-step',session:encode(state,t),exerciseId:done||isTransition?null:row.id,title,goal,
      ...(state.assessmentBand?{assessmentBand:state.assessmentBand}:{}),
      ...(state.diagnosticLevel?{diagnosticLevel:state.diagnosticLevel}:{}),
      ...(adaptive?{adaptiveDiagnostic:true}:{}),
      positions:positions??(hasBoard?rowPositions(row,state.stage==='feedback'?state.acceptedMove:null,mateSequence):[]),
      ...(row.personal&&!done&&!isTransition?{personalPractice:{source:'verified-completed-game',ply:row.sourcePly,familiar:true}}:{}),
      ...(playThrough&&!done&&!isTransition?{challenge:{type:'play-through-mate',step:mateSequence.length>=2?2:1,total:2}}:{}),
      interaction,progress:{...progress,...(remainingMinutes!==undefined?{estimatedMinutesRemaining:remainingMinutes}:{}),practiceBudgetMinutes:state.minutes},evidence:ev,...(feedback?{feedback}:{}),...(hint?{hint}:{}),...(timing?{timing}:{}),
      ...(receipt?{actionReceipt:receipt}:{}),...(isTransition?{diagnostic:{skippableLessons:skipped,remainingLessons:remaining,guidedGameIncluded:true}}:{}),
      ...(done?{nextSteps:state.mode==='beginner'?['Try open_training_board to play independently.','Ask for a short practice plan.']:['Ask for a short practice plan.','Start a new exercise from the plan.']}:{}),
      summary,sessionNotice:secret===undefined?'Keep the latest continuation. A service restart invalidates anonymous progress.':'Keep the latest continuation. This remains usable until expiry if the service retains its configured secret and compatible curriculum revision.'};
  }
  function isOnboardDiagnostic(s){return s.mode==='diagnostic'&&s.assessmentBand===undefined&&s.diagnosticLevel===undefined&&['balanced','beginner'].includes(s.focus)}
  function requireCompletedAdaptive(previous){
    if(previous?.adaptiveVersion===ADAPTIVE_VERSION&&previous.stage!=='complete')
      throw bad('LEARNING_DIAGNOSTIC_ACTIVE','Finish the current diagnostic, skipping remaining questions if needed, or start a separate session without carrying this one forward.');
  }
  function carry(previous,t){
    requireCompletedAdaptive(previous);
    if(previous?.stage==='active'){
      const bank=bankFor(previous);
      historyEntry(previous,currentItem(previous,bank),t,'abandoned',bank);
    }
    return {history:previous?.history??[],seen:previous?.seen??[],reviews:previous?.reviews??{},
      personal:previous?.personal??[],personalExposureKeys:previous?.personalExposureKeys??[],
      personalExposureUnknown:previous?.personalExposureUnknown??false,historyTruncated:previous?.historyTruncated??false};
  }
  function start(input={}, {priorAssessmentRecords=[]}={}){
    if(!shape(input,['mode','minutes','focus','session','exerciseId','timedSeconds','assessmentBand','diagnosticLevel','adaptiveDiagnostic']))throw invalid();
    const mode=input.mode??'beginner',focus=input.focus??(mode==='beginner'?'beginner':'balanced'),minutes=input.minutes??15;
    if(!oneOf(mode,LEARNING_MODES)||!oneOf(focus,LEARNING_FOCI)||!boundedInt(minutes,1,LEARNING_MAX_MINUTES)||
      input.exerciseId!==undefined&&(!validId(input.exerciseId)||mode!=='practice')||
      input.assessmentBand!==undefined&&(mode!=='diagnostic'||!validAssessmentBand(input.assessmentBand))||
      input.diagnosticLevel!==undefined&&(mode!=='diagnostic'||input.assessmentBand!==undefined||!oneOf(input.diagnosticLevel,DIAGNOSTIC_LEVELS))||
      input.adaptiveDiagnostic!==undefined&&(!enableLocalAdaptiveDiagnostic||input.adaptiveDiagnostic!==true||mode!=='diagnostic'||
        !oneOf(input.diagnosticLevel,DIAGNOSTIC_LEVELS)||input.assessmentBand!==undefined||focus==='time-pressure')||
      input.timedSeconds!==undefined&&(!boundedInt(input.timedSeconds,10,300)||mode!=='practice'))throw invalid();
    const t=at(),previous=input.session===undefined?null:decode(input.session,t);
    const autoTimedPractice=mode==='practice'&&focus==='time-pressure'&&input.timedSeconds===undefined;
    const state={version:VERSION,mode,focus,minutes,index:0,...carry(previous,t),
      timedSeconds:input.timedSeconds??null,...(autoTimedPractice?{autoTimedPractice:true}:{}),
      ...(input.assessmentBand?{assessmentBand:{...input.assessmentBand}}:{}),
      ...(input.diagnosticLevel?{diagnosticLevel:input.diagnosticLevel}:{}),
      ...(input.adaptiveDiagnostic?{adaptiveVersion:ADAPTIVE_VERSION}:{})};
    const bank=bankFor(state);
    if(mode==='beginner'){state.queue=[...bank.lessons,...bank.games].map(x=>x.id)}
    else if(state.adaptiveVersion===ADAPTIVE_VERSION){
      state.queue=[];
      const next=adaptiveNext(state,bank);
      if(next.action!=='present')throw bad('NO_UNSEEN_ASSESSMENT','No comparable unseen assessment fits this local diagnostic. Choose a different focus or available tier; do not reuse a familiar item as independent evidence.');
      state.queue.push(next.itemId);
    }
    else if(mode==='diagnostic'){
      const choices=!state.diagnosticLevel&&['balanced','beginner'].includes(focus)?bank.assessment:focusItems([...bank.assessment,...bank.focusedAssessment],focus);
      const band=state.assessmentBand,matching=band?choices.filter(row=>matchesAssessmentBand(row,band)):choices;
      if(!matching.length)throw bad('NO_LEARNING_EXERCISE',band?'No assessment items match that authored topic and difficulty in this focus.':'No assessment matches that focus.');
      const priorFamilies=new Set(priorAssessmentRecords.map(x=>x.family));
      const priorRows=priorAssessmentRecords.map(x=>bank.all.get(x.itemId)).filter(Boolean);
      const unique=[];
      for(const row of matching){
        if((band||state.diagnosticLevel)&&(observed(state,row,bank)||priorFamilies.has(row.family)||priorRows.some(x=>sameFamily(x,row))))continue;
        if(!unique.some(r=>sameFamily(r,row)))unique.push(row);
      }
      if(!unique.length)throw bad('NO_UNSEEN_ASSESSMENT','There are no matching assessment families not already known exposed in this record. Practise the topic or choose another available band; familiar retries do not add independent evidence.');
      const selected=state.diagnosticLevel?selectLevelItems(unique,state.diagnosticLevel,minutes):unique;
      if(!selected.length)throw bad('NO_LEARNING_EXERCISE','No unseen authored items fit that combination of focus, difficulty, and study time. Choose a different focus or allow more time.');
      state.queue=selected.map(x=>x.id);
    }
    else if(input.exerciseId!==undefined){
      if(![...bank.library,...bank.lessons].some(x=>x.id===input.exerciseId))throw invalid();
      state.queue=[input.exerciseId];
      // Guided lessons selected from the adaptive plan are still guided.
    }else{
      const proposed=planState({...state,mode:'practice'},minutes,t,focus);
      const queue=proposed.activities.map(x=>x.exerciseId);
      if(!queue.length)throw bad('NO_LEARNING_EXERCISE','No new or due exercise fits those options. Choose an exercise from the plan or try another focus/time budget.');
      state.queue=queue;
    }
    startQuestion(state,t,bank);
    return response(state,t);
  }
  /** Internal only: this method accepts an opaque in-process receipt, not
   * serializable host claims about a position or an answer. The public
   * wrapper must perform the completed-game replay/actual analysis first. */
  function startPersonal(input){
    if(!shape(input,['games','player','engineEvidence','session','minutes','limit','timedSeconds'])||
      !boundedInt(input.minutes??15,2,LEARNING_MAX_MINUTES)||
      !boundedInt(input.limit??PERSONAL_LEARNING_LIMIT,1,PERSONAL_LEARNING_LIMIT)||
      input.timedSeconds!==undefined&&!boundedInt(input.timedSeconds,10,300))throw invalid();
    const t=at(),minutes=input.minutes??15;
    const previous=input.session===undefined?null:decode(input.session,t);
    requireCompletedAdaptive(previous);
    const verified=verifiedPersonalMates({games:input.games,player:input.player,engineEvidence:input.engineEvidence,
      limit:Math.min(input.limit??PERSONAL_LEARNING_LIMIT,Math.floor(minutes/2))});
    if(!verified.rows.length)throw bad('NO_PERSONAL_DRILL','No exactly gradable missed mate in one, avoidable immediate mate or qualifying checking knight fork or checking king skewer was found in the measured completed-game sample. Bounded engine candidate comparisons remain review evidence, not single-answer exercises.');
    return beginPersonal(input,verified,t,minutes,previous,'Measured completed-game positions, not exhaustive career history; prior exposure makes these familiar practice.');
  }
  /** Internal only: a verified review capability is never a JSON argument. */
  function startReviewPractice(input){
    if(!shape(input,['reviewReceipt','session','minutes','timedSeconds'])||
      !boundedInt(input.minutes??5,2,LEARNING_MAX_MINUTES)||
      input.timedSeconds!==undefined&&!boundedInt(input.timedSeconds,10,300))throw invalid();
    const t=at(),minutes=input.minutes??5,previous=input.session===undefined?null:decode(input.session,t);
    requireCompletedAdaptive(previous);
    const verified=verifiedReviewPracticeDrills(input.reviewReceipt);
    return beginPersonal(input,verified,t,minutes,previous,'Authenticated exact reviewed position, not an independent diagnostic. Prior exposure makes this familiar practice.');
  }
  function beginPersonal(input,verified,t,minutes,previous,scope){
    const state={version:VERSION,mode:'practice',focus:input.timedSeconds===undefined?'tactics':'time-pressure',
      minutes,index:0,...carry(previous,t),timedSeconds:input.timedSeconds??null};
    const combined=[...verified.rows,...state.personal.filter(x=>!verified.rows.some(y=>x.id===y.id))];
    state.personal=combined.slice(0,PERSONAL_LEARNING_LIMIT);
    const dropped=new Set(combined.slice(PERSONAL_LEARNING_LIMIT).map(x=>x.id));
    if(dropped.size){
      state.history=state.history.filter(r=>!dropped.has(r.id));
      state.seen=state.seen.filter(id=>!dropped.has(id));
      for(const id of dropped)delete state.reviews[id];
      state.historyTruncated=true;
    }
    for(const row of verified.rows){
      const positionKey=personalPositionKey(row.fen);
      if(state.personalExposureKeys.includes(positionKey))continue;
      if(state.personalExposureKeys.length<LEARNING_MAX_HISTORY)state.personalExposureKeys.push(positionKey);
      else{state.personalExposureUnknown=true;state.historyTruncated=true;}
    }
    state.queue=verified.rows.map(x=>x.id);
    startQuestion(state,t,bankFor(state));
    return {...response(state,t),personalPracticeCoverage:{gradableDrills:state.queue.length,
      ungradedCandidateComparisons:verified.comparisonOnly,scope}};
  }
  function act(input){
    if(!shape(input,['session','action','move','answer'])||!oneOf(input.action,LEARNING_ACTIONS)||
      (input.action==='move'?!validMove(input.move):input.move!==undefined)||
      (input.action==='answer'?!answerText(input.answer):input.answer!==undefined))throw invalid();
    const t=at(),s=decode(input.session,t),bank=bankFor(s),row=currentItem(s,bank);
    const receipt={action:input.action,exerciseId:['transition','complete'].includes(s.stage)?null:row.id};
    if(input.action==='resume'){
      const feedback=s.stage==='feedback'?{message:s.mode==='diagnostic'?'Response recorded. Results appear at the end.':
        s.history.at(-1)?.outcome==='correct'?row.explanation+(row.reply?' Black played a scripted reply in this teaching game.':'')+(s.question?.line?.length===3?' You played the complete selected line to checkmate.':''):
        'Skipped. This does not count as demonstrated knowledge.'}:undefined;
      const hint=s.stage==='active'&&(s.question.stepHints??s.question.hints)>0?questionHint(s,row):undefined;
      return response(s,t,{feedback,hint,receipt});
    }
    if(s.stage==='complete')throw bad('LEARNING_COMPLETE','This session is complete. Start another exercise or ask for a practice plan.');
    if(s.stage==='transition'){
      if(input.action!=='next')throw invalid();
      const skip=onboardSkip(s,bank);
      s.mode='beginner';s.focus='beginner';s.queue=[...bank.lessons.filter(x=>!skip.has(x.key)),...bank.games].map(x=>x.id);
      s.index=0;delete s.acceptedMove;startQuestion(s,t,bank);
      return response(s,t,{receipt});
    }
    if(s.stage==='feedback'){
      if(input.action!=='next')throw bad('LEARNING_NEXT_REQUIRED','Continue to the next step before attempting another exercise.');
      s.index++;delete s.acceptedMove;
      if(s.adaptiveVersion===ADAPTIVE_VERSION&&s.queue.length<ADAPTIVE_ASSESSMENT_LIMITS.sessionItems){
        const next=adaptiveNext(s,bank);
        if(next.action==='present')s.queue.push(next.itemId);
      }
      if(s.index>=s.queue.length)s.stage=isOnboardDiagnostic(s)?'transition':'complete';
      else startQuestion(s,t,bank);
      return response(s,t,{receipt});
    }
    if(input.action==='next')throw bad('LEARNING_RESPONSE_REQUIRED','Try the exercise, request a hint, or skip before moving on.');
    if(input.action==='skip'){
      historyEntry(s,row,t,'skipped',bank);s.stage='feedback';
      return response(s,t,{feedback:{message:'Skipped. This does not count as demonstrated knowledge.'},receipt});
    }
    if(input.action==='hint'){
      if(s.mode==='diagnostic')throw bad('LEARNING_HINT_UNAVAILABLE','Hints are unavailable in a diagnostic. Skip this exercise if you are unsure.');
      const current=activeRow(s,row),q=s.question;
      const old=q.stepHints??q.hints;
      const next=Math.min((current.hints?.length??0)+1,old+1);
      if(playsThrough(s,row)){q.stepHints=next;q.hints+=next-old;}else q.hints=next;
      return response(s,t,{hint:questionHint(s,row),receipt});
    }
    if(row.type==='choice'?input.action!=='answer':!['move','answer'].includes(input.action))throw invalid();
    const current=activeRow(s,row),playThrough=playsThrough(s,row);
    const value=row.type==='choice'?resolveChoice(row,input.answer):input.action==='move'?input.move:resolveTypedMove(current,input.answer);
    let legal=true;
    if(row.type==='move'){if(value===null)legal=false;else try{pushUci(checkedBoard(current.fen),value)}catch{legal=false}}
    const correct=legal&&current.solutions.includes(value),q=s.question;
    if(q.tries>=30)throw bad('LEARNING_ATTEMPT_LIMIT','This exercise has reached its retry limit. Skip it or start another exercise.');
    q.tries++;
    // A two-move exercise is one observation. A correct first move alone
    // does not earn a solved item, delayed recall or independent success.
    if(!q.first&&(!playThrough||!correct||q.line?.length===2))q.first={correct,uncued:q.hints===0};
    if(s.mode==='diagnostic'){
      historyEntry(s,row,t,correct?'correct':'incorrect',bank);s.stage='feedback';
      return response(s,t,{feedback:{message:'Response recorded. Results and lesson recommendations will appear when the diagnostic ends.'},receipt});
    }
    if(correct&&playThrough&&!q.line?.length){
      const branch=mateTwoDefense(row,value);q.line=[value,branch.defense];q.stepHints=0;
      const positions=rowPositions(row,null,q.line),defense=positions.at(-1).san;
      return response(s,t,{feedback:{message:'Good first move. The defender played '+defense+'. Finish checkmate now.',legal:true,continues:true},positions,receipt});
    }
    if(correct){
      if(playThrough){q.line.push(value);const final=checkedBoard(rowPositions(row,null,q.line).at(-1).fen);if(!final.isCheckmate())throw Error('The defensive branch did not finish in mate.');}
      historyEntry(s,row,t,'correct',bank);s.stage='feedback';
      if(row.type==='move')s.acceptedMove=value;
      const message=row.explanation+(row.reply?' Black played a scripted reply in this teaching game.':'')+(playThrough?' You played the complete selected line to checkmate.':'');
      return response(s,t,{feedback:{message,correct:true,...(row.type==='move'?{legal:true}:{})},receipt});
    }
    return response(s,t,{feedback:{message:!legal?'That move is not legal here. Check how the piece moves and whether your king is safe. Try again, ask for a hint, or skip.':'Not quite. Try again based on the requested goal, ask for a hint, or skip.',correct:false,...(row.type==='move'?{legal}:{})},receipt});
  }
  function plan(input={}){
    if(!shape(input,['session','minutes','focus','days'])||!boundedInt(input.minutes??15,1,LEARNING_MAX_MINUTES)||
      input.days!==undefined&&![1,7].includes(input.days)||
      input.focus!==undefined&&!oneOf(input.focus,LEARNING_FOCI))throw invalid();
    const t=at();
    const s=input.session===undefined?{mode:'practice',focus:'balanced',history:[],seen:[],reviews:{},historyTruncated:false}:decode(input.session,t);
    if(s.mode==='diagnostic'&&s.stage!=='transition'&&s.stage!=='complete')throw bad('LEARNING_DIAGNOSTIC_ACTIVE','Complete the diagnostic before asking for personalized recommendations.');
    const minutes=input.minutes??15,focus=input.focus??s.focus;
    const today=planState(s,minutes,t,focus);
    if(input.days!==7)return today;
    const used=new Set();
    const week=[];
    // Forecast a modest sequence without treating a proposed future exercise
    // as completed or scheduling fictional retention. Each ID appears at
    // most once; a later replan can introduce new due reviews after actual
    // learning observations.
    for(let offset=0;offset<7;offset++){
      const day=offset===0?today:planState(s,minutes,t+offset*DAY,focus,used);
      for(const item of day.activities)used.add(item.exerciseId);
      week.push({date:ISO(t+offset*DAY).slice(0,10),offsetDays:offset,plannedMinutes:day.plannedMinutes,
        unfilledMinutes:day.unfilledMinutes,activities:day.activities,...(day.timePressureSummary?{timePressureSummary:day.timePressureSummary}:{})});
    }
    return {...today,week,weekTotalPlannedMinutes:week.reduce((sum,day)=>sum+day.plannedMinutes,0),
      weekNotice:'A provisional seven-day plan using the current evidence and existing due dates. Re-plan after each actual session; future success, new due reviews, and learning progress are not assumed.'};
  }
  function getEvidence(input){
    if(!shape(input,['session']))throw invalid();
    const s=decode(input.session,at());
    if(s.mode==='diagnostic'&&s.stage!=='transition'&&s.stage!=='complete')
      return {withheld:true,limitation:'Results appear at the end of the diagnostic.'};
    return evidence(s,bankFor(s));
  }
  function library(input={}){
    if(!shape(input,['focus','difficulty','query','limit','offset'])||
      input.focus!==undefined&&!oneOf(input.focus,LEARNING_FOCI)||
      input.difficulty!==undefined&&!oneOf(input.difficulty,['beginner','intermediate','advanced'])||
      input.query!==undefined&&(typeof input.query!=='string'||input.query.length>80||/[\u0000-\u001f\u007f]/u.test(input.query))||
      !boundedInt(input.limit??12,1,30)||!boundedInt(input.offset??0,0,500))throw invalid();
    const q=(input.query??'').trim().toLowerCase(),level=['beginner','intermediate','advanced'];
    const filters=focusItems(baseBank.library,input.focus??'balanced').filter(x=>
      (input.difficulty===undefined||level[x.difficulty-1]===input.difficulty)&&
      (!q||[x.title,x.topic,x.goal,x.motif??''].join(' ').toLowerCase().includes(q)));
    const offset=input.offset??0,limit=input.limit??12;
    const items=filters.slice(offset,offset+limit).map(x=>({
      exerciseId:x.id,title:x.title,topic:x.topic,goal:x.goal,
      difficulty:level[x.difficulty-1],estimatedMinutes:x.minutes,
      evidenceMethod:x.proof?.status??'verified legal move and stated exercise criteria',
      ...(x.sourceRating!==undefined?{sourcePuzzleRating:x.sourceRating}:{}),
      provenance:{type:x.source.type,license:x.source.license,...(x.source.originalId?{originalId:x.source.originalId}:{}),
        ...((x.source.sourceUrl??x.source.verificationUrl??x.source.ruleReference)?{url:x.source.sourceUrl??x.source.verificationUrl??x.source.ruleReference}:{})}
    }));
    return {kind:'learning-library',items,total:filters.length,nextOffset:offset+items.length<filters.length?offset+items.length:null,
      summary:'Start any listed practice exercise by its exerciseId. This public library contains bounded verified positions, not a private or calibrated assessment bank.'};
  }
  return Object.freeze({start,startPersonal,startReviewPractice,act,plan,library,getEvidence});
}
