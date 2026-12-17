import { Chess } from 'chess.js';
import { createReplay, automaticTermination, pushUci, toUci } from './rules.mjs';

const FILES='abcdefgh';
const KINDS=['p','n','b','r','q','k'];
const SIDES=['w','b'];
const MAX_PREFIX=512, MAX_PV=24, MAX_VARIATIONS=8;
const other=side=>side==='w'?'b':'w';
const sideName=side=>side==='w'?'white':'black';
const xy=s=>[FILES.indexOf(s[0]), Number(s[1])-1];
const square=(x,y)=>x>=0&&x<8&&y>=0&&y<8?FILES[x]+(y+1):null;
const dark=(x,y)=>(x+y)%2===0;
const indices=Array.from({length:8},(_,i)=>i);
const key=board=>board.fen().split(' ').slice(0,4).join(' ');

function advance(state,uci){
  const b=state.board;
  if(automaticTermination(b,state.occurrences.get(key(b))??0))throw new Error('The line continues after automatic game termination.');
  const m=pushUci(b,uci);
  const id=key(b);
  state.occurrences.set(id,(state.occurrences.get(id)??0)+1);
  return m;
}

function rooted(fen,moves){
  if(!Array.isArray(moves)||moves.length>MAX_PREFIX)throw new TypeError('Supply up to 512 legal prefix moves.');
  const replay=createReplay(fen);
  for(const move of moves)replay.play(move);
  return {board:replay.board,occurrences:replay.repetitions};
}

function absolutePins(king, side, cells){
  if(!king)return [];
  const [gx,gy]=xy(king);
  const rays=[[1,0],[-1,0],[0,1],[0,-1],[1,1],[-1,-1],[-1,1],[1,-1]];
  const pins=[];
  for(const [dx,dy] of rays){
    let candidate=null;
    for(let d=1;d<8;d++){
      const s=square(gx+d*dx,gy+d*dy);
      if(!s)break;
      const p=cells.get(s);
      if(!p)continue;
      if(!candidate){
        if(p.color!==side)break;
        candidate=p;
      }else{
        const sliders=dx&&dy?['b','q']:['r','q'];
        if(p.color!==side&&sliders.includes(p.type))pins.push({
          king, piece:candidate.type, pinned:candidate.square, pinner:p.square, slider:p.type,
        });
        break;
      }
    }
  }
  return pins.sort((a,b)=>a.pinned.localeCompare(b.pinned));
}

function snapshot(board){
  const cells=new Map(board.board().flat().filter(Boolean).map(p=>[p.square,p]));
  const bySide=Object.fromEntries(SIDES.map(side=>[side, [...cells.values()].filter(p=>p.color===side)]));
  const pawns=Object.fromEntries(SIDES.map(side=>[side,bySide[side].filter(p=>p.type==='p')]));
  const fileCounts=Object.fromEntries(SIDES.map(side=>[
    side,indices.map(f=>pawns[side].filter(p=>xy(p.square)[0]===f).length),
  ]));
  const files=Object.fromEntries(indices.map(f=>[FILES[f],{
    whitePawns:fileCounts.w[f],blackPawns:fileCounts.b[f],
    status:!fileCounts.w[f]&&!fileCounts.b[f]?'open':!fileCounts.w[f]?'semi-open-white':!fileCounts.b[f]?'semi-open-black':'pawn-occupied',
  }]));
  const details=Object.fromEntries(SIDES.map(side=>{
    const kinds=Object.fromEntries(KINDS.map(k=>[k,bySide[side].filter(p=>p.type===k).map(p=>p.square).sort()]));
    const counts=Object.fromEntries(KINDS.map(k=>[k,kinds[k].length]));
    const king=kinds.k[0];
    const forward=side==='w'?1:-1;
    const descriptions=pawns[side].map(p=>{
      const [x,y]=xy(p.square);
      const adjacentOwn=(fileCounts[side][x-1]??0)+(fileCounts[side][x+1]??0);
      const passed=!pawns[other(side)].some(enemy=>{
        const [ex,ey]=xy(enemy.square);
        return Math.abs(x-ex)<=1&&(ey-y)*forward>0;
      });
      const support=[-1,1].map(d=>square(x+d,y-forward)).filter(s=>s&&cells.get(s)?.type==='p'&&cells.get(s).color===side);
      return {square:p.square,isolated:adjacentOwn===0,doubled:fileCounts[side][x]>1,passed,pawnSupport:support};
    }).sort((a,b)=>a.square.localeCompare(b.square));
    const bishops=kinds.b.map(s=>dark(...xy(s))?'dark':'light');
    const [kx,ky]=xy(king);
    const kingFront=[-1,0,1].map(d=>square(kx+d,ky+forward)).filter(Boolean);
    return [sideName(side),{
      material:counts,pieces:kinds,oppositeColorBishopPair:bishops.includes('dark')&&bishops.includes('light'),
      pawns:descriptions,kingFront:kingFront.map(s=>({square:s,friendlyPawn:cells.get(s)?.type==='p'&&cells.get(s).color===side})),
      absolutePinGeometry:absolutePins(king,side,cells),
    }];
  }));
  return {details,files};
}
function describe(board,occurrences){
  const {details,files}=snapshot(board);
  const turn=sideName(board.turn());
  const terminal=automaticTermination(board,occurrences.get(key(board))??0);
  const legal=terminal?[]:board.moves({verbose:true});
  const byOrigin={};
  for(const m of legal)byOrigin[m.from]=(byOrigin[m.from]??0)+1;
  return {
    fen:board.fen(), turn, terminal, check:board.isCheck(), checkmate:board.isCheckmate(), stalemate:board.isStalemate(),
    files, sides:details,
    nominalMaterialDifference:Object.fromEntries(KINDS.map(k=>[k,details.white.material[k]-details.black.material[k]])),
    legalMobility:{side:turn,moves:legal.length,byOrigin,uci:legal.map(toUci).sort()},
  };
}

/** A standard-position report: legal mobility is only defined for the actual side to move. */
export function describePosition({fen,moves=[]}={}){
  const state=rooted(fen,moves);return describe(state.board,state.occurrences);
}

function sideChanges(a,b){
  const prior=new Map(a.pawns.map(p=>[p.square,p]));
  const current=new Map(b.pawns.map(p=>[p.square,p]));
  const pawnChanges={};
  for(const feature of ['passed','isolated','doubled']){
    pawnChanges[feature]={
      newSquares:b.pawns.filter(p=>p[feature]&&!prior.get(p.square)?.[feature]).map(p=>p.square),
      noLongerAt:a.pawns.filter(p=>p[feature]&&!current.get(p.square)?.[feature]).map(p=>p.square),
    };
  }
  const material=Object.fromEntries(KINDS.map(k=>[k,b.material[k]-a.material[k]]).filter(([,v])=>v!==0));
  return {material,pawnFeatureSquares:pawnChanges,bishopPairChanged:a.oppositeColorBishopPair!==b.oppositeColorBishopPair};
}

/**
 * Compare caller-supplied legal lines at one root. No recommendation, search,
 * engine score or strategic assessment is implied. Each candidate starts with
 * the same canonical root/prefix. Variations of different lengths end at
 * different turns and cannot support a like-for-like mobility comparison.
 */
export function traceVariations({fen,moves=[],variations}={}){
  if(!Array.isArray(variations)||variations.length<1||variations.length>MAX_VARIATIONS)throw new TypeError('Supply 1 to 8 legal variations.');
  const base=rooted(fen,moves);
  const root=describe(base.board,base.occurrences);
  const selected=new Set();
  const trajectories=variations.map(v=>{
    if(!v||typeof v.id!=='string'||!v.id.trim()||v.id.length>80||selected.has(v.id)||
       !Array.isArray(v.uci)||v.uci.length<1||v.uci.length>MAX_PV)throw new TypeError('Give each variation a unique ID and 1 to 24 UCI moves.');
    selected.add(v.id);
    // Reuse the validated root and exact repetition ledger without
    // replaying a potentially 512-ply prefix for each candidate.
    const state={board:new Chess(root.fen),occurrences:new Map(base.occurrences)};
    const plies=v.uci.map((candidate,i)=>{
      let move;
      try{move=advance(state,candidate);}
      catch(error){throw new Error('Invalid variation '+v.id+' at ply '+(i+1)+': '+error.message,{cause:error});}
      return {
        ply:i+1,side:sideName(move.color),uci:toUci(move),san:move.san,before:move.before,after:move.after,
        piece:move.piece,captured:move.captured??null,promotion:move.promotion??null,
        enPassant:move.isEnPassant(),
      };
    });
    const end=describe(state.board,state.occurrences);
    return {
      id:v.id,plies,end,
      changes:{
        rootSide:root.turn, opponent:sideName(other(base.board.turn())),
        sides:Object.fromEntries(['white','black'].map(side=>[side,sideChanges(root.sides[side],end.sides[side])])),
        files:Object.keys(root.files).filter(f=>root.files[f].status!==end.files[f].status)
          .map(file=>({file,from:root.files[file].status,to:end.files[file].status})),
      },
    };
  });
  return {root,variations:trajectories};
}
