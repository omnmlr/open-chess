import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openStore,importHistory} from '../src/store.mjs';
import {service} from '../src/service.mjs';

const pgn=(white,black,date,result,moves,tail='')=>`[Event "Synthetic archive"]
[White "${white}"]
[Black "${black}"]
[Date "${date}"]
[Result "${result}"]
${tail}
${moves} ${result}`;
test('opening review works without Opening headers and keeps color, completion, dates and rating pools separate',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'oc-course-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const db=openStore(join(dir,'test.sqlite'));t.after(()=>db.close());
 const imports=[
   {pgn:pgn('Ari','Practice A','2026.01.01','0-1','1. e4 c5 2. Nf3 d6')},
   {pgn:pgn('Practice B','Ari','2026.02.01','0-1','1. e4 c5 2. Nc3 Nc6')},
   {pgn:pgn('Ari','Practice C','2026.02.02','1-0','1. d4 d5 2. c4 e6')},
   {pgn:pgn('Ari','Practice D','2026.03.01','*','1. e4 c5 2. Nc3 e6')},
   {pgn:pgn('Ari','Practice E','2026.03.02','0-1','1. e4 c5 2. Nf3 Nc6'),source:'lichess',
     sourceId:'historical-other-pool',timeClass:'rapid',rated:true},
 ];
 assert.equal(importHistory(db,imports).inserted,5);
 const op=service({withDb:fn=>fn(db),matchPath:null}).opening_review;
 const run=x=>op.run(op.schema.parse(x));
 const q={player:'Ari',source:'pgn',timeControl:'unclassified',rated:null,query:'Sicilian'};
 const result=await run(q);
 assert.deepEqual(result.matchingResultsByColor,{white:{wins:0,draws:0,losses:1},black:{wins:1,draws:0,losses:0}});
 assert.equal(result.coverage.scanned,3);
 assert.equal(result.coverage.classified,3);
 assert.equal(result.games.length,2);
 assert.ok(!JSON.stringify(result).includes('Practice A'));
 const white=await run({...q,color:'white',fromDate:'2026-02-01',throughDate:'2026-02-28'});
 assert.equal(white.games.length,0);
 assert.equal(white.coverage.scanned,1);
 const cap=await run({...q,limit:1});
 assert.equal(cap.coverage.moreGamesInScope,true);
 assert.equal(cap.coverage.scanned,1);
 const filtered=await run({...q,color:'white',limit:1,throughDate:'2026-02-01'});
 assert.equal(filtered.games.length,1);
 assert.equal(filtered.games[0].side,'white');
 assert.equal(filtered.coverage.moreGamesInScope,false);
 assert.equal((await run({...q,rated:true})).coverage.scanned,0);
 await assert.rejects(run({...q,fromDate:'2026-04-01',throughDate:'2026-02-01'}),/ordered/);
});
