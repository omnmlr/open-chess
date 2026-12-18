"""Optional independent verifier for the pinned learning mate sample.

Run with Python and chess==1.11.2 (development verifier, not a runtime dependency).
This verifies the displayed position's bounded mate, not source-game history,
player puzzle ratings, dataset representativeness or learning efficacy.
"""
import json
from pathlib import Path
import sys

import chess

def winning_moves(board, depth):
    winners = []
    for move in list(board.legal_moves):
        board.push(move)
        win = board.is_checkmate()
        if not win and depth == 2 and not board.is_game_over() and not board.can_claim_fifty_moves():
            replies = list(board.legal_moves)
            win = bool(replies)
            for reply in replies:
                board.push(reply)
                mate = False
                for last in list(board.legal_moves):
                    board.push(last)
                    mate = board.is_checkmate()
                    board.pop()
                    if mate:
                        break
                board.pop()
                if not mate:
                    win = False
                    break
        board.pop()
        if win:
            winners.append(move.uci())
    return sorted(winners)

path = Path(sys.argv[1]) if len(sys.argv)>1 else Path(__file__).resolve().parent.parent/"data/learning/lichess-mates-v1.json"
data = json.loads(path.read_text())
rows = data["rows"]
assert len(rows) == 24
assert len({r["puzzleId"] for r in rows}) == len(rows)
assert len({r["sourceGameId"] for r in rows}) == len(rows)
assert len({r["displayFen"].split(" ",4)[0]+" "+r["displayFen"].split(" ",4)[1] for r in rows}) == len(rows)
n_verified = 0
max_answers = 0
for item in rows:
    board = chess.Board(item["initialFen"])
    assert board.is_valid(), item["puzzleId"]
    for i, uci in enumerate(item["sourceMoves"]):
        move = chess.Move.from_uci(uci)
        assert move in board.legal_moves, item["puzzleId"]
        board.push(move)
        if i == 0:
            assert board.fen() == item["displayFen"], item["puzzleId"]
            assert board.is_valid()
            solutions = winning_moves(board, item["depth"])
            assert solutions == item["solutions"], (item["puzzleId"],solutions,item["solutions"])
            assert item["sourceMoves"][1] in solutions
            if item["depth"] == 2:
                assert not winning_moves(board,1), item["puzzleId"]
            max_answers=max(max_answers,len(solutions))
    assert board.is_checkmate(), item["puzzleId"]
    n_verified += 1
print(json.dumps({"verified":n_verified,"engine":"python-chess "+chess.__version__,"maximumAcceptedMoves":max_answers,
                  "status":"same complete bounded root solution sets; all source lines legal with terminal mate"}))
