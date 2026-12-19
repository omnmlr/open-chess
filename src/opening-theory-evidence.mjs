import { DEFAULT_POSITION } from 'chess.js';
import { lookupOpening } from './openings.mjs';
import { checkedBoard, createReplay, repetitionKey } from './rules.mjs';

export const OPENING_EVIDENCE_MAX_ROOT_PLY=24;
const UCI=/^[a-h][1-8][a-h][1-8][qrbn]?$/;
const methods='Exact board placement, side to move, castling and legal en passant at the end of a verified standard-start move history. Catalog positions can be reached by transposition.';
const limits='A named-opening catalog entry is not a Chess.com Book label, objective move grading, historical opening knowledge, popularity, or scoring exemption. A missing entry does not imply novelty or a mistake.';
const evidence=(status,fields={})=>({kind:'opening-catalog-evidence',status,method:methods,limitations:limits,...fields});

export function annotateOpeningCatalog({startFen=DEFAULT_POSITION,moves,rootFen,candidate,permitted}={}){
  if(permitted!==true)return evidence('not-permitted');
  if(startFen!==DEFAULT_POSITION)return evidence('outside-standard-start');
  if(!Array.isArray(moves))return evidence('history-required');
  if(moves.length>OPENING_EVIDENCE_MAX_ROOT_PLY)return evidence('outside-early-horizon',{maxRootPly:OPENING_EVIDENCE_MAX_ROOT_PLY});
  if(!moves.every(m=>typeof m==='string'&&UCI.test(m))||candidate!==undefined&&(typeof candidate!=='string'||!UCI.test(candidate)))
    return evidence('invalid-move-encoding');
  const replay=createReplay(DEFAULT_POSITION);
  try{for(const m of moves)replay.play(m);}catch{return evidence('invalid-history');}
  const fen=replay.board.fen();
  if(rootFen!==undefined){
    try{if(checkedBoard(rootFen).fen()!==fen)return evidence('history-root-mismatch');}
    catch{return evidence('invalid-root');}
  }
  const root={ply:moves.length,fen,epd:repetitionKey(replay.board)};
  const terminal=replay.terminal();
  const legalMoveCount=terminal?0:replay.board.moves().length;
  const facts={legalMoveCount,onlyLegalMove:legalMoveCount===1,terminal};
  if(terminal)return evidence('terminal-root',{root,facts});
  let played=null,after=null;
  if(candidate!==undefined){
    const child=replay.fork();
    try{played=child.play(candidate);after=child.terminal();}
    catch{return evidence('illegal-candidate',{root,facts});}
  }
  const catalog=lookupOpening({moves,limit:50});
  const named=rootName(catalog.named,moves);
  const indexed=catalog.continuations.length>0||!!named;
  const entry=played?catalog.continuations.find(x=>x.uci===candidate):null;
  const candidateStatus=!played?'not-requested':entry?'catalog-continuation':
    !indexed?'unknown-root':catalog.omittedContinuations?'unknown-truncated':'not-listed-at-root';
  return evidence(indexed?'recognized-position':'not-found-in-catalog',{root,facts,source:catalog.source,
    recognition:{named,displayedContinuationCount:catalog.continuations.length,omittedContinuationCount:catalog.omittedContinuations},
    continuation:played?{status:candidateStatus,uci:candidate,san:played.san,terminalAfter:after,
      ...(entry?{catalogLineCount:entry.namedLineCount,nextNames:entry.nextNames}:{})}:{status:candidateStatus},
  });
}
function rootName(named,moves){
  if(!named)return null;
  const defs=[named.primary,...named.aliases];
  const exact=defs.find(d=>d.moves.length===moves.length&&d.moves.every((m,i)=>m===moves[i]));
  const d=exact??named.primary;
  return {name:d.name,eco:d.eco,route:exact?'named-catalog-move-order':'same-position-different-move-order'};
}
