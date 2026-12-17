import test from 'node:test';
import assert from 'node:assert/strict';
import { probeEndgame } from '../src/endgames.mjs';

const fen='4k3/6KP/8/8/8/8/7p/8 w - - 0 1';
const args={fen,permitted:true,allowExternal:true};
const reply=body=>new Response(JSON.stringify(body),{headers:{'Content-Type':'application/json'}});
const root={category:'win',dtz:1,precise_dtz:1,dtm:17};
const child={uci:'h7h8q',san:'untrusted display',category:'loss',dtz:-2,precise_dtz:-2,dtm:-16,zeroing:true};

test('no transmission before both acknowledgments or for an ineligible position',async()=>{
  const never=()=>{throw new Error('network called')};
  await assert.rejects(probeEndgame({fen,fetchImpl:never}),/permitted/);
  await assert.rejects(probeEndgame({fen,permitted:true,fetchImpl:never}),/Explicit consent/);
  await assert.rejects(probeEndgame({...args,fen:'r3k2r/8/8/8/8/8/8/4K3 b kq - 1 1',fetchImpl:never}),/castling/);
  await assert.rejects(probeEndgame({...args,fen:'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',fetchImpl:never}),/seven/);
});
test('terminal FENs are resolved without transmission; mate beats 75-move draw',async()=>{
  const never=()=>{throw new Error('network called')};
  const mated=await probeEndgame({...args,fen:'7k/6Q1/6K1/8/8/8/8/8 b - - 150 76',fetchImpl:never});
  assert.equal(mated.terminal,'checkmate');assert.equal(mated.wdl5,-2);assert.equal(mated.sentExternal,false);
  const draw=await probeEndgame({...args,fen:'6k1/8/8/8/8/8/2K5/R7 w - - 150 76',fetchImpl:never});
  assert.equal(draw.terminal,'automatic-75-move-draw');assert.equal(draw.wdl5,0);
});
test('fixed endpoint, signed metrics, legal SAN and explicit post-move perspective',async()=>{
  const fetchImpl=(target,options)=>{
    const url=new URL(target);
    assert.equal(url.origin,'https://tablebase.lichess.ovh');assert.equal(url.pathname,'/standard');
    assert.deepEqual([...url.searchParams],[['fen',fen]]);assert.equal(options.credentials,'omit');
    assert.equal(options.redirect,'error');assert.equal(options.method,'GET');
    return reply({...root,moves:[child]});
  };
  const v=await probeEndgame({...args,fetchImpl});
  assert.equal(v.wdl5,2);assert.equal(v.sideToMove,'white');assert.equal(v.repetitionHistory,'unknown-from-fen');
  assert.equal(v.perspective,'root-side-to-move');
  assert.deepEqual(v.moves[0],{
    uci:'h7h8q',san:'h8=Q+',zeroing:true,perspective:'side-to-move-after-move',category:'loss',
    wdl5:-2,dtz:-2,preciseDtz:-2,dtm:-16,categoryEvidence:'provider-exact-category',
  });
  assert.ok(v.coverage.legalMoves>v.coverage.returnedMoves);
});
test('cursed/blessed remain distinct; uncertain and rounded distances do not become exact',async()=>{
  const v=await probeEndgame({...args,fetchImpl:()=>reply({category:'cursed-win',dtz:101,moves:[
    {...child,category:'blessed-loss',dtz:-103,precise_dtz:null,dtm:null},
  ]})});
  assert.equal(v.wdl5,1);assert.equal(v.preciseDtz,null);assert.equal(v.moves[0].wdl5,-1);
  const m=await probeEndgame({...args,fetchImpl:()=>reply({category:'maybe-win',moves:[]})});
  assert.equal(m.wdl5,null);assert.equal(m.categoryEvidence,'provider-uncertain-category');
});
test('illegal/duplicate UCI, inconsistent distance, malformed JSON and unavailable/forbidden are distinct',async()=>{
  for(const bad of [[{...child,uci:'h7h8'}],[child,child],[{...child,zeroing:false}]]){
    await assert.rejects(probeEndgame({...args,fetchImpl:()=>reply({...root,moves:bad})}),/Illegal|Invalid/);
  }
  await assert.rejects(probeEndgame({...args,fetchImpl:()=>reply({...root,precise_dtz:2,moves:[]})}),/Inconsistent/);
  await assert.rejects(probeEndgame({...args,fetchImpl:()=>new Response('oops',{headers:{'Content-Type':'application/json'}})}),/Malformed/);
  await assert.rejects(probeEndgame({...args,fetchImpl:()=>new Response('x'.repeat(132_000),{headers:{'Content-Type':'application/json'}})}),/oversized/i);
  await assert.rejects(probeEndgame({...args,fetchImpl:()=>new Response(null,{status:403})}),/403/);
  const none=await probeEndgame({...args,fetchImpl:()=>new Response(null,{status:404})});
  assert.equal(none.status,'unavailable');assert.equal(none.sentExternal,true);
});
test('concurrent request and provider rate limit cause no retries',async()=>{
  let release;
  const first=probeEndgame({...args,fetchImpl:()=>new Promise(r=>{release=r;})});
  await assert.rejects(probeEndgame({...args,fetchImpl:()=>{throw Error('should not fetch');}}),/already running/);
  release(new Response(null,{status:429}));
  await assert.rejects(first,/No automatic retry/);
  await assert.rejects(probeEndgame({...args,fetchImpl:()=>{throw Error('should not fetch');}}),/rate limit/);
});
