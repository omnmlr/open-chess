/** Operator-only loopback smoke for a private candidate, never a public deploy.
 * Node 22.16+, pinned dependencies and trusted Stockfish required.
 * Run: node scripts/overnight-host-smoke.mjs --port 18787 [--public-sample [--engine-sample]]
 * --public-sample makes an actual bounded request for the documented public
 * Lichess test account; no passwords, user data, or raw PGN are printed.
 */
import assert from 'node:assert/strict';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {parseArgs} from 'node:util';
const {values}=parseArgs({options:{port:{type:'string',default:'18787'},'public-sample':{type:'boolean'},'engine-sample':{type:'boolean'}}});
const port=Number(values.port);
if(!Number.isSafeInteger(port)||port<1024||port>65535||values['engine-sample']&&!values['public-sample'])throw new Error('Use a private candidate port and explicitly opt into public data.');
const client=new Client({name:'OpenChess isolated host acceptance',version:'1'});
await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+port+'/mcp')));
const tools=(await client.listTools()).tools;
const names=tools.map(x=>x.name);
async function call(name,args){
  const start=performance.now();
  const r=await client.callTool({name,arguments:args});
  assert.equal(r.isError===true,false,name+' failed');
  console.log(JSON.stringify({name,ms:Math.round(performance.now()-start),bytes:Buffer.byteLength(JSON.stringify(r.structuredContent??{}))}));
  return r.structuredContent;
}
try{
  assert.ok(names.includes('start_learning'));
  const lesson=await call('start_learning',{mode:'beginner',minutes:15});
  assert.equal(lesson.kind,'learning-step');assert.ok(lesson.session);
  const position=await call('analyze_deep_position',{fen:'rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq - 0 2',multiPv:3,permitted:true});
  assert.ok(position.alternatives.length>=1);
  const pgn='[White "QA Alpha"]\n[Black "QA Beta"]\n[Result "0-1"]\n\n1. f3 e5 2. g4 Qh4# 0-1';
  const review=await call('review_completed_game_page',{pgn,fromPly:1,pageSize:4,permitted:true});
  assert.equal(review.nextPly,null);
  if(values['public-sample']){
    assert.ok(names.includes('analyze_public_chess_history'));
    if(values['engine-sample'])assert.ok(tools.find(x=>x.name==='analyze_public_chess_history').inputSchema.properties.engineSample);
    const job=await call('analyze_public_chess_history',{platform:'lichess',username:'thibault',perPoolLimit:2,timeClasses:['rapid','blitz'],permitted:true,...(values['engine-sample']?{engineSample:true}:{})});
    assert.ok(job.jobToken);
    let result;
    for(let i=0;i<11;i++){await new Promise(r=>setTimeout(r,5000));result=await call('get_public_chess_history',{jobToken:job.jobToken});if(result.kind==='career-insights'||result.status!=='running')break;}
    console.log(JSON.stringify({publicHistoryKind:result.kind,status:result.status??result.jobStatus,completed:result.coverage?.eligibleGames??0,
      pools:result.pools?.map(x=>({control:x.timeClass,games:x.games}))??[],clockMoves:result.coverage?.clockMoves??0,engineMoves:result.coverage?.engineMoves??0,tools:tools.length}));
    assert.equal(result.kind,'career-insights','Actual upstream public history unavailable');
    assert.ok(result.coverage.eligibleGames>0);
    if(values['engine-sample']){
      assert.equal(result.engineSampleAvailable,true,'No completed private public-game snapshot');
      const enriched=await call('analyze_public_history_positions',{jobToken:job.jobToken});
      console.log(JSON.stringify({engineMoves:enriched.coverage?.engineMoves??0,engineGames:enriched.coverage?.engineGames??0,eligibleGames:enriched.coverage?.eligibleGames??0}));
      assert.ok(enriched.coverage.engineMoves>0,'No real engine positions measured');
      assert.equal(enriched.coverage.eligibleGames,result.coverage.eligibleGames);
    }
  }
}finally{await client.close();}
