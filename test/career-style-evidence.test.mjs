import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {DEFAULT_POSITION} from 'chess.js';
import {framePgn,parseFrame} from '../src/history.mjs';
import {inspectStyleGame,summarizeStyleEvidence,spreadStyleIndices,STYLE_LIMITS,archiveStyleEvidence} from '../src/career-style-evidence.mjs';
import {createReplay,toUci} from '../src/rules.mjs';
import {createCareerArchive} from '../src/career-archive.mjs';
import {createPublicHistoryServer,createPublicHistoryJobClient} from '../src/consumer-public-history.mjs';
import {createConsumerHttp} from '../src/consumer-http.mjs';
import {createOvernightConsumerExtension} from '../src/consumer-overnight.mjs';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const context=(color='white',patch={})=>({source:'pgn',timeClass:'blitz',rated:null,color,relativeRating:100,...patch});
const parsed=pgn=>parseFrame(framePgn(pgn)[0]);
const custom=(fen,line)=>parsed(`[SetUp "1"]\n[FEN "${fen}"]\n[Result "1/2-1/2"]\n\n${line} 1/2-1/2`);
const measure=(g,c)=>summarizeStyleEvidence([inspectStyleGame(g,c)]).overall.metrics;

test('optional choices exclude unavailable and mandatory legal options; no unobserved or forced move implies a playing tendency',()=>{
  const initial=measure(parsed('1. e4 e5 1/2-1/2'),context());
  assert.equal(initial.capture.applicablePositions,1);assert.equal(initial.capture.unavailablePositions,1);assert.equal(initial.capture.optionalChoicePercentage,null);
  const fen='7k/6Q1/8/8/8/8/8/K7 b - - 0 1';
  const only=inspectStyleGame(custom(fen,'1... Kxg7'),context('black'));
  assert.equal(only.roots[0].legalCount,1);assert.deepEqual(only.roots[0].options.capture,{count:1,chosen:true});
  const x=summarizeStyleEvidence([only]).overall;assert.equal(x.singleLegalMovePositions,1);
  assert.equal(x.metrics.capture.recordedChosen,1);assert.equal(x.metrics.capture.mandatoryPositions,1);assert.equal(x.metrics.capture.optionalPositions,0);assert.equal(x.metrics.capture.optionalChoicePercentage,null);
  const optional='7k/p7/8/8/8/8/R7/7K w - - 0 1';
  const cap=measure(custom(optional,'1. Rxa7'),context()),quiet=measure(custom(optional,'1. Ra3'),context());
  assert.equal(cap.capture.optionalPositions,1);assert.equal(cap.capture.optionalChosen,1);assert.equal(cap.capture.optionalChoicePercentage,100);
  assert.equal(quiet.capture.optionalPositions,1);assert.equal(quiet.capture.optionalChosen,0);assert.equal(quiet.capture.optionalChoicePercentage,0);
  assert.equal(quiet.check.optionalPositions,1);assert.equal(quiet.check.optionalChosen,0);assert.equal(cap.capture.meetsOptionalSampleFloor,false);
  assert.equal(cap.openingCastle.applicablePositions,0);
});

test('legal en passant counts as a capture; castling is opening-only and distinguished by side',()=>{
  const ep=measure(parsed('1. e4 a6 2. e5 d5 3. exd6 1/2-1/2'),context());
  assert.equal(ep.capture.optionalChosen,1);assert.equal(ep.capture.recordedChosen,1);
  const castle=measure(parsed('1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6 4. O-O 1/2-1/2'),context());
  assert.equal(castle.openingCastle.applicablePositions,4);assert.equal(castle.openingCastle.optionalChosen,1);assert.equal(castle.openingCastle.kingSideChosen,1);assert.equal(castle.openingCastle.queenSideChosen,0);
  assert.equal(castle.openingCastle.unavailablePositions+castle.openingCastle.optionalPositions+castle.openingCastle.mandatoryPositions,4);
});

const stamped=(i,tc='300+0',month='01',color='white')=>`[Event "STYLE_PRIVATE_CANARY"]\n[White "${color==='white'?'Learner':'PRIVATE_OPPONENT_'+i}"]\n[Black "${color==='black'?'Learner':'PRIVATE_OPPONENT_'+i}"]\n[Date "2026.${month}.${String(i%28+1).padStart(2,'0')}"]\n[Round "${i}"]\n[WhiteElo "1500"]\n[BlackElo "1600"]\n[TimeControl "${tc}"]\n[Result "1/2-1/2"]\n\n1. e4 {[%clk 0:01:00]} e5 {[%clk 0:01:00]} 2. Nf3 {[%clk 0:00:59]} Nc6 {[%clk 0:00:59]} 3. Bc4 {[%clk 0:00:58]} Nf6 {[%clk 0:00:58]} 4. O-O {[%clk 0:00:57]} Bc5 {[%clk 0:00:57]} 1/2-1/2\n`;
test('archive style is opt-in, deterministic, bounded over the full filtered cohort and respects clock/phase scopes',()=>{
  const a=createCareerArchive(),jobToken=a.startLocal({player:'Learner',permitted:true}).jobToken;
  try{
    const pgn=Array.from({length:30},(_,i)=>stamped(i+1,i<15?'300+0':'600+0',i<15?'01':'02')).join('\n');
    a.appendPgn(jobToken,pgn);assert.equal(a.investigate(jobToken).styleEvidence,undefined);
    const report=a.investigate(jobToken,{focus:'style'}),s=report.styleEvidence;
    assert.equal(report.overall.games,30);assert.equal(s.coverage.selectedGames,30);assert.equal(s.coverage.replayedSampleGames,STYLE_LIMITS.games);
    assert.equal(s.coverage.sampledRoots,4*STYLE_LIMITS.games);assert.equal(s.coverage.gameRanksThinned,0);
    assert.deepEqual(s,a.investigate(jobToken,{focus:'style'}).styleEvidence);
    assert.equal(s.contextGroups.length,2);assert.deepEqual(new Set(s.contextGroups.map(g=>g.context.timeClass)),new Set(['blitz','rapid']));
    assert.ok(s.contextGroups.every(g=>g.context.color==='white'&&g.context.opponentRelativeBand==='100-to-199-higher'&&g.context.phase==='opening'));
    const filtered=a.investigate(jobToken,{focus:'style',filters:{timeClasses:['blitz'],color:'white'},phase:'opening',clockBand:'below',clockThresholdSeconds:60});
    assert.equal(filtered.overall.games,15);assert.equal(filtered.decisionScope.matchingArchiveDecisions,30);
    assert.deepEqual(filtered.styleEvidence.scope,{phase:'opening',clockBand:'below',clockThresholdSeconds:60});assert.equal(filtered.styleEvidence.coverage.sampledRoots,30); // 59 and 58s, not exactly 60 nor first unknown
    assert.equal(a.investigate(jobToken,{focus:'style',filters:{timeClasses:['blitz']},clockBand:'at-or-above'}).styleEvidence.coverage.sampledRoots,15);
    assert.equal(a.investigate(jobToken,{focus:'style',filters:{timeClasses:['blitz']},clockBand:'unknown'}).styleEvidence.coverage.sampledRoots,15);
    const noRoots=a.investigate(jobToken,{focus:'style',phase:'endgame'}).styleEvidence;
    assert.equal(noRoots.status,'insufficient-evidence');assert.equal(noRoots.coverage.sampledRoots,0);assert.equal(noRoots.overall.metrics.capture.optionalChoicePercentage,null);
    assert.doesNotMatch(JSON.stringify(report.styleEvidence),/PRIVATE_|Learner|\[White|positionFen|jobToken/);
    assert.deepEqual(spreadStyleIndices(100,4),[12,37,62,87]);
  }finally{a.close();}
});

test('unusually long legal games thin chronological sample ranks and enforce an explicit aggregate replay budget',()=>{
  // Authored deterministic legal walk; this is a cost/coverage fixture, not
  // a collection of real players or a chess-performance experiment.
  let pgn;
  for(let seed=1;seed<=32&&!pgn;seed++){
    let state=seed;const next=n=>{state=(Math.imul(state,1664525)+1013904223)>>>0;return state%n;};
    const replay=createReplay(DEFAULT_POSITION),line=[];
    while(line.length<178&&!replay.terminal()){
      const legal=replay.board.moves({verbose:true}).filter(m=>!m.san.endsWith('#')).sort((a,b)=>toUci(a).localeCompare(toUci(b)));
      if(!legal.length)break;const quiet=legal.filter(m=>!m.captured),pawns=quiet.filter(m=>m.piece==='p');
      const choices=Number(replay.board.fen().split(' ')[4])>60&&pawns.length?pawns:quiet.length&&next(5)!==0?quiet:legal;
      line.push(replay.play(toUci(choices[next(choices.length)])).san);
    }
    if(line.length===178&&replay.terminal()!=='checkmate')pgn=line.map((san,i)=>`${Math.floor(i/2)+1}${i%2?'...':'.'} ${san}`).join(' ')+' 1/2-1/2';
  }
  assert.ok(pgn);assert.equal(parsed(pgn).plies.length,178);
  const db=new DatabaseSync(':memory:');
  try{
    db.exec('CREATE TABLE career_archive_games(job TEXT,gkey TEXT,source TEXT,time_class TEXT,rated INTEGER,color TEXT,relative_rating INTEGER,half_moves INTEGER,played_at INTEGER,pgn TEXT,PRIMARY KEY(job,gkey))');
    const insert=db.prepare('INSERT INTO career_archive_games VALUES(?,?,?,?,?,?,?,?,?,?)');
    for(let i=0;i<24;i++)insert.run('fixture',String(i),'pgn','blitz',null,'white',null,178,i,pgn);
    const r=archiveStyleEvidence(db,{where:'job=?',params:['fixture'],selectedGames:24,selectedOwnMoves:24*89,phase:null,clockBand:null,clockThresholdSeconds:60});
    assert.equal(r.coverage.initialGameSample,24);assert.equal(r.coverage.requestedSampleGames,16);assert.equal(r.coverage.gameRanksThinned,8);
    assert.equal(r.coverage.replayedSampleGames,16);assert.equal(r.coverage.replayPlies,16*178);assert.ok(r.coverage.replayPlies<=STYLE_LIMITS.replayedPlies);
    assert.equal(r.coverage.sampledRoots,16*12);assert.equal(r.coverage.selectedGames,24);
  }finally{db.close();}
});

test('actual MCP and helper expose explicit style investigation without graphics or provider/engine requests',async t=>{
  const archive=createCareerArchive(),jobToken=archive.startLocal({player:'Learner',permitted:true}).jobToken;archive.appendPgn(jobToken,stamped(1));
  const unused=()=>{throw Error('Unexpected provider request.');};
  const helper=createPublicHistoryServer({careerArchive:archive,allowEngineEvidence:false,fetchCareerHistory:unused,buildCareerReport:unused});
  const jobs={start:unused,status:unused,cancel:unused,archiveStart:unused,archiveStatus:unused,archiveResume:unused,archiveRefresh:unused,archiveCancel:unused,archiveReport:unused,archiveDelete:unused,
    archiveInvestigate:async args=>{const r=await fetch('http://127.0.0.1:'+helper.address().port+'/career/archive/investigate',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(args)});assert.equal(r.status,200);return r.json();}};
  const service=createConsumerHttp({extension:createOvernightConsumerExtension({publicHistoryJobs:jobs}),requestsPerMinute:30});
  const client=new Client({name:'style-qualification',version:'1'}),listen=s=>new Promise((r,j)=>{s.once('error',j);s.listen(0,'127.0.0.1',r);}),close=s=>new Promise(r=>{s.close(r);s.closeAllConnections();});
  try{
    try{await listen(helper);await listen(service);}catch(e){if(['EPERM','EACCES'].includes(e.code)){t.skip('Loopback unavailable.');return;}throw e;}
    await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+service.address().port+'/mcp')));
    const tool=(await client.listTools()).tools.find(x=>x.name==='investigate_full_chess_history');assert.equal(tool._meta?.ui?.resourceUri,undefined);assert.ok(tool.inputSchema.properties.focus.enum.includes('style'));
    const r=await client.callTool({name:'investigate_full_chess_history',arguments:{jobToken,focus:'style',clockBand:'below',clockThresholdSeconds:60}});
    assert.ok(!r.isError,JSON.stringify(r));assert.equal(r.structuredContent.styleEvidence.coverage.sampledRoots,2);assert.equal(r.structuredContent.engine.available,false);
    const text=r.content[0].text;assert.match(text,/Observed choice sample: 2 sampled decisions/);assert.match(text,/Opening castling: 1\/1/);assert.match(text,/not a random-human baseline or skill/);assert.doesNotMatch(text,/PRIVATE_OPPONENT_|STYLE_PRIVATE_CANARY/);
    assert.ok(!r.structuredContent.visualReceipt);assert.equal((await client.callTool({name:'investigate_full_chess_history',arguments:{jobToken,focus:'identity-classifier'}})).isError,true);
  }finally{await client.close();if(service.listening)await close(service);if(helper.listening)await close(helper);else archive.close();}
});

test('private style replay has one globally spaced admission without consuming ordinary archive availability',async t=>{
  const a=createCareerArchive(),jobToken=a.startLocal({player:'Learner',permitted:true}).jobToken;a.appendPgn(jobToken,stamped(1));
  const other=a.startLocal({player:'Learner',permitted:true}).jobToken;a.appendPgn(other,stamped(2));
  let now=0;const unused=()=>{throw Error('unexpected provider request');};
  const helper=createPublicHistoryServer({careerArchive:a,fetchCareerHistory:unused,buildCareerReport:unused,now:()=>now});
  try{await new Promise((r,j)=>{helper.once('error',j);helper.listen(0,'127.0.0.1',r);});}catch(e){await a.close();if(['EPERM','EACCES'].includes(e.code)){t.skip('Loopback unavailable');return;}throw e;}
  t.after(()=>new Promise(r=>{helper.close(r);helper.closeAllConnections();}));
  const call=(action,args)=>fetch('http://127.0.0.1:'+helper.address().port+'/career/archive/'+action,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(args)});
  assert.equal((await call('investigate',{jobToken:'x'.repeat(43),focus:'style'})).status,404); // unknown token cannot consume style slot
  assert.equal((await call('investigate',{jobToken,focus:'style'})).status,200);
  const busy=await call('investigate',{jobToken:other,focus:'style'});assert.equal(busy.status,429);assert.equal(busy.headers.get('retry-after'),'10');
  const wait=await busy.json();assert.equal(wait.kind,'career-style-wait');assert.equal(wait.status,'rate-limited');assert.equal(wait.retryAfterSeconds,10);assert.equal(wait.styleEvidence,undefined);
  assert.equal((await call('investigate',{jobToken,focus:'overview'})).status,200);assert.equal((await call('report',{jobToken})).status,200);assert.equal((await call('status',{jobToken})).status,200);
  now=9999;const still=await call('investigate',{jobToken,focus:'style'});assert.equal(still.status,429);assert.equal(still.headers.get('retry-after'),'1');
  now=10000;assert.equal((await call('investigate',{jobToken:other,focus:'style'})).status,200);
});

test('private Unix client translates only the typed style cooldown to an honest retry response',async t=>{
  const a=createCareerArchive(),jobToken=a.startLocal({player:'Learner',permitted:true}).jobToken;a.appendPgn(jobToken,stamped(1));
  const dir=mkdtempSync(join(tmpdir(),'style-unix-')),socketPath=join(dir,'helper.sock');
  const unused=()=>{throw Error('unexpected provider request');};
  const helper=createPublicHistoryServer({careerArchive:a,fetchCareerHistory:unused,buildCareerReport:unused,now:()=>0});
  try{await new Promise((r,j)=>{helper.once('error',j);helper.listen(socketPath,r);});}catch(e){await a.close();rmSync(dir,{recursive:true,force:true});if(['EPERM','EACCES'].includes(e.code)){t.skip('Unix socket unavailable in this environment');return;}throw e;}
  t.after(async()=>{await new Promise(r=>{helper.close(r);helper.closeAllConnections();});rmSync(dir,{recursive:true,force:true});});
  const client=createPublicHistoryJobClient({socketPath,allowArchive:true});
  assert.equal((await client.archiveInvestigate({jobToken,focus:'style'})).styleEvidence.coverage.sampledRoots,4);
  const wait=await client.archiveInvestigate({jobToken,focus:'style'});assert.equal(wait.kind,'career-style-wait');assert.equal(wait.retryAfterSeconds,10);assert.equal(wait.styleEvidence,undefined);
  assert.match(wait.summary,/No new style sample was run/);assert.ok((await client.archiveReport({jobToken})).overall.games===1);
});

test('real local CLI accepts the same style focus and scoped archive',t=>{
  const dir=mkdtempSync(join(tmpdir(),'style-cli-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const entry=fileURLToPath(new URL('../bin/openchess.mjs',import.meta.url)),env={...process.env,OPENCHESS_DB:join(dir,'player.sqlite')};
  const run=(tool,args)=>{const r=spawnSync(process.execPath,[entry,tool,'-'],{env,input:JSON.stringify(args),encoding:'utf8',timeout:20000});assert.equal(r.status,0,r.stderr);return JSON.parse(r.stdout);};
  const jobToken=run('start_pgn_career_archive',{player:'Learner',permitted:true}).jobToken;
  run('append_pgn_career_archive',{jobToken,pgn:stamped(1),permitted:true});
  const r=run('investigate_full_chess_history',{jobToken,focus:'style',phase:'opening'});
  assert.equal(r.styleEvidence.coverage.sampledRoots,4);assert.equal(r.styleEvidence.overall.metrics.openingCastle.optionalChosen,1);
});
