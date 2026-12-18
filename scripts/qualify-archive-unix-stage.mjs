// Private operator-only native Unix-socket acceptance. Source records and
// archive capabilities belong only to committed synthetic fixtures. No
// outbound network, real account, provider credential or live service is used.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync,mkdirSync,rmSync,chmodSync,statSync} from 'node:fs';
import {join} from 'node:path';
import {gunzipSync} from 'node:zlib';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {createCareerArchive} from '../src/career-archive.mjs';
import {createPublicHistoryServer,createPublicHistoryJobClient} from '../src/consumer-public-history.mjs';
import {createOvernightConsumerExtension} from '../src/consumer-overnight.mjs';
import {createConsumerHttp} from '../src/consumer-http.mjs';
import {buildCareerReport} from '../src/career.mjs';
import {USERS,sourceRows,selectRows,ndjson} from '../test/fixtures/legacy-lichess-cursor-source.mjs';

const runtime=process.env.OPENCHESS_STAGE_RUNTIME;
assert.ok(/^\/run\/openchess-transform-[a-z0-9-]+$/.test(runtime??''),'Use a new dedicated private stage runtime.');
const dir=join(runtime,'archive-qualification');mkdirSync(dir,{mode:0o700});
const path=join(dir,'fixture.sqlite'),socketPath=join(dir,'h.sock');
const receipt=JSON.parse(readFileSync(new URL('../test/fixtures/legacy-lichess-cursor.json',import.meta.url),'utf8'));
const db=gunzipSync(readFileSync(new URL('../test/fixtures/legacy-lichess-cursor.synthetic.gz',import.meta.url)));
assert.equal(createHash('sha256').update(db).digest('hex'),receipt.sha256);
writeFileSync(path,db,{mode:0o600,flag:'wx'});
const fetches=[];
const fetchImpl=async(url)=>{
  const u=new URL(url),user=u.pathname.split('/').at(-1);
  assert.equal(u.origin,'https://lichess.org');assert.equal(u.pathname,'/api/games/user/'+user);assert.ok(USERS.includes(user));
  assert.equal(u.searchParams.has('perfType'),false);fetches.push({user,limit:Number(u.searchParams.get('max'))});
  assert.ok(fetches.length<=8,'Unexpected synthetic page traffic');
  return ndjson(selectRows(sourceRows(user,{corrected:true}),url));
};
const archive=createCareerArchive({path,fetchImpl,now:()=>receipt.generatedAt,maxBytes:64*1024*1024});
const helper=createPublicHistoryServer({fetchCareerHistory:async()=>{throw Error('Quick provider path prohibited in this fixture.');},buildCareerReport,careerArchive:archive});
let consumer,client;
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const listen=(server,...args)=>new Promise((resolve,reject)=>{server.once('error',reject);server.listen(...args,resolve)});
const close=async server=>{if(server?.listening)await new Promise(resolve=>{server.close(resolve);server.closeAllConnections?.();});};
const base=receipt.jobs.fixturepartial.token,second=receipt.jobs.fixturecomplete.token;
try{
 await listen(helper,socketPath);chmodSync(socketPath,0o660);assert.equal(statSync(socketPath).mode&0o777,0o660);
 assert.equal(fetches.length,0,'Opening a migrated archive cannot fetch');
 const privateJobs=createPublicHistoryJobClient({socketPath,allowArchive:true});
 const extension=createOvernightConsumerExtension({learningSecret:'private-synthetic-stage-only-key',publicHistoryJobs:privateJobs});
 consumer=createConsumerHttp({extension,requestsPerMinute:30});
 await listen(consumer,0,'127.0.0.1');
 client=new Client({name:'private synthetic archive-stage',version:'1'});
 await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${consumer.address().port}/mcp`)));
 const tools=(await client.listTools()).tools;
 assert.equal(tools.find(t=>t.name==='investigate_full_chess_history')?._meta?.ui?.resourceUri,undefined);
 async function ask(name,args){const r=await client.callTool({name,arguments:args});assert.ok(!r.isError,r.content?.[0]?.text);return r.structuredContent;}
 const before=await ask('get_full_chess_history_status',{jobToken:base});
 assert.equal(before.imported,100);assert.equal(before.complete,false);assert.equal(before.historyTraversal.pendingReconciliation,true);assert.equal(before.historyTraversal.confirmedGamesThisScan,0);
 const oldComplete=await ask('get_full_chess_history_status',{jobToken:second});
 assert.equal(oldComplete.imported,15);assert.equal(oldComplete.complete,false);assert.equal(oldComplete.historyTraversal.pendingReconciliation,true);
 const style=await ask('investigate_full_chess_history',{jobToken:base,focus:'style'});
 assert.equal(style.styleEvidence.coverage.selectedGames,100);assert.equal(style.styleEvidence.coverage.replayedSampleGames,24);assert.ok(style.styleEvidence.coverage.sampledRoots>0);assert.equal(fetches.length,0);
 const refused=await ask('investigate_full_chess_history',{jobToken:second,focus:'style'});
 assert.equal(refused.kind,'career-style-wait');assert.equal(refused.status,'rate-limited');assert.ok(refused.retryAfterSeconds>=1&&refused.retryAfterSeconds<=10);
 const ordinary=await ask('analyze_full_chess_history',{jobToken:second});assert.equal(ordinary.overall.games,15);assert.equal(ordinary.styleEvidence,undefined);
 const started=await ask('resume_full_chess_history',{jobToken:base});assert.equal(started.complete,false);
 await archive.waitForIdle();
 const after=await ask('get_full_chess_history_status',{jobToken:base});assert.equal(after.complete,true);assert.equal(after.imported,111);assert.equal(after.historyTraversal.terminalPageCommitted,true);assert.equal(after.historyTraversal.pendingReconciliation,false);
 const completed=await ask('analyze_full_chess_history',{jobToken:base});assert.equal(completed.overall.games,111);
 // The first typed cooldown came through a real Unix-domain HTTP 429.
 // Re-admit after its actual expiry, never spending provider traffic.
 await wait(refused.retryAfterSeconds*1000+100);
 const retried=await ask('investigate_full_chess_history',{jobToken:second,focus:'style'});assert.equal(retried.styleEvidence.coverage.selectedGames,15);
 console.log(JSON.stringify({scope:'synthetic stored fixture through actual native Unix history socket and local MCP transport; no consumer account or provider qualification',socketMode:'0660',publishedAnalyticalUi:false,before:{imported:before.imported,complete:before.complete,confirmed:before.historyTraversal.confirmedGamesThisScan},retainedCompleteArchive:{imported:oldComplete.imported,complete:oldComplete.complete},style:{games:style.styleEvidence.coverage.replayedSampleGames,roots:style.styleEvidence.coverage.sampledRoots,retryAfterSeconds:refused.retryAfterSeconds,ordinaryGames:ordinary.overall.games,retryGames:retried.styleEvidence.coverage.selectedGames},reconciled:{games:after.imported,complete:after.complete},syntheticProviderPages:fetches.length,externalRequests:0}));
}finally{
 await client?.close();await close(consumer);await close(helper);await archive.close();rmSync(dir,{recursive:true,force:true});
}
