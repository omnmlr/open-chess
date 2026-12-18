/**
 * Real Chromium visual acceptance. The parent frame reproduces the MCP Apps
 * postMessage transport over an opaque-origin iframe. Inputs are deliberately
 * synthetic presentation fixtures, not evidence that any analysis was run.
 * No live AI account, external network, provider credentials or paid service.
 */
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdtempSync,mkdirSync,rmSync,readdirSync} from 'node:fs';
import {resolve,join,dirname} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {tmpdir} from 'node:os';
import {spawn} from 'node:child_process';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const html=readFileSync(join(root,'assets/consumer/visuals.html'),'utf8');
const chrome=process.env.OPENCHESS_TEST_CHROME;
assert.ok(chrome?.startsWith('/'),'Explicit trusted Chromium binary required.');
const screenshotDir=process.env.OPENCHESS_VISUAL_SCREENSHOT_DIR;
if(screenshotDir)mkdirSync(screenshotDir,{recursive:true});
const temp=mkdtempSync(join(tmpdir(),'openchess-visual-browser-'));
const downloads=join(temp,'downloads');
mkdirSync(downloads);
const flags=['--headless','--disable-background-networking','--disable-dev-shm-usage','--no-first-run','--disable-sync','--disable-default-apps','--remote-debugging-pipe','--user-data-dir='+join(temp,'profile')];
if(process.env.OPENCHESS_TEST_TRUST_SANDBOX==='containerized-fixture-only')flags.push('--no-sandbox','--single-process','--no-zygote');
const browser=spawn(chrome,flags,{stdio:['ignore','pipe','pipe','pipe','pipe'],env:{...process.env,XDG_CACHE_HOME:temp}});
let seq=0,buffer='',stderr='';const pending=new Map();
browser.stderr.on('data',chunk=>{stderr=(stderr+chunk.toString()).slice(-2500);});
browser.stdio[4].on('data',chunk=>{buffer+=chunk;const frames=buffer.split('\0');buffer=frames.pop();for(const frame of frames){if(!frame)continue;const m=JSON.parse(frame),p=pending.get(m.id);if(!p)continue;pending.delete(m.id);clearTimeout(p.timer);if(m.error)p.reject(Error(JSON.stringify(m.error)));else p.resolve(m.result);}});
const send=(method,params={},sessionId)=>new Promise((resolve,reject)=>{const id=++seq,timer=setTimeout(()=>{pending.delete(id);reject(Error(method+' timed out: '+stderr));},12000);pending.set(id,{resolve,reject,timer});browser.stdio[3].write(JSON.stringify({id,method,params,sessionId})+'\0');});
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const js=x=>JSON.stringify(x).replaceAll('<','\\u003c');
const dt=(m,d)=>Date.UTC(2026,m-1,d);
const mk=(type,title,data,subtitle,coverage)=>({structuredContent:{kind:'openchess-visual',visual:{type,title,data,...subtitle?{subtitle}:{},...coverage?{coverage}:{}}}});
const fixtures={
 rating:mk('rating-history','Rating history',{pool:'Lichess · Rapid',points:[[1,12,1261],[2,14,1302],[3,18,1287],[4,11,1340],[5,5,1324],[6,9,1368],[7,15,1402],[8,30,1381],[10,1,1463],[12,18,1514]].map(([m,d,rating])=>({at:dt(m,d),rating}))},'Recorded pre-game ratings','10 displayed observations · Jan–Dec 2026'),
 outcomes:mk('outcomes','Game results',{wins:47,draws:8,losses:35},'December · Rapid','90 of 120 completed games imported (scan in progress)'),
 quality:mk('move-quality','Move quality',{white:[{label:'Best',count:12},{label:'Good',count:9},{label:'Inaccuracy',count:2},{label:'Blunder',count:1}],black:[{label:'Best',count:13},{label:'Good',count:7},{label:'Inaccuracy',count:1},{label:'Blunder',count:2}],unreviewed:{white:2,black:3}},'OpenChess classifications','47 of 52 plies reviewed'),
 evaluation:mk('evaluation','Game evaluation',{perspective:'White',points:[{ply:0,value:22},{ply:1,value:50},{ply:2,value:20},{ply:3,value:60},{ply:4,value:-80},{ply:5,value:-25},{ply:6,value:null},{ply:9,value:120},{ply:10,value:240},{ply:11,value:700},{ply:12,value:null,mate:2}]},null,'10 of 13 positions measured'),
 skills:mk('skill-profile','Skill evidence',{items:[{label:'Tactical exercises',value:7,max:10,detail:'Independent, unhinted attempts'},{label:'Endgame exercises',value:5,max:8,detail:'Independent, unhinted attempts'},{label:'Opening knowledge',value:null,detail:'Insufficient evidence'}]},'Observed practice — not an Elo estimate','18 recorded exercises'),
 comparison:mk('comparison','Rapid vs blitz',{firstLabel:'Rapid',secondLabel:'Blitz',rows:[{label:'Games',first:56,second:41},{label:'Win rate',first:53.57,second:36.59,unit:'%'},{label:'Average move time',first:8.3,second:2.4,unit:'s'},{label:'Pressure errors',first:null,second:8}]},'Same player · matched period','Completed games with available clocks'),
 milestone:mk('share-card','Share a rating milestone',{headline:'Personal record',primary:{value:'1600',label:'Rapid rating'},period:'Illustrative rating milestone',emblem:'trophy',layout:'square'},null,"Sample · not a player's record"),
 wrapped:mk('share-card','Share a season recap',{headline:'Chess Wrapped',primary:{value:'824',label:'Completed games'},secondary:[{value:'52%',label:'Win rate'},{value:'+143',label:'Recorded rating change'},{value:'134',label:'Endgames'}],period:'Illustrative · Jan–Dec 2026',layout:'square'},null,'Sample · completed games only'),
 share:mk('share-card','Share a game review',{headline:'Game review',primary:{value:'94.2%',label:'OpenChess accuracy'},secondary:[{value:'2',label:'Great moves'},{value:'0',label:'Blunders'},{value:'1–0',label:'Result'}],period:'Rapid · Dec 2026',playerName:'FixturePrivateName',qualification:'Illustrative independent metric',layout:'square'},null,'42 of 44 plies reviewed'),
};
const invalids={
 nonfinite:mk('outcomes','Invalid',{wins:-1,draws:8,losses:9}),
 wrongPerspective:mk('evaluation','Invalid',{perspective:'Black',points:[{ply:1,value:1}]}),
 malformed:mk('rating-history','Invalid',{pool:'Rapid',points:[{at:dt(7,1),rating:1400},{at:dt(6,1),rating:1300}]}),
 invalidShare:mk('share-card','Invalid',{headline:'Sample',primary:{value:'x',label:'Sample'},layout:'__proto__'}),
};
const extras={
 zero:mk('outcomes','Game results',{wins:0,draws:0,losses:0}),
 single:mk('rating-history','Rating history',{pool:'Chess.com · Blitz',points:[{at:dt(6,1),rating:900}]}),
 inert:mk('comparison','Comparison <img src=x onerror=alert(1)>',{firstLabel:'<b>A</b>',secondLabel:'B',rows:[{label:'<script>bad</script>',first:1,second:null}]}),
 unknownSkills:mk('skill-profile','Skill evidence',{items:Array.from({length:12},(_,i)=>({label:'Unmeasured area '+i,value:null,detail:'Insufficient evidence'}))},'Independent observations','No independent diagnostic attempts'),
 pagination:mk('rating-history','Rating history',{pool:'Rapid',points:Array.from({length:40},(_,i)=>({at:dt(1,1)+i*86400000,rating:900+i}))}),
};
function host(payload,width,theme,{allowDownload=false,mode='normal',mediated=null,asset=html}={}){
 const probe=`<script>
 const mode=${js(mode)};
 addEventListener('message',ev=>{
  if(ev.source!==parent||ev.data?.method!=='ui/notifications/tool-result')return;
  setTimeout(()=>{
   const el=id=>document.getElementById(id),canvas=el('visual').querySelector('canvas'),value=()=>canvas?.toDataURL('image/png');
   const text=()=>document.body.innerText;
   const out={qa:true,vw:innerWidth,sw:document.documentElement.scrollWidth,theme:document.documentElement.dataset.theme,bg:getComputedStyle(el('shell')).backgroundColor,text:text(),title:el('title').innerText,height:Math.ceil(el('shell').getBoundingClientRect().bottom+4),scrollAreas:[...document.querySelectorAll('*')].filter(e=>['auto','scroll'].includes(getComputedStyle(e).overflowY)&&e.scrollHeight>e.clientHeight).length,svgs:el('visual').querySelectorAll('svg').length,paths:[...el('visual').querySelectorAll('path.series')].map(p=>p.getAttribute('d')),tableRows:el('visual').querySelectorAll('tbody tr').length,imgCount:document.querySelectorAll('img').length,detail:!!el('visual').querySelector('details')};
   if(mode==='pagination'){
     const d=el('visual').querySelector('details');d.open=true;const rows=()=>[...d.querySelectorAll('tbody tr')].map(r=>r.innerText);out.page1=rows();const next=[...d.querySelectorAll('button')].find(b=>b.textContent==='Next');next.click();out.page2=rows();next.click();out.page3=rows();out.nextDisabled=next.disabled;out.pageHeight=el('shell').scrollHeight;
   }
   if(canvas&&!canvas.hidden){
     const buttons=[...el('visual').querySelectorAll('button')],initial=value(),alt=()=>canvas.getAttribute('aria-label'),name=buttons.find(b=>b.textContent==='Show player name'),show=()=>name?.click();
     out.png=initial.startsWith('data:image/png;base64,');out.initialAlt=alt();out.initialDims=[canvas.width,canvas.height];out.initialNameDOM=text().includes('FixturePrivateName');
     if(mode==='share-check'||mode==='share-layouts'){
      out.layouts={};for(const lab of ['1:1','9:16','16:9']){const b=buttons.find(b=>b.textContent===lab);b.click();const url=value(),header=Uint8Array.from(atob(url.split(',')[1]).slice(0,24),c=>c.charCodeAt(0)),view=new DataView(header.buffer);out.layouts[lab]={dims:[canvas.width,canvas.height],encoded:[view.getUint32(16),view.getUint32(20)],signature:[...header.slice(0,8)].join(','),hidden:canvas.hidden,disabled:buttons.find(x=>x.textContent==='Download PNG').disabled,alt:alt(),png:url.slice(0,22)};}
      const sq=buttons.find(b=>b.textContent==='1:1');sq.click();if(mode==='share-check'){show();out.withNameAlt=alt();out.withNamePixels=value()!==initial;show();out.hiddenAgainAlt=alt();out.hiddenAgainPixels=value()===initial;}
     }
     out.minTarget=Math.min(...buttons.map(b=>b.getBoundingClientRect().height));out.disabled=buttons.find(b=>b.textContent==='Download PNG').disabled;
     const box=buttons.find(b=>b.textContent==='Download PNG').getBoundingClientRect();out.downloadBox={x:box.left+box.width/2,y:box.top+box.height/2};
   }
   parent.postMessage(out,'*');
  },110);
 });
 addEventListener('focusin',e=>parent.postMessage({focus:true,text:e.target.textContent,ring:getComputedStyle(e.target).outlineWidth},'*'));
 addEventListener('click',e=>{if(e.target.textContent==='Download PNG')setTimeout(()=>parent.postMessage({downloadStatus:true,text:document.querySelector('.status')?.textContent},'*'),25);});
 </script>`;
 return `<!doctype html><html><head><meta charset=utf-8><style>body{margin:0;background:${theme==='dark'?'#000':'#fff'}}iframe{border:0;width:${width}px;height:850px;display:block}</style></head><body><script>
 const f=document.createElement('iframe');f.setAttribute('sandbox','allow-scripts${allowDownload?' allow-downloads':''}');const data=${js(payload)};
 addEventListener('message',e=>{if(e.source!==f.contentWindow)return;const m=e.data;
 if(m?.method==='ui/initialize'){f.contentWindow.postMessage({jsonrpc:'2.0',id:m.id,result:{protocolVersion:'2026-01-26',hostContext:{theme:'${theme}'},hostCapabilities:${mediated?'{downloadFile:{}}':'{}'}}},'*');}
 if(m?.method==='ui/notifications/initialized'){f.contentWindow.postMessage({jsonrpc:'2.0',method:'ui/notifications/tool-result',params:data},'*');}
 if(m?.method==='ui/notifications/size-changed'){f.style.height=m.params.height+'px';document.body.dataset.size=m.params.height;}
 if(m?.method==='ui/download-file'){
   document.body.dataset.hostDownload=JSON.stringify(m.params);
   const deny=${js(mediated==='deny')};
   setTimeout(()=>f.contentWindow.postMessage({jsonrpc:'2.0',id:m.id,...(deny?{error:{code:-32000,message:'Declined in fixture'}}:{result:{}})},'*'),10);
 }
 if(m?.qa)document.body.dataset.qa=JSON.stringify(m);
 if(m?.focus)document.body.dataset.focus=JSON.stringify(m);
 if(m?.downloadStatus)document.body.dataset.download=JSON.stringify(m);
 });
 f.srcdoc=${js(asset.replace('</body>',probe+'</body>'))};document.body.append(f);
 </script></body></html>`;
}
async function run(label,payload,width,theme,options={}){
 const {targetId}=await send('Target.createTarget',{url:'about:blank'});const {sessionId}=await send('Target.attachToTarget',{targetId,flatten:true});const cmd=(m,p={})=>send(m,p,sessionId);
 try{
  await cmd('Page.enable');await cmd('Page.bringToFront');await cmd('Emulation.setDeviceMetricsOverride',{width,height:980,deviceScaleFactor:1,mobile:false});
  const {frameTree}=await cmd('Page.getFrameTree');
  await cmd('Page.setDocumentContent',{frameId:frameTree.frame.id,html:host(payload,width,theme,options)});
  async function read(key){for(let i=0;i<80;i++){const raw=(await cmd('Runtime.evaluate',{expression:`document.body?.dataset.${key}`,returnByValue:true})).result?.value;if(raw)return JSON.parse(raw);await delay(40);}throw Error('Missing '+key+' '+label+' '+width+' '+theme);}
  const qa=await read('qa');
  assert.equal(qa.vw,width);assert.equal(qa.theme,theme);assert.equal(qa.bg,theme==='dark'?'rgb(0, 0, 0)':'rgb(255, 255, 255)');assert.ok(qa.sw<=width,JSON.stringify(qa));assert.equal(qa.scrollAreas,0);
  if(label in invalids)assert.match(qa.text,/invalid data|No valid visual/);
  else assert.match(qa.text,new RegExp(payload.structuredContent.visual.title.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')));
  if(label==='rating')assert.ok(qa.height<=520&&qa.paths.length===1&&qa.text.includes('1,514'),JSON.stringify(qa));
  if(label==='outcomes')assert.ok(qa.height<=390&&qa.text.includes('90 of 120'));
  if(label==='quality')assert.ok(qa.text.includes('Not reviewed')&&qa.tableRows===5);
  if(label==='evaluation')assert.ok(qa.paths[0].split('M').length===3&&qa.text.includes('Gaps are not measured'));
  if(label==='skills')assert.ok(qa.text.includes('Not measured')&&qa.text.includes('7 / 10'));
  if(label==='comparison')assert.ok(qa.text.includes('— means not measured'));
  if(label==='share'){assert.ok(qa.png&&!qa.disabled);assert.equal(qa.initialNameDOM,false);assert.ok(!qa.initialAlt.includes('FixturePrivateName'));assert.ok(qa.initialAlt.includes('42 of 44 plies reviewed'));assert.deepEqual(qa.initialDims,[1080,1080]);assert.ok(qa.minTarget>=44);}
  if(options.mode==='share-check'||options.mode==='share-layouts'){
   assert.deepEqual(qa.layouts['1:1'].dims,[1080,1080]);assert.deepEqual(qa.layouts['9:16'].dims,[1080,1920]);assert.deepEqual(qa.layouts['16:9'].dims,[1600,900]);
   for(const l of Object.values(qa.layouts))assert.ok(!l.hidden&&!l.disabled&&l.png==='data:image/png;base64,'&&l.signature==='137,80,78,71,13,10,26,10'&&l.dims.every((n,i)=>n===l.encoded[i]),JSON.stringify(qa));
   if(options.mode==='share-check'){assert.ok(qa.withNameAlt.includes('FixturePrivateName')&&qa.withNamePixels);assert.ok(!qa.hiddenAgainAlt.includes('FixturePrivateName')&&qa.hiddenAgainPixels);}
   // A real keyboard Tab enters the sandboxed UI; focus ring must be visible.
   await cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});await cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
   const focus=await read('focus');assert.ok(parseFloat(focus.ring)>=2,JSON.stringify(focus));
   // Genuine user-gesture download; do not mistake an anchor click for a saved file.
   const {x,y}=qa.downloadBox;await cmd('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,x,y});await cmd('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,x,y});
   const status=await read('download');
   if(options.mediated){
    assert.match(status.text,options.mediated==='accept'?/accepted the PNG download request/:/did not complete the PNG download/);
    const request=await read('hostDownload');assert.equal(request.contents.length,1);const c=request.contents[0];assert.equal(c.type,'resource');assert.equal(c.resource.uri,'file:///openchess-square.png');assert.equal(c.resource.mimeType,'image/png');const png=Buffer.from(c.resource.blob,'base64');
    assert.equal(png.subarray(0,8).toString('hex'),'89504e470d0a1a0a');assert.equal(png.readUInt32BE(16),1080);assert.equal(png.readUInt32BE(20),1080);
    if(screenshotDir&&options.mediated==='accept')writeFileSync(join(screenshotDir,'host-mediated-example.png'),png);
    await delay(300);assert.equal(readdirSync(downloads).length,0,'Mediated request must never bypass host confirmation with a direct download');
   }else if(options.allowDownload){
    assert.match(status.text,/If your chat allows downloads/);
    for(let i=0;i<100&&!readdirSync(downloads).some(x=>x.endsWith('.png'));i++)await delay(50);
    const file=readdirSync(downloads).find(x=>x.endsWith('.png'));assert.ok(file,'PNG download did not reach disk');
    const png=readFileSync(join(downloads,file));assert.equal(png.subarray(0,8).toString('hex'),'89504e470d0a1a0a');assert.equal(png.readUInt32BE(16),1080);assert.equal(png.readUInt32BE(20),1080);
    if(screenshotDir)writeFileSync(join(screenshotDir,'downloaded-'+label+'.png'),png);
    rmSync(join(downloads,file));
   }else{assert.match(status.text,/If your chat allows downloads/);await delay(300);assert.equal(readdirSync(downloads).filter(x=>x.endsWith('.png')).length,0,'Download unexpectedly bypassed sandbox');}
  }
  if(label==='milestone'||label==='wrapped')assert.ok(qa.png&&!qa.disabled&&qa.initialAlt.includes('Sample'))
  if(label==='unknownSkills')assert.ok(qa.height<=320&&qa.text.includes('Not measured · 12 areas')&&qa.tableRows===12&&qa.detail,JSON.stringify(qa));
  if(label==='zero')assert.match(qa.text,/No completed games/);
  if(label==='single')assert.match(qa.text,/no trend yet/);
  if(label==='inert')assert.ok(qa.text.includes('<script>bad</script>')&&qa.imgCount===0);
  if(label==='pagination')assert.ok(qa.page1.length===16&&qa.page2.length===16&&qa.page3.length===8&&qa.nextDisabled&&qa.pageHeight<1000);
  if(options.actual){
   assert.ok(!qa.text.includes('invalid data')&&!qa.text.includes('No valid visual')&&!qa.text.includes('Waiting for OpenChess'),JSON.stringify(qa));
   const d=payload.structuredContent.visual.data,type=payload.structuredContent.visual.type;
   if(type==='rating-history')assert.ok(qa.paths.length===1&&qa.text.includes(d.pool)&&qa.text.includes(new Intl.NumberFormat('en-US').format(d.points.at(-1).rating)));
   if(type==='outcomes')assert.ok(qa.text.includes('Completed games')&&qa.text.includes(String(d.wins+d.draws+d.losses)));
   if(type==='comparison')assert.ok(qa.text.includes(d.firstLabel)&&qa.text.includes(d.secondLabel)&&qa.tableRows===d.rows.length);
   if(type==='skill-profile')assert.ok(qa.text.includes('Not measured'));
   if(type==='share-card'){assert.ok(qa.png&&!qa.disabled);assert.ok(!qa.initialAlt.includes('ReviewStudent'));assert.ok(qa.initialAlt.includes(d.primary.value+' '+d.primary.label));assert.deepEqual(qa.initialDims,[1080,1080]);}
  }
  if(screenshotDir&&(label in fixtures||options.actual)&&[390,800].includes(width)&&!options.mode){
   const capture=await cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,clip:{x:0,y:0,width,height:Math.min(980,qa.height),scale:1}});
   writeFileSync(join(screenshotDir,`${label}-${width}-${theme}.png`),Buffer.from(capture.data,'base64'));
  }
  console.log(JSON.stringify({label,width,theme,height:qa.height,scrollWidth:qa.sw,mode:options.mode??'normal'}));
 }finally{await send('Target.closeTarget',{targetId});}
}

async function integratedCheckout(checkout){
 const r=resolve(checkout),load=p=>import(pathToFileURL(join(r,p)).href);
 const {Client}=await load('node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js');
 const {StreamableHTTPClientTransport}=await load('node_modules/@modelcontextprotocol/sdk/dist/esm/client/streamableHttp.js');
 const {createConsumerHttp}=await load('src/consumer-http.mjs');
 const {createOvernightConsumerExtension}=await load('src/consumer-overnight.mjs');
 const server=createConsumerHttp({extension:createOvernightConsumerExtension({learningSecret:'fixture-only visual qualification secret 2026 alpha beta'})});
 const client=new Client({name:'openchess-real-mcp-presentation-fixture',version:'0.1.0'});
 try{
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+server.address().port+'/mcp')));
  const tools=(await client.listTools()).tools,tool=name=>tools.find(x=>x.name===name);
  const analytical=['analyze_chess_history','compare_chess_performance','get_player_skill_profile','plan_chess_training','review_completed_game','review_completed_game_page','analyze_deep_position','explore_chess_opening'];
  for(const name of analytical){const t=tool(name);assert.ok(t,name);assert.equal(t._meta?.ui?.resourceUri,undefined,name+' unexpectedly auto-renders');assert.equal(t._meta?.['openai/outputTemplate'],undefined,name+' has legacy auto-render');}
  const uri='ui://openchess/visuals-v1.html';assert.equal(tool('show_chess_visual')._meta.ui.resourceUri,uri);
  for(const name of ['show_career_overview','start_learning','advance_learning'])assert.ok(tool(name)?._meta?.ui?.resourceUri,name+' lost its explicit interactive view');
  const resource=await client.readResource({uri});
  const asset=resource.contents[0].text;assert.equal(asset,readFileSync(join(r,'assets/consumer/visuals.html'),'utf8'));assert.equal(resource.contents[0].mimeType,'text/html;profile=mcp-app');
  const pgn=readFileSync(join(r,'test/fixtures/overnight-review/controlled-career.pgn'),'utf8'),player='ReviewStudent';
  const call=async(name,args)=>{const result=await client.callTool({name,arguments:args});assert.ok(!result.isError,JSON.stringify(result));assert.ok(result.structuredContent,name);return result;};
  const outcome=await call('analyze_chess_history',{pgn,player,permitted:true});assert.equal(outcome.structuredContent.overall.games,12);assert.deepEqual(['wins','draws','losses'].map(k=>outcome.structuredContent.overall[k]),[5,2,5]);
  const compare=await call('compare_chess_performance',{pgn,player,permitted:true,left:{label:'Rapid cohort',timeClasses:['rapid']},right:{label:'Blitz cohort',timeClasses:['blitz']}});assert.equal(compare.structuredContent.left.games,6);assert.equal(compare.structuredContent.right.games,6);
  const skills=await call('get_player_skill_profile',{pgn,player,permitted:true});assert.equal(skills.structuredContent.coverage.careerGames,12);assert.ok(skills.structuredContent.dimensions.every(x=>x.assessment.estimatePct===null),'No independent diagnostic grade should be invented');
  const returned=[];let serial=0;
  for(const result of [outcome,compare,skills]){
   const s=result.structuredContent;assert.equal(typeof s.visualReceipt,'string');assert.ok(Array.isArray(s.visualOptions)&&s.visualOptions.length);
   for(const option of s.visualOptions){
    const payload=await call('show_chess_visual',{receipt:s.visualReceipt,index:option.index});
    assert.equal(payload.structuredContent.kind,'openchess-visual');assert.equal(payload.structuredContent.visual.type,option.type);
    assert.ok(!JSON.stringify(payload).includes(player),'Presentation default exposed fixture player name');
    const label='actual-'+option.type+'-'+(++serial);returned.push(option.type);
    for(const theme of ['light','dark'])for(const width of [320,390,800])await run(label,payload,width,theme,{asset,actual:true});
   }
  }
  for(const type of ['outcomes','rating-history','share-card','skill-profile','comparison'])assert.ok(returned.includes(type),'Missing actual renderer '+type);
  const rejected=await client.callTool({name:'show_chess_visual',arguments:{receipt:outcome.structuredContent.visualReceipt,index:999}});
  assert.equal(rejected.isError,true);
  console.log(JSON.stringify({actualMcp:true,ordinaryAnalyticsWithoutUi:analytical.length,explicitUi:['show_chess_visual','show_career_overview','start_learning','advance_learning'],careerGames:12,wins:5,draws:2,losses:5,returnedTypes:returned,renderedCases:returned.length*6,source:'checked-in synthetic controlled-career PGN; authenticated provider and premium-game-review not tested here'}));
 }finally{await client.close();await new Promise(resolve=>server.close(resolve));}
}
try{
 await send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:downloads});
 if(process.env.OPENCHESS_VISUAL_ACCEPTANCE_ROOT){
   await integratedCheckout(process.env.OPENCHESS_VISUAL_ACCEPTANCE_ROOT);
 }else{
  for(const [label,payload] of Object.entries(fixtures))for(const width of [320,390,800])for(const theme of ['light','dark'])await run(label,payload,width,theme);
  for(const [label,payload] of Object.entries(invalids))await run(label,payload,320,'dark');
  for(const [label,payload] of Object.entries(extras))await run(label,payload,390,'dark',{mode:label==='pagination'?'pagination':'normal'});
  await run('share',fixtures.share,390,'dark',{mode:'share-check',allowDownload:true});
  await run('share',fixtures.share,390,'dark',{mode:'share-check',allowDownload:false});
  await run('share',fixtures.share,390,'dark',{mode:'share-check',mediated:'accept'});
  await run('share',fixtures.share,390,'dark',{mode:'share-check',mediated:'deny'});
  await run('milestone',fixtures.milestone,390,'dark',{mode:'share-layouts',allowDownload:true});
  await run('wrapped',fixtures.wrapped,390,'dark',{mode:'share-layouts',allowDownload:true});
  console.log('PASS: 69 real browser scenarios, including compact missing evidence, exportable card examples, optional host-mediated PNG, direct saving and blocked-host fallback');
 }
}finally{browser.kill();await delay(200);rmSync(temp,{recursive:true,force:true});}
