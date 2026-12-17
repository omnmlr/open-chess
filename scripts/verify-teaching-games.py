"""Independent verification of generated historical teaching-game responses.

Run with Python and chess==1.11.2, feeding the JSON output described in
docs/teaching-games.md. This verifies the factual replay and exact
mate-in-two highlights, not historians' date attributions or chess pedagogy.
"""
import io
import json
import sys
import chess
import chess.pgn

def mate_in_one(board):
    result=[]
    for move in list(board.legal_moves):
        board.push(move)
        if board.is_checkmate():
            result.append(move.uci())
        board.pop()
    return sorted(result)

def mate_within_two(board):
    result=[]
    for move in list(board.legal_moves):
        board.push(move)
        win=board.is_checkmate()
        if not win and not board.is_game_over() and not board.can_claim_fifty_moves():
            replies=list(board.legal_moves)
            win=bool(replies)
            for reply in replies:
                board.push(reply)
                ok=bool(mate_in_one(board))
                board.pop()
                if not ok:
                    win=False
                    break
        board.pop()
        if win:
            result.append(move.uci())
    return sorted(result)

games=json.load(sys.stdin)
verified=plies=proofs=0
for row in games:
    parsed=chess.pgn.read_game(io.StringIO(row["pgn"]))
    assert parsed is not None and not parsed.errors
    assert parsed.headers["Result"]==row["game"]["result"]
    board=parsed.board()
    assert board.fen()==row["positions"][0]["fen"]
    actual=list(parsed.mainline_moves())
    assert len(actual)==row["game"]["plies"]==len(row["positions"])-1
    for move,record in zip(actual,row["positions"][1:]):
        assert move in board.legal_moves
        assert board.san(move)==record["san"] and move.uci()==record["uci"]
        board.push(move)
        assert board.fen()==record["fen"],record["ply"]
    assert board.is_checkmate()==(row["game"]["endReason"]=="checkmate")
    verified+=1;plies+=len(actual)
    for highlight in row["highlights"]:
        proof=highlight["evidence"]
        if proof["kind"]!="exhaustive-forced-mate":
            continue
        root=chess.Board(row["positions"][highlight["ply"]]["fen"])
        assert proof["withinMoves"]==2 and not mate_in_one(root)
        assert mate_within_two(root)==sorted(m["uci"] for m in proof["acceptedMoves"])
        proofs+=1
print(json.dumps({"engine":"python-chess "+chess.__version__,"games":verified,"plies":plies,"exactMateInTwoProofs":proofs}))
