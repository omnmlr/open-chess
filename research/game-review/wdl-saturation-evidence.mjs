// Research only: never registered with the application or used to grade a move.
import {createReplay,toUci} from '../../src/rules.mjs';

export const WDL_SATURATION_PROTOCOL=Object.freeze({tail:0.01,signal:0.10,minimumDepth:5,cpClamp:1000,logisticRate:0.00368208});
const {signal,minimumDepth,cpClamp,logisticRate}=WDL_SATURATION_PROTOCOL;
// Same transform as the pinned #70 comparison. This is a score index, not a
// calibrated probability for the player or a replacement accuracy algorithm.
const index=cp=>1/(1+Math.exp(-logisticRate*Math.max(-cpClamp,Math.min(cpClamp,cp))));
const result=(status,evidence=null)=>({status,evidence});
const uci=x=>typeof x==='string'&&/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(x);

function points(line,side){
  const s=line?.score,w=line?.wdl;
  if(s?.kind!=='cp'||s.bound!=='exact'||s.perspective!==side||!Number.isSafeInteger(s.value)||
     !Number.isSafeInteger(line.depth)||line.depth<minimumDepth||
     w?.perspective!==side||w.units!=='per-mille'||
     ![w.win,w.draw,w.loss].every(n=>Number.isSafeInteger(n)&&n>=0&&n<=1000)||
     w.win+w.draw+w.loss!==1000)return null;
  return 2*w.win+w.draw;
}

// Numerical aggregate tooling may use this on scrubbed already-validated
// receipts. There are no move identities in the frozen public ledger.
export function assessSaturationScalar({best,played,side}={}){
  if(!['white','black'].includes(side))return result('unsupported-perspective');
  const bp=points(best,side), pp=points(played,side);
  if(bp===null||pp===null)return result('no-exact-cp-wdl-pair');
  if(best.depth!==played.depth)return result('no-common-depth');
  const b=best.score.value,p=played.score.value;
  if(b<p||bp<pp)return result('unstable-order');
  const tail=pp>=1980&&b>0&&p>0?'ceiling':bp<=20&&b<0&&p<0?'floor':null;
  if(!tail)return result('not-same-sided-saturated-tail');
  const indexLoss=index(b)-index(p);
  if(indexLoss<signal)return result('below-fixed-signal');
  return result('flagged',{
    kind:tail==='ceiling'?'engine-advantage-loss-despite-saturated-wdl':'engine-position-deteriorated-while-already-disfavored',
    tail,depth:best.depth,bestCp:b,playedCp:p,scoreIndexLoss:indexLoss,wdlExpectedScoreLoss:(bp-pp)/2000,
    cause:'unconfirmed',basis:'Finite same-root exact reported CP estimates compared at a common depth; no game-outcome, human probability, or move-grade claim.'});
}

// Internal receipt binding, not a way to submit self-reported engine scores.
// No search, no user-facing label, settings change or protocol registration.
export function assessSaturation({fen,moves=[],played,comparison,permitted}={}){
  if(permitted!==true||!Array.isArray(moves)||moves.length>512||!moves.every(uci)||!uci(played))
    return result('unsupported-input');
  let root,startFen,after,alternative,legal;
  const r=comparison?.row;
  try{
    root=createReplay(fen);startFen=root.board.fen();
    for(const m of moves)root.play(m);
    if(root.terminal())return result('terminal-root');
    legal=root.board.moves({verbose:true}).map(toUci);
    if(!legal.includes(played))return result('illegal-played-move');
    if(legal.length===1)return result('forced-no-choice');
    after=root.fork();after.play(played);
    if(after.terminal())return result('terminal-played');
    const side=root.board.turn()==='w'?'white':'black';
    if(comparison?.fen!==root.board.fen()||comparison.startFen!==startFen||
       !Array.isArray(comparison.moves)||comparison.moves.length!==moves.length||
       !comparison.moves.every((m,i)=>m===moves[i])||r?.side!==side||r?.uci!==played||
       r?.played?.uci!==played||r.best?.uci===played||!legal.includes(r.best?.uci)||
       r.comparison?.status!=='exact-estimates')return result('unmatched-or-unordered-receipt');
    alternative=root.fork();alternative.play(r.best.uci);
    if(alternative.terminal())return result('terminal-alternative');
  }catch{return result('unsupported-position');}
  return assessSaturationScalar(r);
}
