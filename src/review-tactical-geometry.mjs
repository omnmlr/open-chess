// Deterministic geometric facts from verified legal standard-chess lines.
// These are not proofs of forced material gain, strategic intent or a puzzle
// solution. Callers should distinguish played-line facts from alternatives.
import {createReplay,pushUci,toUci,repetitionKey,automaticTermination} from './rules.mjs';

const FILES='abcdefgh';
const RAYS=[[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]];
const VALUE={p:100,n:300,b:300,r:500,q:900,k:0};
const other=c=>c==='w'?'b':'w';
const side=c=>c==='w'?'white':'black';
const xy=s=>[FILES.indexOf(s[0]),Number(s[1])-1];
const square=(x,y)=>x>=0&&x<8&&y>=0&&y<8?FILES[x]+(y+1):null;
const pieces=b=>b.board().flat().filter(Boolean);
const king=(b,c)=>pieces(b).find(p=>p.color===c&&p.type==='k')?.square;
const slider=(type,dx,dy)=>type==='q'||(dx&&dy?type==='b':type==='r');
const cell=p=>({square:p.square,piece:p.type});
const balance=(b,c)=>pieces(b).reduce((sum,p)=>sum+(p.color===c?1:-1)*VALUE[p.type],0);

function rayPieces(b,start,dx,dy){
  const [x,y]=xy(start),found=[];
  for(let d=1;d<8;d++){
    const s=square(x+d*dx,y+d*dy);
    if(!s)break;
    const p=b.get(s);if(p)found.push({...p,square:s});
    if(found.length===2)break;
  }
  return found;
}

function pins(b,c){
  const k=king(b,other(c)),result=[];
  for(const [dx,dy] of RAYS){
    const [front,back]=rayPieces(b,k,dx,dy);
    if(front?.color===other(c)&&front.type!=='k'&&back?.color===c&&slider(back.type,dx,dy))
      result.push({pinning:cell(back),pinned:cell(front),king:k});
  }
  return result;
}
const pinKey=p=>[p.pinning.square,p.pinned.square,p.king].join('/');

function preflight(fen,moves){
  if(!Array.isArray(moves)||moves.length>1000)throw TypeError('Supply up to 1,000 legal historical plies.');
  const state=createReplay(fen);
  for(const move of moves)state.play(move);
  if(state.terminal())throw TypeError('Analysis position is already terminal.');
  return state;
}

/** First-move geometry plus concrete captures/checks and nominal material
 * changes in a bounded, replay-verified continuation. Never call a mere
 * attacked piece a winning tactic. */
export function reviewMoveMotifs({fen,moves=[],line}={}){
  if(!Array.isArray(line)||!line.length||line.length>12)throw TypeError('Supply 1–12 legal continuation plies.');
  const state=preflight(fen,moves),board=state.board,c=board.turn(),enemy=other(c);
  const startFen=board.fen(),legalMoveCount=board.moves().length,beforeBalance=balance(board,c);
  const priorPins=new Set(pins(board,c).map(pinKey));
  const first=state.play(line[0]),moved=board.get(first.to);
  const motifs=[];
  const targets=pieces(board).filter(p=>p.color===enemy&&(p.type==='k'||VALUE[p.type]>=300)&&board.attackers(p.square,c).includes(first.to));
  if(targets.length>=2)motifs.push({kind:'fork-geometry',attacker:{square:first.to,piece:moved.type},targets:targets.map(cell),
    basis:'The moved piece attacks at least two opposing non-pawn pieces or the king; defense, pinning and forced profit are not established.'});
  for(const pin of pins(board,c)){
    if(!priorPins.has(pinKey(pin)))motifs.push({kind:'absolute-pin-geometry',...pin,
      basis:'An opposing piece lies on the ray between its king and the slider. This establishes king-pin geometry, not forced material loss.'});
  }
  if(['b','r','q'].includes(moved.type)){
    for(const [dx,dy] of RAYS){
      if(!slider(moved.type,dx,dy))continue;
      const [front,back]=rayPieces(board,first.to,dx,dy);
      if(front?.color===enemy&&front.type==='k'&&back?.color===enemy&&back.type!=='k'&&VALUE[back.type]>=300)
        motifs.push({kind:'king-skewer-geometry',attacker:{square:first.to,piece:moved.type},front:cell(front),behind:cell(back),
          basis:'A checking slider sees an opposing non-pawn piece beyond the king. The opponent may still block or capture.'});
    }
  }
  const enemyKing=king(board,enemy),checkers=board.attackers(enemyKing,c);
  // Castling moves a second piece. Do not call a newly moved rook a discovered checker.
  const rookTo=first.isKingsideCastle()?('f'+first.to[1]):first.isQueensideCastle()?('d'+first.to[1]):null;
  const revealed=checkers.filter(s=>s!==first.to&&s!==rookTo);
  if(revealed.length)motifs.push({kind:'discovered-check',checkingSquares:revealed,king:enemyKing,
    basis:'A stationary friendly piece checks the opposing king after this legal move.'});
  if(checkers.length>=2)motifs.push({kind:'double-check',checkingSquares:checkers,king:enemyKing,
    basis:'Two friendly pieces attack the opposing king after the legal move.'});
  if(board.isCheckmate())motifs.push({kind:'checkmate',basis:'The legal move immediately checkmates.'});
  const steps=[{ply:1,uci:line[0],san:first.san,side:side(c),captured:first.captured??null,nominalBalanceCp:balance(board,c)}];
  for(let i=1;i<line.length;i++){
    const move=state.play(line[i]);
    steps.push({ply:i+1,uci:line[i],san:move.san,side:side(move.color),captured:move.captured??null,nominalBalanceCp:balance(board,c)});
  }
  const second=steps[1],net=steps.at(-1).nominalBalanceCp-beforeBalance;
  // This is a strict observable offer in the engine line, not a claim that
  // every opponent must accept it or that the sacrifice caused the evaluation.
  const captureAccepted=second?.uci.slice(2,4)===first.to&&VALUE[second.captured]!==undefined;
  const offered=captureAccepted?beforeBalance-second.nominalBalanceCp:0;
  const sacrificeEvidence=legalMoveCount>1&&(steps.length>=4||steps.length>=3&&state.terminal()==='checkmate')&&captureAccepted&&offered>=200&&net<=-200
    ?{voluntary:true,materialOfferedCp:Math.min(offered,-net),opponentAcceptsInVerifiedLine:true,
      reference:`Legal continuation ${steps.map(x=>x.san).join(' ')}; opponent captures the moved piece on ${first.to}; nominal mover material balance changes by ${net}cp across the shown line. Not a forced sacrifice proof.`}
    :null;
  return {fen:startFen,side:side(c),move:{uci:line[0],san:first.san},legalMoveCount,motifs,
    line:{moves:steps,nominalBalanceBeforeCp:beforeBalance,nominalBalanceAfterCp:steps.at(-1).nominalBalanceCp,
      nominalChangeCp:net,finalFen:board.fen(),terminal:state.terminal(),
      basis:'Nominal material on this one verified legal line, not an engine evaluation or forced sequence.'},
    sacrificeEvidence};
}

/** Exhaustively enumerate a bounded position's alternatives for exact
 * avoidance of opponent mate in one. Includes historical automatic draws.
 * A move that avoids immediate mate may still lose at greater depth. */
export function proveImmediateDefense({fen,moves=[],played}={}){
  const state=preflight(fen,moves),board=state.board,legal=board.moves({verbose:true});
  if(typeof played!=='string'||!legal.some(m=>toUci(m)===played))throw TypeError('The played move must be legal.');
  if(legal.length>80)return {status:'abstained',legalMoveCount:legal.length,reason:'legal-move-enumeration-cap'};
  const alternatives=[];
  for(const candidate of legal){
    const move=pushUci(board,toUci(candidate));
    try{
      const occurrences=(state.repetitions.get(repetitionKey(board))??0)+1;
      const terminal=automaticTermination(board,occurrences);
      const mates=terminal?[]:board.moves({verbose:true}).filter(x=>x.san.endsWith('#')).map(x=>({uci:toUci(x),san:x.san}));
      alternatives.push({uci:toUci(move),san:move.san,opponentMates:mates,terminal});
    }finally{board.undo();}
  }
  const safe=alternatives.filter(x=>!x.opponentMates.length);
  const playedRow=alternatives.find(x=>x.uci===played);
  const uniqueAvoidance=safe.length===1&&legal.length>1;
  return {status:'exact-enumeration',legalMoveCount:legal.length,safeMoves:safe.map(({uci,san})=>({uci,san})),played:playedRow,
    alternatives,uniqueAvoidance,playedUniqueDefense:uniqueAvoidance&&safe[0].uci===played,
    basis:'Enumerated every legal root move and checked all legal reply checkmates. This proves immediate mate avoidance only.'};
}

/** Exact, deliberately narrow exercise predicate. A checking knight must
 * also attack an opposing rook/queen that remains legally capturable on
 * the mover's very next turn after *every* legal check reply. At least one
 * pawn's nominal net gain must survive any immediate legal recapture of
 * that knight. Exclude immediate counter-mates and automatic draws, not
 * merely unattractive engine lines. This does not prove the best move,
 * the final result of the game, or resilience to deeper counterplay. */
export function proveCheckingKnightForks({fen,moves=[]}={}){
  const state=preflight(fen,moves),board=state.board,c=board.turn(),enemy=other(c);
  const legal=board.moves({verbose:true}),initial=balance(board,c),solutions=[];
  const MAX_ROOTS=80,MAX_BRANCHES=768;
  let checkedBranches=0;
  const abstain=()=>({status:'abstained',legalMoveCount:legal.length,checkedBranches,solutions:[],reason:'legal-fork-enumeration-cap'});
  if(legal.length>MAX_ROOTS)return abstain();
  for(const action of legal.filter(m=>m.piece==='n'&&m.san.endsWith('+'))){
    const next=state.fork();next.play(toUci(action));
    if(next.terminal()||!next.board.attackers(king(next.board,enemy),c).includes(action.to))continue;
    const targets=pieces(next.board).filter(p=>p.color===enemy&&['r','q'].includes(p.type)&&
      next.board.attackers(p.square,c).includes(action.to));
    const replies=next.board.moves({verbose:true});
    for(const target of targets){
      const witnesses=[];let valid=replies.length>0,minGain=Infinity;
      for(const reply of replies){
        if(++checkedBranches>MAX_BRANCHES)return abstain();
        const branch=next.fork();branch.play(toUci(reply));
        if(branch.terminal()||reply.from===target.square||branch.board.get(action.to)?.type!=='n'||branch.board.get(action.to)?.color!==c){valid=false;break;}
        const capture=branch.board.moves({verbose:true}).find(m=>m.from===action.to&&m.to===target.square&&m.captured===target.type);
        if(!capture){valid=false;break;}
        branch.play(toUci(capture));
        const ending=branch.terminal();let replyGain=balance(branch.board,c)-initial;
        if(replyGain<100||(ending&&ending!=='checkmate')){valid=false;break;}
        const after=ending?[]:branch.board.moves({verbose:true});
        if(after.some(m=>m.san.endsWith('#'))){valid=false;break;}
        const recaptures=after.filter(m=>m.to===target.square&&m.captured==='n');
        for(const recapture of recaptures){
          if(++checkedBranches>MAX_BRANCHES)return abstain();
          const continuation=branch.fork();continuation.play(toUci(recapture));
          replyGain=Math.min(replyGain,balance(continuation.board,c)-initial);
          if(replyGain<100||continuation.terminal()){valid=false;break;}
        }
        if(!valid)break;
        minGain=Math.min(minGain,replyGain);
        witnesses.push({reply:reply.san,capture:capture.san,recaptures:recaptures.map(m=>m.san),minimumNominalGainCp:replyGain});
      }
      if(valid){
        solutions.push({uci:toUci(action),san:action.san,target:cell(target),opponentReplies:replies.length,
          minimumNominalGainCp:minGain,witnesses});break;
      }
    }
  }
  return {status:'exact-enumeration',legalMoveCount:legal.length,checkedBranches,solutions,
    basis:'Every legal root checking-knight move was considered. For each accepted fork, all legal check replies leave its original rook/queen target legally capturable by that knight; at least 100 nominal material points survive every immediate legal recapture. Automatic draws and immediate opposing mates are excluded. This finite tactical criterion is not deeper optimality or a game-result proof.'};
}
/** Exact checking king-skewer criterion. No claim about deeper engine
 * optimality. Every legal root checking slider is considered, every legal
 * response to the check is tested, and a positive nominal material gain
 * must survive all immediate legal recaptures of the same checking slider.
 * Reject automatic draws/immediate opposing mates as in knight-fork proof. */
export function proveCheckingKingSkewers({fen,moves=[]}={}){
  const state=preflight(fen,moves),board=state.board,c=board.turn(),enemy=other(c);
  const legal=board.moves({verbose:true}),initial=balance(board,c),solutions=[];
  const MAX_ROOTS=80,MAX_BRANCHES=768;
  let checkedBranches=0;
  const abstain=()=>({status:'abstained',legalMoveCount:legal.length,checkedBranches,solutions:[],reason:'legal-skewer-enumeration-cap'});
  if(legal.length>MAX_ROOTS)return abstain();
  for(const action of legal.filter(m=>['b','r','q'].includes(m.piece)&&m.san.endsWith('+'))){
    const next=state.fork();next.play(toUci(action));
    if(next.terminal()||!next.board.attackers(king(next.board,enemy),c).includes(action.to))continue;
    const targets=[];
    for(const [dx,dy] of RAYS){
      if(!slider(action.piece,dx,dy))continue;
      const [front,behind]=rayPieces(next.board,action.to,dx,dy);
      if(front?.color===enemy&&front.type==='k'&&behind?.color===enemy&&['n','b','r','q'].includes(behind.type))
        targets.push(behind);
    }
    const replies=next.board.moves({verbose:true});
    for(const target of targets){
      const witnesses=[];let valid=replies.length>0,minGain=Infinity;
      for(const reply of replies){
        if(++checkedBranches>MAX_BRANCHES)return abstain();
        const branch=next.fork();branch.play(toUci(reply));
        const sameSlider=branch.board.get(action.to);
        if(branch.terminal()||reply.from===target.square||sameSlider?.type!==action.piece||sameSlider.color!==c){valid=false;break;}
        const capture=branch.board.moves({verbose:true}).find(m=>m.from===action.to&&m.to===target.square&&m.captured===target.type);
        if(!capture){valid=false;break;}
        branch.play(toUci(capture));
        const ending=branch.terminal();let replyGain=balance(branch.board,c)-initial;
        if(replyGain<100||(ending&&ending!=='checkmate')){valid=false;break;}
        const after=ending?[]:branch.board.moves({verbose:true});
        if(after.some(m=>m.san.endsWith('#'))){valid=false;break;}
        const recaptures=after.filter(m=>m.to===target.square&&m.captured===action.piece);
        for(const recapture of recaptures){
          if(++checkedBranches>MAX_BRANCHES)return abstain();
          const continuation=branch.fork();continuation.play(toUci(recapture));
          replyGain=Math.min(replyGain,balance(continuation.board,c)-initial);
          if(replyGain<100||continuation.terminal()){valid=false;break;}
        }
        if(!valid)break;
        minGain=Math.min(minGain,replyGain);
        witnesses.push({reply:reply.san,capture:capture.san,recaptures:recaptures.map(m=>m.san),minimumNominalGainCp:replyGain});
      }
      if(valid){
        solutions.push({uci:toUci(action),san:action.san,target:cell(target),opponentReplies:replies.length,
          minimumNominalGainCp:minGain,witnesses});break;
      }
    }
  }
  return {status:'exact-enumeration',legalMoveCount:legal.length,checkedBranches,solutions,
    basis:'Every legal root checking slider was considered. For each accepted king skewer, every legal answer to check leaves the original non-pawn target legally capturable by the same slider, and at least 100 nominal material points survive every immediate legal recapture. Automatic draws and immediate opposing mates are excluded. This is a bounded tactical criterion, not deeper optimality, claimable-draw adjudication or a game-result proof.'};
}
