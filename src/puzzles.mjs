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
  function winWithin(plies) {
    visit();
    if (plies === 0) return board.turn() !== solver && board.isCheckmate();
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
        if (withMove(move, () => winWithin(2 * limit - 2))) {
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
