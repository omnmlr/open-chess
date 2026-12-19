/**
 * Conversation-first completed-game review. Native engine work is bounded by
 * the existing page service; authenticated continuations carry only canonical
 * moves/clocks and compact review observations. No server-side player history,
 * account action, uploaded study or caller-provided scoring receipt.
 */
import {createCipheriv,createDecipheriv,createHash,randomBytes} from 'node:crypto';
import {deflateRawSync,inflateRawSync} from 'node:zlib';
import {performance} from 'node:perf_hooks';
import {DEFAULT_POSITION} from 'chess.js';
import {framePgn,parseFrame} from './history.mjs';
import {checkedBoard,createReplay,toUci} from './rules.mjs';
import {reviewCompletedGamePage,ADVANCED_LIMITS,scoreForSide} from './consumer-advanced-analysis.mjs';
import {analyzeRootCandidatesBatch,boundedInteger} from './engine.mjs';
import {careerClockRows,careerPhase,careerTimeControl} from './career-clocks.mjs';
import {identifyOpening} from './openings.mjs';
import {reviewMoveMotifs,proveImmediateDefense,proveCheckingKnightForks,proveCheckingKingSkewers} from './review-tactical-geometry.mjs';
import {explainReviewChoicesBatch,summarizeAdvantageHandling,fitReviewExplanationBudget} from './review-explanations.mjs';
import {normalizeReviewPresentation,presentationFromPgnHeaders,withoutPresentationAvatars,attachReviewPresentation} from './review-presentation.mjs';
import {scoreMoveQuality,summarizeMoveQuality,MOVE_QUALITY_CATEGORIES,REVIEW_METRICS_VERSION} from './review-metrics.mjs';

export const PREMIUM_REVIEW_LIMITS=Object.freeze({
  pgnBytes:ADVANCED_LIMITS.pgnBytes, maxPlies:ADVANCED_LIMITS.maxGamePlies,
  continuationChars:24576, stateBytes:256*1024, tokenTtlMs:7*86400_000,
  defaultPageSize:4, maxPageSize:8, criticalMoments:8,
});
const VERSION=1,AAD=Buffer.from('openchess-premium-review-v1');
const UCI=/^[a-h][1-8][a-h][1-8][qrbn]?$/;
const RESULTS=['1-0','0-1','1/2-1/2'];
const CRITICAL_KINDS=['missed-mate-in-one','played-move-allows-immediate-mate','winning-mate-not-preserved',
  'played-line-allows-mate','large-advantage-not-preserved','large-centipawn-loss','large-centipawn-loss-lower-bound',
  'large-expected-score-loss','expected-score-advantage-not-preserved','great','brilliant'];
const MOTIFS=['fork-geometry','absolute-pin-geometry','king-skewer-geometry','discovered-check','double-check','checkmate'];
// Internal capability objects never appear in MCP structured output and cannot
// be reconstructed by serializing an engine claim or arbitrary answer key.
const practiceReceipts=new WeakMap();
export function readReviewPracticeReceipt(receipt){
  const value=practiceReceipts.get(receipt);
  if(!value)throw fail('invalid_review_practice_receipt','An authenticated completed-game review practice receipt is required.');
  return structuredClone(value);
}
const side=x=>x==='w'?'white':'black';
const round=(x,n=2)=>Math.round(x*10**n)/10**n;
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const units=x=>Number.isFinite(x)&&x>=0&&x<=1?Math.round(x*2000):null;
const unpackUnits=x=>x===null?null:x/2000;

export class PremiumReviewError extends Error{
  constructor(code,message){super(message);this.name='PremiumReviewError';this.code=code;}
}
const fail=(code,message)=>new PremiumReviewError(code,message);
const invalidToken=()=>fail('invalid_review_continuation','This review continuation is invalid, expired or from an incompatible service. Start a fresh review.');
const badPgn=()=>fail('invalid_pgn','Provide one legal completed standard chess PGN (up to 64 KiB and 1,000 plies).');
const requireAllowed=input=>{if(input?.permitted!==true)throw fail('not_permitted','Analyze only completed games and offline study where outside assistance is permitted.');};
const cancel=signal=>{if(signal?.aborted)throw fail('cancelled','The completed-game review was cancelled.');};

function packGame(game){
  const tc=careerTimeControl(game.headers?.TimeControl);
  const timeControl=tc?`${tc.base}+${tc.increment}`:null;
  return [game.startFen,game.result,timeControl,game.plies.map(m=>m.uci),
    game.plies.map(m=>Number.isFinite(m.clockSeconds)?Math.round(m.clockSeconds*1000):null)];
}
function unpackGame(data){
  if(!Array.isArray(data)||data.length!==5)throw badPgn();
  const [fen,result,tc,moves,clocks]=data;
  if(!RESULTS.includes(result)||!Array.isArray(moves)||moves.length<1||moves.length>PREMIUM_REVIEW_LIMITS.maxPlies||
    !moves.every(m=>typeof m==='string'&&UCI.test(m))||!Array.isArray(clocks)||clocks.length!==moves.length||
    !clocks.every(c=>c===null||Number.isSafeInteger(c)&&c>=0&&c<=86_400_000)||
    (tc!==null&&!careerTimeControl(tc)))throw badPgn();
  const replay=createReplay(fen),startFen=replay.board.fen();
  const plies=moves.map((uci,i)=>{
    const move=replay.play(uci);
    return {ply:i+1,turn:move.color,san:move.san,uci,before:move.before,after:move.after,
      ...(clocks[i]===null?{}:{clockSeconds:clocks[i]/1000})};
  });
  // A continuation's terminal result must still agree with exact replay.
  const terminal=replay.terminal(),endFen=replay.board.fen();
  if((terminal==='checkmate'&&result!==(replay.board.turn()==='w'?'0-1':'1-0'))||
    (terminal&&terminal!=='checkmate'&&result!=='1/2-1/2'))throw badPgn();
  return {startFen,endFen,result,plies,headers:tc?{TimeControl:tc}:{},complete:true};
}
function parseGame(pgn){
  if(typeof pgn!=='string'||!pgn.trim()||Buffer.byteLength(pgn)>PREMIUM_REVIEW_LIMITS.pgnBytes)throw badPgn();
  try{
    const frames=framePgn(pgn);
    if(frames.length!==1)throw badPgn();
    const game=parseFrame(frames[0]);
    if(!game.complete)throw fail('unfinished_game','Review only a completed game with a recorded result.');
    // Discard identifying headers, unknown comments, and external score claims.
    const data=packGame(game);
    return {game:unpackGame(data),data,presentation:presentationFromPgnHeaders(game.headers,game.result)};
  }catch(err){
    if(err instanceof PremiumReviewError)throw err;
    throw badPgn();
  }
}
const gameFingerprint=game=>hash([game.startFen,game.plies.map(m=>m.uci),game.result]);

function clockTag(seconds){
  const ms=Math.round(seconds*1000),whole=Math.floor(ms/1000);
  const h=Math.floor(whole/3600),m=Math.floor(whole/60)%60,s=whole%60,frac=ms%1000;
  const pad=n=>String(n).padStart(2,'0');
  return `[%clk ${h}:${pad(m)}:${pad(s)}${frac?'.'+String(frac).padStart(3,'0'):''}]`;
}
function combinePgn(game,{annotations=new Map(),clocks=true}={}){
  const headers=[`[Result "${game.result}"]`];
  if(game.startFen!==DEFAULT_POSITION)headers.push('[SetUp "1"]',`[FEN "${game.startFen}"]`);
  if(game.headers?.TimeControl)headers.push(`[TimeControl "${game.headers.TimeControl}"]`);
  const parts=[];
  for(const row of game.plies){
    const n=row.before.split(' ')[5];
    if(row.turn==='w')parts.push(n+'.');
    else if(row.ply===1)parts.push(n+'...');
    parts.push(row.san);
    const notes=[];
    if(clocks&&Number.isFinite(row.clockSeconds))notes.push(clockTag(row.clockSeconds));
    const annotation=annotations.get(row.ply);
    if(annotation)notes.push(annotation);
    if(notes.length)parts.push('{'+notes.join(' ')+'}');
  }
  parts.push(game.result);
  return headers.join('\n')+'\n\n'+parts.join(' ')+'\n';
}

/** Exact offline position link. FEN cannot carry prior repetition history. */
export function lichessPositionUrl(fen){
  const legal=checkedBoard(fen).fen();
  return 'https://lichess.org/analysis/standard/'+legal.replaceAll(' ','_');
}
function followUp(fen){
  return {fen,lichessUrl:lichessPositionUrl(fen),note:'Offline analysis only. A FEN link does not include earlier repetitions; opening the link shares that position with Lichess.'};
}

function seal(key,state){
  const plain=Buffer.from(JSON.stringify(state));
  if(plain.length>PREMIUM_REVIEW_LIMITS.stateBytes)throw fail('review_state_limit','The review continuation exceeded its bounded size.');
  const zip=deflateRawSync(plain,{level:9}),iv=randomBytes(12);
  const cipher=createCipheriv('aes-256-gcm',key,iv);
  cipher.setAAD(AAD);
  const encrypted=Buffer.concat([cipher.update(zip),cipher.final()]);
  const token=Buffer.concat([iv,cipher.getAuthTag(),encrypted]).toString('base64url');
  if(token.length>PREMIUM_REVIEW_LIMITS.continuationChars)throw fail('review_state_limit','The review continuation exceeded its bounded size.');
  return token;
}
function unseal(key,token,now){
  try{
    if(typeof token!=='string'||token.length<40||token.length>PREMIUM_REVIEW_LIMITS.continuationChars||
      !/^[A-Za-z0-9_-]+$/.test(token))throw Error();
    const blob=Buffer.from(token,'base64url');
    if(blob.toString('base64url')!==token)throw Error();
    const cipher=createDecipheriv('aes-256-gcm',key,blob.subarray(0,12));
    cipher.setAAD(AAD);cipher.setAuthTag(blob.subarray(12,28));
    const zip=Buffer.concat([cipher.update(blob.subarray(28)),cipher.final()]);
    const state=JSON.parse(inflateRawSync(zip,{maxOutputLength:PREMIUM_REVIEW_LIMITS.stateBytes}).toString('utf8'));
    if(!state||state.v!==VERSION||state.metric!==REVIEW_METRICS_VERSION||
      !Number.isSafeInteger(state.expires)||state.expires<=now||
      !Number.isSafeInteger(state.start)||state.start<1||
      !Array.isArray(state.rows)||state.rows.length>PREMIUM_REVIEW_LIMITS.maxPlies||
      typeof state.engine!=='string'||state.engine.length>128||
      typeof state.special!=='boolean'||
      !Number.isSafeInteger(state.nodes)||state.nodes<1000||state.nodes>50_000)throw Error();
    const game=unpackGame(state.game);
    if(state.presentation)state.presentation=normalizeReviewPresentation(state.presentation,game.result);
    if(state.start>game.plies.length||state.start+state.rows.length-1>game.plies.length||
      !state.rows.every(validRecord)||!validHighlights(state,game))throw Error();
    return {state,game};
  }catch{throw invalidToken();}
}
const validUnits=x=>x===null||Number.isSafeInteger(x)&&x>=0&&x<=2000;
function validRecord(r){
  return Array.isArray(r)&&r.length===11&&
    Number.isSafeInteger(r[0])&&r[0]>=0&&r[0]<MOVE_QUALITY_CATEGORIES.length&&
    validUnits(r[1])&&[0,1].includes(r[2])&&
    (r[3]===null||typeof r[3]==='string'&&UCI.test(r[3]))&&
    [0,1,2].includes(r[4])&&(r[5]===null||Number.isSafeInteger(r[5]))&&
    validUnits(r[6])&&validUnits(r[7])&&
    Number.isSafeInteger(r[8])&&r[8]>=0&&r[8]<=CRITICAL_KINDS.length&&
    Number.isSafeInteger(r[9])&&r[9]>=0&&r[9]<2**(2*MOTIFS.length)&&typeof r[10]==='string'&&/^[a-z-]{1,60}$/.test(r[10]);
}
// The optional extension preserves already issued v1 continuations. Store
// only the ranked eight most important line pairs, not private headers or a
// large archive of every principal variation. Old tokens have no such detail.
const validHighlightLine=line=>Array.isArray(line)&&line.length>=1&&line.length<=6&&line.every(u=>typeof u==='string'&&UCI.test(u));
function validHighlights(state,game){
  if(state.highlights===undefined)return true;
  if(!Array.isArray(state.highlights)||state.highlights.length>PREMIUM_REVIEW_LIMITS.criticalMoments)return false;
  const seen=new Set();
  for(const r of state.highlights){
    if(!Array.isArray(r)||r.length!==6||!Number.isSafeInteger(r[0])||r[0]<state.start||r[0]>=state.start+state.rows.length||
      ![0,1].includes(r[1])||!validHighlightLine(r[2])||!validHighlightLine(r[3])||![r[4],r[5]].every(d=>d===null||Number.isSafeInteger(d)&&d>=0&&d<=1024)||seen.has(r[0])||
      r[2][0]!==game.plies[r[0]-1].uci||r[3][0]!==state.rows[r[0]-state.start][3])return false;
    seen.add(r[0]);
  }
  return true;
}
function highlightForEntry(e){
  return [e.row.ply,Number(!!e.row.scoringEvidence),e.scoringRow.played.pv.slice(0,6),e.scoringRow.best.pv.slice(0,6),e.scoringRow.played.depth??null,e.scoringRow.best.depth??null];
}
function rankedCritical(rows){
  return rows.filter(r=>r.critical!==null).sort((a,b)=>
    Number(b.critical==='missed-mate-in-one'||b.critical==='played-move-allows-immediate-mate')-
    Number(a.critical==='missed-mate-in-one'||a.critical==='played-move-allows-immediate-mate')||
    (b.expectedScoreLoss??-1)-(a.expectedScoreLoss??-1)||a.ply-b.ply).slice(0,PREMIUM_REVIEW_LIMITS.criticalMoments);
}
function retainHighlights(state,game,entries,prior){
  const available=new Map([...(prior?.highlights??[]),...entries.map(highlightForEntry)].map(h=>[h[0],h]));
  const highlights=rankedCritical(allRecords(state,game)).flatMap(r=>available.has(r.ply)?[available.get(r.ply)]:[]);
  if(!validHighlights({...state,highlights},game))throw fail('invalid_engine_evidence','The selected turning-point lines did not match the verified root choices.');
  return highlights;
}
function explainHighlights(game,records,highlights){
  const byPly=new Map(highlights.map(h=>[h[0],h]));
  const requests=records.flatMap(r=>{
    const h=byPly.get(r.ply);if(!h)return [];
    return [{ply:r.ply,source:h[1]?'retained-scoring-frame-lines':'final-engine-lines',playedLine:h[2],bestLine:h[3],
      quality:{accuracyEligible:r.accuracyEligible,expectedScoreLoss:r.expectedScoreLoss}}];
  });
  const explained=explainReviewChoicesBatch({fen:game.startFen,moves:game.plies.map(m=>m.uci),requests});
  for(const [ply,evidence] of explained){const h=byPly.get(ply);evidence.achievedSearchDepth={played:h[4],alternative:h[5]};}
  return explained;
}
function criticalKind(row,quality){
  if(row.tactical?.kind)return row.tactical.kind;
  if(quality.category==='great'||quality.category==='brilliant')return quality.category;
  if(quality.expectedScore.best>=.75&&quality.expectedScore.played!==null&&quality.expectedScore.played<.6&&quality.expectedScoreLoss>=.18)
    return 'expected-score-advantage-not-preserved';
  if(quality.accuracyEligible&&quality.expectedScoreLoss>=.15)return 'large-expected-score-loss';
  return row.comparison?.critical??null;
}
function motifBits(facts){
  return facts.reduce((mask,item)=>{const i=MOTIFS.indexOf(item.kind);return i>=0?mask|1<<i:mask;},0);
}
function makeRecord(row,quality,actual,alternative){
  const score=row.played?.score?.bound==='exact'?row.played.score:null;
  const critical=criticalKind(row,quality);
  const r=[MOVE_QUALITY_CATEGORIES.indexOf(quality.category),units(quality.expectedScoreLoss),Number(quality.accuracyEligible),
    row.best?.uci??null,score?.kind==='cp'?1:score?.kind==='mate'?2:0,score?.value??null,
    units(quality.expectedScore.best),units(quality.expectedScore.played),CRITICAL_KINDS.indexOf(critical)+1,
    motifBits(actual.motifs)|(motifBits(alternative?.motifs??[])<<MOTIFS.length),quality.status];
  if(!validRecord(r))throw fail('invalid_engine_evidence','The engine returned evidence outside the review contract.');
  return r;
}
function readRecord(r,move){
  const c=MOVE_QUALITY_CATEGORIES[r[0]],d=unpackUnits(r[1]);
  return {ply:move.ply,side:side(move.turn),category:c,status:r[10],expectedScoreLoss:d,accuracyEligible:!!r[2],bestUci:r[3],
    score:r[4]&&r[5]!==null?{kind:r[4]===1?'cp':'mate',value:r[5],perspective:side(move.turn),bound:'exact'}:null,
    bestScore:unpackUnits(r[6]),playedScore:unpackUnits(r[7]),critical:r[8]?CRITICAL_KINDS[r[8]-1]:null,
    actualMotifs:MOTIFS.filter((_,i)=>r[9]&(1<<i)),alternativeMotifs:MOTIFS.filter((_,i)=>r[9]&(1<<(i+MOTIFS.length)))};
}
function allRecords(state,game){
  return state.rows.map((r,i)=>readRecord(r,game.plies[state.start+i-1]));
}
function bestSan(move,uci){
  if(uci===null)return null;
  try{const b=checkedBoard(move.before);return b.moves({verbose:true}).find(x=>toUci(x)===uci)?.san??null;}
  catch{return null;}
}
function forkPracticeCandidate(record,move){
  return record.accuracyEligible&&record.expectedScoreLoss>.05&&record.bestUci!==move.uci&&
    record.alternativeMotifs.includes('fork-geometry')&&/^N.*\+$/.test(bestSan(move,record.bestUci)??'');
}
function skewerPracticeCandidate(record,move){
  return record.accuracyEligible&&record.expectedScoreLoss>.05&&record.bestUci!==move.uci&&
    record.alternativeMotifs.includes('king-skewer-geometry')&&/^[BRQ].*\+$/.test(bestSan(move,record.bestUci)??'');
}
function clockReport(game,rows){
  const out={};
  for(const color of ['w','b']){
    const name=side(color),all=careerClockRows(game,color),known=all.filter(m=>m.elapsed!==null),
      remaining=all.filter(m=>m.remainingBefore!==null),trouble=remaining.filter(m=>m.inTrouble),
      byPly=new Map(all.map(m=>[m.ply,m])),scored=rows.filter(m=>m.side===name&&m.accuracyEligible);
    const compare=inTrouble=>{
      const selected=scored.filter(m=>byPly.get(m.ply)?.inTrouble===inTrouble);
      return {scoredDecisions:selected.length,meanExpectedScoreLoss:selected.length?round(selected.reduce((s,m)=>s+m.expectedScoreLoss,0)/selected.length,4):null};
    };
    out[name]={totalPlies:game.plies.filter(m=>m.turn===color).length,elapsedObservations:known.length,
      estimatedElapsedSeconds:known.length?round(known.reduce((s,m)=>s+m.elapsed,0),3):null,
      knownRemainingBefore:remaining.length,timeTroubleMoves:trouble.length,
      longestObservedDecisions:[...known].sort((a,b)=>b.elapsed-a.elapsed).slice(0,3).map(m=>({ply:m.ply,san:m.san,elapsedSeconds:m.elapsed,remainingBefore:m.remainingBefore})),
      engineLossByClockState:{inTrouble:compare(true),notInTrouble:compare(false)}};
  }
  return {timeControl:careerTimeControl(game.headers?.TimeControl),sides:out,
    basis:'Recorded post-move clocks; elapsed estimates require adjacent same-color observations and a supported increment. No causal or internal thought-process inference.'};
}
function phaseReport(game,rows){
  const phases=Object.fromEntries(['opening','middle','endgame'].map(phase=>[phase,Object.fromEntries(['white','black'].map(c=>[c,{gamePlies:0,reviewed:0,scoredDecisions:0,loss:0}]))]));
  for(const move of game.plies)phases[careerPhase(move.ply,move.before)][side(move.turn)].gamePlies++;
  for(const row of rows){
    const p=phases[careerPhase(row.ply,game.plies[row.ply-1].before)][row.side];
    p.reviewed++;if(row.accuracyEligible){p.scoredDecisions++;p.loss+=row.expectedScoreLoss;}
  }
  for(const phase of Object.values(phases))for(const color of ['white','black']){
    const p=phase[color];p.meanExpectedScoreLoss=p.scoredDecisions?round(p.loss/p.scoredDecisions,4):null;delete p.loss;
  }
  return {phases,basis:'Heuristic phases: first twenty plies unless non-pawn nominal material is at most 18; not an official opening or endgame boundary.'};
}
function openingReport(game){
  if(game.startFen!==DEFAULT_POSITION)return {status:'custom-start',identified:null,basis:'No standard-start opening name inferred.'};
  const result=identifyOpening({moves:game.plies.slice(0,32).map(x=>x.uci),fen:game.startFen});
  return {status:result.latest?'recognized-reference-position':'unknown',
    identified:result.latest?{eco:result.latest.primary.eco,name:result.latest.primary.name,recognizedThroughPly:result.latest.ply}:null,
    searchedPrefixPlies:result.plies,source:result.source,
    basis:'Latest named legal position in the first 32 plies; reference label, not a claim that other moves are out of book or inaccurate.'};
}
function graph(rows){
  // Always return reviewed points only. Large games have bounded chart data;
  // individual review pages still expose exact unaggregated observations.
  const stride=Math.max(1,Math.ceil(rows.length/160));
  const selected=rows.length<=160?rows:Array.from({length:160},(_,i)=>rows[Math.round(i*(rows.length-1)/159)]);
  const points=selected.map(r=>({
    ply:r.ply,whiteExpectedScore:r.playedScore===null?null:r.side==='white'?r.playedScore:round(1-r.playedScore,4),
    whiteEvaluation:r.score?scoreForSide(r.score,'white'):null,
  }));
  return {points,stride,reviewedPoints:rows.length,shownPoints:points.length,
    basis:'Estimates of the actual played root move, white perspective. Expected score from Stockfish self-play WDL, not human odds. Null = unavailable. Page-to-page search noise remains.'};
}
function moments(game,rows,highlights=[]){
  const critical=rankedCritical(rows),explained=explainHighlights(game,critical,highlights);
  return critical.map(r=>{
    const m=game.plies[r.ply-1],evidence=explained.get(r.ply);
    return {ply:r.ply,side:r.side,san:m.san,category:r.category,kind:r.critical,expectedScoreLoss:r.expectedScoreLoss,
      bestSan:bestSan(m,r.bestUci),bestUci:r.bestUci,position:followUp(m.before),
      ...(evidence?{explanationEvidence:evidence}:{}),
      ...(r.critical==='missed-mate-in-one'?{practiceGoal:'Find a legal checkmate in one.'}:
        r.critical==='played-move-allows-immediate-mate'?{practiceGoal:'Find a legal move that permits no immediate opposing checkmate.'}:
        forkPracticeCandidate(r,m)?{practiceGoal:'A checking knight fork may support an exact missed-tactic exercise. Verify all replies on request before claiming that a drill exists.'}:
        skewerPracticeCandidate(r,m)?{practiceGoal:'A checking king skewer may support an exact missed-tactic exercise. Verify all replies on request before claiming that a drill exists.'}:
        {practiceGoal:'Compare legal candidate moves; a unique puzzle answer is not established.'})};
  });
}
function motifReport(rows){
  const counts=Object.fromEntries(['white','black'].map(c=>[c,{played:{},engineAlternative:{}}]));
  for(const r of rows){
    const x=counts[r.side];
    for(const motif of r.actualMotifs)x.played[motif]=(x.played[motif]??0)+1;
    for(const motif of r.alternativeMotifs)x.engineAlternative[motif]=(x.engineAlternative[motif]??0)+1;
  }
  return {sides:counts,basis:'Geometric facts from legal played and best-move continuations; not forced tactics or proof that an alternative was missed.'};
}
function aggregate(state,game){
  const rows=allRecords(state,game),quality=summarizeMoveQuality(rows,{totalPlies:game.plies.length,startTurn:side(game.plies[0].turn)});
  return {quality,opening:openingReport(game),phases:phaseReport(game,rows),clocks:clockReport(game,rows),
    criticalMoments:moments(game,rows,state.highlights),advantageHandling:summarizeAdvantageHandling(rows,{totalPlies:game.plies.length,result:game.result}),
    motifs:motifReport(rows),evaluationGraph:graph(rows)};
}
function pageClockMap(game){
  return new Map(['w','b'].flatMap(c=>careerClockRows(game,c).map(row=>[row.ply,row])));
}
function boardFacts(row){
  const root=row.criticalEvidence?.root;
  if(!root)return null;
  return {sides:root.sides,legalMobility:root.legalMobility,files:root.nonOccupiedFiles,
    basis:'Concrete board geometry at the pre-move position, not a causal explanation.'};
}
function lineOf(data,referenceDepth){
  const row=data?.bestMoveExactFrames?.find(r=>r.depth===referenceDepth)??
    (data?.bestMoveEvidence?.score?.bound==='exact'&&data.bestMoveEvidence.wdl?data.bestMoveEvidence:data?.bestMoveExactFrames?.[0])??data?.bestMoveEvidence;
  if(!row)return null;
  return {uci:row.pv[0],san:row.san[0],score:row.score,wdl:row.wdl,depth:row.depth,nodes:row.nodes,
    pv:row.pv.slice(0,6),sanLine:row.san.slice(0,6)};
}
function conciseLine(line){
  return {uci:line.uci,san:line.san,score:line.score,wdl:line.wdl,depth:line.depth,nodes:line.nodes,
    pv:line.pv.slice(0,8),sanLine:line.sanLine.slice(0,8)};
}

function buildReviewRows(page,game){
  const clocks=pageClockMap(game),moves=game.plies.map(m=>m.uci);
  return page.moveEvidence.map(row=>{
    const move=game.plies[row.ply-1],prefix=moves.slice(0,row.ply-1);
    if(!move||row.uci!==move.uci||row.before!==move.before||row.after!==move.after||!row.best?.pv?.length||!row.played?.pv?.length)
      throw fail('invalid_engine_evidence','The engine review did not match the verified completed-game replay.');
    const actual=reviewMoveMotifs({fen:game.startFen,moves:prefix,line:row.played.pv.slice(0,8)});
    const alternative=row.best.uci===row.uci?null:reviewMoveMotifs({fen:game.startFen,moves:prefix,line:row.best.pv.slice(0,8)});
    const scoringRow=row.scoringEvidence?{...row,best:row.scoringEvidence.best,played:row.scoringEvidence.played,comparison:row.scoringEvidence.comparison}:row;
    const quality=scoreMoveQuality(scoringRow,{legalMoveCount:actual.legalMoveCount});
    return {row,scoringRow,move,prefix,actual,alternative,quality,clock:clocks.get(row.ply)??null,specialVerification:null};
  });
}


function exactExpected(line,color){
  const w=line?.wdl;
  if(line?.score?.bound!=='exact'||line.score.perspective!==color||!w||w.perspective!==color||w.units!=='per-mille'||
    ![w.win,w.draw,w.loss].every(n=>Number.isSafeInteger(n)&&n>=0&&n<=1000)||w.win+w.draw+w.loss!==1000)return null;
  return (2*w.win+w.draw)/2000;
}

async function verifySpecial(entries,game,{confirmCandidates,nodes,enginePath,signal,deadline,pageEngine,explicitSingleMove}){
  const eligible=entries.filter(e=>e.quality.category==='best'&&e.quality.expectedScore.best!==null&&
    e.quality.expectedScore.best>=.45&&e.actual.legalMoveCount>1);
  // One optional special verification per page, preferring genuine material
  // offers and constrained choices. Ordinary best moves remain ordinary best.
  const chosen=eligible.sort((a,b)=>Number(!!b.actual.sacrificeEvidence)-Number(!!a.actual.sacrificeEvidence)||
    a.actual.legalMoveCount-b.actual.legalMoveCount)[0];
  if(!chosen||performance.now()+750>=deadline)return;
  const {row,scoringRow,actual,prefix}=chosen,legal=checkedBoard(row.before).moves({verbose:true}).map(toUci);
  let options={legalMoveCount:actual.legalMoveCount,legalMoves:legal,sacrificeEvidence:actual.sacrificeEvidence};
  try{
    // All-legal confirmation uses one request-scoped process. Probe only
    // promising/constrained choices, or a specifically requested one-move
    // page. Never claim a truncated MultiPV ranked every legal candidate.
    const allFit=legal.length>1&&legal.length<=48&&(legal.length+1)*nodes<=300_000;
    if(allFit&&(legal.length<=5||actual.sacrificeEvidence||explicitSingleMove)&&performance.now()+1100<deadline){
      const data=await confirmCandidates({fen:game.startFen,moves:prefix,candidates:legal,nodes,enginePath,signal,
        retainExactEvidence:true,timeoutMs:Math.max(1,Math.floor(deadline-performance.now()))});
      cancel(signal);
      const confirmed=data.best?.bestMove===row.uci&&data.best?.engine?.name===pageEngine;
      const alternatives=(data.candidates??[]).map(c=>lineOf(c.analysis,scoringRow.best.depth));
      const full=data.complete===true&&alternatives.length===legal.length&&alternatives.every(a=>a&&legal.includes(a.uci))&&
        new Set(alternatives.map(a=>a.uci)).size===legal.length;
      options={...options,alternatives,alternativesComplete:full,independentConfirmation:confirmed};
      chosen.specialVerification={status:confirmed&&full?'complete-candidate-recheck':'inconclusive-candidate-recheck',
        alternatives:alternatives.filter(Boolean),resources:data.resources,
        note:'Every listed candidate was independently measured at the same historical root and requested node budget. Prefer an exact frame matching the primary achieved depth; otherwise use a separately recorded exact finite-depth estimate. Finite search is not proof of optimality.'};
    }
    // Exact legal enumeration is independent of engine rankings. Restrict to
    // one selected best move and the deterministic branch cap.
    if(performance.now()+250<deadline&&legal.length<=80){
      const proof=proveImmediateDefense({fen:game.startFen,moves:prefix,played:row.uci});
      if(proof.playedUniqueDefense){
        options={...options,independentConfirmation:true,forcedTacticalProof:{kind:'unique-avoid-mate-in-one',
          uniqueMove:row.uci,alternativesCount:legal.length-1,proof:proof.basis}};
        chosen.specialVerification={...chosen.specialVerification,status:'exact-unique-immediate-defense',
          safeMove:proof.safeMoves[0],alternativeCount:legal.length-1,note:proof.basis};
      }
    }

    const proposed=scoreMoveQuality(scoringRow,options);
    if(['great','brilliant'].includes(proposed.category)&&!options.forcedTacticalProof&&nodes<50_000){
      // A second, higher-budget root and previous runner-up check guards
      // against shallow uniqueness flips. It is not an exhaustive deeper
      // search of every other candidate. Abstain on timeout/disagreement.
      const runnerUp=(options.alternatives??[]).filter(a=>a.uci!==row.uci&&exactExpected(a,row.side)!==null)
        .sort((a,b)=>exactExpected(b,row.side)-exactExpected(a,row.side))[0];
      if(runnerUp&&performance.now()+1000<deadline){
        const higherNodes=Math.min(50_000,nodes*2);
        const deeper=await confirmCandidates({fen:game.startFen,moves:prefix,candidates:[row.uci,runnerUp.uci],
          nodes:higherNodes,enginePath,signal,retainExactEvidence:true,
          timeoutMs:Math.max(1,Math.floor(deadline-performance.now())-100)});
        cancel(signal);
        const a=lineOf(deeper?.candidates?.find(c=>c.move===row.uci)?.analysis),
          b=lineOf(deeper?.candidates?.find(c=>c.move===runnerUp.uci)?.analysis);
        const x=exactExpected(a,row.side),y=exactExpected(b,row.side),gap=x!==null&&y!==null?round(x-y,4):null;
        const stable=deeper.complete===true&&deeper.best?.bestMove===row.uci&&deeper.best?.engine?.name===pageEngine&&
          x!==null&&x>=.45&&gap!==null&&gap>=.18;
        chosen.specialVerification={...chosen.specialVerification,status:stable?'higher-budget-recheck-confirmed':'higher-budget-recheck-inconclusive',
          depthRecheck:{requestedNodes:higherNodes,best:a,previousRunnerUp:b,gap,resources:deeper.resources??null,
            basis:'Repeated unrestricted best and prior strongest alternative at a higher budget. Other roots were fully covered at the original budget, not remeasured here.'}};
        if(stable)chosen.quality=proposed;
      }else chosen.specialVerification={...chosen.specialVerification,status:'higher-budget-recheck-deferred',
        note:'No time remained to independently confirm the uniqueness gap at a higher budget; ordinary classification retained.'};
    }else chosen.quality=proposed;
    if(actual.sacrificeEvidence&&chosen.quality.category!=='brilliant')
      chosen.specialVerification={...chosen.specialVerification,status:chosen.specialVerification?.status??'candidate-only',
        provisional:'Observed material offer in a legal engine continuation; independent evidence is insufficient to designate brilliant.'};
  }catch(err){
    cancel(signal);
    chosen.specialVerification={status:'verification-unavailable',note:'Optional special-move verification did not finish; no higher label awarded.'};
  }
}
function presentEntry(entry,highlightedPlies,explained){
  const {row,move,actual,alternative,quality,clock,specialVerification}=entry;
  const highlighted=highlightedPlies.has(row.ply),explanation=explained.get(row.ply);
  return {ply:row.ply,side:row.side,san:row.san,uci:row.uci,phase:careerPhase(move.ply,move.before),
    played:conciseLine(row.played),best:conciseLine(row.best),comparison:row.comparison,
    quality,...(row.scoringEvidence?{scoringEvidence:row.scoringEvidence}:{}),clock:clock?{elapsedSeconds:clock.elapsed,remainingBefore:clock.remainingBefore,inTrouble:clock.inTrouble,reason:clock.reason}:null,
    tactical:row.tactical,boardFacts:boardFacts(row),
    ...(highlighted?{explanationAt:'criticalMoments (same ply)'}:explanation?{explanationEvidence:explanation}:{}),
    playedLineMotifs:actual.motifs,alternativeLineMotifs:alternative?.motifs??[],
    playedNominalMaterialChangeCp:actual.line.nominalChangeCp,
    alternativeNominalMaterialChangeCp:alternative?.line.nominalChangeCp??null,
    ...(actual.sacrificeEvidence?{observedSacrifice:actual.sacrificeEvidence}:{}),
    ...(specialVerification?{specialVerification}:{}),
    position:followUp(move.before),positionAfterFen:move.after};
}

/**
 * The secret is operator-controlled (reuse a durable configured secret
 * with domain separation). Omitting it means a process-local key; restarting
 * invalidates continuations. Tokens are private data, not account identity.
 */
export function createPremiumGameReviewer({secret,now=Date.now,reviewPage=reviewCompletedGamePage,confirmCandidates=analyzeRootCandidatesBatch}={}){
  if(secret!==undefined&&((typeof secret!=='string'&&!Buffer.isBuffer(secret))||Buffer.byteLength(secret)<16))throw TypeError('Review key must be a stable secret with at least sixteen bytes.');
  const key=secret===undefined?randomBytes(32):createHash('sha256').update('openchess-premium-review-v1\0').update(secret).digest();
  if(typeof now!=='function')throw TypeError('A review clock is required.');
  const getState=input=>{
    if(input.continuation!==undefined){
      const result=unseal(key,input.continuation,now());
      if(input.pgn!==undefined&&hash(parseGame(input.pgn).data)!==hash(result.state.game))
        throw fail('different_game','The supplied PGN does not match this review continuation.');
      return {game:result.game,state:result.state,presentation:result.state.presentation??null};
    }
    const {game,data,presentation}=parseGame(input.pgn);
    const trusted=normalizeReviewPresentation(input.presentation,game.result);
    return {game,data,state:null,presentation:trusted??presentation};
  };
  return Object.freeze({
    async reviewPage(input,runtime={}){
      requireAllowed(input);cancel(runtime.signal);
      const {state:prior,game,data,presentation}=getState(input);
      const total=game.plies.length,nodes=boundedInteger(runtime.nodes??prior?.nodes??ADVANCED_LIMITS.defaultNodes,'nodes',1000,ADVANCED_LIMITS.maxNodes);
      const special=input.verifySpecialMoves??prior?.special??true;
      if(typeof special!=='boolean')throw fail('invalid_review_options','Use a boolean special-move verification setting.');
      if(prior&&(prior.nodes!==nodes||prior.special!==special))throw fail('review_profile_changed','The review search profile changed. Start a new review rather than mixing incomparable measurements.');
      const next=prior?prior.start+prior.rows.length:undefined;
      const from=input.fromPly??next??1;
      if(prior&&from!==next)throw fail('review_cursor_mismatch','Use the next ply in this continuation without skipping or repeating pages.');
      if(next===total+1){
        const a=aggregate(prior,game);
        return attachReviewPresentation(fitReviewExplanationBudget({kind:'premium-game-review-page',gameFingerprint:gameFingerprint(game),result:game.result,engine:prior.engine,
          totalPlies:total,fromPly:prior.start,throughPly:total,nextPly:null,complete:prior.start===1,
          moveEvidence:[],...a,continuation:input.continuation,reviewCoverage:{reviewedFromPly:prior.start,reviewedThroughPly:total,
            reviewedPlies:prior.rows.length,totalPlies:total,complete:prior.start===1,nodesPerSearch:prior.nodes,
            specialVerification:prior.special?'one-eligible-recheck-per-page':'disabled',
            continuationExpiresAt:new Date(prior.expires).toISOString(),persistentAcrossRestart:secret!==undefined},summary:prior.start===1?'The completed-game review is already finished.':'The end of this partial review was reached; start at ply 1 for the entire game.'}),presentation);
      }
      boundedInteger(from,'fromPly',1,total);
      const pageSize=boundedInteger(input.pageSize??PREMIUM_REVIEW_LIMITS.defaultPageSize,'pageSize',1,PREMIUM_REVIEW_LIMITS.maxPageSize);
      const timeoutMs=boundedInteger(runtime.timeoutMs??ADVANCED_LIMITS.timeoutMs,'timeoutMs',1,ADVANCED_LIMITS.maxTimeoutMs);
      const deadline=performance.now()+timeoutMs;
      // The normalized PGN removes original user identifiers, annotations and
      // other untrusted strings before handing it back to the search service.
      const page=await reviewPage({pgn:combinePgn(game),fromPly:from,pageSize,permitted:true},
        {...runtime,nodes,retainExactEvidence:true,timeoutMs:Math.max(1,Math.floor(deadline-performance.now()))});
      cancel(runtime.signal);
      if(page.gameFingerprint!==gameFingerprint(game)||page.totalPlies!==total||
        page.fromPly!==from||!Array.isArray(page.moveEvidence)||!page.moveEvidence.length||
        page.moveEvidence.length>pageSize||page.moveEvidence.some((r,i)=>r.ply!==from+i)||
        typeof page.engine!=='string'||!page.engine||page.engine.length>128||
        prior&&prior.engine!==page.engine)throw fail('invalid_engine_evidence','The engine page did not match this completed-game review or its prior search profile.');
      const entries=buildReviewRows(page,game);
      if(special&&!page.stopReason)await verifySpecial(entries,game,{confirmCandidates,nodes,enginePath:runtime.enginePath,
        signal:runtime.signal,deadline,pageEngine:page.engine,explicitSingleMove:pageSize===1&&runtime.backgroundPage!==true});
      cancel(runtime.signal);
      const updated={v:VERSION,metric:REVIEW_METRICS_VERSION,expires:now()+PREMIUM_REVIEW_LIMITS.tokenTtlMs,
        game:prior?.game??data,start:prior?.start??from,nodes,engine:page.engine,special,
        rows:[...(prior?.rows??[]),...entries.map(e=>makeRecord(e.row,e.quality,e.actual,e.alternative))],...(presentation?{presentation}: {})};
      updated.highlights=retainHighlights(updated,game,entries,prior);
      const reviewedThrough=updated.start+updated.rows.length-1,nextPly=reviewedThrough<total?reviewedThrough+1:null;
      let continuation;
      try{continuation=seal(key,updated);}catch(e){
        if(e?.code!=='review_state_limit'||!updated.presentation||!updated.presentation.white?.avatar&&!updated.presentation.black?.avatar)throw e;
        updated.presentation=withoutPresentationAvatars(updated.presentation);continuation=seal(key,updated);
      }
      const a=aggregate(updated,game);
      const highlightedPlies=new Set(updated.highlights.map(h=>h[0]));
      const extra=entries.filter(({row,quality,actual,alternative})=>!highlightedPlies.has(row.ply)&&
        (criticalKind(row,quality)!==null||quality.expectedScoreLoss>=.05||actual.motifs.length||alternative?.motifs.length));
      const explained=explainHighlights(game,extra.map(e=>({ply:e.row.ply,accuracyEligible:e.quality.accuracyEligible,expectedScoreLoss:e.quality.expectedScoreLoss})),extra.map(highlightForEntry));
      const complete=updated.start===1&&nextPly===null;
      return attachReviewPresentation(fitReviewExplanationBudget({kind:'premium-game-review-page',gameFingerprint:gameFingerprint(game),result:game.result,engine:page.engine,
        totalPlies:total,fromPly:from,throughPly:reviewedThrough,nextPly,complete,pageComplete:page.pageComplete,
        stopReason:page.stopReason,moveEvidence:entries.map(e=>presentEntry(e,highlightedPlies,explained)),...a,continuation,
        resources:{page:page.resources,specialVerification:entries.find(e=>e.specialVerification?.resources)?.specialVerification.resources??null,
          higherBudgetSpecialRecheck:entries.find(e=>e.specialVerification?.depthRecheck)?.specialVerification.depthRecheck.resources??null},
        reviewCoverage:{reviewedFromPly:updated.start,reviewedThroughPly:reviewedThrough,reviewedPlies:updated.rows.length,totalPlies:total,complete,
          nodesPerSearch:nodes,specialVerification:special?'one-eligible-recheck-per-page':'disabled',
          continuationExpiresAt:new Date(updated.expires).toISOString(),persistentAcrossRestart:secret!==undefined},
        summary:`OpenChess reviewed ${updated.rows.length} of ${total} half-moves (${updated.start}–${reviewedThrough}) with ${page.engine}. ${complete?'Full game analyzed; consult both players’ scored coverage.':nextPly!==null?`Continue with the exact private continuation at ply ${nextPly}.`:'End reached, but earlier moves are unreviewed.'} Accuracy is an independent engine estimate; game rating is reported only with validated evidence.`}),updated.presentation);
    },
    /** Derive a private capability from an authenticated, reviewed tactical
     * event. The teaching service receives only a checked, exact familiar
     * exercise internally. A host cannot provide its own solution key. */
    createPracticeReceipt(input){
      requireAllowed(input);
      if(typeof input.continuation!=='string')throw invalidToken();
      const {state,game}=getState(input);
      const ply=boundedInteger(input.ply,'ply',1,game.plies.length);
      const reviewed=allRecords(state,game).find(r=>r.ply===ply);
      const move=game.plies[ply-1],prefix=game.plies.slice(0,ply-1).map(x=>x.uci);
      const forkCandidate=reviewed&&forkPracticeCandidate(reviewed,move);
      const skewerCandidate=reviewed&&skewerPracticeCandidate(reviewed,move);
      if(!reviewed||!['missed-mate-in-one','played-move-allows-immediate-mate'].includes(reviewed.critical)&&!forkCandidate&&!skewerCandidate)
        throw fail('no_review_practice','Choose a reviewed missed mate, preventable immediate mate or qualifying checking knight fork or king skewer. Engine candidate comparisons alone do not establish an answer key.');
      const root=createReplay(game.startFen);
      for(const u of prefix)root.play(u);
      if(root.terminal()||root.board.fen()!==move.before)throw invalidToken();
      let solutions,kind;
      if(reviewed.critical==='missed-mate-in-one'){
        const exact=b=>b.moves({verbose:true}).filter(m=>m.san.endsWith('#')).map(toUci).sort();
        solutions=exact(root.board);
        if(!solutions.length||solutions.includes(move.uci)||
          JSON.stringify(solutions)!==JSON.stringify(exact(checkedBoard(move.before))))throw fail('no_review_practice','No standalone exact mating exercise was verified.');
      }else if(reviewed.critical==='played-move-allows-immediate-mate'){
        const history=proveImmediateDefense({fen:game.startFen,moves:prefix,played:move.uci});
        const standalone=proveImmediateDefense({fen:move.before,played:move.uci});
        const keys=r=>r.safeMoves?.map(x=>x.uci).sort();
        solutions=keys(history);kind='defend-mate-one';
        if(history.status!=='exact-enumeration'||standalone.status!=='exact-enumeration'||!history.played.opponentMates.length||
          !standalone.played.opponentMates.length||!solutions?.length||
          JSON.stringify(solutions)!==JSON.stringify(keys(standalone)))
          throw fail('no_review_practice','The defense depends on historical state or did not prove a standalone exact exercise.');
      }else{
        // A good-looking geometric fork or a Stockfish PV alone is not a
        // puzzle answer. Require the exact finite all-reply material proof,
        // including historical draws, and independently verify that the
        // standalone board has the identical complete set of answers.
        const prove=skewerCandidate?proveCheckingKingSkewers:proveCheckingKnightForks;
        const history=prove({fen:game.startFen,moves:prefix});
        const standalone=prove({fen:move.before});
        const keys=r=>r.solutions.map(x=>x.uci).sort();
        solutions=keys(history);kind=skewerCandidate?'checking-king-skewer':'checking-knight-fork';
        if(history.status!=='exact-enumeration'||standalone.status!=='exact-enumeration'||!solutions.includes(reviewed.bestUci)||
          solutions.includes(move.uci)||JSON.stringify(solutions)!==JSON.stringify(keys(standalone)))
          throw fail('no_review_practice','No exact standalone checking knight fork or king skewer survived every legal reply with material gain. Discuss the candidate lines instead.');
      }
      if(solutions.length>32)throw fail('no_review_practice','The position has too many valid answers for the bounded practice service.');
      const receipt=Object.freeze({});
      practiceReceipts.set(receipt,{fen:move.before,ply,played:move.uci,solutions,...(kind?{kind}:{})});
      return receipt;
    },
    completedReplay({continuation,fromPly=1,pageSize=16,permitted}){
      requireAllowed({permitted});
      if(typeof continuation!=='string')throw invalidToken();
      const {state,game}=getState({continuation});
      const totalPlies=game.plies.length;
      if(state.start!==1||state.rows.length!==totalPlies)throw invalidToken();
      boundedInteger(fromPly,'fromPly',1,totalPlies);
      boundedInteger(pageSize,'pageSize',1,16);
      const throughPly=Math.min(totalPlies,fromPly+pageSize-1),positionStartPly=fromPly-1;
      const position=(ply,fen)=>{
        const move=game.plies[ply-1];
        return {ply,fen,turn:fen.split(' ')[1]==='w'?'white':'black',...(move?{uci:move.uci,san:move.san}:{})};
      };
      const positions=[position(positionStartPly,game.plies[fromPly-1].before)],moveEvidence=[];
      for(let ply=fromPly;ply<=throughPly;ply++){
        const move=game.plies[ply-1],row=readRecord(state.rows[ply-1],move),root=positions.at(-1);
        // Exact stored score for the played candidate, at its root.
        if(row.score)root.evaluation=row.score;
        root.playedMove={uci:move.uci,san:move.san,quality:{category:row.category},
          ...(row.score?{evaluation:row.score}:{}),...(row.critical?{comparison:{critical:row.critical}}:{})};
        const candidate=bestSan(move,row.bestUci);
        moveEvidence.push({ply,side:row.side,san:move.san,quality:{category:row.category,status:row.status},
          ...(candidate?{bestSan:candidate}:{})});
        positions.push(position(ply,move.after));
      }
      return {kind:'completed-game-review-page',engine:state.engine,result:game.result,totalPlies,fromPly,throughPly,
        positionStartPly,positionEndPly:throughPly,nextPly:throughPly<totalPlies?throughPly+1:null,positions,moveEvidence,
        coverage:{method:'stored-completed-review-replay',totalPlies,analyzedPlies:positions.filter(p=>p.evaluation).map(p=>p.ply)},
        summary:`Stored game review: half-moves ${fromPly}–${throughPly} of ${totalPlies}. Scores are for the move played, at the position before it. Missing scores stay blank. No new engine search.`};
    },
    exportGame(input){
      requireAllowed(input);
      const {state,game,presentation}=getState(input);
      const rows=state?allRecords(state,game):[],annotations=new Map();
      for(const r of rows){
        const move=game.plies[r.ply-1],alternative=bestSan(move,r.bestUci);
        const note=[`OpenChess ${r.category}`,r.expectedScoreLoss===null?null:`engine expected-score loss ${round(r.expectedScoreLoss*100,1)} points`,
          alternative&&r.bestUci!==move.uci?'candidate '+alternative:null,r.critical?.replaceAll('-',' ')??null].filter(Boolean).join('; ');
        annotations.set(r.ply,note);
      }
      const pgn=combinePgn(game,{annotations});
      // Round-trip main line from the exported PGN, not caller-supplied analysis.
      const verified=parseGame(pgn).game;
      if(gameFingerprint(verified)!==gameFingerprint(game))throw fail('export_mismatch','The reconstructed PGN did not preserve the legal game.');
      const at=boundedInteger(input.atPly??0,'atPly',0,game.plies.length);
      const selectedFen=at?game.plies[at-1].after:game.startFen;
      return attachReviewPresentation({kind:'premium-game-export',pgn,result:game.result,totalPlies:game.plies.length,
        annotatedPlies:rows.length,completeReview:rows.length===game.plies.length,
        selectedPosition:{atPly:at,...followUp(selectedFen),
          history:{startFen:game.startFen,moves:game.plies.slice(0,at).map(x=>x.uci),
            scope:'Exact supplied completed-game prefix to the selected position; history before the recorded starting FEN is unknown.'}},
        lichess:{publicImportUrl:'https://lichess.org/paste',privateStudyUrl:'https://lichess.org/study',
          note:'Nothing has been uploaded. Lichess PGN import creates a public record; use a private study for private games and obtain explicit consent before uploading.'},
        summary:'Reconstructed a legal completed game PGN without original identifying headers. Only authenticated reviewed moves carry annotations.'},presentation);
    },
  });
}
