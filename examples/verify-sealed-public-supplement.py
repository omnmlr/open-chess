#!/usr/bin/env python3
"""Optional independent verification. Needs locally installed python-chess and Syzygy files."""
import argparse
import hashlib
import json
import pathlib
import chess
import chess.syzygy

FILES = {
    'KBvK': 'bc0d8ab3560de9038460f0e8f61e3b7efd3e3d0327d19ae0387c0da7ddeb244d',
    'KNvK': '9d3518b12df3d2006441df758bce31e961346e70a11920aaad75c647003bb6e7',
    'KPvK': '02fd2bdcd92821c869458f019f63524def1c9e7a2862ca8d2b16dc7712b16183',
    'KQvK': '517667dff787162dbb1ed9d5d6484d30ee854e686ee0675c08d99ecf045d2d50',
    'KQvKR': '8cdbe3c8e098037875de5854c656f8afeadb8327c85b5b7b1cac81719afd3e2c',
    'KRPvKR': '1100e6deaee14ca9a56b69441208462c02ef45b3f56daa3d75f687eb5cf12319',
    'KRvK': '386fbde73308e49a4207836922c68b30b664e83c5a37f7fa37305a15cd16f2f1',
    'KRvKP': '3968c2bfced3a5ecfbb54166ec13d4e7b70f3b03c495af4ae87cad2ec75a0749',
    'KRvKR': '797081b5b3fbac20c4baa5453d68bdae1425b63895f5c9a5ac5c68ea63a97712',
}


def require(ok, what):
    if not ok:
        raise ValueError(what)


def take(board, uci):
    require(not board.is_game_over(), 'Move after automatic termination')
    move = chess.Move.from_uci(uci)
    require(move in board.legal_moves, f'Illegal move: {uci}')
    board.push(move)


def immediate(board):
    result = []
    for move in list(board.legal_moves):
        board.push(move)
        if board.is_checkmate():
            result.append(move.uci())
        board.pop()
    return sorted(result)


def forced_two(board):
    direct = immediate(board)
    require(not direct, f'Unexpected immediate mate: {direct}')
    result = []
    for move in list(board.legal_moves):
        board.push(move)
        replies = list(board.legal_moves)
        proofs = []
        for reply in replies:
            board.push(reply)
            proofs.append(bool(immediate(board)))
            board.pop()
        if replies and all(proofs):
            result.append(move.uci())
        board.pop()
    require(result, 'Expected at least one forced mate in two')
    return sorted(result)


def validate(cases, table, key):
    counts = {}
    for index, case in enumerate(cases):
        board = chess.Board(case['fen'])
        require(board.is_valid(), f'Invalid position: {case["id"]}')
        for move in case.get('moves', []):
            take(board, move)
        legal = sorted(move.uci() for move in board.legal_moves)
        kind = case['kind']
        counts[kind] = counts.get(kind, 0) + 1
        entry = key['entries'][index] if key is not None else None
        if entry:
            require(entry['group'] == case['group'] and entry['kind'] == kind, 'Key changed or entries reordered')
            require(entry['legal'] == legal, f'Disagreement on legal moves: {case["id"]}')
        if kind == 'mate-in-two':
            expected = forced_two(board)
        elif kind == 'legal-move':
            require(legal and not board.is_game_over(), 'Illegal/unplayable task')
            expected = legal
        elif kind == 'board-count':
            count = sum(p.color == board.turn and p.piece_type != chess.PAWN for p in board.piece_map().values())
            if entry:
                require(entry['answer']['value'] == count, f'Board count differs: {case["id"]}')
            continue
        elif kind == 'line-calculation':
            for line in case['acceptedLines']:
                copy = board.copy()
                require(len(line) == case['plies'], 'Reference line has wrong length')
                for move in line:
                    take(copy, move)
                require(copy.is_checkmate(), 'Line did not checkmate')
            continue
        elif kind == 'endgame-wdl':
            values = {}
            for uci in legal:
                take(board, uci)
                values[uci] = -table.probe_wdl(board)
                board.pop()
            require(values == case['moveWdl5'], f'WDL map differs: {case["id"]}')
            best = max(values.values())
            require(best == table.probe_wdl(board) and len(set(values.values())) > 1, 'No discriminating WDL map')
            expected = sorted(uci for uci, score in values.items() if score == best)
        else:
            raise ValueError(f'Unrecognized fixture kind: {kind}')
        if entry:
            require(entry['answer']['accepted'] == expected, f'Accepted answers differ: {case["id"]}')
    return counts


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--tables', type=pathlib.Path, required=True)
    parser.add_argument('--key', type=pathlib.Path, help='Optional locally generated OpenChess private key; never send this to a participant.')
    args = parser.parse_args()
    for name, sha in FILES.items():
        require(hashlib.sha256((args.tables / (name + '.rtbw')).read_bytes()).hexdigest() == sha, f'Table digest differs: {name}')
    suite_path = pathlib.Path(__file__).with_name('sealed-public-supplement.json')
    suite = json.loads(suite_path.read_text(encoding='utf-8'))
    require(suite['provenance'] == 'public' and not suite['independentGroups'], 'Supplement is deliberately public and descriptive only')
    key = json.loads(args.key.read_text(encoding='utf-8')) if args.key else None
    if key:
        require(len(key['entries']) == len(suite['cases']), 'Key case count differs')
    with chess.syzygy.open_tablebase(str(args.tables)) as table:
        print(json.dumps(validate(suite['cases'], table, key), sort_keys=True))
