/** Validate a host's manual/visual transcription. No image pixels are read here;
 * legal consistency is not proof that a transcription matches a screenshot. */
import {checkedBoard,pushUci} from './rules.mjs';
import {checkedPosition} from './engine.mjs';

const FILES='abcdefgh';
const FIELDS=new Set(['rows','orientation','turn','castling','enPassant','halfmove','fullmove','standalone','uncertainSquares','permitted']);
const invalid=message=>({kind:'screenshot-position',status:'invalid-position',summary:message});
const clarification=(questions,extra={})=>({kind:'screenshot-position',status:'needs-clarification',questions,...extra,summary:'Clarify the unresolved board details before analyzing this position.'});
function placement(rows){return rows.map(row=>row.replace(/\.+/g,run=>String(run.length))).join('/');}
function square(rows,name){return rows[8-Number(name[1])][FILES.indexOf(name[0])];}
function substitute(rows,name,piece){const rank=8-Number(name[1]),file=FILES.indexOf(name[0]);rows[rank]=rows[rank].slice(0,file)+piece+rows[rank].slice(file+1);}
function eligibleCastling(rows){
  return [['K','e1','K','h1','R'],['Q','e1','K','a1','R'],['k','e8','k','h8','r'],['q','e8','k','a8','r']]
    .filter(([,king,k,rook,r])=>square(rows,king)===k&&square(rows,rook)===r).map(([flag])=>flag);
}
function candidateEnPassant(rows,turn,castling,halfmove){
  if(halfmove!==undefined&&halfmove!==0)return [];
  const rank=turn==='w'?'5':'4',originRank=turn==='w'?'7':'2',targetRank=turn==='w'?'6':'3';
  const movedPawn=turn==='w'?'p':'P',previous=turn==='w'?'b':'w',candidates=[];
  for(const file of FILES){
    const advanced=file+rank,origin=file+originRank,target=file+targetRank;
    if(square(rows,advanced)!==movedPawn||square(rows,origin)!=='.'||square(rows,target)!=='.')continue;
    try{
      // Confirm the alleged previous double step is itself legal. The current
      // board must also expose a legal EP capture, not just a geometric one.
      const before=[...rows];substitute(before,advanced,'.');substitute(before,origin,movedPawn);
      const prior=checkedBoard(`${placement(before)} ${previous} ${castling} - 0 1`);
      pushUci(prior,origin+advanced);
      const current=checkedBoard(`${placement(rows)} ${turn} ${castling} ${target} 0 2`);
      if(current.moves({verbose:true}).some(move=>move.flags.includes('e')))candidates.push(target);
    }catch{/* This hypothetical prior double step/capture was not legal. */}
  }
  return candidates;
}

export function prepareScreenshotPosition(args){
  if(!args||Object.getPrototypeOf(args)!==Object.prototype||args.permitted!==true)
    return {kind:'screenshot-position',status:'not-permitted',summary:'Only completed games and permitted offline positions may be analyzed; no assistance in prohibited live play.'};
  if(Object.keys(args).some(k=>!FIELDS.has(k)))return invalid('Unsupported screenshot transcription field.');
  const {rows,orientation,turn,castling,enPassant,halfmove,fullmove,standalone,uncertainSquares}=args;
  if(!Array.isArray(rows)||rows.length!==8||rows.some(row=>typeof row!=='string'||!(/^[prnbqkPRNBQK.]{8}$/).test(row)))return invalid('Transcribe eight rows of exactly eight squares using piece letters (uppercase White, lowercase Black) and dots for empty squares.');
  if(orientation!==undefined&&!['white-bottom','black-bottom'].includes(orientation)||
     turn!==undefined&&!['white','black'].includes(turn)||
     castling!==undefined&&(typeof castling!=='string'||!(/^(?:-|K?Q?k?q?)$/).test(castling)||!castling)||
     enPassant!==undefined&&(typeof enPassant!=='string'||!(/^(?:-|[a-h][36])$/).test(enPassant))||
     halfmove!==undefined&&(!Number.isSafeInteger(halfmove)||halfmove<0||halfmove>999)||
     fullmove!==undefined&&(!Number.isSafeInteger(fullmove)||fullmove<1||fullmove>99999)||
     standalone!==undefined&&typeof standalone!=='boolean'||
     uncertainSquares!==undefined&&(!Array.isArray(uncertainSquares)||uncertainSquares.length>64||uncertainSquares.some(x=>typeof x!=='string'||!/^[a-h][1-8]$/.test(x))))return invalid('Invalid orientation, turn, castling, en passant or move-clock metadata.');
  const questions=[];
  if(orientation===undefined)questions.push({field:'orientation',question:'Which side is shown at the bottom?',options:['white-bottom','black-bottom']});
  if(turn===undefined)questions.push({field:'turn',question:'Whose turn is it?',options:['white','black']});
  if(Array.isArray(uncertainSquares)&&uncertainSquares.length)questions.push({field:'uncertainSquares',question:'Please clarify these visually uncertain board squares, or provide a clearer image/FEN: '+[...new Set(uncertainSquares)].sort().join(', ')+'.'});
  if(questions.length)return clarification(questions);
  const normalized=orientation==='white-bottom'?[...rows]:[...rows].reverse().map(row=>[...row].reverse().join(''));
  const pieces=normalized.join('');
  if((pieces.match(/K/g)??[]).length!==1||(pieces.match(/k/g)??[]).length!==1||/[pP]/.test(normalized[0]+normalized[7]))return invalid('The position needs exactly one king of each color and no pawns on the first or eighth rank.');
  const side=turn==='white'?'w':'b',layout=placement(normalized);
  try{checkedBoard(`${layout} ${side} - - 0 1`);}catch{return invalid('The transcribed position is not legal standard chess; check piece locations and side to move.');}
  const plausible=eligibleCastling(normalized);
  if(castling!==undefined&&castling!=='-'&&[...castling].some(flag=>!plausible.includes(flag)))return invalid('The stated castling rights require the corresponding king and rook on their original squares.');
  if(castling===undefined&&plausible.length)questions.push({field:'castling',question:'Which castling rights remain? A home-square king and rook do not establish that neither has moved.',possibleRights:plausible,none:'-'});
  const rights=castling??'-';
  const epCandidates=candidateEnPassant(normalized,side,rights,halfmove);
  if(enPassant===undefined&&epCandidates.length)questions.push({field:'enPassant',question:'Was the immediately preceding move the corresponding two-square pawn advance, making en passant available?',options:['-',...epCandidates]});
  if(standalone!==true)questions.push({field:'standalone',question:'Is this a standalone offline puzzle/position? If exact game history matters, provide the starting FEN and complete legal moves or completed PGN instead.',options:[true,false]});
  if(questions.length)return clarification(questions,{possibleCastling:plausible,possibleEnPassant:epCandidates});
  const ep=enPassant??'-';
  // A supplied EP target may be FEN-valid although no capture is legal;
  // verify the stated historical double step as well as its local geometry.
  if(ep!=='-'){
    const targetRank=side==='w'?'6':'3';
    if(ep[1]!==targetRank||halfmove!==undefined&&halfmove!==0)return invalid('En passant contradicts the side to move or halfmove clock.');
    const file=ep[0],advanced=file+(side==='w'?'5':'4'),origin=file+(side==='w'?'7':'2'),pawn=side==='w'?'p':'P';
    if(square(normalized,advanced)!==pawn||square(normalized,origin)!=='.'||square(normalized,ep)!=='.')return invalid('The stated en passant target requires a just-completed unobstructed two-square pawn move.');
    try{const before=[...normalized];substitute(before,advanced,'.');substitute(before,origin,pawn);pushUci(checkedBoard(`${placement(before)} ${side==='w'?'b':'w'} ${rights} - 0 1`),origin+advanced);}
    catch{return invalid('The stated en passant double step is not legal.');}
  }
  const rawFen=`${layout} ${side} ${rights} ${ep} ${halfmove??0} ${fullmove??1}`;
  let fen;
  try{fen=checkedPosition(rawFen).board.fen();}catch{return invalid('The transcribed position and supplied metadata are not valid standard chess.');}
  const assumptions=['Standalone position only: prior repetitions are not known; conclusions are conditional on the supplied position, not historical game rights.'];
  if(halfmove===undefined)assumptions.push('Halfmove clock unknown; assumed zero for standalone analysis.');
  if(fullmove===undefined)assumptions.push('Fullmove number unknown; assumed one.');
  if(castling===undefined)assumptions.push('No castling rights possible with the transcribed king/rook squares.');
  if(enPassant===undefined)assumptions.push('No currently legal en passant capture possible from the transcribed position and known clock.');
  if(fen!==rawFen)assumptions.push('Canonical FEN omits an en passant target without a legal capture.');
  return {kind:'screenshot-position',status:'validated-position',fen,assumptions,orientation,turn,transcription:'Host-supplied rows checked for legal consistency; image itself was not read or verified.',summary:'Position validated for conditional standalone analysis. Use this exact FEN for OpenChess engine tools; do not claim image OCR or a known move history.'};
}
