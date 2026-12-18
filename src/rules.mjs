import {Chess} from 'chess.js';
const other=color=>color==='w'?'b':'w';
export function checkedBoard(fen) {
  if (typeof fen !== 'string' || fen.length > 160 || !/^\S+(?: \S+){3} (?:0|[1-9]\d{0,2}) [1-9]\d{0,4}$/.test(fen)) {
    throw new TypeError('Use a standard-chess FEN with six fields.')
  }
  let board
  try { board = new Chess(fen) } catch {
    throw new TypeError('The starting FEN is not a valid standard-chess position.')
  }
  const pieces = board.board().flat().filter(Boolean)
  const previous = other(board.turn())
  if (board.isAttacked(pieces.find((p) => p.type === 'k' && p.color === previous)?.square, board.turn())) {
    throw new TypeError('The side not to move cannot be in check.')
  }
  for (const color of ['w', 'b']) {
    const army = pieces.filter((p) => p.color === color)
    if (army.length > 16 || army.filter((p) => p.type === 'p').length > 8) {
      throw new TypeError('A color has too many pieces or pawns.')
    }
    // Promotions consume distinct original pawns. More extra pieces than
    // missing pawns is impossible, regardless of unknown game history.
    const promotedMinimum=[['q',1],['r',2],['b',2],['n',2]].reduce((n,[type,initial])=>n+Math.max(0,army.filter(p=>p.type===type).length-initial),0);
    if(promotedMinimum>8-army.filter(p=>p.type==='p').length)throw new TypeError('The piece counts require more promotions than the missing pawns allow.')
  }
  const [, , castling, enPassant, halfmove] = fen.split(' ')
  for (const [flag, color, king, rook] of [['K', 'w', 'e1', 'h1'], ['Q', 'w', 'e1', 'a1'], ['k', 'b', 'e8', 'h8'], ['q', 'b', 'e8', 'a8']]) {
    if (castling.includes(flag) && (board.get(king)?.color !== color || board.get(king)?.type !== 'k' || board.get(rook)?.color !== color || board.get(rook)?.type !== 'r')) {
      throw new TypeError('Castling rights require the corresponding king and rook.')
    }
  }
  if (enPassant !== '-') {
    const file = enPassant[0]
    const whiteToMove = board.turn() === 'w'
    const advanced = board.get(file + (whiteToMove ? '5' : '4'))
    const origin = file + (whiteToMove ? '7' : '2')
    if (board.get(enPassant) || board.get(origin) || advanced?.color !== previous || advanced?.type !== 'p' || halfmove !== '0') {
      throw new TypeError('En passant requires an unobstructed just-completed pawn advance.')
    }
  }
  return board
}

export const toUci=move=>move.from+move.to+(move.promotion??'');
export function pushUci(board,move){
  if(typeof move!=='string'||!(/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(move)))throw new TypeError('Expected a coordinate UCI move');
  const played=board.move({from:move.slice(0,2),to:move.slice(2,4),promotion:move[4]});
  if(toUci(played)!==move){board.undo();throw new TypeError('UCI promotion suffix does not match the legal move');}
  return played;
}

/** Four FEN fields identify positions for repetition, with legal en passant only. */
export const repetitionKey = board => board.fen().split(' ').slice(0,4).join(' ');

/** FIDE automatic endings only; threefold and fifty moves remain claimable. */
export function automaticTermination(board, occurrences=1) {
  if (board.isCheckmate()) return 'checkmate';
  if (board.isStalemate()) return 'stalemate';
  if (board.isInsufficientMaterial()) return 'insufficient-material';
  if (Number(board.fen().split(' ')[4]) >= 150) return 'seventy-five-moves';
  if (occurrences >= 5) return 'fivefold-repetition';
  return null;
}

export function createReplay(fen) {
  const board=checkedBoard(fen);
  return replayFromBoard(board,new Map([[repetitionKey(board),1]]));
}

// Only an internally validated replay can fork its current board. This is not
// a FEN-only history substitute: copy the complete occurrence ledger, keep
// castling/en-passant and both clocks, and give each branch an independent
// board. No original undo stack is needed for forward legality or termination;
// callers use the fork for speculative *new* moves, never historic undo.
function replayFromBoard(board,repetitions) {
  const terminal=()=>automaticTermination(board,repetitions.get(repetitionKey(board))??0);
  function play(move) {
    const ended=terminal();
    if(ended) throw new TypeError('Move after automatic termination: '+ended);
    const result=pushUci(board,move);
    const key=repetitionKey(board);
    repetitions.set(key,1+(repetitions.get(key)??0));
    return result;
  }
  const fork=()=>replayFromBoard(new Chess(board.fen()),new Map(repetitions));
  return {board,play,terminal,repetitions,fork};
}
