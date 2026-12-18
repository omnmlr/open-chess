// MIT OpenChess fixture selection only. No Maia or other model executed here.
// Usage: node ... raw-2MB-prefix.pg n metadata.json output.json
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {Chess,DEFAULT_POSITION} from 'chess.js';
import {framePgn,parseFrame} from '../src/history.mjs';
const [input,metadata,output]=process.argv.slice(2);if(!input||!metadata||!output)throw Error('Input, capture metadata and new output path required.');
const buf=readFileSync(input),meta=JSON.parse(readFileSync(metadata,'utf8')),sha=b=>createHash('sha256').update(b).digest('hex');
if(buf.length!==2_000_000||meta.decodedBytes!==buf.length||meta.decodedSha256!==sha(buf)||meta.compressedBytes!==4194304||!/^bytes 0-4194303\/\d+$/.test(meta.contentRange)||meta.url!=='https://database.lichess.org/standard/lichess_db_standard_rated_2026-08.pgn.zst')throw Error('Capture does not match predeclared bounded source.');
const old=JSON.parse(readFileSync(new URL('../examples/overnight-maia-eval-fixtures.json',import.meta.url),'utf8'));
const words=fen=>fen.split(' ').slice(0,4),flip=s=>s.replace(/[a-zA-Z]/g,c=>c===c.toUpperCase()?c.toLowerCase():c.toUpperCase());
function positionKey(fen){
 const [board,turn,castle,ep]=words(fen);if(turn==='w')return [board,turn,castle,ep].join(' ');
 const flippedBoard=board.split('/').reverse().map(flip).join('/'),flippedCastle=castle==='-'?'-':'KQkq'.split('').filter(x=>flip(castle).includes(x)).join('')||'-';
 const flippedEp=ep==='-'?'-':ep[0]+String(9-Number(ep[1]));return [flippedBoard,'w',flippedCastle,flippedEp].join(' ');
}
const family=history=>history.slice(0,8).join(' ');
const oldPositions=new Set(),oldFamilies=new Set();
for(const band of old.bands)for(const g of band.games)for(const p of g.positions){
 const b=new Chess();for(const m of p.history)b.move({from:m.slice(0,2),to:m.slice(2,4),...(m.length===5?{promotion:m[4]}:{})});
 oldPositions.add(positionKey(b.fen()));oldFamilies.add(family(p.history)); // only old history, never old labels
}
const bands=[[1000,1399],[1400,1699],[1700,1999],[2000,2399]].map(([min,max])=>({min,max,positions:[]}));
const blocks=buf.toString('utf8').split(/(?=^\[Event ")/m).filter(b=>b.startsWith('[Event ')).slice(0,-1);
const usedPlayers=new Set(),usedPositions=new Set(oldPositions),usedFamilies=new Set(oldFamilies);
for(let i=0;i<blocks.length;i++){
 const raw=blocks[i];if(/\[(?:WhiteTitle|BlackTitle)\s+"BOT"\]/u.test(raw))continue;
 const fs=framePgn(raw);if(fs.length!==1)continue;let g;try{g=parseFrame(fs[0]);}catch{continue;}
 if(!g.complete||g.startFen!==DEFAULT_POSITION||g.plies.length<40||g.plies.length>180||g.headers.Event!=='Rated Blitz game'||!String(g.headers.UTCDate).startsWith('2026.08.'))continue;
 const ratings={w:Number(g.headers.WhiteElo),b:Number(g.headers.BlackElo)};
 const band=bands.find(x=>Object.values(ratings).every(v=>Number.isSafeInteger(v)&&v>=x.min&&v<=x.max));if(!band||band.positions.length>=8)continue;
 const names=[g.headers.White?.toLowerCase(),g.headers.Black?.toLowerCase()];if(names.some(x=>!x||usedPlayers.has(x))||names[0]===names[1])continue;
 const ply=band.positions.length%2===0?31:32,move=g.plies[ply-1],history=g.plies.slice(0,ply-1).map(x=>x.uci);
 if(!g.plies.slice(0,ply).every(x=>Number.isFinite(x.clockSeconds)&&x.clockSeconds>=30))continue;
 const key=positionKey(move.before),prefix=family(history),legal=new Chess(move.before).moves();
 if(legal.length<2||usedPositions.has(key)||usedFamilies.has(prefix))continue;
 usedPositions.add(key);usedFamilies.add(prefix);names.forEach(x=>usedPlayers.add(x));
 band.positions.push({archiveOrdinal:i+1,ply,turn:move.turn,history,observed:move.uci,selfRating:ratings[move.turn],opponentRating:ratings[move.turn==='w'?'b':'w'],legalMoves:legal.length,positionSha256:sha(move.before),positionFamilySha256:sha(key),openingFamilySha256:sha(prefix),minimumObservedClockSeconds:Math.min(...g.plies.slice(0,ply).map(x=>x.clockSeconds))});
 if(bands.every(b=>b.positions.length===8))break;
}
const result={kind:'maia-fresh-policy-diagnostic-v1',predeclaredProtocol:'research/game-review/maia-fresh-policy-protocol.md',source:{...meta,license:'CC0-1.0',licenseUrl:'https://database.lichess.org/'},selectionSha256:sha(readFileSync(new URL(import.meta.url))),olderExcludedPositionFamilies:oldPositions.size,olderExcludedOpeningFamilies:oldFamilies.size,scannedCompletePrefixRecords:blocks.length,bands};
writeFileSync(output,JSON.stringify(result,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify({counts:bands.map(b=>({min:b.min,max:b.max,n:b.positions.length})),total:bands.reduce((n,b)=>n+b.positions.length,0),selectedFileSha256:sha(readFileSync(output))}));
