/** Cold QA: real loopback MCP SDK transport and real Chromium in a sandboxed fixture.
 * No commercial host account, production endpoint, or external network.
 * Run against pre-fix tree with --baseline, then without flag after remediation.
 */
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawn} from 'node:child_process';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {DEFAULT_POSITION} from 'chess.js';
import {createReplay,toUci} from '../src/rules.mjs';
import {createConsumerHttp} from '../src/consumer-http.mjs';
import {createOvernightConsumerExtension} from '../src/consumer-overnight.mjs';
import {createVisualEvidence} from '../src/consumer-visual-evidence.mjs';

const baseline=process.argv.includes('--baseline');
const chrome=process.env.OPENCHESS_TEST_CHROME;
assert.ok(chrome?.startsWith('/'),'Provide explicit Chromium binary');
const enginePath=process.env.OPENCHESS_ENGINE;
const dir=mkdtempSync(join(tmpdir(),'oc-transform-qa-'));
const flags=['--headless','--disable-background-networking','--disable-dev-shm-usage','--no-first-run','--disable-sync','--disable-default-apps','--remote-debugging-pipe','--user-data-dir='+join(dir,'profile')];
if(process.env.OPENCHESS_TEST_TRUST_SANDBOX==='containerized-fixture-only')flags.push('--no-sandbox','--single-process','--no-zygote');
const browser=spawn(chrome,flags,{stdio:['ignore','pipe','pipe','pipe','pipe'],env:{...process.env,XDG_CACHE_HOME:dir}});
let seq=0,buffer='',stderr='';const pending=new Map();
browser.stderr.on('data',c=>{stderr=(stderr+c.toString()).slice(-2000)});
browser.stdio[4].on('data',c=>{buffer+=c.toString();const frames=buffer.split('\0');buffer=frames.pop();for(const f of frames){if(!f)continue;const m=JSON.parse(f),p=pending.get(m.id);if(!p)continue;pending.delete(m.id);clearTimeout(p.timer);m.error?p.reject(Error(JSON.stringify(m.error))):p.resolve(m.result)}});
const send=(method,params={},sessionId)=>new Promise((resolve,reject)=>{const id=++seq,timer=setTimeout(()=>{pending.delete(id);reject(Error(method+' timed out: '+stderr))},12000);pending.set(id,{resolve,reject,timer});browser.stdio[3].write(JSON.stringify({id,method,params,sessionId})+'\0')});
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const js=x=>JSON.stringify(x).replaceAll('<','\\u003c');
const probe=`<script>addEventListener('message',e=>{if(e.source!==parent||e.data?.method!=='ui/notifications/tool-result')return;setTimeout(()=>{
const el=id=>document.getElementById(id),before={source:el('source').innerText,status:el('status').innerText,board:el('board').children.length,hidden:el('review').hidden,scroll:document.documentElement.scrollWidth,summary:el('summary').innerText};
if(!before.hidden)el('last').click();setTimeout(()=>parent.postMessage({qa:true,before,after:{label:el('timelineLabel').innerText,board:el('board').children.length,timeline:el('timeline').children.length}},'*'),100)
},250)});<\/script>`;
const visualProbe=`<script>addEventListener('message',e=>{if(e.source!==parent||e.data?.method!=='ui/notifications/tool-result')return;setTimeout(()=>{
const el=id=>document.getElementById(id),canvas=document.querySelector('canvas'),nameToggle=[...document.querySelectorAll('button')].find(b=>b.textContent==='Show player name');
const read=()=>({title:el('title').innerText,body:el('visual').innerText,visible:!el('visual').hidden,coverage:el('coverage').textContent,maxWidth:document.documentElement.scrollWidth,canvas:canvas?{visible:!canvas.hidden,width:canvas.width,height:canvas.height,aria:canvas.getAttribute('aria-label'),png:canvas.toDataURL('image/png').slice(0,30)}:null,download:[...document.querySelectorAll('button')].some(b=>b.textContent==='Download PNG'&&!b.disabled),nameToggle:!!nameToggle});
const before=read();nameToggle?.click();setTimeout(()=>parent.postMessage({qa:true,before,after:read()},'*'),150)
},300)});<\/script>`;
const host=(asset,tool,probeScript=probe)=>'<!doctype html><html><body><script>const frame=document.createElement("iframe");frame.setAttribute("sandbox","allow-scripts");frame.style="width:390px;height:1000px;border:0";const data='+js(tool)+';addEventListener("message",e=>{if(e.source!==frame.contentWindow)return;const m=e.data;if(m?.method==="ui/initialize")frame.contentWindow.postMessage({jsonrpc:"2.0",id:m.id,result:{protocolVersion:"2026-01-26",hostContext:{theme:"dark"},hostCapabilities:{serverTools:{}}}},"*");if(m?.method==="ui/notifications/initialized")frame.contentWindow.postMessage({jsonrpc:"2.0",method:"ui/notifications/tool-result",params:data},"*");if(m?.qa)document.body.setAttribute("data-qa",JSON.stringify(m))});frame.srcdoc='+js(asset.replace('</body>',probeScript+'</body>'))+';document.body.appendChild(frame);<\/script></body></html>';
async function render(asset,tool,probeScript=probe){
  const {targetId}=await send('Target.createTarget',{url:'about:blank'});const {sessionId}=await send('Target.attachToTarget',{targetId,flatten:true});const cmd=(method,params={})=>send(method,params,sessionId);
  try{await cmd('Page.enable');await cmd('Emulation.setDeviceMetricsOverride',{width:390,height:1100,deviceScaleFactor:1,mobile:false});const {frameTree}=await cmd('Page.getFrameTree');await cmd('Page.setDocumentContent',{frameId:frameTree.frame.id,html:host(asset,tool,probeScript)});for(let i=0;i<80;i++){const raw=(await cmd('Runtime.evaluate',{expression:"document.body?.getAttribute('data-qa')",returnByValue:true})).result?.value;if(raw)return JSON.parse(raw);await delay(50)}throw Error('No browser heartbeat')}finally{await send('Target.closeTarget',{targetId})}
}
function longLine(){
  // Legal, deliberately quiet synthetic line. No claim of historical play.
  let seed=735;const rng=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  for(let i=0;i<100;i++){
    const r=createReplay(DEFAULT_POSITION),moves=[];
    for(let j=0;j<320&&!r.terminal();j++){
      const ms=r.board.moves({verbose:true});
      const quiet=ms.filter(m=>!m.captured&&!m.isPromotion()&&!m.san.endsWith('#'));
      const pawn=quiet.filter(m=>m.piece==='p');
      const candidates=j%17===0&&pawn.length?pawn:quiet.length?quiet:ms;
      const m=candidates[Math.floor(rng()*candidates.length)];if(!m)break;
      moves.push(toUci(m));r.play(moves.at(-1));
    }
    if(moves.length===320){assert.equal(r.board.fen(),'rn3k1b/pb6/P2p2B1/1ppP1p1r/nPP1pPpq/4P1Pp/1NKB3P/1NR1Q1R1 w - - 149 161');return moves;}
  }throw Error('Could not reproduce long legal fixture');
}
const server=createConsumerHttp({enginePath,extension:createOvernightConsumerExtension({learningSecret:'synthetic cold QA fixture secret only'})});
const client=new Client({name:'independent-product-qa',version:'1'});
const call=(name,args)=>client.callTool({name,arguments:args});
try{
  await new Promise((res,rej)=>{server.once('error',rej);server.listen(0,'127.0.0.1',res)});
  await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+server.address().port+'/mcp')));
  const ts=(await client.listTools()).tools,by=name=>{const t=ts.find(t=>t.name===name);assert.ok(t,name);return t};
  for(const n of ['review_completed_game','compare_offline_move','analyze_offline_position','analyze_chess_history','compare_chess_performance','get_player_skill_profile','plan_chess_training','get_learning_evidence']){
    assert.equal(by(n)._meta?.ui,undefined,n);assert.equal(by(n)._meta?.['openai/outputTemplate'],undefined,n);
  }
  for(const n of ['show_chess_replay','show_review_board','show_career_overview','start_learning','advance_learning'])assert.ok(by(n)._meta?.ui?.resourceUri,n);
  console.log('PASS conversation-first transport metadata: evidence-only analytical tools, explicit or interactive UI tools.');
  const uri=by('show_chess_replay')._meta.ui.resourceUri, asset=(await client.readResource({uri})).contents[0].text;
  const moves=longLine();
  for(const plies of [256,257,320]){
    const r=await call('show_chess_replay',{fen:DEFAULT_POSITION,moves:moves.slice(0,plies),permitted:true});
    assert.ok(!r.isError,JSON.stringify(r));assert.equal(r.structuredContent.positions.length,plies+1);assert.equal(r.structuredContent.coverage.method,'legal-replay-only');
    const out=await render(asset,r);console.log(JSON.stringify({test:'long-replay',plies,mcpPositions:r.structuredContent.positions.length,...out}));
    if(baseline&&plies>256){assert.equal(out.before.hidden,true);assert.match(out.before.status,/No valid replay positions/)}
    else {assert.equal(out.before.hidden,false);assert.equal(out.before.board,64);if(!baseline)assert.doesNotMatch(out.before.source,/Engine review/)}
  }
  for(const args of [{fen:DEFAULT_POSITION,moves:['e2e5'],permitted:true},{fen:DEFAULT_POSITION,moves:['e2e4'],permitted:false},{fen:DEFAULT_POSITION,pgn:'1. e4 1-0',permitted:true},{pgn:'1. e4 *',permitted:true}]){
    assert.ok((await call('show_chess_replay',args)).isError,JSON.stringify(args));
  }
  const pgn=readFileSync(new URL('../test/fixtures/overnight-review/controlled-career.pgn',import.meta.url),'utf8');
  const unfiltered=await call('analyze_chess_history',{pgn,player:'ReviewStudent',permitted:true});
  const filtered=await call('analyze_chess_history',{pgn,player:'ReviewStudent',timeClasses:['rapid'],permitted:true});
  const overview=await call('show_career_overview',{pgn,player:'ReviewStudent',permitted:true});
  const filteredOverview=await call('show_career_overview',{pgn,player:'ReviewStudent',filters:{timeClasses:['rapid']},permitted:true});
  assert.ok(!unfiltered.isError&&!filtered.isError&&!overview.isError);assert.equal(unfiltered.structuredContent.overall.games,12);assert.equal(filtered.structuredContent.overall.games,6);assert.equal(overview.structuredContent.overall.games,12);
  if(baseline)assert.ok(filteredOverview.isError);
  else {assert.ok(!filteredOverview.isError);assert.equal(filteredOverview.structuredContent.overall.games,6)}
  console.log(JSON.stringify({test:'career-overview-scope',unfiltered:12,filtered:6,filteredVisualBlocked:!!filteredOverview.isError,filteredVisualGames:filteredOverview.structuredContent?.overall?.games}));
  if(!baseline){
    const chartUri=by('show_chess_visual')._meta.ui.resourceUri;
    const chartAsset=(await client.readResource({uri:chartUri})).contents[0].text;
    const real=filtered.structuredContent;
    assert.ok(real.visualReceipt&&real.visualOptions.length>=2);
    const share=real.visualOptions.find(x=>x.type==='share-card').index;
    const scope=real.visualOptions.find(x=>x.type==='outcomes').index;
    const chart=await call('show_chess_visual',{receipt:real.visualReceipt,index:scope});
    assert.ok(!chart.isError);assert.equal(chart.structuredContent.visual.data.wins+chart.structuredContent.visual.data.draws+chart.structuredContent.visual.data.losses,6);
    const vis=await render(chartAsset,chart,visualProbe);
    assert.ok(vis.before.visible);assert.ok(vis.before.maxWidth<=390);assert.match(vis.before.coverage,/6 committed or supplied games/);
    console.log(JSON.stringify({test:'actual-optional-outcomes',data:chart.structuredContent.visual.data,ui:vis.before}));
    for(const layout of ['square','portrait','landscape']){
      const actualCard=await call('show_chess_visual',{receipt:real.visualReceipt,index:share,layout});
      assert.ok(!actualCard.isError);assert.doesNotMatch(JSON.stringify(actualCard),/ReviewStudent/);
      const view=await render(chartAsset,actualCard,visualProbe);
      assert.ok(view.before.visible&&view.before.download&&view.before.canvas.visible,JSON.stringify(view));
      assert.ok(view.before.maxWidth<=390);assert.match(view.before.canvas.png,/^data:image\/png;base64,/);
      assert.doesNotMatch(view.before.canvas.aria,/ReviewStudent/);assert.equal(view.before.nameToggle,false);
      console.log(JSON.stringify({test:'actual-share-png',layout,width:view.before.canvas.width,height:view.before.canvas.height,aria:view.before.canvas.aria,maxWidth:view.before.maxWidth}));
    }
    const namedCard=await call('show_chess_visual',{receipt:real.visualReceipt,index:share,showName:true});
    assert.equal(namedCard.structuredContent.visual.data.playerName,'ReviewStudent');
    const namedView=await render(chartAsset,namedCard,visualProbe);
    assert.ok(namedView.before.nameToggle);assert.doesNotMatch(namedView.before.canvas.aria,/ReviewStudent/);
    assert.match(namedView.after.canvas.aria,/ReviewStudent/);
    console.log('PASS actual MCP name opt-in imposes local second opt-in before name enters rendered PNG.');
    const bad=Buffer.from(real.visualReceipt.slice(5),'base64url');bad[Math.floor(bad.length/2)]^=1;
    for(const args of [{receipt:'ocv1.'+bad.toString('base64url'),index:share},{receipt:real.visualReceipt,index:30},{receipt:real.visualReceipt,index:share,showName:true,primary:{value:'999999'}}]){
      const result=await call('show_chess_visual',args);assert.ok(result.isError);assert.doesNotMatch(JSON.stringify(result),/ReviewStudent|ocv1\./);
    }
    console.log('PASS actual MCP optional visual uses sealed-scope data and rejects tamper, invented stats and unknown index.');
  }
  let now=1000000;
  const visual=createVisualEvidence({secret:'synthetic-qa-secret',now:()=>now});
  const issued=visual.issue(unfiltered.structuredContent);
  const card=issued.visualOptions.find(x=>x.type==='share-card').index;
  const hidden=visual.show({receipt:issued.visualReceipt,index:card}),named=visual.show({receipt:issued.visualReceipt,index:card,showName:true,layout:'portrait'});
  assert.ok(!JSON.stringify(hidden).includes('ReviewStudent'));assert.equal(named.visual.data.playerName,'ReviewStudent');assert.equal(named.visual.data.layout,'portrait');
  assert.doesNotMatch(Buffer.from(issued.visualReceipt.slice(5),'base64url').toString('utf8'),/ReviewStudent|FixtureOpponent/);
  const encoded=issued.visualReceipt.slice(5),mut=Buffer.from(encoded,'base64url');mut[Math.floor(mut.length/2)]^=1;
  assert.throws(()=>visual.show({receipt:'ocv1.'+mut.toString('base64url'),index:card}));
  assert.throws(()=>visual.show({receipt:issued.visualReceipt+'=',index:card}));
  assert.throws(()=>visual.show({receipt:issued.visualReceipt,index:10000}));
  assert.throws(()=>createVisualEvidence({secret:'different-qa-secret',now:()=>now}).show({receipt:issued.visualReceipt,index:card}));
  now+=15*60_000+1;assert.throws(()=>visual.show({receipt:issued.visualReceipt,index:card}));
  console.log('PASS receipt privacy defaults, explicit-name opt-in, tamper/noncanonical/unknown-index/wrong-key/expired rejection (direct module, not live host).');
}finally{await client.close();await new Promise(r=>{server.close(r);server.closeAllConnections()});browser.kill();setTimeout(()=>browser.kill('SIGKILL'),300).unref();rmSync(dir,{recursive:true,force:true})}
