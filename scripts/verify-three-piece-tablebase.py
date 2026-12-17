#!/usr/bin/env python3
"""Independent random-orientation check data from Syzygy reader.

Usage: python scripts/verify-three-piece-tablebase.py TABLE_DIR > checks.json
Run the Node verifier against checks.json; no Python runtime dependency.
"""
import hashlib
import json
import pathlib
import random
import sys
import chess
import chess.syzygy

SEED=20261217
SAMPLE_PER_MATERIAL=200
ROOT=pathlib.Path(__file__).resolve().parent.parent
manifest=json.loads((ROOT/'data/endgames/manifest.json').read_text())
rootdir=pathlib.Path(sys.argv[1])
assert chess.__version__==manifest['builderChessVersion']
for src in manifest['sources']:
    data=(rootdir/src['name']).read_bytes()
    assert hashlib.sha256(data).hexdigest()==src['sha256']
    assert data[-16:].hex()==src['upstreamEmbeddedChecksum']
rng=random.Random(SEED)
checks=[]
with chess.syzygy.open_tablebase(rootdir, max_fds=10) as tb:
    for piece in [chess.PAWN,chess.ROOK,chess.QUEEN]:
        for i in range(SAMPLE_PER_MATERIAL):
            while True:
                own,other,extra=rng.sample(range(64),3)
                color=rng.choice([chess.WHITE,chess.BLACK])
                b=chess.Board(None)
                b.set_piece_at(own,chess.Piece(chess.KING,color))
                b.set_piece_at(other,chess.Piece(chess.KING,not color))
                b.set_piece_at(extra,chess.Piece(piece,color))
                b.turn=rng.choice([chess.WHITE,chess.BLACK])
                b.halfmove_clock=0
                b.fullmove_number=1
                if b.is_valid() and not b.is_game_over():
                    break
            expected={'fen':b.fen(), 'material':chess.piece_symbol(piece), 'strongColor':'white' if color else 'black',
                      'wdl':tb.probe_wdl(b),'dtz':tb.probe_dtz(b),'moves':{}}
            for move in list(b.legal_moves):
                b.push(move)
                expected['moves'][move.uci()]={'wdl':tb.probe_wdl(b),'dtz':tb.probe_dtz(b)}
                b.pop()
            checks.append(expected)
print(json.dumps({'seed':SEED,'samplePerMaterial':SAMPLE_PER_MATERIAL,'sourceManifestSha256':hashlib.sha256((ROOT/'data/endgames/manifest.json').read_bytes()).hexdigest(),
                  'sourcePayloadSha256':manifest['payloadSha256'],'checks':checks},separators=(',',':')))
