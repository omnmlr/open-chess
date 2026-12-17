import {writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {createConsumerHttp} from '../src/consumer-http.mjs';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
const chrome=process.env.OPENCHESS_TEST_CHROME;
const enginePath=process.env.OPENCHESS_TEST_STOCKFISH;
if(!chrome||!enginePath||!chrome.startsWith('/')||!enginePath.startsWith('/'))
  throw Error('Set absolute paths in OPENCHESS_TEST_CHROME and OPENCHESS_TEST_STOCKFISH.');
const dir=mkdtempSync(join(tmpdir(),'openchess-browser-'));
process.on('exit',()=>rmSync(dir,{recursive:true,force:true}));
const flags=['--disable-background-networking'];
if(process.env.OPENCHESS_TEST_TRUST_SANDBOX==='containerized-fixture-only')flags.push('--no-sandbox');
const srv=createConsumerHttp({enginePath});
await new Promise(resolve=>srv.listen(0,'127.0.0.1',resolve));
const c=new Client({name:'openchess-browser-fixture',version:'0.1.0'});
const rpc='http://127.0.0.1:'+srv.address().port+'/mcp';
await c.connect(new StreamableHTTPClientTransport(new URL(rpc)));
const resource=await c.readResource({uri:'ui://openchess/game-review-v1.html'});
const practice=await c.callTool({name:'start_practice',arguments:{difficulty:'beginner',skill:'mate'}});
const training=await c.callTool({name:'play_training_turn',arguments:{moves:[],move:'e2e4',permitted:true}});
const review=await c.callTool({name:'review_completed_game',arguments:{pgn:'[Result "0-1"]\n\n1. f3 e5 2. g4 Qh4# 0-1',permitted:true}});
await c.close();await new Promise(resolve=>srv.close(resolve));
if(review.isError||practice.isError||training.isError||!review.structuredContent?.engine||!training.structuredContent?.engine)throw Error('No genuine engine evidence.');
const js=x=>JSON.stringify(x).replaceAll('<','\\u003c');
const probe=`<script>
addEventListener('message',event=>{
 if(event.source!==parent||event.data?.method!=='ui/notifications/tool-result')return;
 setTimeout(()=>{
 const box=document.getElementById('board').getBoundingClientRect();
 const initial={step:document.getElementById('step').innerText,squares:document.getElementById('board').childElementCount, title:document.querySelector('h1').innerText, analysisVisible:!document.getElementById('perspective').hidden && Boolean(document.getElementById('perspective').innerText)};
 document.getElementById('last').click();
 const final={move:document.getElementById('move').innerText};
 document.getElementById('flip').click();
 parent.postMessage({qa:true,vw:innerWidth,scrollWidth:document.documentElement.scrollWidth,board:box.width,
  initial,final,flipped:document.getElementById('flip').getAttribute('aria-pressed'),
  theme:document.documentElement.dataset.theme},'*');
 document.getElementById('first').click();
 },100);
});
<\/script>`;
for(const [mode,data] of [['review',review],['practice',practice],['training',training]])
for(const width of mode==='review'?[320,390,800]:[320,390]) for(const theme of ['light','dark']){
 const program=`<!doctype html><html><head><meta charset=utf-8><style>body{background:${theme==='dark'?'#212121':'#fff'};margin:0} iframe{border:0;height:850px;width:${width}px;display:block}</style></head><body><script>
 const frame=document.createElement('iframe');
 frame.setAttribute('sandbox','allow-scripts');
 const result=${js(data)};
 addEventListener('message',event=>{
 if(event.source!==frame.contentWindow)return;
 const m=event.data;
 if(m?.method==='ui/initialize')frame.contentWindow.postMessage({jsonrpc:'2.0',id:m.id,result:{protocolVersion:'2026-01-26',hostContext:{theme:'${theme}'}}},'*');
 if(m?.method==='ui/notifications/initialized')frame.contentWindow.postMessage({jsonrpc:'2.0',method:'ui/notifications/tool-result',params:result},'*');
 if(m?.qa)document.body.setAttribute('data-qa',JSON.stringify(m));
 });
 frame.srcdoc=${js(resource.contents[0].text.replace('</body>',probe+'</body>'))};
 document.body.appendChild(frame);
 <\/script></body></html>`;
 const path=join(dir,`widget-${mode}-${width}-${theme}.html`);writeFileSync(path,program);
 const result=spawnSync(chrome,
  [...flags,'--virtual-time-budget=6000','--user-data-dir='+join(dir,'profile-'+mode+'-'+width+'-'+theme),'--dump-dom','file://'+path],
  {encoding:'utf8',timeout:10000});
 const raw=result.stdout?.match(/data-qa="([^"]+)"/)?.[1]?.replaceAll('&quot;','"');
 if(!raw)throw Error('Browser did not report '+mode+' '+width+' '+theme+' UI readiness. '+(result.error?.message??result.stderr?.split('\n').slice(-3).join(' ')??''));
 const out=JSON.parse(raw);
 if(out.vw!==width||out.scrollWidth>width||out.initial.squares!==64||mode==='review'&&!out.final.move.includes('Qh4#')||mode==='practice'&&(!out.initial.title.includes('Practice')||out.initial.analysisVisible)||mode==='training'&&(!out.initial.title.includes('Training game')||!out.initial.step.includes('3 / 3')||out.initial.analysisVisible)||out.theme!==theme||out.flipped!=='true')throw Error(JSON.stringify(out));
 console.log(mode,width,theme,JSON.stringify(out));
 if(mode==='review'&&width===390&&theme==='dark'&&process.env.OPENCHESS_TEST_SCREENSHOT?.startsWith('/')){
   const captured=spawnSync(chrome,[...flags,'--virtual-time-budget=2500','--window-size=390,1100',
     '--screenshot='+process.env.OPENCHESS_TEST_SCREENSHOT,'file://'+path],{timeout:10000});
   if(captured.status!==0)throw Error('Screenshot could not be captured.');
 }
}
