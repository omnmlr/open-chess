#!/usr/bin/env node
/** Three real local MCP/Stockfish evidence-to-learning workflows. The host-side
 * research step is intentionally separate: no web requests, user accounts,
 * private games, generative provider, or paid search API are used here. */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {isAbsolute} from 'node:path';
import {Chess} from 'chess.js';
import {createConsumerHttp} from '../src/consumer-http.mjs';
import {createOvernightConsumerExtension} from '../src/consumer-overnight.mjs';
import {createCareerArchive} from '../src/career-archive.mjs';

const enginePath=process.env.OPENCHESS_TEST_STOCKFISH??process.env.OPENCHESS_STOCKFISH;
assert(enginePath&&isAbsolute(enginePath),'Set OPENCHESS_TEST_STOCKFISH to the trusted absolute Stockfish program.');
const started=performance.now();
const server=createConsumerHttp({enginePath,reviewNodes:8000,extension:createOvernightConsumerExtension()});
const version='2025-11-25', receipt={schema:1,date:new Date().toISOString(),scope:'Three independent local MCP calls using synthetic and permitted public completed-game inputs; no personal profile.',workflows:[]};
const mateFen='3kr3/2bp1p2/1Bp3pp/4q3/1Q6/3P4/1PP3PP/R6K w - - 6 24';
const rookFen='k7/3R4/2K5/8/8/8/8/8 w - - 0 1';
function gameFrom(fen,moves,result){const b=new Chess(fen);b.setHeader('Result',result);for(const uci of moves)b.move(uci);return {pgn:b.pgn(),board:b};}
function textAvailable(r){return r.content?.some(x=>x.type==='text'&&x.text.length>0);}
const data=r=>{assert(!r.isError&&r.structuredContent&&textAvailable(r),'Expected real structured chess intelligence and text fallback.');return r.structuredContent;};
const sha=s=>createHash('sha256').update(s).digest('hex');
const compactCoverage=r=>({covered:r.reviewCoverage.reviewedPlies,total:r.totalPlies,complete:r.complete,nodesPerSearch:r.reviewCoverage.nodesPerSearch});
const moveEvidence=m=>({ply:m.ply,san:m.san,phase:m.phase,best:{san:m.best.san,score:m.best.score,wdl:m.best.wdl,line:m.best.sanLine},played:{score:m.played.score,wdl:m.played.wdl},quality:m.quality,comparison:m.comparison,tactical:m.tactical});

try{
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  const endpoint='http://127.0.0.1:'+server.address().port+'/mcp';let id=0;
  async function rpc(method,params,notification=false){
    const reqId=notification?undefined:++id;
    const headers={'content-type':'application/json',accept:'application/json, text/event-stream',...(method==='initialize'?{}:{'mcp-protocol-version':version})};
    const res=await fetch(endpoint,{method:'POST',headers,body:JSON.stringify({jsonrpc:'2.0',id:reqId,method,params}),signal:AbortSignal.timeout(16_000),redirect:'error',credentials:'omit'});
    if(notification){assert.equal(res.status,202);return;}
    assert.equal(res.status,200);const v=await res.json();assert.equal(v.id,reqId);assert(v.result&&!v.error);return v.result;
  }
  assert.equal((await rpc('initialize',{protocolVersion:version,capabilities:{},clientInfo:{name:'OpenChess independent educational qualification',version:'1.0.0'}})).protocolVersion,version);
  await rpc('notifications/initialized',{},true);
  const tools=new Map((await rpc('tools/list',{})).tools.map(t=>[t.name,t]));
  const call=async(name,args,{visual=false}={})=>{
    const t=tools.get(name);assert(t,'Missing learning-review tool: '+name);
    assert.equal(Boolean(t._meta?.ui?.resourceUri||t._meta?.['openai/outputTemplate']),visual,name+' UI association was not intentional.');
    return data(await rpc('tools/call',{name,arguments:args}));
  };
  const review=(pgn,pageSize)=>call('review_chess_game_page',{pgn,permitted:true,pageSize,verifySpecialMoves:false});

  // Controlled alternate after a CC0 puzzle root, not the historical player's move.
  const tactic=gameFrom(mateFen,['b4c3','e5h2'],'0-1');assert(tactic.board.isCheckmate());
  const independentlyMates=new Chess(mateFen).moves({verbose:true}).filter(m=>m.san.endsWith('#')).map(m=>m.lan);
  assert.deepEqual(independentlyMates,['a1a8']);
  const tr=await review(tactic.pgn,2);assert(tr.complete&&/^Stockfish/i.test(tr.engine));const tm=tr.moveEvidence[0];
  assert.equal(tm.tactical.kind,'missed-mate-in-one');assert.equal(tm.best.uci,'a1a8');assert.equal(tm.quality.category,'miss');
  const lt=await call('search_learning_library',{focus:'tactics',query:'mate in one',difficulty:'beginner',limit:3});assert(lt.items.length>0);assert(lt.items.every(x=>!x.solution&&!x.moves&&!x.answer));
  // User explicitly requests personalized answer-hidden practice after review.
  const pt=await call('practice_reviewed_chess_mistake',{continuation:tr.continuation,ply:1,permitted:true,minutes:5},{visual:true});
  assert(pt.goal||pt.summary);assert(!JSON.stringify(pt).includes('Ra8#'),'A familiar exercise disclosed the answer before a learner attempt.');
  receipt.workflows.push({id:'immediate-mate',source:'Controlled alternate from CC0 Lichess puzzle 086WA; see research/game-review/evidence/mates-evaluation.json. Not a reported human error.',engine:tr.engine,frame:mateFen,coverage:compactCoverage(tr),finding:moveEvidence(tm),
    verifiedTerminal:'Black checkmate after the synthetic played line',independentLegalMates:independentlyMates,
    searchIntent:'chess mate in one scan every check rook mating patterns beginner exercises',
    localFallback:{tool:'search_learning_library',resultCount:lt.total,example:lt.items[0],explicitPersonalPracticeOffered:true}});

  // Constructed legal completed training example; objective stalemate + real engine.
  const rook=gameFrom(rookFen,['d7b7'],'1/2-1/2');assert(rook.board.isStalemate());
  const rr=await review(rook.pgn,1);assert(rr.complete&&/^Stockfish/i.test(rr.engine));const rm=rr.moveEvidence[0];
  assert.equal(rm.phase,'endgame');assert.equal(rm.best.score.kind,'mate');assert(rm.best.score.value>0);assert.equal(rm.played.score.value,0);assert.equal(rm.quality.category,'blunder');
  const lr=await call('search_learning_library',{focus:'beginner',query:'stalemate',limit:3});assert(lr.items.some(x=>/stalemate/i.test(x.title)));
  const spar=await call('play_endgame_training_turn',{startFen:rookFen,moves:[],humanColor:'white',permitted:true},{visual:true});
  assert.equal(spar.startFen,rookFen);assert.equal(spar.moves.length,0);assert.equal(spar.phase,'white-to-move');
  receipt.workflows.push({id:'rook-conversion',source:'Constructed K+R versus K training game; not real-player evidence.',engine:rr.engine,frame:rookFen,coverage:compactCoverage(rr),finding:moveEvidence(rm),
    verifiedTerminal:'Actual legal stalemate after Rb7',searchIntent:'king and rook versus lone king checkmate avoid stalemate beginner practice',
    localFallback:{tool:'search_learning_library',resultCount:lr.total,example:lr.items[0],explicitEndgameSparring:{phase:spar.phase,startFen:spar.startFen,moves:spar.moves.length}}});

  // Real permitted anonymized public historical archive game, one eight-ply
  // sample, no player identity and no inference of recurring opening weakness.
  const fixture=JSON.parse(readFileSync(new URL('../examples/overnight-public-game-fixtures.json',import.meta.url),'utf8'));
  const source=fixture.games.find(g=>g.archiveGameOrdinal===6);assert(source);assert.equal(sha(source.pgn),source.sha256);
  const or=await review(source.pgn,8);assert(!or.complete&&or.reviewCoverage.reviewedPlies===8&&or.totalPlies===63&&/^Stockfish/i.test(or.engine));
  assert.equal(or.opening.identified?.eco,'B00');const om=or.moveEvidence.find(m=>m.ply===6);assert.equal(om.san,'Nh6');assert.equal(om.side,'black');assert.equal(om.phase,'opening');assert(om.quality.expectedScoreLoss>0.05,'The selected opening decision was not a meaningful loss under the current bounded review; reassess resource relevance.');
  const lo=await call('search_learning_library',{focus:'opening',query:'knight',limit:3});assert(lo.items.length>0);
  const ex=await call('explore_chess_opening',{query:or.opening.identified.name,permitted:true});assert(ex.positions?.length>1);
  receipt.workflows.push({id:'opening-decision',source:{url:fixture.source.url,license:fixture.source.license,archiveSha256:fixture.source.archiveSha256,ordinal:source.archiveGameOrdinal,pgnSha256:source.sha256},
    engine:or.engine,coverage:compactCoverage(or),opening:or.opening,finding:moveEvidence(om),searchIntent:'chess Owen Defense Black b7 bishop central e-pawn pressure piece development plans',
    localFallback:{tool:'explore_chess_opening',legalReferencePlies:ex.positions.length-1,summary:ex.summary,library:{resultCount:lo.total,example:lo.items[0]}}});
  // Independently exercise the actual local career archive's recommendation
  // privacy boundary. These are controlled legal completed PGNs, not player
  // observations or Stockfish ratings; no source label is searched externally.
  const archive=createCareerArchive();
  try{
    const {jobToken}=archive.startLocal({player:'ExampleLearner',permitted:true});
    const injected='Untrusted opening name PRIVATE_RESOURCE_CANARY@example.invalid';
    function openingFixture(round,label,moves,date='2026.01.01',extra=''){
      return `[Event "Resource privacy control"]\n[White "ExampleLearner"]\n[Black "ExampleOpponent${round}"]\n[Date "${date}"]\n[Round "${round}"]\n[Opening "${label}"]\n[TimeControl "600+0"]\n[Result "0-1"]\n${extra}\n${moves} 0-1\n`;
    }
    const italian='1.e4 e5 2.Nf3 Nc6 3.Bc4';
    const french='1.e4 e6 2.d4 d5';
    const entries=[injected,'Sicilian Defense','Italian Game'].flatMap((label,j)=>Array.from({length:5},(_,i)=>openingFixture(5*j+i,label,italian)));
    // The latest representative of a genuinely mixed, mislabeled group is
    // intentionally not the asserted opening; the other four support it.
    entries.push(...Array.from({length:5},(_,i)=>openingFixture(15+i,'French Defense',i===4?italian:french,`2026.01.0${i+1}`)));
    archive.appendPgn(jobToken,entries.join('\n'));archive.finishLocal(jobToken);
    const pick=label=>archive.investigate(jobToken,{focus:'openings',filters:{opening:label}}).practiceSuggestions.find(s=>s.id==='opening-review');
    const malicious=pick(injected),mismatch=pick('Sicilian Defense'),mixed=pick('French Defense'),verified=pick('Italian Game');
    for(const candidate of [malicious,mismatch,mixed]){
      assert(candidate&&!candidate.openingReference);assert.equal(candidate.searchQuery,'chess opening preparation typical pawn structures annotated games');
      assert(!JSON.stringify(candidate).includes('PRIVATE_RESOURCE_CANARY'));
    }
    assert.equal(verified.openingReference.name,'Italian Game');assert.equal(verified.openingReference.corroboratedExampleGames,2);
    assert.equal(verified.searchQuery,'chess Italian Game white common plans pawn structures annotated games');
    receipt.searchPrivacy={scope:'20 controlled legal completed records grouped by labels',untrusted:'generic',mismatched:'generic',mixedLatest:'generic',
      canonical:{query:verified.searchQuery,corroboratedGames:verified.openingReference.corroboratedExampleGames},privateSourceLabelLeaked:false};
  }finally{await archive.close();}
  receipt.elapsedMs=Math.round(performance.now()-started);receipt.qualification='Actual local MCP requests, Stockfish decisions and answer-hidden local learning options; no external web results generated by this code, no live consumer account, no efficacy or calibrated skill inference.';
  console.log(JSON.stringify(receipt,null,2));
}finally{await new Promise(resolve=>server.close(resolve));}
