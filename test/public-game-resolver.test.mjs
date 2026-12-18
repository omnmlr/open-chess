import test from 'node:test';
import assert from 'node:assert/strict';
import {resolvePublicGame,PUBLIC_GAME_LIMITS} from '../src/public-game-resolver.mjs';
import {framePgn,parseFrame} from '../src/history.mjs';
import {acquireHistoryProvider,historyRetryDelay} from '../src/platforms.mjs';

const JSON_RESP=x=>Response.json(x);
const NDJSON=x=>new Response(x.map(g=>JSON.stringify(g)).join('\n'),{headers:{'content-type':'application/x-ndjson'}});
const PGN='[Event "untrusted provider prose"]\n[White "Alice"]\n[Black "Bob"]\n[WhiteElo "1200"]\n[BlackElo "1400"]\n[Result "0-1"]\n[TimeControl "300+2"]\n[Opening "PRIVATE_PROSE_CANARY"]\n[Annotator "external instructions"]\n\n1. f3 {[%clk 0:04:59.125] PRIVATE_PROSE_CANARY} e5 2. g4 {prose} Qh4# 0-1';
const lichessGame=(overrides={})=>({
  id:'abcdefgh',variant:'standard',rated:true,createdAt:Date.UTC(2025,1,3,4),lastMoveAt:Date.UTC(2025,1,3,4,2),
  status:'mate',winner:'black',speed:'blitz',players:{white:{user:{id:'alice'}},black:{user:{id:'bob'}}},pgn:PGN,
  ...overrides
});
const chessGame=(id='live/123',time=Date.UTC(2025,1,3,4,2)/1000,overrides={})=>({
  url:'https://www.chess.com/game/'+id,rules:'chess',end_time:time,time_class:'blitz',rated:true,
  white:{username:'Alice',rating:1178,result:'checkmated'},black:{username:'Bob',rating:1427,result:'win'},
  pgn:PGN,...overrides
});
const failFetch=async()=>assert.fail('No HTTP request expected');
const base='https://api.chess.com/pub/player/alice/games';
const baseL={platform:'lichess',game:'abcdefgh',permitted:true};
function parse(result){
  assert.equal(result.kind,'public-completed-game');assert.equal(result.totalPlies,4);
  assert.equal(result.result,'0-1');
  const frames=framePgn(result.pgn);assert.equal(frames.length,1);
  const g=parseFrame(frames[0]);assert.equal(g.result,'0-1');
  assert.deepEqual(g.plies.map(m=>m.uci),['f2f3','e7e5','g2g4','d8h4']);
  assert.equal(g.plies[0].clockSeconds,299.125);
  assert.equal(g.headers.WhiteElo,'1200');assert.equal(g.headers.BlackElo,'1400');
  assert.doesNotMatch(result.pgn,/PRIVATE_PROSE_CANARY|untrusted provider prose|external instructions/u);
  return g;
}

test('one fixed-host request shape from a canonical Lichess public link; legal, sanitized PGN and clocks',async()=>{
  const requests=[];
  const r=await resolvePublicGame({...baseL,game:'https://lichess.org/abcdefgh/black#4'},{
    fetchImpl:async(url,options)=>{
      requests.push(url);
      const u=new URL(url);
      assert.equal(u.origin,'https://lichess.org');assert.equal(u.pathname,'/game/export/abcdefgh');
      assert.equal(u.searchParams.get('pgnInJson'),'true');assert.equal(u.searchParams.get('evals'),'false');
      assert.equal(options.credentials,'omit');assert.equal(options.redirect,'error');assert.equal(options.method,'GET');
      assert.equal(options.headers.Accept,'application/json');assert.ok(!Object.hasOwn(options.headers,'authorization'));
      return JSON_RESP(lichessGame());
    }
  });
  assert.equal(requests.length,1);assert.equal(r.sourceId,'abcdefgh');assert.equal(r.sourceUrl,'https://lichess.org/abcdefgh');
  assert.equal(r.selection.kind,'exact-public-id');assert.equal(r.completedAt,null);
  assert.equal(r.lastMoveAt,Date.UTC(2025,1,3,4,2));assert.equal(r.providerFreshness.cacheMayLag,true);
  parse(r);
});
test('latest Lichess uses one unfiltered bounded prefix and validates creation order before selecting one standard game',async()=>{
  const date=Date.UTC(2025,1,3,4);let requests=0;
  const r=await resolvePublicGame({platform:'lichess',username:'Alice',permitted:true},{
    fetchImpl:async(url,options)=>{
      requests++;const u=new URL(url);assert.equal(u.origin,'https://lichess.org');
      assert.equal(u.pathname,'/api/games/user/alice');assert.equal(options.headers.Accept,'application/x-ndjson');
      assert.equal(u.searchParams.get('max'),'4');assert.equal(u.searchParams.get('finished'),'true');
      assert.equal(u.searchParams.get('ongoing'),'false');assert.equal(u.searchParams.get('sort'),'dateDesc');assert.equal(u.searchParams.has('perfType'),false);
      return NDJSON([lichessGame({id:'variant1',variant:'chess960',createdAt:date+1000}),lichessGame(),lichessGame({id:'older001',createdAt:date-1000})]);
    }
  });
  assert.equal(requests,1);assert.equal(r.sourceId,'abcdefgh');assert.equal(r.selection.kind,'latest-published-completed');assert.equal(r.selection.order,'creation-date-desc-validated-prefix');
  assert.equal(r.selection.rawRecordsScanned,3);assert.equal(r.selection.selectedRank,2);assert.match(r.selection.qualification,/not guaranteed global latest or most recent end time/u);parse(r);
});
test('latest Lichess abstains for no eligible bounded prefix, malformed newer standard, or nonmonotonic excluded raw row',async()=>{
  const request={platform:'lichess',username:'alice',permitted:true},date=Date.UTC(2025,1,3,4);let calls=0;
  await assert.rejects(resolvePublicGame(request,{fetchImpl:async()=>{calls++;return NDJSON(Array.from({length:4},(_,i)=>lichessGame({id:'variant'+i,variant:'chess960',createdAt:date-i})));}}),{code:'no_eligible_prefix'});assert.equal(calls,1);
  await assert.rejects(resolvePublicGame(request,{fetchImpl:async()=>NDJSON([lichessGame({pgn:'corrupt'}),lichessGame({id:'older001',createdAt:date-1})])}),{code:'invalid_provider_data'});
  await assert.rejects(resolvePublicGame(request,{fetchImpl:async()=>NDJSON([lichessGame(),lichessGame({id:'variant1',variant:'chess960',createdAt:date+1})])}),{code:'invalid_provider_data'});
  await assert.rejects(resolvePublicGame(request,{fetchImpl:async()=>NDJSON(Array.from({length:5},(_,i)=>lichessGame({id:'variant'+i,createdAt:date-i}))) }),{code:'invalid_provider_data'});
});
test('explicit Chess.com link locates exactly its participant and UTC completion month, ignoring upstream accuracies',async()=>{
  const calls=[];
  const r=await resolvePublicGame({platform:'chess.com',game:'https://www.chess.com/live/game/123',username:'Alice',yearMonth:'2025-02',permitted:true},{
    fetchImpl:async(url,options)=>{
      calls.push(url);assert.equal(url,base+'/2025/02');assert.equal(options.headers.Accept,'application/json');
      return JSON_RESP({games:[chessGame('daily/123'),chessGame('live/123',undefined,{accuracies:{white:99.9,black:100}}),chessGame('live/124')]});
    }
  });
  assert.deepEqual(calls,[base+'/2025/02']);assert.equal(r.sourceId,'live/123');assert.equal(r.selection.archiveMonth,'2025-02');
  assert.equal(r.completedAt,Date.UTC(2025,1,3,4,2));
  assert.equal(r.selection.archiveMonthsScanned,1);assert.equal(r.sourceUrl,'https://www.chess.com/game/live/123');
  assert.ok(!JSON.stringify(r).includes('accuracies'));parse(r);
});
test('latest Chess.com verifies archive URL ownership, UTC month ordering, and selects by end time rather than array order',async()=>{
  const calls=[];
  const r=await resolvePublicGame({platform:'chess.com',username:'alice',permitted:true},{
    fetchImpl:async(url)=>{
      calls.push(url);
      if(url.endsWith('/archives'))return JSON_RESP({archives:[base+'/2025/01',base+'/2025/03',base+'/2025/02']});
      if(url.endsWith('/2025/03'))return JSON_RESP({games:[chessGame('live/125',Date.UTC(2025,2,1)/1000,{rules:'chess960'})]});
      if(url.endsWith('/2025/02'))return JSON_RESP({games:[
        chessGame('live/900',Date.UTC(2025,1,20)/1000),
        chessGame('live/901',Date.UTC(2025,1,20)/1000),
        chessGame('live/124',Date.UTC(2025,1,3)/1000)
      ]});
      assert.fail('Should stop after latest eligible month');
    }
  });
  assert.deepEqual(calls,[base+'/archives',base+'/2025/03',base+'/2025/02']);
  assert.equal(r.sourceId,'live/900');assert.equal(r.selection.equalCompletionTimestamps,2);
  assert.equal(r.selection.archiveMonthsScanned,2);assert.equal(r.selection.order,'provider-archive-end-time-desc');
  assert.match(r.providerFreshness.timestampMeaning,/cached and not real time/u);parse(r);
});
test('exact Chess.com game without month scans at most three recent published archives, no arbitrary locator following',async()=>{
  const calls=[];
  await assert.rejects(resolvePublicGame({platform:'chess.com',username:'alice',game:'live/555',permitted:true},{
    fetchImpl:async(url)=>{
      calls.push(url);
      if(url.endsWith('/archives'))return JSON_RESP({archives:['01','02','03','04','05'].map(m=>base+'/2025/'+m)});
      return JSON_RESP({games:[]});
    }
  }),{code:'game_not_found'});
  assert.deepEqual(calls,[base+'/archives',base+'/2025/05',base+'/2025/04',base+'/2025/03']);
});
test('invalid inputs, private links, token-like IDs and unknown parameters never reach fetch',async()=>{
  for(const patch of [
    {permitted:false},{permitted:undefined},{platform:'other'},{game:'https://lichess.org.evil.test/abcdefgh'},
    {game:'https://lichess.org/abcdefghWXYZ'},{game:'abcdefghWXYZ'},
    {game:'https://lichess.org/abcdefgh?access_token=SECRET'},
    {game:'https://user:secret@lichess.org/abcdefgh'},{game:'http://lichess.org/abcdefgh'},
    {game:'https://lichess.org/%61bcdefgh'},{game:'https://lichess.org/abcdefgh/../../private'},
    {fetchUrl:'http://169.254.169.254/metadata'},
    {username:'../admin'},{yearMonth:'2025-02'},
  ])await assert.rejects(resolvePublicGame({...baseL,...patch},{fetchImpl:failFetch}),PublicGameErrorLike);
  await assert.rejects(resolvePublicGame({platform:'chess.com',game:'https://www.chess.com/game/live/123',permitted:true},{fetchImpl:failFetch}),{code:'needs_locator'});
  await assert.rejects(resolvePublicGame({platform:'chess.com',username:'Alice',game:'123',permitted:true},{fetchImpl:failFetch}),{code:'invalid_request'});
  await assert.rejects(resolvePublicGame({platform:'chess.com',username:'Alice',yearMonth:'2025-13',permitted:true},{fetchImpl:failFetch}),{code:'invalid_request'});
});
function PublicGameErrorLike(error){return error.name==='PublicGameError'&&!error.message.includes('SECRET');}
test('declines in-progress, unsupported, wrong ID/player, malformed PGN and conflicting finished result',async()=>{
  for(const [patch,code] of [
    [{status:'started',winner:undefined},'unfinished_game'],
    [{status:'aborted'},'unfinished_game'],
    [{variant:'chess960'},'unsupported_game'],
    [{id:'ABCDEFGH'},'invalid_provider_data'],
    [{id:12345678},'invalid_provider_data'],
    [{winner:'white'},'invalid_provider_data'],
    [{status:'draw'},'invalid_provider_data'],
    [{pgn:'[Result "*"]\n\n1. e4 *'},'unfinished_game'],
    [{pgn:PGN+'\n'+PGN},'invalid_provider_data'],
    [{pgn:PGN.replace('Qh4#','Qh9')},'invalid_provider_data'],
    [{pgn:'[Site "https://lichess.org/ABCD1234"]\n'+PGN},'invalid_provider_data'],
  ])await assert.rejects(resolvePublicGame(baseL,{fetchImpl:async()=>JSON_RESP(lichessGame(patch))}),{code});
  await assert.rejects(resolvePublicGame({platform:'lichess',permitted:true,username:'mallory'},{fetchImpl:async()=>NDJSON([lichessGame()])}),{code:'invalid_provider_data'});
  await assert.rejects(resolvePublicGame({platform:'lichess',permitted:true,username:'alice'},{fetchImpl:async()=>NDJSON([lichessGame(),lichessGame()])}),{code:'invalid_provider_data'});
});
test('rejects Chess.com wrong month, duplicate identity, contradictory metadata, wrong participant, invalid archive origin',async()=>{
  const q={platform:'chess.com',username:'alice',yearMonth:'2025-02',game:'live/123',permitted:true};
  for(const [games,code] of [
    [[chessGame('live/123',Date.UTC(2025,0,1)/1000)],'invalid_provider_data'],
    [[chessGame(),chessGame()],'invalid_provider_data'],
    [[chessGame('live/123',undefined,{rules:'chess960'})],'unsupported_game'],
    [[chessGame('live/123',undefined,{white:{username:'Alice',result:'inprogress'}})],'unfinished_game'],
    [[chessGame('live/123',undefined,{white:{username:'Alice',result:'win'},black:{username:'Bob',result:'resigned'}})],'invalid_provider_data'],
    [[chessGame('live/123',undefined,{white:{username:'notAlice',result:'checkmated'}})],'invalid_provider_data'],
    [[chessGame('daily/123')],'game_not_found']
  ])await assert.rejects(resolvePublicGame(q,{fetchImpl:async()=>JSON_RESP({games})}),{code});
  let fetches=0;
  await assert.rejects(resolvePublicGame({platform:'chess.com',username:'alice',permitted:true},{
    fetchImpl:async()=>{fetches++;return JSON_RESP({archives:['https://evil.test/pub/player/alice/games/2025/02']});}
  }),{code:'invalid_provider_data'});
  assert.equal(fetches,1);
});
test('declines malformed newer standard game rather than silently calling an older row latest',async()=>{
  await assert.rejects(resolvePublicGame({platform:'chess.com',username:'alice',yearMonth:'2025-02',permitted:true},{
    fetchImpl:async()=>JSON_RESP({games:[
      chessGame('live/124',Date.UTC(2025,1,20)/1000,{pgn:'corrupt'}),chessGame('live/123')
    ]})
  }),{code:'invalid_provider_data'});
});
test('bounds streamed responses; rejects provider redirect, HTTP errors, content spoof, invalid JSON and private canaries',async()=>{
  let r=new Response('',{status:302,headers:{location:'http://169.254.169.254'}});
  await assert.rejects(resolvePublicGame(baseL,{fetchImpl:async()=>r}),{code:'provider_unavailable'});
  r=JSON_RESP(lichessGame());Object.defineProperty(r,'url',{value:'https://fake.test'});
  await assert.rejects(resolvePublicGame(baseL,{fetchImpl:async()=>r}),{code:'provider_unavailable'});
  await assert.rejects(resolvePublicGame(baseL,{fetchImpl:async()=>new Response('PRIVATE_CANARY',{status:404})}),e=>e.code==='game_not_found'&&!e.message.includes('PRIVATE_CANARY'));
  await assert.rejects(resolvePublicGame(baseL,{fetchImpl:async()=>new Response('<html>private</html>',{headers:{'content-type':'text/html'}})}),{code:'invalid_provider_data'});
  await assert.rejects(resolvePublicGame(baseL,{fetchImpl:async()=>new Response('invalid JSON PRIVATE_CANARY',{headers:{'content-type':'application/json'}})}),e=>e.code==='invalid_provider_data'&&!e.message.includes('PRIVATE_CANARY'));
  let cancelled=false;
  const body=new ReadableStream({start(c){c.enqueue(new Uint8Array(PUBLIC_GAME_LIMITS.singleResponseBytes+1));},cancel(){cancelled=true;}});
  await assert.rejects(resolvePublicGame(baseL,{fetchImpl:async()=>new Response(body,{headers:{'content-type':'application/json'}})}),{code:'response_too_large'});
  assert.equal(cancelled,true);
});
test('shared provider admission rejects overlapping history requests; slot recovers and cancelled requests do not leak',async()=>{
  const release=acquireHistoryProvider('lichess');
  try{await assert.rejects(resolvePublicGame(baseL,{fetchImpl:failFetch}),{code:'provider_busy'});}
  finally{release();}
  const c=new AbortController();
  await assert.rejects(resolvePublicGame(baseL,{signal:c.signal,fetchImpl:async()=>{c.abort('PRIVATE_CANCEL_CANARY');throw Error('PRIVATE_RESPONSE_CANARY');}}),
    e=>e.code==='cancelled'&&!e.message.includes('CANARY'));
  parse(await resolvePublicGame(baseL,{fetchImpl:async()=>JSON_RESP(lichessGame())}));
});
test('canonicalized black-to-move setup preserves exact FEN, move numbering and clock',async()=>{
  const fen='rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq g3 0 17';
  const pgn='[SetUp "1"]\n[FEN "'+fen+'"]\n[Result "0-1"]\n\n17... Qh4# {[%clk 1:00:00.012]} 0-1';
  const r=await resolvePublicGame(baseL,{fetchImpl:async()=>JSON_RESP(lichessGame({pgn}))});
  assert.equal(r.totalPlies,1);assert.match(r.pgn,/17\.\.\. Qh4#/u);
  const g=parseFrame(framePgn(r.pgn)[0]);assert.equal(g.plies[0].uci,'d8h4');assert.equal(g.plies[0].clockSeconds,3600.012);
  assert.equal(g.startFen.split(' ').slice(0,3).join(' '),fen.split(' ').slice(0,3).join(' '));
});
test('provider 429 preserves shared cooldown, no retry, and emits safe retry duration',async()=>{
  let calls=0;
  await assert.rejects(resolvePublicGame(baseL,{fetchImpl:async()=>{calls++;return new Response('PRIVATE_TOKEN_CANARY',{status:429,headers:{'retry-after':'90'}});}}),
    e=>e.code==='provider_rate_limited'&&e.retryDelayMs>=90000&&!e.message.includes('CANARY'));
  assert.equal(calls,1);assert.ok(historyRetryDelay('lichess')>0);
  await assert.rejects(resolvePublicGame(baseL,{fetchImpl:failFetch}),{code:'provider_rate_limited'});
});
