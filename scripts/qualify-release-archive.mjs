/** Isolated OpenChess 1.0 promotion check. Accept only code checkouts.
 * Never pass a database, deployment environment file or production secret. */
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {mkdtempSync,readFileSync,realpathSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {isAbsolute,join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {createCareerArchive} from '../src/career-archive.mjs';
import {createPublicHistoryServer,createPublicHistoryJobClient} from '../src/consumer-public-history.mjs';
import {createConsumerHttp} from '../src/consumer-http.mjs';
import {createOvernightConsumerExtension} from '../src/consumer-overnight.mjs';
import {verifyRelease} from './check-consumer-https.mjs';

const baseline='89d61c23d742f14223b5f8a5d43e2aefb17251fd';
const [previous,release]=process.argv.slice(2);
const enginePath=process.env.OPENCHESS_TEST_STOCKFISH;
assert.ok(process.argv.length===4&&previous&&/^[0-9a-f]{40}$/.test(release??''),
  'Usage: node scripts/qualify-release-archive.mjs BASELINE_CHECKOUT RELEASE_SHA');
assert.ok(isAbsolute(enginePath??''),'Set OPENCHESS_TEST_STOCKFISH to a verified Stockfish 19 binary.');
function checkout(directory,expected){
  const root=realpathSync(directory);
  const git=(...args)=>execFileSync('git',['-C',root,...args],{encoding:'utf8'}).trim();
  assert.equal(git('rev-parse','--show-toplevel'),root);
  assert.equal(git('rev-parse','HEAD'),expected);
  assert.equal(git('status','--porcelain','--untracked-files=no'),'','Tracked source must be clean.');
  return root;
}
const root=checkout(fileURLToPath(new URL('../',import.meta.url)),release);
const old=checkout(previous,baseline);
const {createCareerArchive:openPrevious}=await import(pathToFileURL(join(old,'src/career-archive.mjs')));
const fixture=id=>readFileSync(join(root,'research/game-review/coaching-qualification/fixtures',id+'.pgn'),'utf8');
let providerCalls=0;
const blocked=()=>{providerCalls++;throw Error('No provider calls in this rehearsal.');};
const directory=mkdtempSync(join(tmpdir(),'oc-rollout-'));
const path=join(directory,'synthetic.sqlite'),socketPath=join(directory,'helper.sock');
const options={path,fetchImpl:blocked,maxBytes:8*1024*1024};
const close=async server=>{
  if(!server?.listening)return;
  const closed=once(server,'close');
  server.close();
  server.closeAllConnections();
  await closed;
};
function inspect(){
  const db=new DatabaseSync(path,{readOnly:true});
  try{
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
    return {
      schema:db.prepare("SELECT sql FROM sqlite_schema WHERE sql IS NOT NULL ORDER BY name").all(),
      games:db.prepare('SELECT gkey,digest FROM career_archive_games ORDER BY gkey').all(),
      clocks:db.prepare('SELECT * FROM career_archive_clocks ORDER BY job,gkey,ply').all(),
      positions:db.prepare('SELECT * FROM career_archive_engine_positions ORDER BY job,gkey,ply').all(),
      checkpoints:db.prepare('SELECT * FROM career_archive_engine_checkpoints ORDER BY job,cohort').all()
    };
  }finally{db.close();}
}
async function qualify(){
  let jobToken;
  const before=openPrevious(options);
  try{
    jobToken=before.startLocal({player:'BenchNadir',permitted:true}).jobToken;
    before.appendPgn(jobToken,fixture('N01'));
    assert.equal(before.finishLocal(jobToken).imported,1);
  }finally{await before.close();}
  const initial=inspect();
  assert.ok(initial.clocks.length>0);
  const archive=createCareerArchive(options);
  let helper,app,client,tools,group;
  try{
    helper=createPublicHistoryServer({careerArchive:archive,fetchCareerHistory:blocked,
      buildCareerReport:blocked,resolvePublicGame:blocked,allowEngineEvidence:true});
    helper.listen(socketPath);
    await once(helper,'listening');
    const publicHistoryJobs=createPublicHistoryJobClient({socketPath,allowArchive:true,allowGame:true});
    const extension=createOvernightConsumerExtension({learningSecret:randomBytes(48).toString('hex'),
      publicHistoryJobs,publicHistoryEngine:true});
    app=createConsumerHttp({enginePath,extension,requestsPerMinute:30,reviewsPerMinute:5,maxConcurrentReviews:1});
    app.listen(0,'127.0.0.1');
    await once(app,'listening');
    client=new Client({name:'OpenChess isolated rollout',version:'1.0.0'});
    await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+app.address().port+'/mcp')));
    verifyRelease(client.getServerVersion());
    tools=(await client.listTools()).tools;
    for(const name of ['find_completed_chess_game','analyze_full_history_positions','start_personal_practice'])
      assert.ok(tools.some(t=>t.name===name),name);
    const call=async(name,args)=>{
      const r=await client.callTool({name,arguments:args});
      assert.ok(!r.isError&&r.structuredContent,name);
      return r.structuredContent;
    };
    const filters={timeForfeitLoss:true};
    const page=await call('analyze_full_history_positions',{jobToken,filters});
    assert.equal(page.engineProgress.finishedPageScan,true);
    [group]=page.engineProgress.groups;
    assert.match(group.engine,/^Stockfish 19\b/i);
    assert.ok(group.moves>0&&group.finalPositions===1&&group.moves+group.finalPositions<=12);
    const report=await call('analyze_full_chess_history',{jobToken,filters,detail:'full'});
    assert.equal(report.overall.engine.terminalFlagContext.alreadyLosing,1);
    const plan=await call('plan_chess_training',{minutes:45,playAndReview:true,playMinutes:30});
    assert.equal(plan.remainingMinutes,15);
  }finally{
    await client?.close();
    await close(app);
    await close(helper);
    await archive.close();
  }
  const measured=inspect();
  for(const key of ['schema','games','clocks'])assert.deepEqual(measured[key],initial[key]);
  assert.equal(measured.positions.length,group.moves+group.finalPositions);
  assert.equal(measured.checkpoints.length,1);
  const rollback=openPrevious(options);
  try{
    assert.equal(rollback.report(jobToken).overall.games,1);
    assert.equal(rollback.engineProgress(jobToken).measuredGames,1);
    const next=rollback.startLocal({player:'BenchMate',permitted:true}).jobToken;
    rollback.appendPgn(next,fixture('M01'));
    assert.equal(rollback.finishLocal(next).imported,1);
  }finally{await rollback.close();}
  const after=inspect();
  assert.equal(after.games.length,2);
  for(const key of ['schema','positions','checkpoints'])assert.deepEqual(after[key],measured[key]);
  assert.equal(providerCalls,0);
  console.log(JSON.stringify({baseline,release,node:process.version,tools:tools.length,engine:group.engine,
    moves:group.moves,finals:group.finalPositions,providerCalls,sqlite:'integrity and foreign keys passed',
    transport:'loopback MCP and private Unix socket',rollback:'previous code read and wrote synthetic data'}));
}
try{await qualify();}finally{rmSync(directory,{recursive:true,force:true});}
