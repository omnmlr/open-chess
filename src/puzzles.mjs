import { boundedInteger, checkedPosition, pushUci, toUci } from './engine.mjs';

const exhausted = Symbol('exhausted');

export function exactMate({ fen, maxMoves = 2, budget = 50_000 } = {}) {
  boundedInteger(maxMoves, 'maxMoves', 1, 2);
  boundedInteger(budget, 'budget', 1, 100_000);
  const { board } = checkedPosition(fen);
  const solver = board.turn();
  let visited = 0;
  const halfmoves = () => Number(board.fen().split(' ')[4]);
  function visit() {
    if (visited === budget) throw exhausted;
    ++visited;
  }
  function withMove(move, fn) {
    pushUci(board, toUci(move));
    try { return fn(); }
    finally { board.undo(); }
  }
  // A verbose legal Move returned by chess.js already has its exact SAN
  // checkmate suffix calculated from the position *after* that move. At a
  // terminal mating leaf, re-applying it, generating all replies again, and
  // undoing it would repeat the same rule proof. Count the same logical
  // visited node (including exhausted-budget behavior) without doing that
  // duplicate work. Nonterminal branches, draw rules and all defender
  // replies still traverse the actual board.
  function mateLeaf(san) {
    visit();
    return san.endsWith('#');
  }
  function winWithin(plies) {
    visit();
    if (plies === 0) return board.turn() !== solver && board.isCheckmate();
    // The final solver's turn needs only SAN, not full Move objects with
    // repeated FEN construction and move enumeration. Both public forms
    // come from the same legal move generator, in the same order.
    if (plies===1&&board.turn()===solver) {
      if(board.isInsufficientMaterial()||halfmoves()>=150)return false;
      return board.moves().some(mateLeaf);
    }
    const legal = board.moves({ verbose: true });
    if (!legal.length) return board.turn() !== solver && board.isCheck();
    if (board.isInsufficientMaterial()) return false;
    const half = halfmoves();
    if (half >= 150) return false;
    if (board.turn() === solver) return legal.some(move => withMove(move, () => winWithin(plies - 1)));
    // The defender can claim a draw now, or announce a legal move that would reach fifty.
    if (half >= 100 || (half === 99 && legal.some(move => move.piece !== 'p' && !move.captured))) return false;
    return legal.every(move => withMove(move, () => winWithin(plies - 1)));
  }

  const inputFen = board.fen();
  const common = { fen: inputFen, maxMoves, solver: solver === 'w' ? 'white' : 'black' };
  try {
    visit();
    if (halfmoves() >= 150 || board.isInsufficientMaterial()) {
      return { ...common, status: 'no-mate-within-limit', visited, solutions: [] };
    }
    const legal = board.moves({ verbose: true });
    const solutions = [];
    for (const move of legal) {
      for (let limit = 1; limit <= maxMoves; ++limit) {
        if (limit===1?mateLeaf(move.san):withMove(move, () => winWithin(2 * limit - 2))) {
          solutions.push({ uci: toUci(move), san: move.san, mateIn: limit });
          break;
        }
      }
    }
    return {
      ...common, status: solutions.length ? 'proven' : 'no-mate-within-limit', visited,
      solutions: solutions.sort((a, b) => a.mateIn - b.mateIn || a.uci.localeCompare(b.uci, 'en')),
    };
  } catch (error) {
    if (error !== exhausted) throw error;
    return { ...common, status: 'budget-exhausted', visited, solutions: [] };
  }
}
