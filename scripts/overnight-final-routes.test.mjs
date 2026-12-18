/** Focused final candidate gates; actual MCP servers/native Stockfish and
 * captured-public/controlled fixture data. No external accounts or cloud
 * changes. The private helper's TCP fixture exercises handler/transport
 * semantics; a production Unix socket is a separate host qualification. */
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync,mkdtempSync,rmSync,existsSync,writeFileSync,readdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {Chess} from 'chess.js';
const root=resolve(process.env.OPENCHESS_ACCEPTANCE_ROOT??join(dirname(fileURLToPath(import.meta.url)),'..'));
const load=path=>import(pathToFileURL(join(root,'src',path)).href);
const enginePath=process.env.OPENCHESS_TEST_STOCKFISH;
const missFen='7k/5K2/6Q1/8/8/8/8/8 w - - 0 1';
const missPgn=`[Event "PRIVATE_CANARY"]\n[White "QAAlpha"]\n[Black "QAOpponent"]\n[Result "1-0"]\n[Date "2026.01.01"]\n[TimeControl "600+0"]\n[SetUp "1"]\n[FEN "${missFen}"]\n\n1. Qg4 {PRIVATE_COMMENT_CANARY} 1-0`;
const paths=process.env.OPENCHESS_REVIEW_PUBLIC_FILES?.split(',')??[];
async function listen(server){await new Promise((res,rej)=>{server.once('error',rej);server.listen(0,'127.0.0.1',res);});return 'http://127.0.0.1:'+server.address().port;}
async function stop(server){await new Promise(r=>{server.close(r);server.closeAllConnections();});}
async function connect(base){const c=new Client({name:'independent final route QA',version:'1'});await c.connect(new StreamableHTTPClientTransport(new URL(base+'/mcp')));return c;}
const call=(c,name,args)=>c.callTool({name,arguments:args});
function data(result){assert.ok(!result.isError,JSON.stringify(result));return result.structuredContent;}
const noLeak=result=>assert.doesNotMatch(JSON.stringify(result),/PRIVATE_CANARY|PRIVATE_COMMENT_CANARY|QAOpponent|"pgn"\s*:|"entries"\s*:/);
async function jsonPost(base,path,args,ctx={}){return fetch(base+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(args),signal:ctx.signal});}
function helperJobs(base){
  const request=path=>async(args,ctx)=>{const response=await jsonPost(base,path,args,ctx);if(!response.ok)throw Error('Private fixture route rejected');return response.json();};
  return {start:request('/career/start'),status:request('/career/status'),cancel:request('/career/cancel'),evidence:request('/career/evidence')};
}
async function complete(c,jobToken){for(let i=0;i<20;i++){const r=data(await call(c,'get_public_chess_history',{jobToken}));if(r.kind==='career-insights')return r;assert.equal(r.status,'running');await new Promise(r=>setTimeout(r,10));}throw Error('Fixture job did not complete');}

// Captured service response from the actual documented public Lichess API.
// Replaying it makes this isolated gate reproducible; no fresh network data
// or actual Unix socket is claimed here.
test('final public engine flow: gate, private captured official snapshot, real native measurement, shared admission and cancellation',{skip:paths.length!==2},async()=>{
  assert.ok(enginePath,'Set the real verified engine');
  const {createPublicHistoryServer}=await load('consumer-public-history.mjs');const {normalizeCareerEntries}=await load('career-history.mjs');
  const {buildCareerReport}=await load('career.mjs');const {createConsumerHttp}=await load('consumer-http.mjs');const {createOvernightConsumerExtension}=await load('consumer-overnight.mjs');
  const entries=paths.flatMap(f=>readFileSync(f,'utf8').trim().split('\n').map(line=>{const g=JSON.parse(line);return {pgn:g.pgn,source:'lichess',sourceId:g.id,playedAt:g.createdAt,timeClass:g.speed,rated:g.rated};}));
  let fetched=0,clock=0,helper,closedHelper,server,client;
  const loadCaptured=async args=>{fetched++;assert.equal(args.username,'thibault');assert.equal(args.engineSample,true);assert.ok(args.signal instanceof AbortSignal);const parsed=normalizeCareerEntries(entries);return {...parsed,entries,coverage:{received:entries.length,eligible:parsed.games.length,fixture:'captured public API response'}};};
  const selection={platform:'lichess',username:'thibault',perPoolLimit:5,timeClasses:['rapid','blitz'],engineSample:true,permitted:true};
  try{
    closedHelper=createPublicHistoryServer({fetchCareerHistory:loadCaptured,buildCareerReport});const off=await listen(closedHelper);
    assert.equal((await jsonPost(off,'/career/start',selection)).status,422);assert.equal(fetched,0);
    await stop(closedHelper);closedHelper=null;
    helper=createPublicHistoryServer({fetchCareerHistory:loadCaptured,buildCareerReport,allowEngineEvidence:true});const helperBase=await listen(helper);
    const jobs=helperJobs(helperBase);
    const extension=createOvernightConsumerExtension({publicHistoryJobs:jobs,publicHistoryEngine:true,learningSecret:'fixture only final route QA secret'});
    server=createConsumerHttp({extension,enginePath,reviewsPerMinute:1,now:()=>clock});client=await connect(await listen(server));
    const names=(await client.listTools()).tools.map(t=>t.name);assert.ok(names.includes('analyze_public_history_positions'));assert.ok(names.includes('start_public_personal_practice'));
    const start=data(await call(client,'analyze_public_chess_history',selection));assert.match(start.jobToken,/^[A-Za-z0-9_-]{43}$/);assert.equal(fetched,1);
    const wrong=await jsonPost(helperBase,'/career/evidence',{jobToken:'x'.repeat(43)});assert.equal(wrong.status,404);
    const report=await complete(client,start.jobToken);assert.equal(report.wrapped.games,10);assert.equal(report.coverage.engineMoves,0);assert.equal(report.engineSampleAvailable,true);noLeak(report);
    const snapshot=await (await jsonPost(helperBase,'/career/evidence',{jobToken:start.jobToken})).json();assert.equal(snapshot.kind,'public-career-input');assert.equal(snapshot.entries.length,10);assert.ok(Buffer.byteLength(JSON.stringify(snapshot))<3*1024*1024);
    const measured=data(await call(client,'analyze_public_history_positions',{jobToken:start.jobToken}));
    assert.equal(measured.wrapped.games,10);assert.ok(measured.coverage.engineMoves>0&&measured.coverage.engineMoves<=12);assert.match(measured.coverage.engineReceipt.engine,/Stockfish/i);assert.ok(measured.coverage.engineReceipt.selectedGames<=4);noLeak(measured);
    assert.equal(fetched,1,'engine path must not perform another provider fetch');
    const blocked=await call(client,'analyze_offline_position',{fen:missFen,permitted:true});assert.ok(blocked.isError);assert.match(blocked.content[0].text,/limit/i);
    const cancelled=data(await call(client,'cancel_public_chess_history',{jobToken:start.jobToken}));assert.equal(cancelled.status,'cancelled');
    assert.equal((await jsonPost(helperBase,'/career/evidence',{jobToken:start.jobToken})).status,404);
    clock+=61_000;assert.ok((await call(client,'analyze_public_history_positions',{jobToken:start.jobToken})).isError);
    console.log('public replay: '+JSON.stringify({inputGames:report.wrapped.games,engineMoves:measured.coverage.engineMoves,selectedGames:measured.coverage.engineReceipt.selectedGames,engine:measured.coverage.engineReceipt.engine,rawSnapshotBytes:Buffer.byteLength(JSON.stringify(snapshot))}));
  }finally{await client?.close();if(server)await stop(server);if(helper)await stop(helper);if(closedHelper)await stop(closedHelper);}
});

test('final personal practice: direct and public-job exact mate drills use actual engine, no answer key, familiar evidence only',async()=>{
  assert.ok(enginePath);const {createPublicHistoryServer}=await load('consumer-public-history.mjs');const {normalizeCareerEntries}=await load('career-history.mjs');
  const {buildCareerReport}=await load('career.mjs');const {createConsumerHttp}=await load('consumer-http.mjs');const {createOvernightConsumerExtension}=await load('consumer-overnight.mjs');
  const entries=[{pgn:missPgn,source:'lichess',sourceId:'QA000001',playedAt:Date.UTC(2026,0,1),timeClass:'rapid',rated:true}];
  let helper,server,client,fetches=0;
  const board=new Chess(missFen);assert.ok(board.moves().includes('Qg7#'));assert.equal(board.move('Qg4').san,'Qg4');
  try{
    helper=createPublicHistoryServer({allowEngineEvidence:true,buildCareerReport,fetchCareerHistory:async(args)=>{assert.equal(args.username,'QAAlpha');fetches++;return {...normalizeCareerEntries(entries),entries,coverage:{eligible:1,synthetic:true}};}});
    const jobs=helperJobs(await listen(helper));server=createConsumerHttp({enginePath,reviewsPerMinute:5,extension:createOvernightConsumerExtension({publicHistoryJobs:jobs,publicHistoryEngine:true,learningSecret:'test-only lesson continuation secret for final checks'})});client=await connect(await listen(server));
    const direct=data(await call(client,'start_personal_practice',{pgn:missPgn,player:'QAAlpha',permitted:true}));
    assert.equal(direct.kind,'learning-step');assert.equal(direct.personalPractice.familiar,true);assert.equal(direct.positions[0].fen,missFen);noLeak(direct);assert.doesNotMatch(JSON.stringify(direct),/"solutions"|"solution"|"reference"\s*:|Qg7#/);
    let feedback=data(await call(client,'advance_learning',{session:direct.session,action:'move',move:'g6g7'}));assert.equal(feedback.feedback.correct,true);
    assert.equal(feedback.evidence.personalPracticeCompletions,1);assert.equal(feedback.evidence.independentFirstCorrect,0);
    const start=data(await call(client,'analyze_public_chess_history',{platform:'lichess',username:'QAAlpha',timeClasses:['rapid'],perPoolLimit:1,engineSample:true,permitted:true}));
    const report=await complete(client,start.jobToken);assert.equal(report.overall.games,1);assert.equal(report.engineSampleAvailable,true);noLeak(report);
    const fromJob=data(await call(client,'start_public_personal_practice',{jobToken:start.jobToken}));assert.equal(fromJob.kind,'learning-step');assert.equal(fromJob.personalPractice.familiar,true);assert.equal(fromJob.positions[0].fen,missFen);noLeak(fromJob);assert.doesNotMatch(JSON.stringify(fromJob),/"solutions"|Qg7#/);assert.equal(fetches,1);
    feedback=data(await call(client,'advance_learning',{session:fromJob.session,action:'move',move:'g6g7'}));assert.equal(feedback.feedback.correct,true);assert.equal(feedback.evidence.personalPracticeCompletions,1);assert.equal(feedback.evidence.independentFirstCorrect,0);
    assert.ok((await call(client,'start_personal_practice',{pgn:missPgn,player:'QAAlpha',permitted:false})).isError);
    const noDrill=data(await call(client,'start_personal_practice',{pgn:'[White "QAAlpha"]\n[Black "QABeta"]\n[Result "1-0"]\n\n1. e4 e5 1-0',player:'QAAlpha',permitted:true}));assert.equal(noDrill.kind,'personal-practice-unavailable');
  }finally{await client?.close();if(server)await stop(server);if(helper)await stop(helper);}
});

test('final opening and tablebase SDK routes: exact transpositions and root-side reference without external lookup',async()=>{
  const {createConsumerHttp}=await load('consumer-http.mjs');const {createOvernightConsumerExtension}=await load('consumer-overnight.mjs');
  const server=createConsumerHttp({extension:createOvernightConsumerExtension()});let client;
  const pgn='[Event "PRIVATE_CANARY"]\n[White "QAAlpha"]\n[Black "QAOpponent"]\n[Date "2026.01.02"]\n[Result "1-0"]\n\n1. d4 d5 2. Nf3 Nf6 3. c4 1-0\n\n[White "QAOpponent"]\n[Black "QAAlpha"]\n[Date "2026.01.03"]\n[Result "0-1"]\n\n1. Nf3 d5 2. d4 Nf6 3. Bf4 0-1';
  try{
    client=await connect(await listen(server));
    const moves=['d2d4','d7d5','g1f3','g8f6'];
    const prep=data(await call(client,'prepare_opening_from_games',{pgn,moves,permitted:true}));
    assert.equal(prep.coverage.positionMatched,2);assert.equal(prep.coverage.withContinuation,2);assert.equal(prep.coverage.differentRecordedPath,1);
    assert.equal(prep.allContinuationResults.wins,1);assert.equal(prep.allContinuationResults.losses,1);
    assert.deepEqual(new Set(prep.observedContinuations.map(x=>x.san)),new Set(['c4','Bf4']));assert.ok(prep.observedContinuations.every(x=>x.frequency===0.5));noLeak(prep);assert.doesNotMatch(JSON.stringify(prep),/QAAlpha/);
    assert.ok((await call(client,'prepare_opening_from_games',{pgn,moves,permitted:false})).isError);
    const tb=data(await call(client,'probe_three_piece_endgame',{fen:'8/4P1k1/4K3/8/8/8/8/8 w - - 0 1',permitted:true}));
    assert.equal(tb.sentExternal,false);assert.equal(tb.status,'available');assert.equal(tb.wdl5,2);assert.equal(tb.dtz50Rounded,1);assert.equal(tb.coverage.completeReferenceMoveMap,true);
    const movesByPromotion=Object.fromEntries(tb.moves.filter(x=>x.uci.startsWith('e7e8')).map(x=>[x.uci.at(-1),x.rootPerspectiveWdl5AtZero]));assert.deepEqual(movesByPromotion,{n:0,b:0,r:2,q:2});
    const mirrored=data(await call(client,'probe_three_piece_endgame',{fen:'8/8/8/8/8/4k3/4p1K1/8 b - - 0 1',permitted:true}));assert.equal(mirrored.wdl5,tb.wdl5);assert.equal(mirrored.sideToMove,'black');
    const late=data(await call(client,'probe_three_piece_endgame',{fen:'7k/8/8/8/8/8/R7/K7 b - - 99 1',permitted:true}));assert.equal(late.wdl5,null);assert.equal(late.wdl5AtZero,-2);assert.equal(late.clock.conservativeDtzMargin,false);
    const terminal=data(await call(client,'probe_three_piece_endgame',{fen:'7k/8/8/8/8/8/R7/K7 w - - 150 76',permitted:true}));assert.equal(terminal.terminal,'seventy-five-moves');assert.equal(terminal.wdl5,0);
  }finally{await client?.close();await stop(server);}
});

test('final atomic account snapshot: no partial/live backup, no overwrite or stale-account revival',async()=>{
  const {openAccountStore,restoreAccountBackup}=await load('account-store.mjs');const dir=mkdtempSync(join(tmpdir(),'oc-final-snapshot-'));const db=join(dir,'live.sqlite'),backup=join(dir,'snapshot.sqlite'),copy=join(dir,'restored.sqlite');let store;
  try{
    store=openAccountStore(db);const a=store.createLocalAccount({studyMinutes:15}),b=store.createLocalAccount({studyMinutes:5}),token=store.issueLocalSession(a).token;
    const pending=store.backupTo(backup);assert.equal(existsSync(backup),false);await pending;assert.equal(existsSync(backup),true);assert.throws(()=>openAccountStore(backup),/OpenChess account|supported/i);
    const wrongPath=join(dir,'preserve.sqlite');writeFileSync(wrongPath,'independent canary',{mode:0o600});await assert.rejects(store.backupTo(wrongPath),/exist/i);assert.equal(readFileSync(wrongPath,'utf8'),'independent canary');
    const bad=join(dir,'incomplete.sqlite');await assert.rejects(restoreAccountBackup(backup,bad,{keepAccountIds:['a'.repeat(32)]}),/not present/i);assert.equal(existsSync(bad),false);
    const unwanted=store.authenticateLocal(store.issueLocalSession(b).token);unwanted.eraseProfile({confirm:'DELETE MY OPENCHESS PROFILE'});const survivors=store.listAccountIds();assert.deepEqual(survivors,[a]);
    const restore=restoreAccountBackup(backup,copy,{keepAccountIds:survivors});assert.equal(existsSync(copy),false);const receipt=await restore;assert.equal(receipt.restored,1);assert.equal(receipt.discarded,1);assert.equal(receipt.sessionsRestored,0);
    assert.ok(!readdirSync(dir).some(x=>x.startsWith('.openchess-account-partial-')));
    store.close();store=openAccountStore(copy);assert.deepEqual(store.listAccountIds(),[a]);assert.throws(()=>store.authenticateLocal(token),/session|token/i);
    const renewed=store.issueLocalSession(a).token;assert.equal(store.authenticateLocal(renewed).getProfile().preferences.studyMinutes,15);
  }finally{store?.close();rmSync(dir,{recursive:true,force:true});}
});

test('latest-100 regression: actual provider adapter, compact MCP report, abort-aware slow status still completes',async()=>{
  const {createPublicHistoryServer}=await load('consumer-public-history.mjs');const {fetchCareerHistory}=await load('career-history.mjs');
  const {buildCareerReport}=await load('career.mjs');const {createConsumerHttp}=await load('consumer-http.mjs');const {createOvernightConsumerExtension}=await load('consumer-overnight.mjs');
  // All records are synthetic. If the earlier captured public move samples
  // are available, use their longer legal lines with synthetic names, dates
  // and source IDs; otherwise use independently authored short legal PGNs.
  const captured=paths.length===2?paths.flatMap(f=>readFileSync(f,'utf8').trim().split('\n').map(JSON.parse)):[];
  const player='QAStudent';
  const rows=Array.from({length:100},(_,i)=>{
    const date=new Date(Date.UTC(2026,0,1)+i*86400000),timeClass=captured.length?captured[i%captured.length].speed:i%2?'rapid':'blitz';
    const side=i%2?'white':'black',white=side==='white'?player:'QAOpponent'+i,black=side==='black'?player:'QAOpponent'+i;
    const day=date.toISOString().slice(0,10).replaceAll('-','.');
    const old=captured[i%captured.length];
    const pgn=old?old.pgn.replace(/^\[Event .*?\]$/m,'[Event "Synthetic QA replay 100"]')
      .replace(/^\[White .*?\]$/m,`[White "${white}"]`).replace(/^\[Black .*?\]$/m,`[Black "${black}"]`)
      .replace(/^\[(?:UTC)?Date .*?\]$/gm,match=>match.replace(/".*?"/,'"'+day+'"')):
      `[Event "Synthetic QA 100"]\n[White "${white}"]\n[Black "${black}"]\n[Date "${day}"]\n[Result "1-0"]\n[TimeControl "${timeClass==='rapid'?'600+0':'180+2'}"]\n\n1. e4 e5 2. Nf3 Nc6 1-0`;
    return {id:'QA'+String(i).padStart(6,'0'),variant:'standard',status:old?.status??'resign',speed:timeClass,rated:true,createdAt:date.getTime(),pgn};
  }).reverse();
  let fetches=0,helper,server,client;
  const raw=rows.map(x=>JSON.stringify(x)).join('\n')+'\n';
  try{
    helper=createPublicHistoryServer({buildCareerReport,fetchCareerHistory:args=>fetchCareerHistory({...args,fetchImpl:async url=>{
      fetches++;const u=new URL(url);assert.equal(u.hostname,'lichess.org');assert.equal(u.pathname,'/api/games/user/qastudent');assert.equal(u.searchParams.get('max'),'100');
      assert.equal(u.searchParams.has('perfType'),false);return new Response(raw,{headers:{'content-type':'application/x-ndjson'}});
    }})});
    const base=await listen(helper);const jobs=helperJobs(base),actualStatus=jobs.status;
    jobs.status=async(args,ctx)=>{
      // A deterministic transport fault injection represents a busy helper's
      // delayed status read. The old 4s light-tool deadline would abort;
      // the corrected poll-only 10.5s deadline allows bounded recovery.
      await new Promise((resolve,reject)=>{
        const abort=()=>{clearTimeout(timer);reject(ctx.signal.reason);};
        const timer=setTimeout(()=>{ctx.signal.removeEventListener('abort',abort);resolve();},4500);
        if(ctx.signal.aborted)abort();else ctx.signal.addEventListener('abort',abort,{once:true});
      });
      return actualStatus(args,ctx);
    };
    server=createConsumerHttp({extension:createOvernightConsumerExtension({publicHistoryJobs:jobs})});client=await connect(await listen(server));
    const start=data(await call(client,'analyze_public_chess_history',{platform:'lichess',username:player,latestLimit:100,permitted:true}));
    const started=Date.now();const response=await call(client,'get_public_chess_history',{jobToken:start.jobToken});const report=data(response);const waited=Date.now()-started;
    assert.match(response.content[0].text,/Bounded provider prefix: 100\/100 raw records/);
    assert.ok(waited>=4400&&waited<11000,'poll stayed inside bounded slow status window');
    assert.equal(report.wrapped.games,100);assert.equal(report.importCoverage.selection,'latest-completed');assert.equal(report.importCoverage.requestedLatestGames,100);assert.equal(report.importCoverage.sourceScan.rawRecords,100);
    assert.equal(report.pools.find(x=>x.timeClass==='rapid').games,50);assert.equal(report.pools.find(x=>x.timeClass==='blitz').games,50);
    assert.ok(Buffer.byteLength(JSON.stringify(report))<96*1024);assert.equal(fetches,1);noLeak(report);
  }finally{await client?.close();if(server)await stop(server);if(helper)await stop(helper);}
});
