import assert from 'node:assert/strict';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { localOpeningCourseTools } from '../src/local-opening-course-tools.mjs';

const names=['start_opening_course','continue_opening_course'];
async function connect(t,enabled){
  const adapter=new URL('../src/local-opening-course-tools.mjs',import.meta.url).href;
  const mcp=new URL('../src/mcp.mjs',import.meta.url).href;
  const source=`import {localOpeningCourseTools} from ${JSON.stringify(adapter)};
    import {startMcp} from ${JSON.stringify(mcp)};
    await startMcp({handlers:localOpeningCourseTools({enabled:${enabled}})});`;
  const c=new Client({name:'local-opening-sdk-test',version:'1'});
  t.after(()=>c.close());
  await c.connect(new StdioClientTransport({command:process.execPath,args:['--input-type=module','--eval',source]}));
  return c;
}
const raw=(c,name,args)=>c.callTool({name,arguments:args});
async function call(c,name,args){
  const r=await raw(c,name,{permitted:true,...args});
  assert.equal(r.isError,undefined,JSON.stringify(r));
  return JSON.parse(r.content[0].text);
}
test('default tool discovery does not offer the optional local course',async t=>{
  const c=await connect(t,false);
  assert.ok(!(c.getServerCapabilities()?.tools));
  assert.deepEqual(Object.keys(localOpeningCourseTools()),[]);
});
test('real stdio MCP around single Black transitions and malformed or stale moves',async t=>{
  const c=await connect(t,true);
  assert.deepEqual((await c.listTools()).tools.map(t=>t.name),names);
  const demo=await call(c,names[0],{course:'caro-kann',mode:'demonstration'});
  assert.equal(demo.turnRole,'watch');assert.equal(demo.canSubmitMove,false);
  assert.deepEqual(demo.positions.map(p=>p.ply),[0]);
  const watch=await call(c,names[1],{continuation:demo.continuation,action:'move',move:'e2e4',expectedRevision:0});
  assert.equal(watch.feedback.code,'watch-only');assert.equal(watch.revision,0);
  const next=await call(c,names[1],{continuation:demo.continuation,action:'next',expectedRevision:0});
  assert.deepEqual(next.positions.slice(1).map(p=>p.uci),['e2e4']);
  const p=await call(c,names[0],{course:'caro-kann',mode:'guided'});
  assert.equal(p.turnRole,'your-move');assert.equal(p.sideToMove,'black');assert.equal(p.learnerColor,'black');
  assert.match(p.textBoard.ascii,/a\s+b\s+c/);
  for(const move of ['c8f5','c6c5','g1f3','d4c5','e7e6'])assert.ok(!JSON.stringify(p).includes(move));
  const make=(move,expectedRevision)=>call(c,names[1],{continuation:p.continuation,action:'move',move,expectedRevision});
  assert.equal((await make('g1f3',0)).feedback.code,'wrong-side');
  assert.equal((await make('a7a4',0)).feedback.code,'illegal-move');
  const outside=await make('h7h6',0);
  assert.equal(outside.feedback.code,'legal-outside-lesson');
  assert.equal(outside.positions.at(-1).fen,p.positions.at(-1).fen);
  const answers=await Promise.all([make('c8f5',1),make('c6c5',1)]);
  const accepted=answers.find(x=>x.feedback.code==='accepted'), stale=answers.find(x=>x.feedback.code==='stale-view');
  assert.ok(accepted&&stale);assert.equal(accepted.revision,2);assert.equal(stale.revision,2);
  assert.equal(accepted.opponentReply.role,'scripted-white');assert.equal(accepted.positions.at(-1).uci,accepted.opponentReply.uci);
  assert.equal(accepted.sideToMove,'black');assert.equal(accepted.turnRole,'your-move');
  assert.equal(stale.opponentReply,undefined);
  const resumed=await call(c,names[1],{continuation:p.continuation,action:'resume'});
  assert.deepEqual(resumed.positions,accepted.positions);assert.equal(resumed.opponentReply,undefined);
  const moved=await make('e7e6',2);
  assert.equal(moved.turnRole,'complete');assert.equal(moved.evidence.kind,'guided-practice');
  assert.equal(moved.recallDueAt,undefined);
  assert.match(moved.persistence,/not save to an account or survive restart/);
  assert.equal((await raw(c,names[1],{continuation:p.continuation,permitted:false,action:'resume'})).isError,true);
  const b=await connect(t,true);
  assert.equal((await raw(b,names[1],{continuation:p.continuation,permitted:true,action:'resume'})).isError,true);
});
test('local continuation cap, TTL, exact scope, and hint budget',()=>{
  let time=0;const enabled=localOpeningCourseTools({enabled:true,now:()=>time});
  const start=()=>enabled[names[0]].run({course:'caro-kann',mode:'guided',permitted:true});
  const p=start();
  for(let i=0;i<15;i++)start();
  assert.throws(start,/too many/);
  const run=x=>enabled[names[1]].run({permitted:true,continuation:p.continuation,...x});
  assert.equal(run({action:'hint',expectedRevision:0}).feedback.code,'hint');
  assert.equal(run({action:'hint',expectedRevision:1}).feedback.code,'hint');
  assert.equal(run({action:'hint',expectedRevision:2}).feedback.code,'hint-budget');
  assert.throws(()=>run({action:'resume',expectedRevision:2}));
  time=30*60*1000;
  assert.throws(()=>run({action:'resume'}),/expired/);
  assert.notEqual(start().continuation,p.continuation);
});
