// Concrete, legal evidence for a host assistant's explanation. None of the
// geometric observations proves that a move, line or human intention is optimal.
import {createReplay,toUci} from './rules.mjs';
import {reviewMoveMotifs} from './review-tactical-geometry.mjs';

const MAX_LINE=6,MAX_EVENTS=4,MAX_FACTS=8;
const FILES='abcdefgh',RAYS=[[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]];
const VALUE={p:100,n:300,b:300,r:500,q:900,k:0};
const other=c=>c==='w'?'b':'w';
const side=c=>c==='w'?'white':'black';
const xy=s=>[FILES.indexOf(s[0]),Number(s[1])-1];
const square=(x,y)=>x>=0&&x<8&&y>=0&&y<8?FILES[x]+(y+1):null;
const pieces=b=>b.board().flat().filter(Boolean);
const material=(b,c)=>pieces(b).reduce((n,p)=>n+(p.color===c?1:-1)*VALUE[p.type],0);
const slider=(p,dx,dy)=>p==='q'||(dx&&dy?p==='b':p==='r');
const sorted=x=>[...x].sort();
const difference=(a,b)=>a.filter(x=>!b.includes(x));
const compactPiece=p=>({square:p.square,piece:p.type});

function between(from,to){
  const [x,y]=xy(from),[u,v]=xy(to),dx=Math.sign(u-x),dy=Math.sign(v-y);
  if((x!==u&&y!==v&&Math.abs(u-x)!==Math.abs(v-y))||(!dx&&!dy))return [];
  const list=[];for(let i=x+dx,j=y+dy;i!==u||j!==v;i+=dx,j+=dy)list.push(square(i,j));
  return list;
}
function rayTargets(board,from,dx,dy){
  const [x,y]=xy(from),out=[];
  for(let d=1;d<8;d++){
    const s=square(x+d*dx,y+d*dy);if(!s)break;
    const p=board.get(s);if(p)out.push({...p,square:s});
    if(out.length===2)break;
  }
  return out;
}
function relativeRays(board,c){
  const out=[];
  for(const a of pieces(board).filter(p=>p.color===c&&['q','b','r'].includes(p.type))){
    for(const [dx,dy] of RAYS){
      if(!slider(a.type,dx,dy))continue;
      const [front,behind]=rayTargets(board,a.square,dx,dy);
      if(front?.color!==other(c)||behind?.color!==other(c)||front.type==='k'||behind.type==='k'||VALUE[front.type]<300||VALUE[behind.type]<300||VALUE[front.type]===VALUE[behind.type])continue;
      out.push({kind:VALUE[front.type]<VALUE[behind.type]?'relative-pin-geometry':'value-skewer-geometry',
        attacker:compactPiece(a),front:compactPiece(front),behind:compactPiece(behind)});
    }
  }
  return out;
}
function beforeContext(board,c,from){
  const targets=new Map(),stationary=new Set();
  for(const p of pieces(board).filter(p=>p.color!==c&&(p.type==='k'||VALUE[p.type]>=300))){
    const attackers=board.attackers(p.square,c);
    if(attackers.includes(from))targets.set(p.square,p.type);
    for(const a of attackers){if(a!==from&&['b','q','r'].includes(board.get(a)?.type))stationary.add(`${a}/${p.square}`);}
  }
  return {targets,stationary,relative:new Set(relativeRays(board,c).map(keyRay))};
}
const keyRay=r=>`${r.kind}/${r.attacker.square}/${r.front.square}/${r.behind.square}`;
function addedMotifs(board,move,before){
  const c=move.color,enemy=other(c),rookTo=move.isKingsideCastle()?'f'+move.to[1]:move.isQueensideCastle()?'d'+move.to[1]:null;
  const out=relativeRays(board,c).filter(r=>!before.relative.has(keyRay(r)));
  for(const p of pieces(board).filter(p=>p.color===enemy&&VALUE[p.type]>=300)){
    for(const a of board.attackers(p.square,c)){
      const piece=board.get(a)?.type;
      if(a===move.to||a===rookTo||!['r','b','q'].includes(piece)||before.stationary.has(`${a}/${p.square}`)||!between(a,p.square).includes(move.from))continue;
      out.push({kind:'discovered-attack-geometry',attacker:{square:a,piece},target:compactPiece(p),vacated:move.from});
    }
  }
  return out;
}

// Single-square identities survive ordinary movement, captures, castling and
// promotion. Later tactical capture evidence must identify the same target,
// not an unrelated piece that subsequently happened to occupy its old square.
function initialIdentities(board){return new Map(pieces(board).map(p=>[p.square,`${p.color}:${p.square}`]));}
function updateIdentities(ids,move){
  const mover=ids.get(move.from),capturedSquare=move.isEnPassant()?move.to[0]+move.from[1]:move.to;
  const captured=move.captured?ids.get(capturedSquare):null;
  if(!mover||move.captured&&!captured)throw Error('A legal replay piece identity was missing.');
  ids.delete(move.from);if(captured)ids.delete(capturedSquare);
  ids.set(move.to,mover);
  if(move.isKingsideCastle()||move.isQueensideCastle()){
    const rank=move.to[1],from=(move.isKingsideCastle()?'h':'a')+rank,to=(move.isKingsideCastle()?'f':'d')+rank;
    const id=ids.get(from);if(!id)throw Error('A castling rook identity was missing.');
    ids.delete(from);ids.set(to,id);
  }
  return {mover,captured,capturedSquare};
}
function trackedMotif(motif,ids,move,ply){
  const attacker=motif.attacker??motif.pinning??(motif.checkingSquares?.[0]?{square:motif.checkingSquares[0]}:null);
  const possible=motif.targets??(motif.pinned?[motif.pinned]:motif.behind?[motif.behind]:motif.target?[motif.target]:[]);
  const targets=possible.filter(t=>t.piece!=='k').map(t=>({id:ids.get(t.square),...t}));
  return {kind:motif.kind,ply,san:move.san,side:side(move.color),attacker,
    ...(motif.targets?{targets:motif.targets}:{}),...(motif.pinned?{pinned:motif.pinned,king:motif.king}:{}),
    ...(motif.front?{front:motif.front,behind:motif.behind}:{}),...(motif.target?{target:motif.target,vacated:motif.vacated}:{}),
    ...(motif.checkingSquares?{checkingSquares:motif.checkingSquares,king:motif.king}:{}),
    _attacker:attacker?ids.get(attacker.square):null,_targets:targets};
}
function tidyEvent(event,steps){
  const {_attacker,_targets,...out}=event;
  const later=steps.find(s=>s.ply>event.ply&&s._mover===_attacker&&s._captured&&_targets.some(t=>t.id===s._captured));
  if(later){
    const target=_targets.find(t=>t.id===later._captured);
    out.shownTargetCapture={ply:later.ply,san:later.san,from:later.uci.slice(0,2),to:later.uci.slice(2,4),originalTarget:target.square,captured:later.captured,
      actorMaterialChangeSinceRootCp:(event.side===steps[0].side?1:-1)*later.nominalChangeCp,
      immediateLegalRecaptureCount:later.immediateLegalRecaptureCount,recaptureExamples:later.recaptureExamples,terminalAfterCapture:later.terminal??null};
  }
  return out;
}

function geometry(board){
  const all=pieces(board),result={};
  for(const c of ['w','b']){
    const friendly=all.filter(p=>p.color===c),enemy=all.filter(p=>p.color!==c),pawns=friendly.filter(p=>p.type==='p'),
      opposingPawns=enemy.filter(p=>p.type==='p'),king=friendly.find(p=>p.type==='k').square;
    const [kx,ky]=xy(king),forward=c==='w'?1:-1;
    const front=[-1,0,1].map(dx=>square(kx+dx,ky+forward)).filter(Boolean);
    const ring=RAYS.map(([dx,dy])=>square(kx+dx,ky+dy)).filter(Boolean);
    const ringAttackers=Object.fromEntries(ring.map(s=>[s,sorted(board.attackers(s,other(c)))]).filter(([,a])=>a.length));
    const enemyAttacked=Object.keys(ringAttackers);
    const pawnFiles=Array.from({length:8},(_,f)=>pawns.filter(p=>xy(p.square)[0]===f).length);
    const list=feature=>sorted(pawns.filter(feature).map(p=>p.square));
    result[side(c)]={king,shield:front.filter(s=>board.get(s)?.color===c&&board.get(s)?.type==='p'),attackedRing:sorted(enemyAttacked),
      ringSize:ring.length,ringAttackers,
      rooksOnOpenFiles:sorted(friendly.filter(p=>p.type==='r'&&!pawnFiles[xy(p.square)[0]]&&!opposingPawns.some(q=>q.square[0]===p.square[0])).map(p=>p.square)),
      rooksOnSemiOpenFiles:sorted(friendly.filter(p=>p.type==='r'&&!pawnFiles[xy(p.square)[0]]&&opposingPawns.some(q=>q.square[0]===p.square[0])).map(p=>p.square)),
      isolated:list(p=>{const [x]=xy(p.square);return !(pawnFiles[x-1]||pawnFiles[x+1]);}),
      doubled:list(p=>pawnFiles[xy(p.square)[0]]>1),passed:list(p=>{const [x,y]=xy(p.square);return !opposingPawns.some(q=>{const [a,b]=xy(q.square);return Math.abs(a-x)<=1&&(b-y)*forward>0;});}),
      bishopPair:friendly.filter(p=>p.type==='b').length>=2&&new Set(friendly.filter(p=>p.type==='b').map(p=>xy(p.square).reduce((a,b)=>a+b,0)%2)).size===2};
  }
  return result;
}
function changes(root,after){
  const out=[];
  for(const c of ['white','black']){
    const a=root[c],b=after[c];
    // The king ring is geometric attack coverage, including pinned attackers.
    // A shifted king ring is a new set of squares, not a like-for-like safety score.
    if(a.king!==b.king||a.attackedRing.length!==b.attackedRing.length||difference(a.attackedRing,b.attackedRing).length)
      out.push({kind:'king-ring',side:c,fromKing:a.king,toKing:b.king,attackedBefore:a.attackedRing,attackedAfter:b.attackedRing,
        ringSizeBefore:a.ringSize,ringSizeAfter:b.ringSize,
      newlyAttackedExamples:difference(b.attackedRing,a.attackedRing).slice(0,4).map(square=>({square,from:b.ringAttackers[square]}))});
    if(difference(a.shield,b.shield).length||difference(b.shield,a.shield).length)
      out.push({kind:'king-front-pawns',side:c,fromKing:a.king,toKing:b.king,before:a.shield,after:b.shield});
    for(const key of ['passed','isolated','doubled']){
      const add=difference(b[key],a[key]),remove=difference(a[key],b[key]);
      if(add.length||remove.length)out.push({kind:key+'-pawn-squares',side:c,appeared:add,disappeared:remove});
    }
    for(const [key,kind] of [['rooksOnOpenFiles','rook-on-open-file'],['rooksOnSemiOpenFiles','rook-on-semi-open-file']]){
      const add=difference(b[key],a[key]),remove=difference(a[key],b[key]);
      if(add.length||remove.length)out.push({kind,side:c,appeared:add,disappeared:remove});
    }
    if(a.bishopPair!==b.bishopPair)out.push({kind:'opposite-color-bishop-pair',side:c,before:a.bishopPair,after:b.bishopPair});
  }
  return out.slice(0,MAX_FACTS);
}

function rooted(fen,prefix){
  if(!Array.isArray(prefix)||prefix.length>1000)throw TypeError('Supply up to 1,000 historical plies.');
  const state=createReplay(fen);for(const uci of prefix)state.play(uci);
  if(state.terminal())throw TypeError('The historical root is already terminal.');
  return state;
}
function forkState(base){
  const state=createReplay(base.board.fen());state.repetitions.clear();
  for(const [k,v] of base.repetitions)state.repetitions.set(k,v);
  return state;
}
function analyze(base,line){
  if(!Array.isArray(line)||!line.length||line.length>MAX_LINE)throw TypeError('Supply 1–6 legal line plies.');
  const state=forkState(base),board=state.board,c=board.turn(),rootMaterial=material(board,c),rootGeometry=geometry(board),ids=initialIdentities(board);
  const steps=[],events=[],exchanges=[];let firstGeometry;
  for(let i=0;i<line.length;i++){
    const beforeFen=board.fen(),from=line[i]?.slice(0,2),actor=board.turn(),before=beforeContext(board,actor,from);
    const move=state.play(line[i]),identity=updateIdentities(ids,move);
    const actual=reviewMoveMotifs({fen:beforeFen,line:[line[i]]}).motifs;
    const motifs=[...actual.filter(m=>m.kind!=='fork-geometry'||m.targets.some(t=>!before.targets.has(t.square))),...addedMotifs(board,move,before)];
    for(const m of motifs)events.push(trackedMotif(m,ids,move,i+1));
    if(i===0)firstGeometry=geometry(board);
    const previous=steps.at(-1),ended=state.terminal(),check=board.isCheck();
    const replies=ended?[]:(check||move.captured?board.moves({verbose:true}):null);
    const recaptures=move.captured?replies.filter(r=>r.captured&&r.to===move.to):null;
    const step={ply:i+1,side:side(actor),uci:toUci(move),san:move.san,piece:move.piece,captured:move.captured??null,
      promotion:move.promotion??null,nominalChangeCp:material(board,c)-rootMaterial,
      ...(check?{checking:true,legalReplies:replies.length}:{}),...(ended?{terminal:ended}:{}),
      ...(recaptures?{immediateLegalRecaptureCount:recaptures.length,recaptureExamples:recaptures.slice(0,4).map(m=>m.san)}:{}),_mover:identity.mover,_captured:identity.captured};
    steps.push(step);
    if(step.captured&&previous?.captured&&step._captured===previous._mover){
      const chain=exchanges.at(-1);
      if(chain?.endPly===i){chain.endPly=i+1;chain.san.push(step.san);chain.nominalChangeCp=step.nominalChangeCp-chain._preceding;}
      else {const preceding=steps[i-2]?.nominalChangeCp??0;exchanges.push({startPly:i,endPly:i+1,san:[previous.san,step.san],nominalChangeCp:step.nominalChangeCp-preceding,_preceding:preceding});}
    }
  }
  const facts=events.map(e=>tidyEvent(e,steps));
  // Prefer events whose actual target capture is visible; give both sides a
  // chance, then preserve chronological line order. No inference from mere
  // geometric overlap or hypothetical attack to forced material profit.
  const ranked=[...facts].sort((a,b)=>Number(!!b.shownTargetCapture)-Number(!!a.shownTargetCapture)||a.ply-b.ply);
  const selected=ranked.slice(0,MAX_EVENTS).sort((a,b)=>a.ply-b.ply);
  return {san:steps.map(s=>s.san),uci:steps.map(s=>s.uci),terminal:state.terminal(),
    events:selected,eventCount:facts.length,
    forcingSteps:steps.filter(s=>s.captured||s.promotion||s.checking).map(({_mover,_captured,...s})=>s),
    recaptureSequences:exchanges.map(({_preceding,...x})=>x),
    rootNominalMaterialCp:rootMaterial,nominalChangeCp:steps.at(-1).nominalChangeCp,
    firstMoveGeometryChanges:changes(rootGeometry,firstGeometry),
    _steps:steps};
}
function evidenceOf(result){const {_steps,...e}=result;return e;}

/** Replay both real selected engine lines from the same historical root.
 * The comparison horizon is a matched prefix, not two unequal terminal
 * material counts. Scores, when supplied, are only the caller's verified
 * same-root metric; this module does not produce engine evaluations. */
function explainAtRoot(base,{playedLine,bestLine,source='final-engine-lines',quality=null}){
  const played=analyze(base,playedLine),same=bestLine?.[0]===playedLine[0];
  const best=bestLine&&!same?analyze(base,bestLine):null;
  const comparison=best?(()=>{
    const horizon=Math.min(played._steps.length,best._steps.length),a=played._steps[horizon-1],b=best._steps[horizon-1];
    const loss=quality?.accuracyEligible===true&&Number.isFinite(quality.expectedScoreLoss)?quality.expectedScoreLoss:null;
    const materialDifference=b.nominalChangeCp-a.nominalChangeCp;
    const supported=loss!==null&&loss>=.10&&materialDifference>=100;
    const relevant=(line,actor)=>line.events.filter(e=>e.side===actor&&e.shownTargetCapture?.ply<=horizon).slice(0,2)
      .map(e=>({kind:e.kind,ply:e.ply,san:e.san,capturePly:e.shownTargetCapture.ply,captureSan:e.shownTargetCapture.san}));
    const betterLine=supported?relevant(best,side(base.board.turn())):[],opponentLine=supported?relevant(played,side(other(base.board.turn()))):[];
    return {matchedPlies:horizon,playedNominalChangeCp:a.nominalChangeCp,alternativeNominalChangeCp:b.nominalChangeCp,
      nominalDifferenceCp:materialDifference,expectedScoreLoss:loss,
      ...(supported?{materialContrast:'The alternative retains or wins more nominal material at the same shown ply horizon, alongside an observed engine expected-score gap.'}:{}),
      ...(betterLine.length||opponentLine.length?{tacticalContrast:{alternativeMoverEvents:betterLine,playedOpponentEvents:opponentLine,
        basis:'Subsequent captures of the original geometric targets appear within the matched line horizon; this supports discussion of the candidate and reply, not a forced tactic or the player’s intent.'}}:{}),
      basis:'Matched line prefix only, mover perspective. Material is nominal, not an evaluation; neither shown opponent response nor deeper gain is proved forced.'};
  })():null;
  return {source,played:evidenceOf(played),alternative:best?evidenceOf(best):null,comparison,
    basis:'Legal selected engine line prefixes: only the first played-line move was recorded in the game; subsequent moves and the alternative are engine continuations. Geometry includes pseudo-attacks of pinned pieces; a shown target capture tracks original piece identity, not forced profit. King-ring coverage, pawn-square and material changes are observable facts, not causal strategy or intent.'};
}

/** One verified history replay per explanation batch, not one full prefix
 * replay per turning point. Full original repetitions are retained for each
 * checked line, even when the position is late in a large completed game. */
export function explainReviewChoices({fen,moves=[],...options}={}){
  return explainAtRoot(rooted(fen,moves),options);
}
export function explainReviewChoicesBatch({fen,moves,requests}={}){
  if(!Array.isArray(moves)||moves.length>1000||!Array.isArray(requests)||requests.length>8)
    throw TypeError('Supply up to eight reviewed roots and 1,000 played plies.');
  if(new Set(requests.map(r=>r.ply)).size!==requests.length||requests.some(r=>!Number.isSafeInteger(r.ply)||r.ply<1||r.ply>moves.length||r.playedLine?.[0]!==moves[r.ply-1]))
    throw TypeError('Each explanation must match a unique historical played move.');
  const history=createReplay(fen),out=new Map();let cursor=0;
  for(const request of [...requests].sort((a,b)=>a.ply-b.ply)){
    while(cursor<request.ply-1)history.play(moves[cursor++]);
    if(history.terminal())throw TypeError('The historical root is already terminal.');
    out.set(request.ply,explainAtRoot(history,request));
  }
  return out;
}

/** Opportunity-level evidence, not a human conversion probability. Every
 * input row has already been authenticated by the premium review service. */
export function summarizeAdvantageHandling(rows,{totalPlies,result}={}){
  const sides=Object.fromEntries(['white','black'].map(c=>[c,{reviewed:0,exactComparable:0,advantageChoices:0,preserved:0,reduced:0,relinquished:0,relinquishedExamples:[],gaveOpponentAdvantage:0,gaveOpponentAdvantageExamples:[]} ]));
  for(const row of rows){
    const s=sides[row.side];if(!s)continue;s.reviewed++;
    if(!row.accuracyEligible||!Number.isFinite(row.bestScore)||!Number.isFinite(row.playedScore))continue;
    s.exactComparable++;
    if(row.bestScore>=.40&&row.playedScore<=.25&&Math.round((row.bestScore-row.playedScore)*2000)>=300){
      s.gaveOpponentAdvantage++;s.gaveOpponentAdvantageExamples.push({ply:row.ply,best:row.bestScore,played:row.playedScore});
    }
    if(row.bestScore<.75)continue;s.advantageChoices++;
    if(row.playedScore>=.75)s.preserved++;
    else if(row.playedScore<.60&&Math.round((row.bestScore-row.playedScore)*2000)>=300){s.relinquished++;s.relinquishedExamples.push({ply:row.ply,best:row.bestScore,played:row.playedScore});}
    else s.reduced++;
  }
  for(const s of Object.values(sides))for(const list of [s.relinquishedExamples,s.gaveOpponentAdvantageExamples])
    list.sort((a,b)=>(b.best-b.played)-(a.best-a.played)||a.ply-b.ply).splice(5);
  return {sides,reviewedPlies:rows.length,totalPlies,completedGameResult:result??null,thresholds:{advantageExpectedScore:.75,relinquishedBelow:.60,relinquishedLossAtLeast:.15,gaveOpponentAdvantageBestAtLeast:.40,gaveOpponentAdvantagePlayedAtMost:.25},
    basis:'Only non-forced, exact comparable scored opportunities from the reviewed move roots. A Stockfish self-play expected-score advantage is not a guaranteed human win. Unavailable scores and forced moves are not imputed; counts describe decisions, not distinct games or causes.'};
}

// Keep the expanded evidence within the existing consumer MCP 96 KiB result
// envelope, reserving room for other review fields and visual offers. Heavy
// geometry is optional; concrete SAN/UCI lines and key target-capture events
// are preserved before adding detailed per-move explanations.
const EXPLANATION_BYTES=24*1024,CORE_TARGET=80*1024;
const bytes=x=>Buffer.byteLength(JSON.stringify(x));
function compactExplanation(e,minimal=false){
  const line=l=>l?{san:l.san,uci:l.uci,
    events:minimal?[]:[...l.events].sort((a,b)=>Number(!!b.shownTargetCapture)-Number(!!a.shownTargetCapture)).slice(0,2),
    ...(!minimal?{eventCount:l.eventCount,terminal:l.terminal,nominalChangeCp:l.nominalChangeCp,recaptureSequences:l.recaptureSequences.slice(0,1)}:{})}:null;
  return {source:e.source,achievedSearchDepth:e.achievedSearchDepth,played:line(e.played),alternative:line(e.alternative),
    ...(!minimal?{comparison:e.comparison}:{}),detailLevel:minimal?'line-prefix':'compact',
    basis:'Only the first played-line move was recorded; the remaining legal engine continuation is hypothetical. No forced gain or causal intent; geometry omitted to fit transport.'};
}
/** Mutate only optional explanation attachments in an already-built internal
 * result. Never truncate the private token, core metrics, move receipt, or
 * opening/clock coverage. The host can retrieve more detail by reviewed move
 * or analyzing the exact legal position if a transport limit was reached. */
export function fitReviewExplanationBudget(result){
  const moments=(result.criticalMoments??[]).filter(m=>m.explanationEvidence).map(m=>({row:m,full:m.explanationEvidence}));
  const moves=(result.moveEvidence??[]).filter(m=>m.explanationEvidence).map(m=>({row:m,full:m.explanationEvidence}));
  const list=[...moments,...moves];
  for(const {row} of list)delete row.explanationEvidence;
  let remaining=Math.max(0,Math.min(EXPLANATION_BYTES,CORE_TARGET-bytes(result)-768));
  const cost=e=>bytes(e)+26;
  function put(item,e){
    const current=item.row.explanationEvidence;
    const extra=cost(e)-(current?cost(current):0);
    if(extra>remaining)return false;
    item.row.explanationEvidence=e;remaining-=extra;return true;
  }
  // Preserve at least line prefixes of the ranked moments first; upgrade to
  // target-capture details, then complete geometry, within the actual budget.
  for(const item of moments)put(item,compactExplanation(item.full,true));
  for(const item of moments)if(item.row.explanationEvidence)put(item,compactExplanation(item.full));
  for(const item of moments)if(item.row.explanationEvidence)put(item,item.full);
  for(const item of moves)if(!put(item,item.full)&&!put(item,compactExplanation(item.full)))put(item,compactExplanation(item.full,true));
  const counts={full:0,compact:0,linePrefix:0,omitted:0};
  for(const {row} of list){
    const e=row.explanationEvidence;
    counts[!e?'omitted':e.detailLevel==='compact'?'compact':e.detailLevel==='line-prefix'?'linePrefix':'full']++;
  }
  if(counts.omitted){
    const retained=new Set(moments.filter(m=>m.row.explanationEvidence).map(m=>m.row.ply));
    for(const r of result.moveEvidence??[])if(r.explanationAt&&!retained.has(r.ply))delete r.explanationAt;
  }
  result.explanationCoverage={...counts,total:list.length,limited:counts.compact+counts.linePrefix+counts.omitted>0,
    ...(counts.compact+counts.linePrefix+counts.omitted?{note:'Explanation detail was bounded for transport; review the exact legal position for further analysis. Core move metrics and continuation are preserved.'}:{})};
  return result;
}
