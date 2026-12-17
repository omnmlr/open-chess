import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
const entry=fileURLToPath(new URL('../bin/openchess.mjs',import.meta.url));
const imported=`[Event "Synthetic test game"]
[Date "2026.01.01"]
[White "Learner"]
[Black "Other"]
[SetUp "1"]
[FEN "6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1"]
[Result "0-1"]

1. Ra7 0-1`;
const config=()=>{
  const dir=mkdtempSync(join(tmpdir(),'openchess journey '));
  const env={...process.env,OPENCHESS_DB:join(dir,'player.sqlite'),OPENCHESS_MATCH_DIR:join(dir,'matches')};
  const cli=(args,input)=>{
    const r=spawnSync(process.execPath,[entry,...args],{input,encoding:'utf8',env,timeout:10000});
    assert.equal(r.status,0,r.stderr);return JSON.parse(r.stdout);
  };
  return {dir,env,cli,close:()=>rmSync(dir,{recursive:true,force:true})};
};
test('real installed entry point journeys: import, coach, private study, backup and benchmark',async()=>{
  const x=config();
  try{
    assert.equal(typeof x.cli(['doctor']).engine.executableFound,'boolean');
    const pgn=join(x.dir,'game.pgn');writeFileSync(pgn,imported);
    assert.equal(x.cli(['import',pgn]).inserted,1);
    assert.equal(x.cli(['import',pgn]).duplicates,1);
    assert.equal(x.cli(['history',JSON.stringify({player:'Learner',result:'loss',fromDate:'2026-01-01'})]).length,1);
    const coach=x.cli(['coach_assess','{"player":"Learner"}']);
    assert.equal(coach.assessment.motifs[0].evidence,'limited');
    assert.match(coach.scope,/next-move mates/);assert.equal(coach.abstainedChecks,0);assert.equal(coach.skippedPlies,0);
    const item=x.cli(['coach_next','{"player":"Learner"}']).item;
    assert.equal('solutions' in item,false);
    const attempt=x.cli(['coach_attempt',JSON.stringify({id:item.id,player:'Learner',move:'a1a8'})]);
    assert.equal(attempt.result,'correct');
    const other=x.cli(['coach_next','{"player":"Other"}']);
    assert.notEqual(other.mode,'transfer');
    const study=join(x.dir,'study.pgn');assert.equal(x.cli(['study',item.id,study]).externalUpload,false);assert.match(readFileSync(study,'utf8'),/Ra8#/);
    const backup=join(x.dir,'backup.sqlite');x.cli(['backup',backup]);
    const result=spawnSync(process.execPath,[entry,'history'],{env:{...x.env,OPENCHESS_DB:backup},encoding:'utf8'});
    assert.equal(result.status,0,result.stderr);assert.equal(JSON.parse(result.stdout).length,1);
    const pack=x.cli(['benchmark_pack','{"mode":"unassisted"}']);
    assert.equal(pack.tasks.length,9);assert.equal('legalMoves' in pack.tasks[0],false);
    const args=['pack','responses','conditions'].map((name,i)=>{const p=join(x.dir,name+'.json');writeFileSync(p,JSON.stringify([pack,[],{model:'local fixture'}][i]));return p;});
    const grade=x.cli(['benchmark-grade',...args]); assert.equal(grade.results.length,9);
  }finally{x.close();}
});
test('two official MCP clients play separate seats; another process replays a completed match',async()=>{
  const x=config(), clients=[];
  try{
    for(let i=0;i<2;i++){
      const client=new Client({name:'openchess-check-'+i,version:'1'});
      clients.push(client);await client.connect(new StdioClientTransport({command:process.execPath,args:[entry,'mcp'],env:x.env,stderr:'pipe'}));
    }
    const call=(c,name,args)=>c.callTool({name,arguments:args});
    const data=async(...args)=>{const r=await call(...args);assert.ok(!r.isError,r.content[0].text);return JSON.parse(r.content[0].text);};
    assert.equal(typeof (await data(clients[0],'doctor',{})).node,'string');
    const match='match1';
    const {seats}=x.cli(['match_create',JSON.stringify({match})]);
    const seq=await data(clients[0],'match_view',{match});
    const stale=await call(clients[0],'match_submit',{match,seat:seats.white,expectedSequence:seq.sequence+1,move:'f3'});
    assert.equal(stale.isError,true);assert.match(stale.content[0].text,/STALE/i);
    for(const [index,move] of ['f3','e5','g4','Qh4#'].entries()){
      const side=index%2;
      await data(clients[side],'match_submit',{match,seat:side?seats.black:seats.white,expectedSequence:index,move});
    }
    const view=x.cli(['match_view',JSON.stringify({match})]);
    assert.equal(view.result,'0-1');assert.match(view.pgn,/Qh4#/);
    assert.ok(!JSON.stringify(view).includes(seats.white));assert.ok(!JSON.stringify(view).includes(seats.black));
  }finally{for(const c of clients)await c.close();x.close();}
});

test('Stockfish reviews an entire imported game across successive bounded pages',{
 skip:!process.env.OPENCHESS_TEST_STOCKFISH
},()=>{
 const x=config();
 try{
   x.env.OPENCHESS_STOCKFISH=process.env.OPENCHESS_TEST_STOCKFISH;
   const p=join(x.dir,'game.pgn');writeFileSync(p,'[White "A"][Black "B"][Result "1-0"]\n1. e4 e5 2. Nf3 1-0');
   assert.equal(x.cli(['import',p]).inserted,1);
   const id=x.cli(['history'])[0].id;
   const first=x.cli(['analyze_game',JSON.stringify({id,fromPly:1,pageSize:2,nodes:12000,permitted:true})]);
   const second=x.cli(['analyze_game',JSON.stringify({id,fromPly:first.nextPly,pageSize:2,nodes:12000,permitted:true})]);
   assert.deepEqual([...first.evidence,...second.evidence].map(x=>x.san),['e4','e5','Nf3']);assert.equal(second.nextPly,null);
 }finally{x.close();}
});

test('actual two-client timed match persists declared assistance and hides legal move lists',async()=>{
 const x=config(),clients=[];
 try{
   for(let i=0;i<2;i++){
     const client=new Client({name:'openchess-clock-'+i,version:'1'});
     clients.push(client);
     await client.connect(new StdioClientTransport({command:process.execPath,args:[entry,'mcp'],env:x.env,stderr:'pipe'}));
   }
   const match='timed';
   const {seats,view}=x.cli(['match_create',JSON.stringify({match,timeControl:{initialSeconds:60,incrementSeconds:2},assistance:'unassisted'})]);
   assert.equal(view.assistance,'unassisted');assert.equal(view.legalMovesDisclosed,false);
   assert.ok(view.clock);
   const call=async(i,name,args)=>{
     const r=await clients[i].callTool({name,arguments:args});assert.ok(!r.isError,r.content[0].text);return JSON.parse(r.content[0].text);
   };
   const white=await call(0,'match_submit',{match,seat:seats.white,expectedSequence:0,move:'e2e4'});
   assert.equal(white.sequence,1);assert.equal(white.legalMovesDisclosed,false);
   const black=await call(1,'match_view',{match});
   assert.equal(black.sequence,1);assert.equal(black.turn,'black');assert.deepEqual(black.legalMoves,[]);
   const played=await call(1,'match_submit',{match,seat:seats.black,expectedSequence:1,move:'e7e5'});
   assert.equal(played.sequence,2);
   const resumed=x.cli(['match_view',JSON.stringify({match})]);assert.equal(resumed.sequence,2);assert.ok(resumed.clock);assert.equal(resumed.assistance,'unassisted');
 }finally{for(const c of clients)await c.close();x.close();}
});
