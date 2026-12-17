#!/usr/bin/env python3
"""Generate an immutable, compact runtime lookup from verified Syzygy sources.

Offline build only. Requires Python chess==1.11.2 and downloaded fixed table
files; no Python/network dependency is needed by the OpenChess runtime.
Usage: python scripts/build-three-piece-tablebase.py TABLE_DIR NEW_OUTPUT_DIR
"""
import base64
import gzip
import hashlib
import json
import pathlib
import sys
from collections import Counter
import chess
import chess.syzygy

STATE_COUNT = 64 ** 3 * 2
MATERIAL = [('p', chess.PAWN), ('r', chess.ROOK), ('q', chess.QUEEN)]
SOURCE_BASE = 'https://tablebase.lichess.ovh/tables/standard/'
CHECKSUM_URL = 'https://github.com/syzygy1/tb/tree/master/checksums'
# SHA-256 of bytes obtained from the Lichess mirror, plus the published
# generator's embedded checksum from wdl345.txt/dtz345.txt. The embedded
# comparison is to the upstream record, not a recalculation of its algorithm.
SOURCES = {
 'KBvK.rtbw': ('bc0d8ab3560de9038460f0e8f61e3b7efd3e3d0327d19ae0387c0da7ddeb244d','4b37ef623e69eadb6756777c16034e6f'),
 'KNvK.rtbw': ('9d3518b12df3d2006441df758bce31e961346e70a11920aaad75c647003bb6e7','b9eccbff19c677158e928b1b641248b7'),
 'KPvK.rtbw': ('02fd2bdcd92821c869458f019f63524def1c9e7a2862ca8d2b16dc7712b16183','7e72bcffff0fc0fa6928728e92d3f652'),
 'KQvK.rtbw': ('517667dff787162dbb1ed9d5d6484d30ee854e686ee0675c08d99ecf045d2d50','af0d561da4523cb21a8cf05e9bc5cc6e'),
 'KRvK.rtbw': ('386fbde73308e49a4207836922c68b30b664e83c5a37f7fa37305a15cd16f2f1','81da63fe25b9ed66f459001558f83ca5'),
 'KBvK.rtbz': ('6246c8a5c643eec9d4758d55ed843e31cc28a9b82a6f630c1c950d8b7755975b','338f272b119c02ca67b03a450c375b2e'),
 'KNvK.rtbz': ('0e49a0f2810a131c32fc14872e83044aa9810ce2c86df071851512077291fc25','796ab960a6140d5b030f785e91086175'),
 'KPvK.rtbz': ('ad01af2076183c90ccee662ca6c5d74da3222ff1fee47c01b5d4e56ed01938de','f72a3a4f9b1b4afb6e8335bed985b891'),
 'KQvK.rtbz': ('71ea9444fa5bd42897d781a0c356975ea6f23e0f65a4254e470897031c161c8c','c51fa4b08478f04272ec668ce70d6ca7'),
 'KRvK.rtbz': ('cab59f42e75c2a25da3939231850a79fa838593fff5c28d7772da92062ed965a','1df564d7e7056f15d9a1d776e8fe5884'),
}


def transforms(square):
    x, y = square % 8, square // 8
    return (y*8+x, y*8+7-x, (7-y)*8+x, (7-y)*8+7-x,
            x*8+y, x*8+7-y, (7-x)*8+y, (7-x)*8+7-y)


TRANSFORMS = [transforms(i) for i in range(64)]


def representative(k, d, p, pawn):
    original = (k * 64 + d) * 64 + p
    return original == min((TRANSFORMS[k][t] * 64 + TRANSFORMS[d][t]) * 64 + TRANSFORMS[p][t]
                           for t in range(2 if pawn else 8))


def sha(data):
    return hashlib.sha256(data).hexdigest()


def build(input_dir, output):
    if chess.__version__ != '1.11.2':
        raise ValueError('Use the pinned chess==1.11.2 build dependency.')
    source_records = []
    for name, (checksum, embedded) in SOURCES.items():
        data = (input_dir / name).read_bytes()
        if sha(data) != checksum or data[-16:].hex() != embedded:
            raise ValueError('Input table checksum mismatch: ' + name)
        folder = '3-4-5-wdl' if name.endswith('rtbw') else '3-4-5-dtz'
        source_records.append({'name': name, 'url': SOURCE_BASE + folder + '/' + name,
                               'sha256': checksum, 'upstreamEmbeddedChecksum': embedded, 'bytes': len(data)})
    payload = bytearray(len(MATERIAL) * STATE_COUNT * 2)
    counts = {}
    with chess.syzygy.open_tablebase(input_dir, max_fds=10) as tb:
        for material_index, (code, piece_type) in enumerate(MATERIAL):
            outcome_counts = Counter()
            max_dtz = 0
            board = chess.Board(None)
            for strong_king in range(64):
                for defending_king in range(64):
                    if chess.square_distance(strong_king, defending_king) <= 1:
                        continue
                    for piece in range(64):
                        if piece in (strong_king, defending_king) or (code == 'p' and piece // 8 in (0, 7)):
                            continue
                        if not representative(strong_king, defending_king, piece, code == 'p'):
                            continue
                        board.clear_board()
                        board.set_piece_at(strong_king, chess.Piece(chess.KING, chess.WHITE))
                        board.set_piece_at(defending_king, chess.Piece(chess.KING, chess.BLACK))
                        board.set_piece_at(piece, chess.Piece(piece_type, chess.WHITE))
                        board.castling_rights = 0
                        board.ep_square = None
                        board.halfmove_clock = 0
                        board.fullmove_number = 1
                        for side_index, turn in enumerate((chess.WHITE, chess.BLACK)):
                            board.turn = turn
                            if not board.is_valid():
                                continue
                            wdl = tb.probe_wdl(board)
                            dtz = tb.probe_dtz(board)
                            if wdl not in (-2, -1, 0, 1, 2) or not -127 <= dtz <= 127:
                                raise ValueError('Unexpected three-piece metric.')
                            if (wdl == 0) != (dtz == 0) or wdl * dtz < 0:
                                raise ValueError('Inconsistent tablebase metric.')
                            index = material_index * STATE_COUNT + (((strong_king * 64 + defending_king) * 64 + piece) * 2 + side_index)
                            payload[2*index] = wdl + 3
                            payload[2*index+1] = dtz & 255
                            outcome_counts[wdl] += 1
                            max_dtz = max(max_dtz, abs(dtz))
            counts[code] = {'canonicalLegalStates': sum(outcome_counts.values()), 'wdlCounts': dict(sorted(outcome_counts.items())),
                            'maxAbsoluteRoundedDtz': max_dtz}
            print(code, counts[code], file=sys.stderr, flush=True)
    raw = bytes(payload)
    compressed = gzip.compress(raw, compresslevel=9, mtime=0)
    encoded = base64.b64encode(compressed).decode('ascii')
    output.mkdir(parents=True, exist_ok=False)
    chunks = []
    for i, start in enumerate(range(0, len(encoded), 40000)):
        name = f'wdl-dtz-{i:02d}.b64'
        (output / name).write_text(encoded[start:start+40000] + '\n', encoding='ascii')
        chunks.append(name)
    manifest = {'format': 1, 'materialOrder': [m[0] for m in MATERIAL], 'statesPerMaterial': STATE_COUNT,
                'bytesPerState': 2, 'payloadBytes': len(raw), 'payloadSha256': sha(raw),
                'compressedSha256': sha(compressed), 'compressedBytes': len(compressed), 'chunks': chunks,
                'counts': counts, 'builderChessVersion': chess.__version__, 'sources': source_records,
                'upstreamChecksumRecords': CHECKSUM_URL,
                'redistributionTerms': 'https://github.com/syzygy1/tb#terms-of-use',
                'metricBasis': 'Syzygy WDL50 assumes zero halfmove clock; DTZ50 double-prime may be rounded by one ply. Strong side normalized to White; pawn file reflection, rook/queen dihedral symmetries. Invalid/noncanonical slots have code zero.'}
    (output / 'manifest.json').write_text(json.dumps(manifest, indent=2) + '\n', encoding='utf-8')
    print(f'{len(raw)} raw bytes, {len(compressed)} compressed, {len(chunks)} chunks', flush=True)


if __name__ == '__main__':
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    build(pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2]))
