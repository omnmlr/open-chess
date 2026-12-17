import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,symlinkSync,unlinkSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Chess} from 'chess.js';
import {createConsumerHttp} from '../src/consumer-http.mjs';
import {createPositionCache,POSITION_CACHE_TTL_MS} from '../src/consumer-position-cache.mjs';

const PATH=process.env.OPENCHESS_TEST_STOCKFISH;
test('position cache uses exact clock-aware positions and search profile, bounded LRU, hard TTL and copies',()=>{
  let clock=0;
  const cache=createPositionCache({entries:2,now:()=>clock});
  const result={variation:['e4']};
  const b=new Chess(), a=b.fen(); b.move('e4'); const e4=b.fen(); b.move('e5'); const e5=b.fen();
  cache.set(a,6000,result); result.variation[0]='a3';
  cache.set(e4,6000,result);
  const hit=cache.get(a,6000); assert.deepEqual(hit,{variation:['e4']});
  hit.variation[0]='d4';
  assert.deepEqual(cache.get(a,6000),{variation:['e4']});
  assert.equal(cache.get(a,8000),undefined);
  assert.equal(cache.get(a.replace(' 0 1',' 1 1'),6000),undefined);
  cache.set(e5,6000,result);
  assert.equal(cache.get(e4,6000),undefined);
  clock=POSITION_CACHE_TTL_MS-1; assert.ok(cache.get(a,6000));
  clock++; assert.equal(cache.get(a,6000),undefined);
  const disabled=createPositionCache({entries:0});
  disabled.set(a,6000,result); assert.equal(disabled.get(a,6000),undefined);
});
test('consumer enforces search depth, concurrency and storage bounds at startup',()=>{
  for (const config of [{reviewNodes:50001},{reviewNodes:3999},{trainingNodes:NaN},
    {maxConcurrentReviews:3},{positionCacheEntries:129}])assert.throws(()=>createConsumerHttp(config),TypeError);
});
async function server(t,config){
  const s=createConsumerHttp(config);
  await new Promise(resolve=>s.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>{s.close(resolve);s.closeAllConnections();}));
  const url='http://127.0.0.1:'+s.address().port+'/mcp';
  return async (name,args,headers={})=>fetch(url,{method:'POST',
    headers:{'content-type':'application/json',accept:'application/json, text/event-stream',...headers},
    body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})});
}
const fen=new Chess().fen(), input={fen,permitted:true};
test('real Stockfish cache obeys operator limits, ignores caller overrides and stores no reviews', {skip:!PATH||process.platform==='win32'}, async t=>{
  const dir=mkdtempSync(join(tmpdir(),'openchess-capacity-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const link=join(dir,'stockfish'); symlinkSync(PATH,link);
  let now=10;
  const configured=await server(t,{enginePath:link,reviewNodes:10000,trainingNodes:11000,positionCacheEntries:2,now:()=>now});
  const cached=()=>configured('analyze_offline_position',input).then(r=>r.json()).then(r=>r.result);
  const first=await cached();
  assert.ok(!first.isError,JSON.stringify(first));
  assert.equal(first.structuredContent.coverage.requestedNodesPerSearch,10000);
  assert.match(first.structuredContent.engine,/stockfish/i);
  const train=(await (await configured('play_training_turn',{moves:[],move:'e2e4',permitted:true})).json()).result;
  assert.equal(train.structuredContent.engineReceipt.requestedNodes,11000);
  const override=await (await configured('analyze_offline_position',{...input,nodes:70000})).json();
  assert.ok(override.error||override.result?.isError);
  const pgn='[Result "0-1"]\n\n1. f3 e5 2. g4 Qh4# 0-1';
  const review=async()=> (await (await configured('review_completed_game',{pgn,permitted:true})).json()).result;
  assert.ok(!(await review()).isError);
  unlinkSync(link);
  assert.deepEqual(await cached(),first);
  assert.ok((await review()).isError,'PGN result was not cached');
  now+=POSITION_CACHE_TTL_MS;
  assert.ok((await cached()).isError,'matching position requires engine after TTL');
});
test('global request gate smoothly refills and does not trust forwarded IP',async t=>{
  let now=59_999;
  const call=await server(t,{requestsPerMinute:2,now:()=>now});
  for(const addr of ['192.0.2.1','192.0.2.2'])
    assert.equal((await call('start_practice',{}, {'x-forwarded-for':addr})).status,200);
  now=60_000;
  assert.equal((await call('start_practice',{}, {'x-forwarded-for':'192.0.2.3'})).status,429);
  now+=30_000;
  assert.equal((await call('start_practice',{})).status,200);
});
