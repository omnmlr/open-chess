import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createLichessBotMoves,prepareBotMove} from '../src/bot-moves.mjs';

const token='credential-test-token';
const hash=m=>createHash('sha256').update(m.join(' ')).digest('hex');
const gameId='a1B2c3D4';
const base={owner:'OwnerBOT',opponent:'OtherBOT',gameId,seat:'white',expectedPly:0,prefixHash:hash([]),uci:'e2e4'};
const approve=(changes={})=>{
  const {intent,digest}=prepareBotMove({...base,...changes});
  return {intent,approvedDigest:digest,token};
};
const white={id:'ownerbot',title:'BOT'},black={id:'otherbot',title:'BOT'};
const state=(moves='',status='started',variant='standard',rated=false)=>({
  type:'gameFull',id:gameId,white,black,rated,variant:{key:variant},initialFen:'startpos',
  clock:{initial:300000,increment:2000},fullId:gameId+'aaaa',
  state:{type:'gameState',moves,status,wtime:300000,btime:300000,winc:2000,binc:2000},
});
const json=(value,status=200,headers={})=>new Response(JSON.stringify(value),{status,
  headers:{'content-type':'application/json',...headers}});
function fixture(options={}) {
  const calls=[],claims=[],journal=options.journal??new Set();
  const fetchImpl=async(url,req)=>{
    const p=new URL(url);assert.equal(p.origin,'https://lichess.org');
    assert.equal(req.redirect,'error');assert.equal(req.credentials,'omit');
    calls.push({path:p.pathname,method:req.method});
    if(p.pathname==='/api/account'){
      assert.equal(req.headers.Authorization,'Bearer '+token);
      return json(options.owner??white,200,{'x-oauth-scopes':options.scope??'bot:play'});
    }
    if(p.pathname==='/api/user/otherbot'){
      assert.equal(req.headers.Authorization,undefined);
      return json(options.opponent??black);
    }
    if(p.pathname==='/api/bot/game/stream/'+gameId){
      assert.equal(req.headers.Authorization,'Bearer '+token);
      const frame=options.next?.()??state();
      return new Response(JSON.stringify(frame)+'\n',{headers:{'content-type':'application/x-ndjson'}});
    }
    if(req.method==='POST'){
      assert.equal(req.headers.Authorization,'Bearer '+token);
      assert.equal(req.body,undefined);
      return options.post?options.post(req):json({ok:true});
    }
    throw Error('Unexpected route');
  };
  const claimDispatch=async({dispatchKey,digest,intent,signal,...extra})=>{
    claims.push({dispatchKey,digest,intent,...extra});
    assert(!signal.aborted);
    if(journal.has(dispatchKey))return false;
    journal.add(dispatchKey);
    return options.claim?options.claim():true;
  };
  return {calls,claims,adapter:createLichessBotMoves({fetchImpl,claimDispatch,timeoutMs:options.timeoutMs??500,
    maxObservationAgeMs:options.maxObservationAgeMs??500}),count:()=>calls.filter(c=>c.method==='POST').length};
}

test('fresh official observer, exact consent and one atomic claim precede one POST; response is not execution proof',async()=>{
  const x=fixture();
  const r=await x.adapter.postMove(approve());
  assert.equal(r.status,'acknowledged');
  assert.deepEqual(x.calls.map(c=>c.path),['/api/account','/api/user/otherbot','/api/bot/game/stream/'+gameId,
    '/api/bot/game/'+gameId+'/move/e2e4']);
  assert.equal(x.claims[0].dispatchKey,'lichess-bot-move:'+gameId+':0');
  assert(!JSON.stringify([x.claims,r]).includes(token));
  const s=await x.adapter.reconcileMove(approve());
  assert.equal(s.status,'uncertain');assert.equal(x.count(),1);
});
test('wrong authorization, consent, eligibility, history, seat or illegal move never claims',async()=>{
  const canceled=new AbortController();canceled.abort();
  for(const [f,i] of [
    [{scope:'bot:play,challenge:write'},approve()],
    [{owner:{...white,title:'GM'}},approve()],
    [{opponent:{...black,title:'GM'}},approve()],
    [{next:()=>state('', 'started','chess960')},approve()],
    [{next:()=>state('', 'started','standard',true)},approve()],
    [{next:()=>state('e2e4')},approve()],
    [{next:()=>state('','aborted')},approve()],
    [{},approve({uci:'e2e5'})],
    [{},approve({seat:'black'})],
    [{},{...approve(),approvedDigest:'0'.repeat(64)}],
    [{},{...approve(),signal:canceled.signal}],
  ]){
    const x=fixture(f);assert.equal((await x.adapter.postMove(i)).status,'refused');
    assert.equal(x.claims.length,0);assert.equal(x.count(),0);
  }
});
test('timeout or ambiguous POST cannot be retried with new digest or a new process',async()=>{
  for(const post of [()=>new Promise(()=>{}),()=>json({ok:true,extra:token}),
    ()=>json({error:'text '+token},429,{'retry-after':'120'}),
    ()=>new Response('Thanks')]){
    const journal=new Set(), x=fixture({journal,post,timeoutMs:25});
    const r=await x.adapter.postMove(approve());assert.equal(r.status,'uncertain');
    assert(!JSON.stringify(r).includes(token));assert.equal(x.count(),1);
    const next=fixture({journal});
    assert.equal((await next.adapter.postMove(approve({uci:'d2d4'}))).status,'refused');
    assert.equal(next.count(),0);
  }
});
test('signed exact prefix plus accepted move in fresh authoritative history settle; another move is conflict',async()=>{
  const i=approve({seat:'black',expectedPly:1,prefixHash:hash(['d2d4']),uci:'d7d5'});
  for(const [moves,want] of [['d2d4 d7d5 c2c4','played'],['d2d4 e7e6','conflict'],
    ['e2e4 d7d5','uncertain'],['d2d4','uncertain'],['','uncertain']]){
    const x=fixture({next:()=>({...state(moves),white:black,black:white})});
    assert.equal((await x.adapter.reconcileMove(i)).status,want);
    assert.equal(x.count(),0);assert.equal(x.claims.length,0);
  }
});
test('concurrent alternate proposals for same ply can produce just one POST across adapters',async()=>{
  const journal=new Set(), x=fixture({journal}), y=fixture({journal});
  const replies=await Promise.all([x.adapter.postMove(approve()),y.adapter.postMove(approve({uci:'d2d4'}))]);
  assert.deepEqual(replies.map(r=>r.status).sort(),['acknowledged','refused']);assert.equal(x.count()+y.count(),1);
});
test('aborted or unsettled durable claim cannot cause late write',async()=>{
  const abort=new AbortController(), x=fixture({claim:()=>{abort.abort();return true;}});
  await x.adapter.postMove({...approve(),signal:abort.signal});
  assert.equal(x.count(),0);
  const y=fixture({maxObservationAgeMs:25,claim:()=>new Promise(resolve=>setTimeout(()=>resolve(true),40))});
  assert.equal((await y.adapter.postMove(approve())).status,'uncertain');
  await new Promise(resolve=>setTimeout(resolve,45));
  assert.equal(y.count(),0);
});
