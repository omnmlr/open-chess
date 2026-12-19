import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {createConsumerHttp} from '../src/consumer-http.mjs';
import {createOvernightConsumerExtension} from '../src/consumer-overnight.mjs';
import {createPremiumReviewJobs} from '../src/premium-review-jobs.mjs';

const enginePath=process.env.OPENCHESS_TEST_STOCKFISH;
const pgn='[White "PrivateFixtureWhite"]\n[Black "PrivateFixtureBlack"]\n[Site "SecretFixtureSite"]\n[Result "0-1"]\n\n1. f3 e5 2. g4 Qh4# 0-1';

test('expired, spent and invented display grants are indistinguishable, without a new engine page',async t=>{
  let now=1,searches=0;
  const continuation='test-opaque-final-continuation';
  const reviewCoverage={reviewedFromPly:1,reviewedThroughPly:1,reviewedPlies:1,totalPlies:1,complete:true,continuationExpiresAt:new Date(600_001).toISOString()};
  const reviewer={exportGame:()=>({totalPlies:1,pgn}),reviewPage:()=>{
    searches++;return {kind:'premium-game-review-page',reviewCoverage,continuation,complete:true,nextPly:null,moveEvidence:[{ply:1}]};
  },completedReplay:()=>({fromPly:1,throughPly:1,nextPly:null,positions:[{ply:0},{ply:1}]})};
  const jobs=createPremiumReviewJobs({reviewer,now:()=>now,pollMs:1});t.after(()=>jobs.close());
  const {reviewJobToken}=jobs.start({pgn,permitted:true},{},()=>()=>{});
  for(let i=0;i<30&&jobs.status({reviewJobToken}).status!=='complete';i++)await delay(5);
  assert.equal(jobs.status({reviewJobToken}).status,'complete');
  const prepare=()=>jobs.prepareCompletedReplay({reviewJobToken,continuation,permitted:true}).replayDisplayReceipt;
  const show=replayDisplayReceipt=>jobs.displayCompletedReplay({replayDisplayReceipt,permitted:true});
  const spent=prepare(),expires=prepare();
  assert.deepEqual(show(spent).positions,[{ply:0},{ply:1}]);
  now+=120_000;
  assert.deepEqual(show(spent),show(expires));assert.deepEqual(show(expires),show('ocrr1.'+'A'.repeat(43)));
  assert.equal(searches,1);
});

async function connect(t,options){
  const server=createConsumerHttp(options);
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
  const client=new Client({name:'completed-replay-fixture',version:'1'});
  await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+server.address().port+'/mcp')));
  t.after(()=>client.close());
  return client;
}

test('completed review display tools are absent by default',async t=>{
  const client=await connect(t,{enginePath,extension:createOvernightConsumerExtension()});
  assert.ok(!(await client.listTools()).tools.some(x=>['prepare_completed_review_replay','show_completed_review_replay'].includes(x.name)));
});

test('deterministic UCI fixture proves exact HTTP authorization and independent engine quota',
  {skip:process.platform==='win32'},async t=>{
    const dir=await mkdtemp(join(tmpdir(),'oc-replay-')); t.after(()=>rm(dir,{recursive:true,force:true}));
    const executable=join(dir,'scripted-uci');
    await writeFile(executable,`#!${process.execPath}
const rl=require('node:readline').createInterface({input:process.stdin});
rl.on('line',c=>{
  if(c==='uci')console.log('id name Scripted replay fixture (not Stockfish)\\noption name Threads type spin default 1 min 1 max 1\\noption name Hash type spin default 16 min 1 max 16\\noption name MultiPV type spin default 1 min 1 max 5\\noption name UCI_ShowWDL type check default true\\nuciok');
  if(c==='isready')console.log('readyok');
  if(c==='quit')rl.close();
  if(c.startsWith('go ')){
    const forced=c.includes('searchmoves'),m=forced?'a2a3':'e2e4';
    console.log('info depth 5 score cp '+(forced?-50:60)+' wdl '+(forced?'50 600 350':'300 600 100')+' nodes 500 pv '+m+' e7e5');
    console.log('bestmove '+m);
  }
});`,{mode:0o700});
    const client=await connect(t,{enginePath:executable,reviewNodes:6000,reviewsPerMinute:1,now:()=>1,
      extension:createOvernightConsumerExtension({enableCompletedReviewReplay:true})});
    const call=(name,args)=>client.callTool({name,arguments:args});
    const name='show_completed_review_replay', prepare='prepare_completed_review_replay';
    const advertised=(await client.listTools()).tools;
    const showTool=advertised.find(x=>x.name===name);
    assert.equal(advertised.find(x=>x.name===prepare)._meta?.ui?.resourceUri,undefined);
    assert.deepEqual(Object.keys(showTool.inputSchema.properties).sort(),['permitted','replayDisplayReceipt']);
    assert.match((await client.readResource({uri:showTool._meta.ui.resourceUri})).contents[0].text,/Waiting for chess analysis/);
    const {reviewJobToken}=(await call('start_chess_game_review',{pgn:'[White "FixturePrivate"]\n[Result "1/2-1/2"]\n\n1. a3 1/2-1/2',permitted:true,verifySpecialMoves:false})).structuredContent;
    let progress;
    for(let i=0;i<20;i++){
      await delay(70);progress=(await call('get_chess_game_review_status',{reviewJobToken})).structuredContent;
      if(progress.status==='complete')break;
    }
    assert.equal(progress.status,'complete',JSON.stringify(progress.operationProgress));
    const {continuation}=progress;
    const denied=await call('analyze_offline_position',{fen:'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',permitted:true});
    assert.ok(denied.isError);assert.match(JSON.stringify(denied),/review limit/);
    const original={reviewJobToken,continuation,permitted:true};
    const attempt=await call(prepare,{...original,continuation:'x'.repeat(45)});
    assert.equal(attempt.structuredContent.kind,'completed-review-replay-unavailable');
    const render=async()=> (await call(prepare,original)).structuredContent.replayDisplayReceipt;
    const receipt=await render();
    assert.match(receipt,/^ocrr1\.[A-Za-z0-9_-]{43}$/);
    const validPattern=new RegExp(showTool.inputSchema.properties.replayDisplayReceipt.pattern);
    assert.equal(validPattern.test(receipt),true);
    for(const wrong of [reviewJobToken,continuation,'ocrr2.'+'A'.repeat(43),'bad-receipt']){
      assert.equal(validPattern.test(wrong),false);
      const rejection=await call(name,{replayDisplayReceipt:wrong,permitted:true});
      assert.equal(rejection.isError,true);
      assert.equal(rejection.structuredContent,undefined);
      assert.equal(rejection._meta,undefined);
      assert.equal(JSON.stringify(rejection).includes(wrong),false);
    }
    const fabricated=await call(name,{replayDisplayReceipt:'ocrr1.'+'A'.repeat(43),permitted:true});
    assert.equal(fabricated.isError,undefined);
    assert.equal(fabricated.structuredContent.kind,'completed-review-replay-unavailable');
    const input={replayDisplayReceipt:receipt,permitted:true}, out=await call(name,input), r=out.structuredContent;
    assert.equal(r.kind,'completed-game-review-page');assert.match(r.engine,/Scripted replay fixture/);
    assert.deepEqual(r.positions.map(x=>x.ply),[0,1]);assert.equal(r.positions[0].evaluation.value,-50);
    assert.equal(r.positions[1].evaluation,undefined);assert.equal(r.nextPly,null);
    for(const secret of [reviewJobToken,continuation,'FixturePrivate'])assert.equal(JSON.stringify({input,out}).includes(secret),false);
    assert.equal(JSON.stringify(out).includes(receipt),false);
    const unavailable=(await call(name,input)).structuredContent;
    assert.equal(unavailable.kind,'completed-review-replay-unavailable');
    assert.deepEqual(fabricated.structuredContent,unavailable);
    const revoked=await render();
    await call('control_chess_game_review',{reviewJobToken,action:'cancel'});
    assert.deepEqual((await call(name,{...input,replayDisplayReceipt:revoked})).structuredContent,unavailable);
  });

test('actual HTTP MCP returns stored replay pages independently of exhausted Stockfish admission',
  {skip:!enginePath,timeout:20_000},async t=>{
    const client=await connect(t,{enginePath,reviewNodes:6000,reviewsPerMinute:3,now:()=>1,
      extension:createOvernightConsumerExtension({enableCompletedReviewReplay:true})});
    const tools=(await client.listTools()).tools,find=name=>tools.find(x=>x.name===name);
    const call=(name,args)=>client.callTool({name,arguments:args});
    const prepare=args=>call('prepare_completed_review_replay',args);
    const show=replayDisplayReceipt=>call('show_completed_review_replay',{replayDisplayReceipt,permitted:true});
    for(const name of ['start_chess_game_review','get_chess_game_review_status','prepare_completed_review_replay'])assert.equal(find(name)._meta?.ui?.resourceUri,undefined);
    assert.deepEqual(Object.keys(find('show_completed_review_replay').inputSchema.properties).sort(),['permitted','replayDisplayReceipt']);
    const uri=find('show_completed_review_replay')._meta.ui.resourceUri;
    assert.match((await client.readResource({uri})).contents[0].text,/Waiting for chess analysis/);
    const {reviewJobToken}=(await call('start_chess_game_review',{pgn,permitted:true,pageSize:2,verifySpecialMoves:false})).structuredContent;
    let progress,earlier;
    // The fixed quota clock also freezes light-admission refills. A
    // 250 ms poll storm burns ordinary replay capacity during the 3 s
    // inter-page interval. Bound polling so the end-to-end assertions
    // (including the read after cancel) run within the production limits.
    for(let i=0;i<12;i++){
      await delay(650);
      const status=await call('get_chess_game_review_status',{reviewJobToken});
      assert.equal(status.isError,undefined,'Review status unexpectedly failed admission');
      assert.ok(status.structuredContent,'Review status did not return evidence');
      progress=status.structuredContent;
      if(!progress.reviewCoverage.complete&&progress.continuation)earlier??=progress.continuation;
      if(progress.status==='complete')break;
    }
    assert.equal(progress.status,'complete',JSON.stringify(progress.operationProgress));
    const {continuation}=progress;
    assert.ok(earlier&&earlier!==continuation);
    assert.equal((await prepare({reviewJobToken,continuation:earlier,permitted:true})).structuredContent.kind,'completed-review-replay-unavailable');
    assert.equal((await prepare({reviewJobToken:'A'.repeat(43),continuation,permitted:true})).structuredContent.kind,'completed-review-replay-unavailable');
    assert.ok((await prepare({reviewJobToken,continuation,permitted:false})).isError);
    const root={fen:'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',permitted:true};
    assert.match(JSON.stringify(await call('analyze_offline_position',root)),/Stockfish/);
    assert.ok((await call('analyze_offline_position',root)).isError);
    const authorization={reviewJobToken,continuation,permitted:true};
    const request=await prepare({...authorization,fromPly:3,pageSize:1});
    const receipt=request.structuredContent.replayDisplayReceipt,response=await show(receipt),r=response.structuredContent;
    assert.equal(r.kind,'completed-game-review-page');
    assert.deepEqual(r.positions.map(p=>p.ply),[2,3]);
    assert.equal(r.positions[0].playedMove.san,'g4');
    assert.equal(r.positions[1].evaluation,undefined);
    assert.equal(r.nextPly,4);
    assert.match(r.summary,/No new engine search/);
    const stored=(await call('get_chess_game_review_move',{reviewJobToken,ply:3})).structuredContent.move;
    assert.equal(r.moveEvidence[0].quality.category,stored.quality.category);
    assert.equal(r.positions[1].fen,stored.positionAfterFen);
    for(const secret of [reviewJobToken,continuation,earlier,receipt,'PrivateFixtureWhite','PrivateFixtureBlack','SecretFixtureSite'])assert.equal(JSON.stringify(response).includes(secret),false);
    assert.equal((await show(receipt)).structuredContent.kind,'completed-review-replay-unavailable');
    const last=(await prepare({...authorization,fromPly:4})).structuredContent;
    const final=(await show(last.replayDisplayReceipt)).structuredContent;
    assert.deepEqual(final.positions.map(p=>p.ply),[3,4]);assert.equal(final.nextPly,null);
    assert.equal(final.positions.at(-1).san,'Qh4#');assert.equal(final.positions.at(-1).evaluation,undefined);
    const revoked=(await prepare(authorization)).structuredContent;
    const cancelled=await call('control_chess_game_review',{reviewJobToken,action:'cancel'});
    assert.equal(cancelled.structuredContent?.status,'cancelled','Cancellation must actually reach the job');
    const afterCancel=await show(revoked.replayDisplayReceipt);
    assert.equal(afterCancel.isError,undefined,'Post-cancel replay must reach the authorization guard, not fail admission');
    assert.equal(afterCancel.structuredContent?.kind,'completed-review-replay-unavailable');
  });
