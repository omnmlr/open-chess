import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { Chess } from 'chess.js';

const rev = '48a8c0e733facfdc9a3723fe882e51ec28014074';
const sha = content => createHash('sha256').update(content).digest('hex');
const sourceDirectory = resolve(process.argv[2] ?? 'upstream');
const dataDirectory = resolve(process.argv[3] ?? 'data/openings');
const checksums = JSON.parse(readFileSync(join(dataDirectory, 'source-checksums.json'), 'utf8'));
const tables = ['a.tsv', 'b.tsv', 'c.tsv', 'd.tsv', 'e.tsv'];
const key = fen => fen.split(' ').slice(0, 4).join(' ');
const entries = [], positions = new Map();
const get = position => {
  if (!positions.has(position)) positions.set(position, [[], new Map()]);
  return positions.get(position);
};
for (const file of [...tables, 'COPYING.txt']) {
  const buffer = readFileSync(join(sourceDirectory, file));
  if (checksums[file] !== sha(buffer)) throw new Error('Source checksum mismatch: ' + file);
  if (!tables.includes(file)) continue;
  const [header, ...lines] = buffer.toString('utf8').trimEnd().split('\n');
  if (header !== 'eco\tname\tpgn') throw new Error('Unexpected table header: ' + file);
  for (const line of lines) {
    const [eco, name, pgn, ...extra] = line.split('\t');
    if (!/^[A-E][0-9]{2}$/.test(eco) || !name || !pgn || extra.length) throw new Error('Malformed opening row: ' + file);
    const board = new Chess();
    try { board.loadPgn(pgn, { strict: true }); } catch(e) { throw new Error('Invalid PGN: ' + name + ' : '+e.message); }
    const history = board.history({ verbose: true });
    if (!history.length || history.length > 64 || history.some(m=>m.from===m.to)) throw new Error('Unsupported opening length: ' + name);
    const moves = history.map(m => m.from+m.to+(m.promotion??''));
    const id = entries.length;
    entries.push([eco, name, moves.join(' ')]);
    get(key(board.fen()))[0].push(id);
    history.forEach((move,i) => {
      const branch = get(key(move.before))[1];
      branch.set(moves[i], (branch.get(moves[i])??0)+1);
    });
  }
}
const nodes = [...positions].map(([epd,[named,branches]])=>[epd,named,[...branches].sort(([a],[b])=>a<b?-1:a>b?1:0)]);
const content = Buffer.from(JSON.stringify({format:1,entries,nodes}));
const encoded = gzipSync(content, { level: 9 }).toString('base64');
const chunks = [];
for (let i=0;i<encoded.length;i+=42000) {
  const filename = 'index-'+String(chunks.length).padStart(2,'0')+'.b64';
  writeFileSync(join(dataDirectory,filename),encoded.slice(i,i+42000)+'\n');
  chunks.push(filename);
}
const manifest={format:1,source:'https://github.com/lichess-org/chess-openings',commit:rev,license:'CC0-1.0',entries:entries.length,positions:nodes.length,payloadSha256:sha(content),chunks};
writeFileSync(join(dataDirectory,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');
console.log(JSON.stringify(manifest));
