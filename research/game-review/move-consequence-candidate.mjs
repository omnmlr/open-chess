/**
 * Research-only consequence facet. It is not a replacement for the existing
 * move-quality score and is not registered in any service. A numeric
 * comparison must be an internal same-root receipt, never caller JSON.
 */
import {createReplay,toUci} from '../../src/rules.mjs';
import {scoreMoveQuality} from '../../src/review-metrics.mjs';

const MATERIAL={p:1,n:3,b:3,r:5,q:9,k:0};
const LARGE_LOSS=.20,ALREADY_LOSING=.10,MIN_SHORT_MATERIAL=3;
const UCI=/^[a-h][1-8][a-h][1-8][qrbn]?$/;
const legal=pos=>pos.board.moves({verbose:true});
const mates=pos=>pos.terminal()?[]:legal(pos).filter(m=>m.san.endsWith('#')).map(toUci);
const validBudget=n=>Number.isSafeInteger(n)&&n>=1&&n<=512;
const balance=(pos,side)=>pos.board.board().flat().reduce((n,p)=>n+(p?(p.color===side?1:-1)*MATERIAL[p.type]:0),0);

/**
 * Existential opponent capture, universal resulting mover replies. This is
 * a certificate for visible nominal loss over exactly this short horizon,
 * not proof of future material retention, a forced win, or no compensation.
 * An automatic ending on a line is not used as material evidence.
 */
function shortMaterialWitness(root,after,side,take){
  const start=balance(root,side);
  for(const capture of legal(after)){
    if(!capture.captured)continue;
    if(!take())return {status:'budget-exhausted',proof:null};
    const captured=after.fork(), captureUci=toUci(capture);
    captured.play(captureUci);
    if(captured.terminal())continue;
    let minLoss=Infinity,examined=0,counterexample=false;
    for(const response of legal(captured)){
      if(!take())return {status:'budget-exhausted',proof:null};
      const reply=captured.fork();reply.play(toUci(response));examined++;
      if(reply.terminal()){counterexample=true;break;}
      const loss=start-balance(reply,side);
      if(loss<MIN_SHORT_MATERIAL){counterexample=true;break;}
      minLoss=Math.min(minLoss,loss);
    }
    if(!counterexample&&examined)return {status:'proved',proof:{kind:'opponent-capture-survives-all-next-replies',
      captureUci,captureSan:capture.san,legalRepliesExamined:examined,minimumNominalLoss:minLoss,horizon:'recorded move, opponent capture, mover reply'}};
  }
  return {status:'not-established',proof:null};
}

export function measureMoveConsequence({fen,moves=[],played,comparison,permitted,budget=160}={}){
  if(permitted!==true)throw TypeError('Completed games or permitted offline study only.');
  if(!Array.isArray(moves)||moves.length>512||moves.some(m=>typeof m!=='string'||!UCI.test(m))||typeof played!=='string'||!UCI.test(played)||!validBudget(budget))
    throw TypeError('Supply a bounded legal UCI history, played move and branch budget.');
  const root=createReplay(fen),startFen=root.board.fen();for(const m of moves)root.play(m);
  if(root.terminal())throw TypeError('The root is already ended under the rules.');
  const alternatives=legal(root),mover=root.board.turn(),side=mover==='w'?'white':'black';
  const actual=alternatives.find(m=>toUci(m)===played);
  if(!actual)throw TypeError('Played move is not legal at the supplied root.');
  const after=root.fork();after.play(played);
  const automaticEnd=after.terminal(),ownMates=alternatives.filter(m=>m.san.endsWith('#')).map(toUci),opponentMates=mates(after);
  const base={kind:'research-move-consequence',legalOptions:alternatives.length,automaticEnd,actualSan:actual.san,
    missedWinOutcome:null,rulesSearch:'not-requested',proof:null};
  let checkedBranches=0;
  const take=()=>checkedBranches<budget&&(++checkedBranches>0);
  let engine={status:'not-established',expectedScoreLoss:null,rootExpectedScore:null,playedExpectedScore:null};
  // Only compare legal moves anchored to the same validated root. The
  // supplied evidence must be issued by trusted internal analysis code.
  if(comparison?.fen===root.board.fen()&&comparison.startFen===startFen&&Array.isArray(comparison.moves)&&
     comparison.moves.length===moves.length&&comparison.moves.every((move,i)=>move===moves[i])&&comparison.row?.side===side&&comparison.row?.uci===played&&
     alternatives.some(m=>toUci(m)===comparison.row.best?.uci)){
    const {row}=comparison;
    const quality=scoreMoveQuality({side,uci:played,best:row.best,played:row.played,
      comparison:{status:row.comparison?.status},legalMoveCount:alternatives.length});
    if(quality.accuracyEligible&&quality.expectedScore.best!==null&&quality.expectedScore.played!==null)
      engine={status:'exact-same-root-engine-model',expectedScoreLoss:quality.expectedScoreLoss,
        rootExpectedScore:quality.expectedScore.best,playedExpectedScore:quality.expectedScore.played};
  }
  const output=(category,fields={})=>({...base,...fields,category,engine,checkedBranches});
  if(alternatives.length===1)return output('forced-no-choice',{proof:{kind:'one-legal-option',played}});
  if(automaticEnd==='checkmate')return output('actual-mate',{proof:{kind:'checkmate',played}});
  if(ownMates.length)return output('missed-immediate-win',{proof:{kind:'legal-mate-in-one',mates:ownMates},
    missedWinOutcome:automaticEnd?'actual-automatic-draw':opponentMates.length?'opponent-has-mate-in-one':'continued-outcome-not-established'});
  if(automaticEnd)return output('actual-automatic-draw',{proof:{kind:automaticEnd}});
  if(opponentMates.length){
    for(const alternative of alternatives){
      const uci=toUci(alternative);
      if(uci===played)continue;
      if(!take())return output('allowed-immediate-mate-avoidability-uncertain',{
        rulesSearch:'budget-exhausted',proof:{kind:'legal-opponent-mate-in-one',mates:opponentMates}});
      const sibling=root.fork();sibling.play(uci);
      if(!mates(sibling).length)return output('avoidable-immediate-mate',{
        rulesSearch:'avoidance-witness',proof:{kind:'counterexample-to-unavoidable-mate',mates:opponentMates,
          avoidingMove:uci,scope:'This alternative denies immediate mate only; longer-term safety is not proved.'}});
    }
    return output('allowed-immediate-mate-unavoidable-next-ply',{rulesSearch:'exhausted-legal-choices',
      proof:{kind:'all-legal-options-allow-opponent-mate-next-ply',matesAfterRecordedMove:opponentMates}});
  }
  if(engine.status==='not-established')return output('insufficient-engine-evidence');
  if(engine.rootExpectedScore<=ALREADY_LOSING)return output('already-losing-on-engine-model');
  if(engine.expectedScoreLoss<LARGE_LOSS)return output('below-study-loss-threshold');
  const material=shortMaterialWitness(root,after,mover,take);
  return output(material.proof?'large-loss-with-short-material-evidence':'large-loss-cause-unconfirmed',
    {rulesSearch:material.status,proof:material.proof});
}
