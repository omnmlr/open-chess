/** Read-only independent dataset/engine audit. Public CC0 bounded prefixes,
 * no identities or PGNs emitted. Runs six predeclared mate controls, not
 * the entire expensive rating study. Usage RAW_DIR ARTIFACT_DIR SF_BINARY.
 */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {Chess} from 'chess.js';
import {createPremiumGameReviewer} from '../src/premium-game-review.mjs';
const [base,art,enginePath]=process.argv.slice(2);assert.ok(base&&art&&enginePath?.startsWith('/'));
const hash=x=>createHash('sha256').update(x).digest('hex');
const m=JSON.parse(readFileSync(join(art,'selection.json')));
assert.equal(hash(JSON.stringify(m.selection)),m.selectionHash);assert.equal(hash(readFileSync(enginePath)),m.engineSha);
const players=new Set(),games=new Set(),splits={},ends={},outcomes={},cells={};
const rawHashes={'2026-07':'f8627ed1c85cfe20113540080e4e5c1c1054ca840bdcc5328888ae472239a2f3','2026-09':'cce009df6ddc441e7540fe332a9a8e957e1683cd8c479ca973d27ef8ae668aeb','2026-11':'98db2c233e0a9ba062279092a19be39038320ef1f818e8b31d5f88ac6e88d379'};
for(const period of m.periods){
 const bytes=readFileSync(join(base,period.month+'.raw.pgn'));assert.equal(hash(bytes),rawHashes[period.month]);
 const zipped=readFileSync(join(base,period.month+'.partial.zst'));assert.equal(zipped.length,1048576);assert.equal(hash(zipped),period.sha);
 const blocks=bytes.toString().split(/(?=^\[Event ")/m).filter(x=>x.trim());
 for(const row of m.selection.filter(x=>x.month===period.month)){
   assert.equal(row.split,period.split);
   const pgn=blocks[row.sourceFrame];assert.ok(pgn);
   // chess.js's own PGN loader, not OpenChess framePgn. Discard source
   // comments and NAGs; check main-line legality and exact ply count.
   const b=new Chess();b.loadPgn(pgn.replace(/\{[^{}]*\}/g,' ').replace(/\$\d+/g,' '));const h=b.getHeaders();
   assert.equal(b.history().length,row.plies);assert.equal(h.UTCDate.slice(0,7),period.month.replace('-','.'));
   const id=hash(m.seed+'-game:'+h.Site.replace('/game/','/'));assert.equal(id,row.key);assert.ok(!games.has(id));games.add(id);
   assert.ok(h.Event.match(new RegExp('^Rated '+row.pool,'i')));assert.ok(!h.SetUp||h.SetUp==='0');assert.ok(!h.FEN);
   assert.deepEqual([+h.WhiteElo,+h.BlackElo],row.ratings);assert.ok(Math.abs(row.ratings[0]-row.ratings[1])<=400);
   assert.ok(['0-1','1-0','1/2-1/2'].includes(h.Result));assert.ok(!['Abandoned','Rules infraction'].includes(h.Termination));
   for(const name of [h.White,h.Black]){const key=name.trim().toLowerCase();assert.ok(key&&!players.has(key));players.add(key)}
   const k=row.split+'/'+row.pool;splits[k]=(splits[k]??0)+1;outcomes[h.Result]=(outcomes[h.Result]??0)+1;
   const group=row.plies<30?'short':row.plies<80?'middle':'long';assert.equal(group,row.length);cells[row.split+'/'+row.length]=(cells[row.split+'/'+row.length]??0)+1;
   (ends[row.split]??=[]).push(Date.parse(h.UTCDate.replaceAll('.','-')+'T'+h.UTCTime+'Z'));
 }
}
assert.equal(games.size,367);assert.equal(players.size,734);assert.ok(Math.max(...ends.train)<Math.min(...ends.validation));assert.ok(Math.max(...ends.validation)<Math.min(...ends.test));
console.log(JSON.stringify({manifest:m.selectionHash,legalReplayed:games.size,distinctPublicHandles:players.size,splits,lengthStrata:cells,outcomes,timeRanges:Object.fromEntries(Object.entries(ends).map(([s,v])=>[s,[new Date(Math.min(...v)).toISOString(),new Date(Math.max(...v)).toISOString()]]))}));
// Sidecar is append-only during research. Use only complete newline-terminated
// records, mark a partial snapshot explicitly; never present it as final.
const stream=readFileSync(join(art,'primary.jsonl'),'utf8');
const snapshot=stream.slice(0,stream.lastIndexOf('\n')+1).split('\n').filter(Boolean).map(l=>JSON.parse(l));
const ms=new Map(m.selection.map(r=>[r.key,r]));const seen=new Set();
for(const r of snapshot){
 const s=ms.get(r.key);assert.ok(s&&!seen.has(r.key));seen.add(r.key);
 for(const key of ['split','month','pool','band','length','plies'])assert.equal(r[key],s[key]);
 assert.deepEqual(r.ratings,s.ratings);assert.equal(r.selectionHash,m.selectionHash);assert.equal(r.engineSha,m.engineSha);
 const moves=new Set(r.selectedPlies);assert.equal(moves.size,r.selectedPlies.length);assert.ok(r.receipts.every(x=>moves.has(x.ply)));assert.equal(new Set(r.receipts.map(x=>x.ply)).size,r.receipts.length);
}
console.log(JSON.stringify({partialNativeReceiptSnapshot:seen.size,manifestGames:games.size,metadataAndUniquenessMatched:seen.size,notFinal:seen.size!==games.size}));
const a=JSON.parse(readFileSync(new URL('../research/game-review/evidence/mates-evaluation.json',import.meta.url)));
assert.equal(a.engineSha,m.engineSha);
const selected=[0,14,29,30,44,59].map(i=>a.rows[i]);
const getMoves=b=>b.moves({verbose:true}).map(m=>m.from+m.to+(m.promotion??''));
const apply=(b,m)=>b.move({from:m.slice(0,2),to:m.slice(2,4),promotion:m[4]});
let agreement=0,scoreable=0;
for(const x of selected){
 const legal=getMoves(new Chess(x.root));
 const mates=legal.filter(m=>{const child=new Chess(x.root);apply(child,m);return child.isCheckmate()}).sort();
 assert.deepEqual(mates,x.independentRootMates);
 const b=new Chess(x.root),move=apply(b,x.played),result=b.isCheckmate()?(b.turn()==='w'?'0-1':'1-0'):'1/2-1/2';
 const pgn='[SetUp "1"]\n[FEN "'+x.root+'"]\n[Result "'+result+'"]\n\n'+x.root.split(' ')[5]+(move.color==='w'?'. ':'... ')+move.san+' '+result;
 for(const nodes of [8000,32000]){
  const r=await createPremiumGameReviewer({secret:'isolated independent mate audit test key'}).reviewPage({pgn,permitted:true,pageSize:1,verifySpecialMoves:false},{nodes,timeoutMs:10000,enginePath});
  const q=r.moveEvidence[0],source=x.records.find(y=>y.nodes===nodes);
  assert.equal(q.tactical?.kind??null,source.toolkitTactical??null);
  if(x.group==='positive')assert.equal(q.tactical.kind,'missed-mate-in-one');else assert.notEqual(q.tactical?.kind,'missed-mate-in-one');
  const same=q.quality.category===source.category;if(same)agreement++;if(q.quality.accuracyEligible)scoreable++;
  console.log(JSON.stringify({puzzle:x.id,group:x.group,nodes,category:q.quality.category,recorded:source.category,agreement:same,tactical:q.tactical?.kind??null,scoreable:q.quality.accuracyEligible}));
 }
}
console.log(JSON.stringify({controls:selected.length,actualNativeRuns:selected.length*2,tacticalProofAgreement:selected.length*2,categoryAgreement:agreement,scoreable}));
