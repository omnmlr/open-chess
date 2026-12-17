import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createLichessBotSession,LichessBotStateError} from '../src/lichess-bot-state.mjs';

const plan={gameId:'Abcd1234',owner:'Bot-White',peer:'Bot-Black',seat:'white',initialMs:900000,incrementMs:10000,assistance:'unassisted'};
const fullId='Abcd1234ZYXW', marker='untrusted clue';
const providerState=(moves='',other={})=>({type:'gameState',moves,wtime:899900,btime:898200,winc:10000,binc:10000,status:'started',...other});
const full=(state=providerState(),other={})=>({type:'gameFull',id:plan.gameId,variant:{key:'standard'},rated:false,
 white:{id:'bot-white',title:'BOT',name:marker},black:{id:'bot-black',title:'BOT'},initialFen:'startpos',
 clock:{initial:900000,increment:10000},createdAt:12345,state,fullId,...other});
const throws=(code)=>error=>error instanceof LichessBotStateError&&error.code===code;

test('verified initial identity and raw remote clocks, no secret ids/chat/metadata or legality help in unassisted mode',()=>{
  let t=1000;
  const s=createLichessBotSession(plan,{now:()=>t});
  const gen=s.begin();
  assert.throws(()=>s.prepareMove('e2e4'),throws('STALE'));
  assert.equal(s.observe(gen,null).state,null);
  const initial=s.observe(gen,full()).state;
  assert.equal(initial.moveReady,true);
  assert.equal(initial.clocks.whiteMs,899900);
  assert.equal(initial.clocks.blackMs,898200);
  assert.ok(!Object.hasOwn(initial,'legalMoves'));
  t+=7000;
  const shown=s.observe(gen,{type:'chatLine',text:marker,fullId});
  assert.equal(shown.state.snapshotAgeMs,7000);
  assert.equal(shown.state.clocks.whiteMs,899900);
  assert.doesNotMatch(JSON.stringify([shown,s.checkpoint()]),new RegExp(marker+'|'+fullId));
  assert.equal(s.observe(gen,{type:'opponentGone',text:marker}).state.snapshotAgeMs,7000);
  t+=24000;
  assert.equal(s.observe(gen,null).state.moveReady,false);
  assert.throws(()=>s.prepareMove('e2e4'),throws('STALE'));
});
test('assisted mode purposefully offers legal UCI, but labels only declared condition',()=>{
  const s=createLichessBotSession({...plan,assistance:'legality-assisted'});
  const g=s.begin(),v=s.observe(g,full());
  assert.equal(v.assistance.configured,'legality-assisted');
  assert.match(v.assistance.scope,/not an attestation/i);
  assert.equal(v.state.legalMoves.length,20);
  assert.ok(v.state.legalMoves.includes('e2e4'));
});
test('prepared intent is tied to authoritatively confirmed next exact move, not HTTP success or inference',()=>{
  const s=createLichessBotSession(plan);
  const g=s.begin();s.observe(g,full());
  assert.throws(()=>s.prepareMove('e2e4q'),throws('ILLEGAL_MOVE'));
  const p=s.prepareMove('e2e4');
  assert.equal(p.nextIndex,0);assert.deepEqual(s.reconcileMove(p),{status:'pending'});
  s.observe(g,providerState('e2e4 e7e5 g1f3')); // dropped intermediate event permissible
  assert.deepEqual(s.reconcileMove(p),{status:'confirmed'});
  assert.deepEqual(s.reconcileMove({...p,uci:'d2d4'}),{status:'conflict'});
  assert.throws(()=>s.prepareMove('b8c6'),throws('TURN'));
  s.disconnect(g);assert.deepEqual(s.reconcileMove(p),{status:'unavailable'});
  const next=s.begin();
  assert.throws(()=>s.observe(g,providerState('e2e4')),throws('GENERATION'));
  s.observe(next,full(providerState('e2e4 e7e5 g1f3 b8c6')));
  assert.deepEqual(s.reconcileMove(p),{status:'confirmed'});
});
test('a shorter or different provider prefix persistently quarantines even after restore',()=>{
  for(const moves of ['e2e4','d2d4 d7d5']){
    const s=createLichessBotSession(plan);
    const g=s.begin();s.observe(g,full(providerState('e2e4 e7e5')));
    assert.throws(()=>s.observe(g,providerState(moves)),throws('PREFIX'));
    assert.deepEqual(s.view().state.moves,['e2e4','e7e5']);
    assert.equal(s.view().state.moveReady,false);
    assert.throws(()=>s.begin(),throws('QUARANTINED'));
    const restored=createLichessBotSession(plan,{checkpoint:s.checkpoint()});
    assert.throws(()=>restored.begin(),throws('QUARANTINED'));
  }
});
test('restore begins offline; same reviewed terms and validated prefix must be re-established',()=>{
  const a=createLichessBotSession(plan);
  a.observe(a.begin(),full(providerState('e2e4 e7e5')));
  const saved=JSON.parse(JSON.stringify(a.checkpoint()));
  const b=createLichessBotSession(plan,{checkpoint:saved});
  assert.throws(()=>b.prepareMove('g1f3'),throws('STALE'));
  const next=b.begin();
  assert.ok(next>saved.generation);
  assert.throws(()=>b.observe(next,providerState('e2e4 e7e5')),throws('FIRST_FULL'));
  assert.throws(()=>createLichessBotSession({...plan,seat:'black'},{checkpoint:saved}),throws('INVALID_CHECKPOINT'));
  saved.providerState.moves='e2e5';
  assert.throws(()=>createLichessBotSession(plan,{checkpoint:saved}),throws('INVALID_CHECKPOINT'));
});
test('refuses wrong game/seat/BOT title, other variant, rated play, nonapproved clock and games outside directed scope',()=>{
  const variants=[{id:'Wrong123'}, {white:{id:'bot-black',title:'BOT'}},{black:{id:'other',title:'BOT'}},
    {black:{id:'bot-black',title:null}}, {rated:true},{variant:{key:'chess960'}},{initialFen:'custom'},
    {clock:{initial:900001,increment:10000}},{tournamentId:'xx'}];
  for(const bad of variants){
    const s=createLichessBotSession(plan);
    assert.throws(()=>s.observe(s.begin(),full(providerState(),bad)),throws('IDENTITY'));
    assert.equal(s.view().state,null);
  }
});
test('accepts standard castling encoding from pinned Lila and rejects king-to-rook',()=>{
  const before='e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 g8f6';
  const good=createLichessBotSession(plan),g=good.begin();
  good.observe(g,full(providerState(before)));
  assert.equal(good.prepareMove('e1g1').uci,'e1g1');
  assert.throws(()=>good.prepareMove('e1h1'),throws('ILLEGAL_MOVE'));
  assert.equal(good.observe(g,providerState(before+' e1g1')).state.fen.split(' ')[0].split('/').at(-1),'RNBQ1RK1');
  const bad=createLichessBotSession(plan);
  assert.throws(()=>bad.observe(bad.begin(),full(providerState(before+' e1h1'))),throws('CHESS'));
});
test('terminal authority distinguishes checkmate, no-start and unconfirmed move, even after restore',()=>{
  const black={...plan,owner:'bot-black',peer:'bot-white',seat:'black'};
  const s=createLichessBotSession(black), g=s.begin();
  s.observe(g,full(providerState('f2f3 e7e5 g2g4')));
  const m=s.prepareMove('d8h4');
  const result=s.observe(g,providerState('f2f3 e7e5 g2g4 d8h4',{status:'mate',winner:'black'}));
  assert.deepEqual(result.state.outcome,{status:'mate',result:'0-1'});
  assert.throws(()=>s.prepareMove('d8h4'),throws('FINISHED'));
  assert.deepEqual(createLichessBotSession(black,{checkpoint:s.checkpoint()}).reconcileMove(m),{status:'confirmed'});
  const start=createLichessBotSession(plan);const k=start.begin();start.observe(k,full());
  const never=start.prepareMove('e2e4');
  const abort=start.observe(k,providerState('',{status:'noStart'}));
  assert.deepEqual(abort.state.outcome,{status:'noStart',result:null});
  assert.deepEqual(start.reconcileMove(never),{status:'terminal-unconfirmed'});
});
test('clock fields are exact snapshots and cannot invent timeout; reject conflicting increment or malformed raw status',()=>{
  const s=createLichessBotSession(plan), g=s.begin();
  assert.equal(s.observe(g,full(providerState('',{wtime:0}))).state.outcome,null);
  assert.throws(()=>s.observe(g,providerState('',{winc:9000})),throws('IDENTITY'));
  const bad=createLichessBotSession(plan);
  assert.throws(()=>bad.observe(bad.begin(),full(providerState('',{status:'something',wtime:-1}))),throws('PROTOCOL'));
});
