/** Loopback browser fixture. Verifies product actions, not a live provider chat app. */
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {createServer} from 'node:http';
import {isAbsolute} from 'node:path';
import {promisify} from 'node:util';
import {Chess} from 'chess.js';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {createConsumerHttp} from '../src/consumer-http.mjs';

const {OPENCHESS_TEST_CHROME:chrome,OPENCHESS_TEST_STOCKFISH:enginePath}=process.env;
assert.ok(chrome&&isAbsolute(chrome)&&enginePath&&isAbsolute(enginePath),
  'Set absolute paths in OPENCHESS_TEST_CHROME and OPENCHESS_TEST_STOCKFISH.');
const run=promisify(execFile), flags=['--disable-background-networking'];
if(process.env.OPENCHESS_TEST_TRUST_SANDBOX==='containerized-fixture-only')flags.push('--no-sandbox');
const bind=server=>new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const close=server=>new Promise(resolve=>server.close(resolve));
const root=server=>'http://127.0.0.1:'+server.address().port;
const safe=x=>JSON.stringify(x).replaceAll('<','\\u003c');
const mcp=createConsumerHttp({enginePath,reviewsPerMinute:30});
const client=new Client({name:'openchess-consumer-action-fixture',version:'1.0.0'});
const call=(name,args)=>client.callTool({name,arguments:args});
const fixtureKinds=['training','practice','opening','compare'];
let shim;
try{
  await bind(mcp);
  await client.connect(new StreamableHTTPClientTransport(new URL(root(mcp)+'/mcp')));
  const uri='ui://openchess/game-review-v1.html';
  const view=(await client.readResource({uri})).contents[0].text;
  const training=await call('open_training_board',{});
  const practice=await call('start_practice',{difficulty:'beginner',skill:'mate'});
  const opening=await call('explore_chess_opening',{query:'Sicilian Defense',permitted:true});
  const compare=await call('compare_offline_move',{fen:'7k/8/5KQ1/8/8/8/8/8 w - - 0 1',move:'g6g5',permitted:true});
  const fixtures={training,practice,opening,compare};
  for(const data of Object.values(fixtures))assert.ok(!data.isError&&data.structuredContent?.positions?.length,data.content?.[0]?.text);
  assert.equal(training.structuredContent.moves.length,0);
  assert.match(compare.structuredContent.engine,/Stockfish/i);
  const mate=new Chess(practice.structuredContent.positions[0].fen).moves({verbose:true}).find(m=>m.san.endsWith('#'));
  assert.ok(mate,'Exercise fixture has an independently legal mating move');
  const seen=[];
  const probe=(kind)=>`<script>
const get=id=>document.getElementById(id);
const square=coord=>document.querySelector('[aria-label^="'+coord+',"]');
function report(){
 const initial={title:get('title').textContent, source:get('source').textContent,
   scoreVisible:!get('evaluation').hidden, score:get('evaluation').textContent,
   played:get('playedLabel').textContent, playedVisible:!get('playedLine').hidden};
 if('${kind}'==='opening'||'${kind}'==='compare')get('last').click();
 const final={move:get('move').textContent, caption:get('moveStatus').textContent,
   playVisible:!get('moveEntry').hidden, width:innerWidth, scroll:document.documentElement.scrollWidth,
   theme:document.documentElement.dataset.theme, board:get('board').children.length};
 parent.postMessage({qa:true,initial,final},'*');
}
addEventListener('message',e=>{
 if(e.source!==parent||e.data?.method!=='ui/notifications/tool-result')return;
 setTimeout(()=>{
   if('${kind}'==='opening'||'${kind}'==='compare'){report();return;}
   const [from,to]=${safe(kind==='practice'?[mate.from,mate.to]:['e2','e4'])};
   square(from).click();square(to).click();
   get('submitMove').click();get('submitMove').click();
   const poll=setInterval(()=>{if(get('moveStatus').textContent){clearInterval(poll);report();}},30);
 },0);
});
<\/script>`;
  shim=createServer(async(req,res)=>{
    const u=new URL(req.url,root(shim)), kind=u.searchParams.get('kind');
    if(req.method==='POST'&&u.pathname==='/action'){
      try{
        let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>8192)throw Error('Fixture body cap');}
        const {name,arguments:args}=JSON.parse(raw);
        assert.ok(['play_training_turn','check_practice_move'].includes(name));
        const result=await call(name,args);
        seen.push({name,args,result});res.setHeader('content-type','application/json');res.end(JSON.stringify(result));
      }catch{res.writeHead(400);res.end();}
      return;
    }
    const width=Number(u.searchParams.get('width')),theme=u.searchParams.get('theme');
    if(req.method!=='GET'||!fixtureKinds.includes(kind)||![320,390].includes(width)||!['light','dark'].includes(theme)){
      res.writeHead(404);res.end();return;
    }
    res.setHeader('content-type','text/html;charset=utf-8');
    res.end(`<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1">
<style>body{margin:0}iframe{width:${width}px;height:950px;border:0}</style><body><script>
 const frame=document.createElement('iframe');frame.sandbox='allow-scripts';
 const reply=payload=>frame.contentWindow.postMessage({jsonrpc:'2.0',...payload},'*');
 addEventListener('message',async e=>{
   if(e.source!==frame.contentWindow)return;
   const msg=e.data;
   if(msg?.method==='ui/initialize')reply({id:msg.id,result:{protocolVersion:'2026-01-26',
     hostCapabilities:{serverTools:{}},hostContext:{theme:'${theme}'}}});
   if(msg?.method==='ui/notifications/initialized')reply({method:'ui/notifications/tool-result',params:${safe(fixtures[kind])}});
   if(msg?.method==='tools/call'){
     const result=await fetch('/action',{method:'POST',body:JSON.stringify(msg.params)}).then(r=>r.json());
     reply({id:msg.id,result});
   }
   if(msg?.qa)document.body.setAttribute('data-qa',JSON.stringify(msg));
 });
 frame.srcdoc=${safe(view.replace('</body>',probe(kind)+'</body>'))};document.body.append(frame);
 <\/script>`);
  });
  await bind(shim);
  for(const kind of fixtureKinds)for(const [width,theme] of [[320,'light'],[390,'dark']]){
    const before=seen.length,url=root(shim)+'/?'+new URLSearchParams({kind,width:String(width),theme});
    const {stdout}=await run(chrome,[...flags,'--virtual-time-budget=4500','--dump-dom',url],{timeout:15_000});
    const raw=stdout.match(/data-qa="([^"]+)"/)?.[1]?.replaceAll('&quot;','"');
    assert.ok(raw,'No browser report for '+kind+' '+width);
    const {initial,final}=JSON.parse(raw);
    assert.equal(final.board,64);assert.equal(final.width,width);assert.ok(final.scroll<=width);assert.equal(final.theme,theme);
    if(kind==='training'){
      assert.equal(seen.length,before+1);assert.equal(seen.at(-1).args.move,'e2e4');
      assert.deepEqual(seen.at(-1).args.moves,[]);
      assert.match(seen.at(-1).result.structuredContent.engine,/Stockfish/i);
      assert.match(final.caption,/You played e4. Stockfish played /);assert.ok(final.playVisible);
    }else if(kind==='practice'){
      assert.equal(seen.length,before+1);assert.equal(seen.at(-1).result.structuredContent.correct,true);
      assert.match(final.caption,/ is correct/);assert.equal(initial.score,'Deliver checkmate in one move.');
    }else if(kind==='opening'){
      assert.equal(seen.length,before);assert.match(initial.source,/Lichess opening reference/);
      assert.equal(initial.scoreVisible,false);assert.match(final.move,/c5$/);assert.equal(final.playVisible,false);
    }else{
      assert.equal(seen.length,before);assert.equal(initial.title,'Move comparison');
      assert.match(initial.played,/Played Qg5/);assert.ok(initial.playedVisible);
      assert.match(initial.score,/Mate/);assert.match(final.move,/#$/);assert.equal(final.playVisible,false);
    }
    console.log(kind,width,theme,final.caption||final.move);
  }
}finally{
  await client.close();
  if(shim?.listening)await close(shim);
  if(mcp.listening)await close(mcp);
}
