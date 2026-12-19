import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {resolve} from 'node:path';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import {Chess,DEFAULT_POSITION} from 'chess.js';
import {scoreMoveQuality} from '../src/review-metrics.mjs';

const revision='626872da98c2c74a1eae1f6126dea0be60d91b44';
const upstream=resolve(process.argv[2]??'');
const revisionCheck=spawnSync('git',['-C',upstream,'rev-parse','HEAD'],{encoding:'utf8'});
assert.equal(revisionCheck.status,0,'Supply a built upstream checkout path');
assert.equal(revisionCheck.stdout.trim(),revision);
const quiet=DEFAULT_POSITION;
const fool='rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq g3 0 2';
const beforeCheck='rnb1k1nr/2p4p/6p1/pp1pppb1/1B2P2P/PPKP4/2P1Q1P1/RN3qNR b kq - 1 16';
const forced='rnb1k1nr/2p4p/6p1/pp2ppb1/1B1pP2P/PPKP4/2P1Q1P1/RN3qNR w kq - 0 17';
const cp=v=>({type:'cp',value:v});
const mate=v=>({type:'mate',value:v});
// All evaluation/WDL numbers are deliberately authored controls, not
// engine receipts or a sample of actual game / player / platform metrics.
// Each row lists mover-relative WDL expected points on a 0–1000 scale.
const fixtures=[
  ['preferred-root',quiet,'e2e4','e2e4',cp(50),cp(50),530,530],
  ['ordinary-small-slip',quiet,'e2e4','d2d4',cp(75),cp(20),590,550],
  ['ordinary-moderate-slip',quiet,'e2e4','g1h3',cp(100),cp(0),630,500],
  ['ordinary-big-drop',quiet,'e2e4','f2f3',cp(300),cp(-150),850,250],
  ['same-drop-without-prior-context',quiet,'e2e4','f2f3',cp(200),cp(-180),770,265],
  ['same-drop-with-prior-opponent-error',quiet,'e2e4','f2f3',cp(200),cp(-180),770,265,{prior:.37}],
  ['repeated-losing-a',quiet,'e2e4','f2f3',cp(-450),cp(-800),55,8],
  ['repeated-losing-b',quiet,'e2e4','f2f3',cp(-900),cp(-1300),6,1],
  ['missed-immediate-mate',fool,'d8h4','b8c6',mate(-1),cp(-30),1000,520],
  ['missed-immediate-mate-with-prior',fool,'d8h4','b8c6',mate(-1),cp(-30),1000,520,{prior:.5}],
  ['preserved-but-delayed-mate',fool,'d8h4','b8c6',mate(-1),mate(-4),1000,1000],
  ['actual-mate-no-reply',fool,'d8h4','d8h4',mate(-1),mate(-1),1000,1000],
  ['mover-only-legal',forced,'c3b2','c3b2',cp(-600),cp(-600),18,18],
  ['opponent-only-legal',beforeCheck,'d5d4','d5d4',cp(-600),cp(-600),982,982],
  ['missing-WDL',quiet,'e2e4','d2d4',cp(75),cp(20),null,null],
  ['bounded-line',quiet,'e2e4','f2f3',cp(300),cp(-150),850,250,{bound:'upperbound'}]
];
const uci=m=>m.from+m.to+(m.promotion??'');
const control=fixtures.map(([id,fen,best,played,bestEval,playedEval,bestWin,playedWin,extra={}])=>{
  const root=new Chess(fen),legal=root.moves({verbose:true}),side=root.turn()==='w'?'white':'black',sign=side==='white'?1:-1;
  assert.ok(legal.some(m=>uci(m)===best));assert.ok(legal.some(m=>uci(m)===played));
  const mates=legal.filter(m=>m.san.endsWith('#')).map(m=>({uci:uci(m)}));
  const common={units:'per-mille',perspective:side};
  const line=(move,e,w,bound='exact')=>({uci:move,score:{kind:e.type,value:sign*e.value,perspective:side,bound},
    wdl:w===null?null:{win:w,draw:0,loss:1000-w,...common}});
  const b=line(best,bestEval,bestWin),p=line(played,playedEval,playedWin,extra.bound);
  const score=scoreMoveQuality({side,uci:played,best:b,played:p,legalMoveCount:legal.length,
    comparison:{status:extra.bound?'bounded':best===played?'same-returned-move':bestEval.type===playedEval.type?'exact-estimates':'different-score-kinds'},
    ...(mates.length&&!mates.some(m=>m.uci===played)?{tactical:{kind:'missed-mate-in-one',legalMates:mates}}:{})});
  const playedBoard=root.move({from:played.slice(0,2),to:played.slice(2,4),promotion:played[4]});
  const reply=root.moves({verbose:true}).map(uci).sort()[0]??null;
  return {id,fen,best,played,bestEval,playedEval,prior:extra.prior??null,side,legalMoves:legal.length,
    legalReplies:root.moves().length,san:playedBoard.san,reply,openChess:{classification:score.category,status:score.status,loss:score.expectedScoreLoss}};
});
// A separate child process evaluates the pinned upstream module. Its legal
// reply placeholder is solely to satisfy the classifier's PV input; it
// is not a recorded or engine-best opponent move. No upstream code ships here.
const runner=`
import {readFileSync} from 'node:fs';
import {classify} from './dist/classify.js';
import {getWinPercentLoss} from './dist/engine.js';
import {contextualizeMove} from './dist/types.js';
import {chessFromFen,withMove} from './dist/utils.js';
import {parseUci} from 'chessops/util';
const a=JSON.parse(readFileSync(0,'utf8'));
console.log(JSON.stringify(a.map(x=>{
  const root=chessFromFen(x.fen),played=parseUci(x.played),after=withMove(root,played);
  const line=(board,move,evaluation)=>[{index:1,depth:12,evaluation,moves:[contextualizeMove(board,parseUci(move))]}];
  const loss=getWinPercentLoss(x.bestEval,x.playedEval,x.side);
  try{
    return {raw:classify({position:root,move:played,engineLines:{previous:line(root,x.best,x.bestEval),
      current:x.reply?line(after,x.reply,x.playedEval):[]},lastWinPercentLoss:x.prior??undefined,exclude:new Set(['theory'])}),loss};
  }catch(e){return {raw:null,reason:e.message,loss};}
})));
`;
const child=spawnSync(process.execPath,['--input-type=module','-e',runner],{
  cwd:upstream,env:{PATH:process.env.PATH??''},input:JSON.stringify(control),encoding:'utf8',timeout:12000});
assert.equal(child.status,0,child.stderr);
const observed=JSON.parse(child.stdout),map={okay:'good',critical:'great'};
assert.equal(observed.length,control.length);
const rows=control.map(({id,legalMoves,legalReplies,openChess},i)=>{
  const wintr=observed[i];
  return {id,legalMoves,legalReplies,openChess,wintr:{...wintr,loss:+wintr.loss.toFixed(6),normalized:map[wintr.raw]??wintr.raw}};
});
const group=(a,fn)=>Object.fromEntries([...new Set(a.map(fn))].sort().map(k=>[k,a.filter(x=>fn(x)===k).length]));
const compared=rows.filter(r=>r.wintr.normalized!==null&&r.openChess.classification!=='unclassified');

// Second lane: compare only Wintr's actual WPL conversion and thresholds on
// the same native best/played exact scores as OpenChess. The anonymized
// source ledger intentionally lacks identities, positions, moves and PVs:
// the full stateful Wintr classifier cannot be applied to these data.
const source=new URL('../research/game-review/accuracy-reference/primary.jsonl.gz',import.meta.url);
const zip=readFileSync(source);
const sha=createHash('sha256').update(zip).digest('hex');
assert.equal(sha,'55db8ea53b92c003f43fe48f38341e22d5ce738004f4cd39756f7626b1583fd1');
const games=gunzipSync(zip).toString('utf8').trim().split('\n').map(JSON.parse);
const exact=(s,side)=>['cp','mate'].includes(s?.kind)&&s.bound==='exact'&&s.perspective===side&&Number.isSafeInteger(s.value);
const native=games.flatMap(g=>g.localRows.flatMap(r=>{
  const a=r.scoringBest?.score,b=r.scoringPlayed?.score;
  if(!r.quality.accuracyEligible||!Number.isFinite(r.quality.expectedScoreLoss)||r.legalMoveCount<2||!exact(a,r.side)||!exact(b,r.side))return [];
  const convert=s=>({type:s.kind,value:r.side==='white'?s.value:-s.value});
  return [{before:convert(a),after:convert(b),side:r.side,local:r.quality.category,localLoss:r.quality.expectedScoreLoss,
    kind:a.kind+'→'+b.kind,alreadyLosing:a.kind==='cp'&&a.value<=-400}];
}));
const wplRunner=`
import {readFileSync} from 'node:fs';
import {wplClassify} from './dist/classify.js';
import {getWinPercentLoss} from './dist/engine.js';
const a=JSON.parse(readFileSync(0,'utf8'));
console.log(JSON.stringify(a.map(r=>{
  const loss=getWinPercentLoss(r.before,r.after,r.side);
  return {wpl:wplClassify(loss),loss};
})));
`;
const wpl=spawnSync(process.execPath,['--input-type=module','-e',wplRunner],{
  cwd:upstream,env:{PATH:process.env.PATH??''},input:JSON.stringify(native),encoding:'utf8',timeout:12000});
assert.equal(wpl.status,0,wpl.stderr);
const evaluated=JSON.parse(wpl.stdout);
assert.equal(evaluated.length,native.length);
const nativeRows=native.map((r,i)=>({...r,...evaluated[i],comparator:map[evaluated[i].wpl]??evaluated[i].wpl}));
function stats(a){
  if(!a.length)return {n:0};
  const mean=f=>+(a.reduce((sum,x)=>sum+f(x),0)/a.length).toFixed(6);
  return {n:a.length,agree:a.filter(r=>r.local===r.comparator).length,
    meanWintrMinusOpenChess:mean(r=>r.loss-r.localLoss),meanAbsoluteLossGap:mean(r=>Math.abs(r.loss-r.localLoss)),
    classifications:group(a,r=>r.local+' → '+r.comparator)};
}
console.log(JSON.stringify({upstream:revision,authored:{scope:'Synthetic score controls with legally replayed positions; no engine or platform labels',
  total:rows.length,upstreamAssigned:rows.filter(r=>r.wintr.normalized!==null).length,
  bothAssigned:compared.length,agree:compared.filter(r=>r.openChess.classification===r.wintr.normalized).length,rows},
  native:{scope:'Frozen Stockfish 19 same-root exact numeric evidence only; Wintr WPL conversion/bands, not the full stateful classifier',
    ledgerSha256:sha,nativeEngineSha256:games[0].engineSHA,games:games.length,recordedPlies:games.reduce((sum,g)=>sum+g.localRows.length,0),
    all:stats(nativeRows),byType:Object.fromEntries([...new Set(nativeRows.map(x=>x.kind))].sort().map(k=>[k,stats(nativeRows.filter(r=>r.kind===k))])),
    bestCpAtMostMinus400:stats(nativeRows.filter(r=>r.alreadyLosing))}},null,2));
