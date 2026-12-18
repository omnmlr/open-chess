// MIT selection only: no model, network, private player identity publication,
// previous benchmark labels/moves or active held-out data. Inputs are exact
// bounded CC0 prefixes and a private identity-only hash deny-set.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {Chess,DEFAULT_POSITION} from 'chess.js';
import {framePgn,parseFrame} from '../src/history.mjs';
const [dir,denyPath,output]=process.argv.slice(2);
if(!dir||!denyPath||!output)throw Error('Supply capture directory, identity-only deny JSON, output.');
const sha=x=>createHash('sha256').update(x).digest('hex');
const periods=[['2026-06','fit',12],['2026-08','calibration',6],['2026-10','test',8]];
const bands=[[1000,1399],[1400,1699],[1700,1999],[2000,2399]];
const snapshots=JSON.parse(readFileSync(join(dir,'captures.json'),'utf8'));
const fresh=JSON.parse(readFileSync(new URL('../research/game-review/evidence/maia-fresh-policy-selection.json',import.meta.url),'utf8'));
const first=JSON.parse(readFileSync(new URL('../examples/overnight-maia-eval-fixtures.json',import.meta.url),'utf8'));
const denyRaw=readFileSync(denyPath),denyDoc=JSON.parse(denyRaw);
const deny=Array.isArray(denyDoc)?denyDoc:denyDoc.hashes;
assert.equal(deny.length,1694,'Expect only 734 + 960 distinct known participant hashes');
assert.ok(deny.every(h=>typeof h==='string'&&/^[a-f0-9]{64}$/.test(h))&&new Set(deny).size===deny.length);
const usedPlayers=new Set(deny),priorPlayers=new Set(),usedPositions=new Set(),usedFamilies=new Set();
const handle=s=>typeof s==='string'&&s.trim()?sha(s.normalize('NFC').trim().toLowerCase()):null;
const epd=fen=>{
 const [board,turn,castle,ep]=fen.split(' '),flip=s=>s.replace(/[a-zA-Z]/g,c=>c===c.toUpperCase()?c.toLowerCase():c.toUpperCase());
 if(turn==='w')return [board,turn,castle,ep].join(' ');
 return [board.split('/').reverse().map(flip).join('/'),'w',castle==='-'?'-':'KQkq'.split('').filter(x=>flip(castle).includes(x)).join('')||'-',ep==='-'?'-':ep[0]+(9-Number(ep[1]))].join(' ');
};
const family=h=>h.slice(0,8).join(' ');
const replay=history=>{const b=new Chess();for(const m of history)b.move({from:m.slice(0,2),to:m.slice(2,4),...(m.length===5?{promotion:m[4]}:{})});return b.fen();};
function blocks(buf){
 const offsets=[];if(buf.subarray(0,8).toString()==='[Event "')offsets.push(0);
 let i=-1;while((i=buf.indexOf('\n[Event "',i+1))>=0)offsets.push(i+1);
 return offsets.slice(0,-1).map((start,n)=>({start,raw:buf.subarray(start,offsets[n+1]).toString('utf8'),ordinal:n+1}));
}
function parsed(raw){const f=framePgn(raw);assert.equal(f.length,1);return parseFrame(f[0]);}
const captureByMonth=new Map();
for(const [month] of periods){
 const meta=snapshots.find(x=>x.month===month);
 const compressed=readFileSync(join(dir,month+'.part')),raw=readFileSync(join(dir,month+'.raw'));
 assert.equal(meta.url,'https://database.lichess.org/standard/lichess_db_standard_rated_'+month+'.pgn.zst');assert.match(meta.contentRange,/^bytes 0-4194303\/\d+$/);
 assert.equal(compressed.length,4194304);assert.equal(sha(compressed),meta.compressedSha256);
 assert.equal(raw.length,meta.decodedBytes);assert.ok(raw.length>=2_000_000&&raw.length<=12_000_000);assert.equal(sha(raw),meta.decodedSha256);
 if(month==='2026-08'){assert.equal(meta.compressedSha256,fresh.source.compressedSha256);assert.equal(sha(raw.subarray(0,2_000_000)),fresh.source.decodedSha256);}
 if(month==='2026-10'){assert.equal(meta.compressedSha256,first.source.compressedPrefixSha256);assert.equal(sha(raw.subarray(0,2_000_000)),first.source.decompressedPrefixSha256);}
 captureByMonth.set(month,{meta,records:blocks(raw)});
}
function priorRecord(month,ordinal,histories){
 const rec=captureByMonth.get(month).records[ordinal-1];assert.ok(rec&&rec.start<2_000_000);
 const g=parsed(rec.raw),names=[handle(g.headers.White),handle(g.headers.Black)];
 assert.ok(names.every(Boolean)&&names[0]!==names[1]);
 for(const hash of names){priorPlayers.add(hash);usedPlayers.add(hash);}
 for(const p of histories){
  const ply=p.ply;const actual=g.plies.slice(0,ply-1).map(m=>m.uci);
  assert.deepEqual(actual,p.history,'Pinned prior ordinal did not match legal history');
  usedPositions.add(epd(replay(p.history)));usedFamilies.add(family(p.history));
 }
}
for(const band of fresh.bands)for(const p of band.positions)priorRecord('2026-08',p.archiveOrdinal,[p]);
for(const band of first.bands)for(const g of band.games)priorRecord('2026-10',g.archiveRecordOrdinal,g.positions);
const oldPositionCount=usedPositions.size,oldFamilyCount=usedFamilies.size;
const initialDeny=usedPlayers.size,rows=[],selectionCounts=[];
for(const [month,split,quota] of periods){
 const counts=bands.map(()=>0);let scanned=0;
 for(const rec of captureByMonth.get(month).records){
  if(month!=='2026-06'&&rec.start<2_000_000)continue;
  if(counts.every(n=>n===quota))break;
  scanned++;
  if(!/^\[Event "Rated Blitz game"\]/u.test(rec.raw)||/\[(?:WhiteTitle|BlackTitle)\s+"BOT"\]/u.test(rec.raw))continue;
  const hdr=rec.raw.split('\n\n',1)[0],get=k=>new RegExp('^\\['+k+' "([^"]+)"\\]$','m').exec(hdr)?.[1];
  const handles=[handle(get('White')),handle(get('Black'))];
  if(handles.some(x=>!x||usedPlayers.has(x))||handles[0]===handles[1])continue;
  const ratings=[Number(get('WhiteElo')),Number(get('BlackElo'))];
  if(!ratings.every(v=>Number.isSafeInteger(v)&&v>=600&&v<=3000))continue;
  const candidateBands=bands.map(([lo,hi],index)=>({index,side:counts[index]%2,lo,hi})).filter(({index,side,lo,hi})=>counts[index]<quota&&ratings[side]>=lo&&ratings[side]<=hi);
  if(!candidateBands.length)continue;
  let g;try{g=parsed(rec.raw);}catch{continue;}
  if(!g.complete||g.startFen!==DEFAULT_POSITION||g.plies.length<64||g.plies.length>180||g.headers.Event!=='Rated Blitz game'||!g.headers.UTCDate?.startsWith(month.replace('-','.')+'.'))continue;
  const history=g.plies.slice(0,64).map(m=>m.uci),prefix=family(history);
  if(usedFamilies.has(prefix))continue;
  for(const {index,side,lo,hi} of candidateBands){
   const plies=Array.from({length:8},(_,i)=>21+side+6*i),last=plies.at(-1),clock=g.plies.slice(0,last).map(m=>m.clockSeconds);
   if(!clock.every(c=>Number.isFinite(c)&&c>=30))continue;
   const positions=plies.map(ply=>{const m=g.plies[ply-1],key=epd(m.before);return {ply,observed:m.uci,rootSha256:sha(m.before),familySha256:sha(key),key,legalCount:new Chess(m.before).moves().length};});
   const prospective=new Set(positions.map(p=>p.key));
   if(positions.some(p=>p.legalCount<2||usedPositions.has(p.key))||prospective.size!==8)continue;
   handles.forEach(h=>usedPlayers.add(h));prospective.forEach(k=>usedPositions.add(k));usedFamilies.add(prefix);
   rows.push({month,split,ordinal:rec.ordinal,byteStart:rec.start,band:index,side:side===0?'white':'black',subjectRating:ratings[side],opponentRating:ratings[1-side],totalPlies:g.plies.length,history:history.slice(0,last),openingFamilySha256:sha(prefix),minimumObservedClockSeconds:Math.min(...clock),positions:positions.map(({key,...p})=>p)});
   counts[index]++;break;
  }
 }
 selectionCounts.push({month,split,quotaPerBand:quota,counts,scannedCompleteEligiblePrefixRecords:scanned});
}
const result={kind:'maia-rating-proxy-selection-v1',protocol:'research/game-review/maia-rating-proxy-protocol.md',selectorSha256:sha(readFileSync(new URL(import.meta.url))),sources:periods.map(([m])=>captureByMonth.get(m).meta),identityDenySha256:sha(denyRaw),knownPilotBroadIdentityCount:deny.length,priorDiagnosticsDistinctIdentityCount:priorPlayers.size,totalExcludedDistinctIdentities:initialDeny,priorPositionFamilies:oldPositionCount,priorOpeningFamilies:oldFamilyCount,selectedGames:rows.length,selectedDistinctIdentities:usedPlayers.size-initialDeny,distinctQueryRoots:rows.length*8,selectionCounts,rows};
writeFileSync(output,JSON.stringify(result,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({selectionSha256:sha(readFileSync(output)),selectedGames:rows.length,identityDenyCount:initialDeny,counts:selectionCounts,priorDiagnosticsDistinctIdentityCount:priorPlayers.size}));
