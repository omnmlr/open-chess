/* Run on the first 2,000,000 decompressed bytes of the bounded Lichess
 * October 2026 archive range (see artifact source). No network or accounts. */
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,statSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {DEFAULT_POSITION,Chess} from 'chess.js';
import {framePgn,parseFrame} from '../src/history.mjs';
const [filename,output]=process.argv.slice(2);
if(!filename||!output||statSync(filename).size!==2_000_000)throw Error('Supply the exact bounded 2,000,000-byte decompressed public prefix and output path.');
const bytes=readFileSync(filename),raw=bytes.toString('utf8'),sha=b=>createHash('sha256').update(b).digest('hex');
assert.equal(sha(bytes),'5213eacff1e84bd3dbcca3bf0d5aa0b25788b6b77dd05e53f5a1430c15aa4e0b','The decompressed prefix did not match the recorded archive range.');
// Split by top-level record Event tags to inspect BOT titles before the core
// privacy-minimizing parser discards nonessential tags. No raw names saved.
const blocks=raw.split(/(?=^\[Event ")/m).filter(b=>b.startsWith('[Event '));
const bands=[{label:'1000–1399',min:1000,max:1399},{label:'1400–1699',min:1400,max:1699},
  {label:'1700–1999',min:1700,max:1999},{label:'2000–2399',min:2000,max:2399}];
const selected=bands.map(b=>({...b,games:[]})),usedPlayers=new Set(),usedEpds=new Set();
for(let i=0;i<blocks.length;i++){
  const rawRecord=blocks[i];
  if(/\[(?:WhiteTitle|BlackTitle)\s+"BOT"\]/u.test(rawRecord))continue;
  const fs=framePgn(rawRecord);if(fs.length!==1)continue;
  let g;try{g=parseFrame(fs[0]);}catch{continue;}
  if(!g.complete||g.startFen!==DEFAULT_POSITION||g.plies.length<30||g.plies.length>160||
    !['Rated Blitz game','Rated Rapid game'].includes(g.headers.Event)||!String(g.headers.UTCDate).startsWith('2026.10.'))continue;
  const ratings={w:Number(g.headers.WhiteElo),b:Number(g.headers.BlackElo)};
  const band=selected.find(x=>Object.values(ratings).every(e=>Number.isSafeInteger(e)&&e>=x.min&&e<=x.max));
  if(!band||band.games.length>=6)continue;
  const who=[g.headers.White?.toLowerCase(),g.headers.Black?.toLowerCase()];
  if(who.some(x=>!x||usedPlayers.has(x))||who[0]===who[1])continue;
  const positions=[];const prospectiveKeys=new Set();
  for(const [fraction,turn] of [[.25,'w'],[.60,'b']]){
    const target=Math.floor((g.plies.length-1)*fraction)+1;
    const row=g.plies.filter(p=>p.turn===turn&&Math.abs(p.ply-target)<=8)
      .sort((a,b)=>Math.abs(a.ply-target)-Math.abs(b.ply-target)||a.ply-b.ply)
      .find(p=>{const key=p.before.split(' ').slice(0,4).join(' ');
        return !usedEpds.has(key)&&!prospectiveKeys.has(key)&&new Chess(p.before).moves().length>=2;});
    if(!row)break;
    const key=row.before.split(' ').slice(0,4).join(' ');prospectiveKeys.add(key);
    positions.push({ply:row.ply,turn,history:g.plies.slice(0,row.ply-1).map(p=>p.uci),observed:row.uci,
      selfRating:ratings[turn],opponentRating:ratings[turn==='w'?'b':'w'],positionSha256:sha(row.before)});
  }
  if(positions.length!==2)continue;
  who.forEach(x=>usedPlayers.add(x));prospectiveKeys.forEach(x=>usedEpds.add(x));
  band.games.push({archiveRecordOrdinal:i+1,timeClass:g.headers.Event==='Rated Blitz game'?'blitz':'rapid',totalPlies:g.plies.length,positions});
  if(selected.every(x=>x.games.length===6))break;
}
assert.ok(selected.every(x=>x.games.length===6),'Not enough eligible independent-player records within bounded prefix.');
const out={kind:'maia-3-temporal-held-out-public-fixtures-v1',source:{url:'https://database.lichess.org/standard/lichess_db_standard_rated_2026-10.pgn.zst',
  license:'CC0-1.0',licenseUrl:'https://database.lichess.org/',httpContentRange:'bytes 0-4194303/30982323881',compressedPrefixSha256:'119c36c1d3ddf92c9dae2ab92c2611545458e3dd5e1f850a1a969c2a44995493',
  decompressedPrefixBytes:bytes.length,decompressedPrefixSha256:sha(bytes),trainingCutoff:'July 2025 (official Maia3-5M model card)',
  selection:'Prospectively fixed before inference: first six completed standard rated blitz/rapid default-start games per band, both players in same band, no repeated player handles between selected games, provider BOT tags excluded, unique pre-move EPD, at least 30 and at most 160 plies, choose nearest White ply to 25% and Black ply to 60% with ≥2 legal moves (±8 plies), two per game. Public moves, rating and ordinal only; no usernames copied. Provider bot-tag exclusion is not proof of unaided human play. October 2026 after May 2026 checkpoint publication.'},
  bands:selected};
writeFileSync(output,JSON.stringify(out,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify(selected.map(b=>({band:b.label,games:b.games.length,positions:b.games.length*2,firstOrdinal:b.games[0].archiveRecordOrdinal,lastOrdinal:b.games.at(-1).archiveRecordOrdinal})),null,2));
