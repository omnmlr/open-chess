/** Run an actual MCP response through a sandboxed headless browser fixture.
 * No vendor account/hosting is used. The parent frame emulates the host UI
 * protocol, not a real ChatGPT/Gemini/Claude client. Uses synthetic records.
 */
// QA-only transport adaptation of exact prior browser harness; same fixture HTML and assertions.
import assert from 'node:assert/strict';
import {createServer as createFixtureHost} from 'node:http';
import {readFileSync,writeFileSync,mkdtempSync,mkdirSync,rmSync} from 'node:fs';
import {resolve,join,dirname} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {tmpdir} from 'node:os';
import {spawn} from 'node:child_process';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
const root=resolve(process.env.OPENCHESS_ACCEPTANCE_ROOT??join(dirname(fileURLToPath(import.meta.url)),'..'));
const load=path=>import(pathToFileURL(join(root,'src',path)).href);
const chrome=process.env.OPENCHESS_TEST_CHROME;assert.ok(chrome?.startsWith('/'),'Explicit Chromium binary required.');
const screenshotDir=process.env.OPENCHESS_REVIEW_SCREENSHOT_DIR;
if(screenshotDir)mkdirSync(screenshotDir,{recursive:true});
const dir=mkdtempSync(join(tmpdir(),'oc-review-browser-'));
const flags=['--headless','--disable-background-networking','--disable-dev-shm-usage','--no-first-run','--disable-sync','--disable-default-apps','--remote-debugging-pipe','--user-data-dir='+join(dir,'profile')];
if(process.env.OPENCHESS_TEST_TRUST_SANDBOX==='containerized-fixture-only')flags.push('--no-sandbox','--single-process','--no-zygote');
if(process.env.OPENCHESS_UI_SWIFTSHADER==='1')flags.push('--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader');
const browser=spawn(chrome,flags,{stdio:['ignore','pipe','pipe','pipe','pipe'],env:{...process.env,XDG_CACHE_HOME:dir}});
let seq=0,buffer='',stderr='';const pending=new Map();
browser.stderr.on('data',chunk=>{stderr=(stderr+chunk.toString()).slice(-2000);});
browser.stdio[4].on('data',chunk=>{buffer+=chunk.toString();const frames=buffer.split('\0');buffer=frames.pop();for(const frame of frames){if(!frame)continue;const m=JSON.parse(frame),p=pending.get(m.id);if(!p)continue;pending.delete(m.id);clearTimeout(p.timer);if(m.error)p.reject(Error(JSON.stringify(m.error)));else p.resolve(m.result);}});
const send=(method,params={},sessionId)=>new Promise((resolve,reject)=>{const id=++seq,timer=setTimeout(()=>{pending.delete(id);reject(Error(method+' timed out: '+stderr));},12000);pending.set(id,{resolve,reject,timer});browser.stdio[3].write(JSON.stringify({id,method,params,sessionId})+'\0');});
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const {createConsumerHttp}=await load('consumer-http.mjs');
const {createOvernightConsumerExtension}=await load('consumer-overnight.mjs');
const server=createConsumerHttp({extension:createOvernightConsumerExtension({learningSecret:'fixture only integration secret alpha beta gamma'})});
const client=new Client({name:'independent-browser-fixture',version:'1'});
const programs=new Map();let programSequence=0;
const fixtureHost=createFixtureHost((req,res)=>{const program=programs.get(req.url);if(!program){res.writeHead(404,{'Content-Type':'text/plain'});return res.end('fixture not found');}res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});res.end(program);});
const call=(name,args)=>client.callTool({name,arguments:args});
const js=x=>JSON.stringify(x).replaceAll('<','\\u003c');
async function launch(program,width,theme,label){
  const {targetId}=await send('Target.createTarget',{url:'about:blank'});
  const {sessionId}=await send('Target.attachToTarget',{targetId,flatten:true});
  const cmd=(method,params={})=>send(method,params,sessionId);
  let result;
  const route='/fixture-'+(++programSequence);programs.set(route,program);
  try{
    await cmd('Page.enable');await cmd('Page.bringToFront');await cmd('Emulation.setDeviceMetricsOverride',{width,height:1180,deviceScaleFactor:1,mobile:false});
    await cmd('Page.navigate',{url:'http://127.0.0.1:'+fixtureHost.address().port+route});
    for(let i=0;i<80;i++){
      const raw=(await cmd('Runtime.evaluate',{expression:"document.body?.getAttribute('data-qa')",returnByValue:true})).result?.value;
      if(raw){result=JSON.parse(raw);break;}await delay(40);
    }
    assert.ok(result,'Browser heartbeat missing for '+label+' '+width+' '+theme);
    if(screenshotDir&&width===390&&theme==='dark'){
      const filename=join(screenshotDir,'independent-'+label+'-'+width+'-'+theme+'.png');
      const image=await cmd('Page.captureScreenshot',{format:'png'});assert.ok(image?.data);
      writeFileSync(filename,Buffer.from(image.data,'base64'));
    }
    return result;
  }finally{programs.delete(route);await send('Target.closeTarget',{targetId});}
}
function hostProgram({asset,tool,actionResult=null,actionArgs=null,width,theme,probe}){
  return `<!doctype html><html><head><meta charset=utf-8><style>body{background:${theme==='dark'?'#212121':'#fff'};margin:0}iframe{border:0;height:1140px;width:${width}px;display:block}</style></head><body><script>
const frame=document.createElement('iframe'); frame.setAttribute('sandbox','allow-scripts');const data=${js(tool)},next=${js(actionResult)},expected=${js(actionArgs)};
let actionSeen=false,answerMatch=false;
addEventListener('message',event=>{if(event.source!==frame.contentWindow)return; const m=event.data;
 if(m?.method==='ui/initialize')frame.contentWindow.postMessage({jsonrpc:'2.0',id:m.id,result:{protocolVersion:'2026-01-26',hostContext:{theme:'${theme}'},hostCapabilities:{serverTools:{}}}},'*');
 if(m?.method==='ui/notifications/initialized')frame.contentWindow.postMessage({jsonrpc:'2.0',method:'ui/notifications/tool-result',params:data},'*');
 if(m?.method==='tools/call'&&next){actionSeen=true;answerMatch=m.params?.name===expected.name&&m.params?.arguments?.session===expected.session&&m.params?.arguments?.action===expected.action&&m.params?.arguments?.answer===expected.answer;
  frame.contentWindow.postMessage({jsonrpc:'2.0',id:m.id,result:next},'*');}
 if(m?.qa)document.body.setAttribute('data-qa',JSON.stringify({...m,actionSeen,answerMatch}));
});frame.srcdoc=${js(asset.replace('</body>',probe+'</body>'))};document.body.appendChild(frame);
<\/script></body></html>`;
}
const insightsProbe=`<script>addEventListener('message',e=>{if(e.source!==parent||e.data?.method!=='ui/notifications/tool-result')return;
 setTimeout(()=>{const el=id=>document.getElementById(id),widths=[],info={};
  for(const [tab,panel] of [['overviewTab','overview'],['compareTab','compare'],['skillsTab','skills'],['wrappedTab','wrapped']]){
   el(tab).click();widths.push(document.documentElement.scrollWidth);info[panel]=el(panel).innerText.slice(0,5500);
  }
  const card=el('wrapped').querySelector('.poster');const share=el('wrapped').querySelector('textarea');const toggle=[...el('wrapped').querySelectorAll('button')].find(b=>b.textContent.includes('Show player name'));
  const nameBefore=card?.innerText.includes('ReviewStudent'),textBefore=share?.value.includes('ReviewStudent');toggle?.click();const nameAfter=card?.innerText.includes('ReviewStudent');toggle?.click();
  parent.postMessage({qa:true,viewport:innerWidth,maxWidth:Math.max(...widths),theme:document.documentElement.dataset.theme,info,nameBefore,textBefore,nameAfter,shareable:!!share,shareContainsName:share?.value.includes('ReviewStudent')},'*');
 },200);
});<\/script>`;
const learningProbe=`<script>addEventListener('message',e=>{if(e.source!==parent||e.data?.method!=='ui/notifications/tool-result')return;
  setTimeout(()=>{const choices=[...document.getElementById('lessonChoices').querySelectorAll('button')],chosen=choices.find(b=>b.innerText.trim()==='e1');
   const initial={squares:document.getElementById('board').children.length,choices:choices.length,title:document.getElementById('title').innerText,width:document.documentElement.scrollWidth};chosen?.click();
   setTimeout(()=>{const feedback=document.getElementById('lessonFeedback').innerText;
    parent.postMessage({qa:true,viewport:innerWidth,theme:document.documentElement.dataset.theme,maxWidth:Math.max(initial.width,document.documentElement.scrollWidth),initial,feedback,nextVisible:!document.getElementById('lessonNext').hidden},'*');
   },250);
  },160);
});<\/script>`;
try{
  await new Promise((res,rej)=>{server.once('error',rej);server.listen(0,'127.0.0.1',res);});
  await new Promise((res,rej)=>{fixtureHost.once('error',rej);fixtureHost.listen(0,'127.0.0.1',res);});
  await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+server.address().port+'/mcp')));
  const tools=(await client.listTools()).tools;
  const resource=async name=>{const uri=tools.find(t=>t.name===name)?._meta.ui.resourceUri;assert.ok(uri);return (await client.readResource({uri})).contents[0].text;};
  const history=await call('analyze_chess_history',{pgn:readFileSync(new URL('../test/fixtures/overnight-review/controlled-career.pgn',import.meta.url),'utf8'),player:'ReviewStudent',permitted:true});
  assert.ok(!history.isError,JSON.stringify(history));assert.equal(history.structuredContent.wrapped.games,12);
  const start=await call('start_learning',{mode:'beginner'});assert.ok(!start.isError,JSON.stringify(start));
  const actionArgs={name:'advance_learning',session:start.structuredContent.session,action:'answer',answer:'0'};
  const actionResult=await call('advance_learning',{session:actionArgs.session,action:'answer',answer:'0'});assert.ok(!actionResult.isError,JSON.stringify(actionResult));
  const insightHtml=await resource('show_career_overview'),boardHtml=await resource('start_learning');
  for(const width of [320,390,800])for(const theme of ['light','dark']){
    const out=await launch(hostProgram({asset:insightHtml,tool:history,width,theme,probe:insightsProbe}),width,theme,'insights');
    assert.equal(out.viewport,width);assert.ok(out.maxWidth<=width,JSON.stringify(out));assert.equal(out.theme,theme);
    assert.match(out.info.compare,/6 matched pairs/);assert.match(out.info.compare,/75%/);assert.match(out.info.compare,/25%/);assert.match(out.info.skills,/Insufficient evidence/);
    assert.match(out.info.wrapped,/Your chess, in review/);assert.equal(out.nameBefore,false);assert.equal(out.textBefore,false);assert.equal(out.nameAfter,true);assert.equal(out.shareable,true);assert.equal(out.shareContainsName,false);
    console.log(JSON.stringify({label:'actual-career-response',width,theme,maxWidth:out.maxWidth,matchedPairs:6,shareNameHidden:true}));
    if(width===800)continue;
    const lesson=await launch(hostProgram({asset:boardHtml,tool:start,actionResult,actionArgs,width,theme,probe:learningProbe}),width,theme,'lesson');
    assert.equal(lesson.viewport,width);assert.equal(lesson.theme,theme);assert.ok(lesson.maxWidth<=width,JSON.stringify(lesson));
    assert.equal(lesson.initial.squares,64);assert.equal(lesson.initial.choices,4);assert.match(lesson.initial.title,/Learn chess/);assert.ok(lesson.actionSeen&&lesson.answerMatch,JSON.stringify(lesson));
    assert.match(lesson.feedback,/king starts on e1/i);assert.equal(lesson.nextVisible,true);
    console.log(JSON.stringify({label:'actual-learning-response-and-host-action-fixture',width,theme,maxWidth:lesson.maxWidth,squares:64,allowedAction:lesson.answerMatch}));
  }
}finally{await client.close();await new Promise(resolve=>{server.close(resolve);server.closeAllConnections();});await new Promise(resolve=>{fixtureHost.close(resolve);fixtureHost.closeAllConnections();});browser.kill();setTimeout(()=>browser.kill('SIGKILL'),300).unref();rmSync(dir,{recursive:true,force:true});}
