/** Synthetic MCP lifecycle proof. Default uses the exact helper HTTP routes
 * over loopback TCP; OPENCHESS_PROOF_UNIX=1 uses the native private socket. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setImmediate as permit} from 'node:timers/promises';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {DatabaseSync} from 'node:sqlite';
import {createCareerArchive} from '../src/career-archive.mjs';
import {createPublicHistoryServer,createPublicHistoryJobClient} from '../src/consumer-public-history.mjs';
import {createConsumerHttp} from '../src/consumer-http.mjs';
import {createOvernightConsumerExtension} from '../src/consumer-overnight.mjs';

const deferred=()=>{let open;const promise=new Promise(resolve=>{open=resolve;});return {promise,open};};
const listen=(server,...args)=>new Promise((resolve,reject)=>{server.once('error',reject);server.listen(...args,resolve);});
const halt=server=>server?.listening?new Promise(resolve=>server.close(resolve)):Promise.resolve();
const start=username=>({platform:'chess.com',username,permitted:true});
const query='fixtuer-00012';

async function fixture(t){
 const dir=mkdtempSync(join(tmpdir(),'oc-q-')),path=join(dir,'archive.db'),socketPath=join(dir,'h.sock');
 let clock=Date.UTC(2026,5,1),current=0,peak=0,interest,intercept;
 const admitted=[],firstEntered=deferred(),firstRelease=deferred(),clients=[];
 let archive,helper,visible;
 t.after(async()=>{
  firstRelease.open();
  try{
   await Promise.allSettled(clients.map(client=>client.close()));
   await halt(visible);await halt(helper);await archive?.close();
  }finally{rmSync(dir,{recursive:true,force:true});}
 });
 const fetchImpl=async(url,{signal})=>{
  const user=/^https:\/\/api\.chess\.com\/pub\/player\/([a-z]+)\/games\/archives$/.exec(url)?.[1];
  assert.ok(user,'only controlled provider tape');
  admitted.push(user);peak=Math.max(peak,++current);
  try{
   if(user==='held'){firstEntered.open();await Promise.race([firstRelease.promise,new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Error('fixture pause')),{once:true}))]);}
   return Response.json({archives:[]});
  }finally{current--;}
 };
 archive=createCareerArchive({path,fetchImpl,now:()=>clock});
 const ready=archive.startLocal({player:'fixture-owner',sourceKind:'pgn',permitted:true}).jobToken;
 archive.finishLocal(ready);await archive.close();
 const db=new DatabaseSync(path);
 const {id}=db.prepare('SELECT id FROM career_archive_jobs').get();
 db.prepare(`WITH RECURSIVE nn(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM nn WHERE n<14000)
 INSERT INTO career_archive_games(job,gkey,canonical,source,source_id,played_at,time_class,rated,color,outcome,
 half_moves,own_moves,flagged,pgn,digest,opponent_name,opponent_key)
 SELECT ?,'game'||n,'game'||n,'pgn',NULL,?, 'rapid',1,'white','win',4,2,0,'fixture only','g'||n,
 printf('fixture-%05d',n),printf('fixture-%05d',n) FROM nn`).run(id,clock-1000);
 db.close();
 archive=createCareerArchive({path,fetchImpl,now:()=>clock});
 const proof={...archive,get busy(){return archive.busy;},
  async opponentsCooperative(token,options,closed){
   const mine=interest;let calls=0;
   try{return await archive.opponentsCooperative(token,options,()=>{
    calls++;if(calls===2&&mine){mine.entered.open();intercept?.();}
    const cancelled=closed();
    if(cancelled&&mine)mine.disconnected=true;
    return cancelled;
   });}finally{if(mine)mine.settled.open();}
  }
 };
 helper=createPublicHistoryServer({careerArchive:proof,autoAdmitParkedArchives:true,now:()=>clock,
  fetchCareerHistory:()=>assert.fail('recent sample path not allowed'),buildCareerReport:()=>assert.fail('sample report not allowed')});
 let publicHistoryJobs;
 if(process.env.OPENCHESS_PROOF_UNIX==='1'){
  await listen(helper,socketPath);
  publicHistoryJobs=createPublicHistoryJobClient({socketPath,allowArchive:true});
 }else{
  // Exact private HTTP routes through local TCP; this sandbox denies Unix bind.
  await listen(helper,0,'127.0.0.1');
  const base='http://127.0.0.1:'+helper.address().port;
  const wire=path=>async(args,ctx)=>{
   const r=await fetch(base+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(args),signal:ctx?.signal});
   if(!r.ok)throw Error('Synthetic private helper request failed.');
   return r.json();
  };
  publicHistoryJobs={start:wire('/career/start'),status:wire('/career/status'),cancel:wire('/career/cancel'),
   ...Object.fromEntries(['start','status','resume','refresh','cancel','report','delete','opponents','opponentGames'].map(action=>
    ['archive'+action[0].toUpperCase()+action.slice(1),wire('/career/archive/'+action)]))};
 }
 const extension=createOvernightConsumerExtension({publicHistoryJobs});
 visible=createConsumerHttp({extension,now:()=>clock});
 await listen(visible,0,'127.0.0.1');
 const addClient=async()=>{
  const c=new Client({name:'combined-local-sdk-proof',version:'1'});
  clients.push(c);
  await c.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+visible.address().port+'/mcp')));
  return c;
 };
 const main=await addClient();
 const invoke=(name,args,c=main)=>c.callTool({name,arguments:args});
 const call=async(name,args,c)=>{const out=await invoke(name,args,c);assert.ok(!out.isError,JSON.stringify(out.content));return out.structuredContent??JSON.parse(out.content[0].text);};
 return {archive,ready,addClient,invoke,call,firstEntered,firstRelease,admitted,peak:()=>peak,advance:n=>{clock+=n},
  watch(fn){intercept=fn;return interest={entered:deferred(),settled:deferred(),disconnected:false};},
  unwatch(){interest=undefined;intercept=undefined;},readJob(id){const probe=new DatabaseSync(path,{readOnly:true});try{return id?probe.prepare('SELECT id,touched FROM career_archive_jobs WHERE id=?').get(id):probe.prepare("SELECT id,touched FROM career_archive_jobs WHERE player='fixture-owner'").get();}finally{probe.close();}},
  localId:id};
}
const ops={start:'start_full_chess_history',status:'get_full_chess_history_status',cancel:'cancel_full_chess_history',find:'find_full_history_opponents'};
async function eventually(check){for(let i=0;i<100;i++){const out=await check();if(out.complete)return out;await permit();}assert.fail('Queued archive never completed');}

test('real SDK helper disconnect does not cancel queued completion or retain the opponent slot', {timeout:15000},async t=>{
 const f=await fixture(t);
 const first=await f.call(ops.start,start('held'));await f.firstEntered.promise;
 const cancel=await f.call(ops.start,start('cancelled'));f.advance(61_000);
 const next=await f.call(ops.start,start('next'));
 assert.equal(cancel.status,'queued');assert.equal(next.status,'queued');
 const transient=await f.addClient(),trace=f.watch();
 const work=f.invoke(ops.find,{jobToken:f.ready,query},transient);work.catch(()=>{});
 await trace.entered.promise;await transient.close();
 const stopped=await f.call(ops.cancel,{jobToken:cancel.jobToken});assert.equal(stopped.status,'paused');
 f.advance(31000);f.firstRelease.open();await trace.settled.promise;
 const completed=await eventually(()=>f.call(ops.status,{jobToken:next.jobToken}));
 assert.equal(completed.jobToken,next.jobToken);assert.equal((await f.call(ops.status,{jobToken:first.jobToken})).complete,true);
 assert.equal((await f.call(ops.status,{jobToken:cancel.jobToken})).status,'paused');
 assert.deepEqual(f.admitted,['held','next']);assert.equal(f.peak(),1);
 assert.ok(trace.disconnected,'actual loopback MCP transport close must reach the cooperative helper closure');
 f.unwatch();
 assert.equal((await f.call(ops.find,{jobToken:f.ready,query})).candidates[0].username,'fixture-00012');
});

test('same-username replacement cannot inherit a racing old result or be touched by it', {timeout:15000},async t=>{
 const f=await fixture(t);let replacement,replacementBefore;
 const trace=f.watch(()=>{
  f.archive.delete(f.ready);
  replacement=f.archive.startLocal({player:'fixture-owner',sourceKind:'pgn',permitted:true}).jobToken;
  f.archive.appendPgn(replacement,'[White "fixture-owner"]\n[Black "replacement-only"]\n[Result "1-0"]\n\n1. e4 e5 1-0');
  f.archive.finishLocal(replacement);replacementBefore=f.readJob();f.advance(100);
 });
 const result=await f.invoke(ops.find,{jobToken:f.ready,query});await trace.settled.promise;f.unwatch();
 assert.equal(result.isError,true);
 assert.doesNotMatch(JSON.stringify(result),/replacement-only|fixture-00012|fixture only/);
 assert.notEqual(replacement,f.ready);assert.equal(f.readJob(f.localId),undefined);assert.deepEqual(f.readJob(),replacementBefore);
 const scope=await f.call(ops.find,{jobToken:replacement,query:'replacement-only'});
 assert.equal(scope.identityStatus,'exact-in-archive');assert.equal(scope.candidates[0].username,'replacement-only');
 const old=await f.invoke(ops.find,{jobToken:f.ready,query:'replacement-only'});assert.equal(old.isError,true);
});
