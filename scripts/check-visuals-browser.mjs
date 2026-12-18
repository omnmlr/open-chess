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
const fixtureAvatar='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAANElEQVR4nA3HMQEAMAgEMeSg5EUwowAJjC8DSaeozZbIQkUXW0QOGnrY+TEybdY/h44+9niFOhpRzhns2QAAAABJRU5ErkJggg==';
const fixtures={
 matchup:mk('move-quality','Game review',{white:[{label:'Brilliant',count:0},{label:'Great',count:1},{label:'Best',count:15},{label:'Excellent',count:1},{label:'Good',count:1},{label:'Forced',count:0},{label:'Inaccuracy',count:0},{label:'Mistake',count:0},{label:'Miss',count:0},{label:'Blunder',count:0},{label:'Unclassified',count:0}],black:[{label:'Brilliant',count:0},{label:'Great',count:0},{label:'Best',count:5},{label:'Excellent',count:6},{label:'Good',count:1},{label:'Forced',count:1},{label:'Inaccuracy',count:0},{label:'Mistake',count:1},{label:'Miss',count:0},{label:'Blunder',count:1},{label:'Unclassified',count:1}],unreviewed:{white:0,black:0},match:{white:{name:'FixtureWhite_ReallyLongChessNickname_123456789',rating:1428,ratingBasis:'pre-game',avatar:fixtureAvatar,accuracy:{value:97.8,scored:17,eligible:17}},black:{name:'FixtureBlack',rating:1462,ratingBasis:'post-game',avatar:'https://invalid.example/avatar.jpg',accuracy:{value:91.47,scored:14,eligible:15,sampleBased:true}},result:'1-0',timeClass:'Rapid',timeControl:'10+5'}},null,'Illustrative controlled display data · 33 of 33 half-moves reviewed'),
 personal:mk('share-card','Game performance',{headline:'Game performance',player:{side:'black',name:'FixturePrivateName_ReallyLongChessNickname_123456789',rating:1462,ratingBasis:'post-game',avatar:fixtureAvatar,anonymous:true},game:{result:'1-0',timeClass:'Rapid',timeControl:'10+5'},primary:{value:'91.47%',label:'OpenChess accuracy'},secondary:[{category:'best',value:'5',label:'Best moves'},{category:'excellent',value:'6',label:'Excellent'},{category:'blunder',value:'1',label:'Blunders'}],qualification:'Illustrative estimate · 14/15 choices',accuracyScope:{scored:14,eligible:15,sampleBased:true,tiny:false,partial:false},layout:'square'},null,'33/33 half-moves reviewed · sample'),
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
const referenceRows=[['Brilliant',0,0],['Great',0,0],['Best',15,5],['Excellent',1,6],['Good',1,1],['Forced',0,1],['Inaccuracy',0,0],['Mistake',0,1],['Miss',0,0],['Blunder',0,1]];
const exactMatch=mk('move-quality','Game review',{white:referenceRows.map(([label,count])=>({label,count})),black:referenceRows.map(([label,_,count])=>({label,count})),match:{white:{name:'YoungCreator',rating:1428,accuracy:{value:97.8,scored:15,eligible:15}},black:{name:'KnightSlayer',rating:1462,accuracy:{value:91.5,scored:14,eligible:15}},result:'1-0',timeClass:'Rapid'}},null,undefined);
const exactCard=mk('share-card','Game performance',{headline:'Game performance',player:{side:'black',name:'KnightSlayer',rating:1462,anonymous:true},game:{timeClass:'Rapid'},primary:{value:'91.5%',label:'OpenChess accuracy'},secondary:[{category:'best',value:'5',label:'Best'},{category:'excellent',value:'6',label:'Excellent'},{category:'blunder',value:'1',label:'Blunder'}],qualification:'Estimated accuracy · 14 of 15 eligible decisions',accuracyScope:{scored:14,eligible:15,sampleBased:true,partial:false,tiny:false},layout:'reference'});
const extras={
 overfullShare:mk('share-card','Share a game review',{headline:'Game summary',primary:{value:'94.2%',label:'Accuracy'},qualification:'W'.repeat(130),layout:'square'},null,'W'.repeat(45)),
 zero:mk('outcomes','Game results',{wins:0,draws:0,losses:0}),
 single:mk('rating-history','Rating history',{pool:'Chess.com · Blitz',points:[{at:dt(6,1),rating:900}]}),
 inert:mk('comparison','Comparison <img src=x onerror=alert(1)>',{firstLabel:'<b>A</b>',secondLabel:'B',rows:[{label:'<script>bad</script>',first:1,second:null}]}),
 unknownSkills:mk('skill-profile','Skill evidence',{items:Array.from({length:12},(_,i)=>({label:'Unmeasured area '+i,value:null,detail:'Insufficient evidence'}))},'Independent observations','No independent diagnostic attempts'),
 pagination:mk('rating-history','Rating history',{pool:'Rapid',points:Array.from({length:40},(_,i)=>({at:dt(1,1)+i*86400000,rating:900+i}))}),
};
function host(payload,width,theme,{allowDownload=false,mode='normal',mediated=null,asset=html,actual=false}={}){
 const instrument=`<script>(()=>{const p=CanvasRenderingContext2D.prototype,rect=p.fillRect,draw=p.fillText,photo=p.drawImage;window.__qaFooter=[];window.__qaPhotos=0;window.__qaDrawText=[];p.fillRect=function(x,y,w,h){if(x===0&&y===0&&w===this.canvas.width&&h===this.canvas.height){window.__qaFooter=[];window.__qaPhotos=0;window.__qaDrawText=[];}return rect.apply(this,arguments);};p.fillText=function(value,x,y){window.__qaDrawText.push({text:String(value),x,y});if(this.fillStyle==='#c4c4cc'||this.fillStyle==='#a5a5a5'&&y>=1050&&y<1130){const m=this.getTransform(),font=parseFloat(this.font.match(/([0-9.]+)px/)?.[1]);window.__qaFooter.push({text:String(value),x:m.e+x*m.a,y:m.f+y*m.d,fontPx:font*m.a,width:this.measureText(value).width*m.a,align:this.textAlign,canvasWidth:this.canvas.width,canvasHeight:this.canvas.height});}return draw.apply(this,arguments);};p.drawImage=function(){window.__qaPhotos++;return photo.apply(this,arguments);};})();</script>`;
 const probe=`<script>
 const mode=${js(mode)},captureLayouts=${js(actual&&['share-layouts','share-check'].includes(mode))};
 addEventListener('message',ev=>{
  if(ev.source!==parent||ev.data?.method!=='ui/notifications/tool-result')return;
  setTimeout(()=>{
   const el=id=>document.getElementById(id),canvas=el('visual').querySelector('canvas'),value=()=>canvas?.toDataURL('image/png');
   const text=()=>document.body.innerText;
   const art=el('visual').querySelector('.reference-match-svg'),artRect=art?.getBoundingClientRect();
   const out={qa:true,artText:art?.textContent,artAlt:art?.getAttribute('aria-label'),artBox:artRect?{x:artRect.x,y:artRect.y,width:artRect.width,height:artRect.height}:null,vw:innerWidth,sw:document.documentElement.scrollWidth,theme:document.documentElement.dataset.theme,bg:getComputedStyle(el('shell')).backgroundColor,text:text(),title:el('title').innerText,height:Math.ceil(el('shell').getBoundingClientRect().bottom+4),scrollAreas:[...document.querySelectorAll('*')].filter(e=>['auto','scroll'].includes(getComputedStyle(e).overflowY)&&e.scrollHeight>e.clientHeight).length,svgs:el('visual').querySelectorAll('svg').length,paths:[...el('visual').querySelectorAll('path.series')].map(p=>p.getAttribute('d')),tableRows:el('visual').querySelectorAll('tbody tr').length,imgCount:document.querySelectorAll('img,image[data-player-photo]').length,visibleImgs:[...document.querySelectorAll('img,image[data-player-photo]')].filter(i=>i.tagName.toLowerCase()==='image'?i.getAttribute('data-loaded')==='true':!i.hidden&&i.naturalWidth>0).length,semanticIcons:[...el('visual').querySelectorAll('svg[data-classification]')].map(i=>i.getAttribute('data-classification')),detail:!!el('visual').querySelector('details'),subtitleHidden:el('subtitle').hidden,canvasHidden:canvas?.hidden,downloadDisabled:el('visual').querySelector('button.primary')?.disabled};
   if(art){
    const bbox=e=>{const b=e.getBBox();return {left:b.x,right:b.x+b.width};};
    out.nameBounds=[...art.querySelectorAll('[data-reference-player-name]')].map(e=>({...bbox(e),full:e.getAttribute('aria-label'),display:e.firstChild?.textContent}));
    const time=art.querySelector('[data-reference-time]');out.timeBounds=time?bbox(time):null;
   }
   if(mode==='identity-check'){const toggle=el('visual').querySelector('.match-privacy');const snap=()=>el('visual').querySelector('.reference-match-svg')?.getAttribute('aria-label')??text();out.identityBefore=snap();out.imagesBefore=document.querySelectorAll('img,image[data-player-photo]').length;toggle.click();out.identityHidden=snap();out.imagesHidden=document.querySelectorAll('img,image[data-player-photo]').length;toggle.click();out.identityRestored=snap();out.imagesRestored=document.querySelectorAll('img,image[data-player-photo]').length;}
   if(mode==='pagination'){
     const d=el('visual').querySelector('details');d.open=true;const rows=()=>[...d.querySelectorAll('tbody tr')].map(r=>r.innerText);out.page1=rows();const next=[...d.querySelectorAll('button')].find(b=>b.textContent==='Next');next.click();out.page2=rows();next.click();out.page3=rows();out.nextDisabled=next.disabled;out.pageHeight=el('shell').scrollHeight;
   }
   if(canvas&&!canvas.hidden){
     const footer=()=>window.__qaFooter.map(row=>({...row,effectivePx:row.fontPx*(canvas.getBoundingClientRect().width-2)/canvas.width}));
     const buttons=[...el('visual').querySelectorAll('button')],initial=value(),alt=()=>canvas.getAttribute('aria-label'),name=buttons.find(b=>['Show player name','Show identity'].includes(b.textContent)),show=()=>name?.click();
     out.photosInitial=window.__qaPhotos;out.drawText=window.__qaDrawText.slice();out.footer=footer();out.png=initial.startsWith('data:image/png;base64,');out.initialAlt=alt();out.initialDims=[canvas.width,canvas.height];out.initialNameDOM=text().includes('FixturePrivateName');
     if(mode==='share-check'||mode==='share-layouts'){
      const layouts=buttons.some(b=>b.textContent==='3:4')?['3:4','1:1','9:16','16:9']:['1:1','9:16','16:9'],initialLabel=buttons.find(b=>b.classList.contains('layout')&&b.getAttribute('aria-pressed')==='true')?.textContent??'1:1';
      out.layouts={};for(const lab of layouts){const b=buttons.find(b=>b.textContent===lab);b.click();const url=value(),header=Uint8Array.from(atob(url.split(',')[1]).slice(0,24),c=>c.charCodeAt(0)),view=new DataView(header.buffer);out.layouts[lab]={dims:[canvas.width,canvas.height],encoded:[view.getUint32(16),view.getUint32(20)],signature:[...header.slice(0,8)].join(','),hidden:canvas.hidden,disabled:buttons.find(x=>x.textContent==='Download PNG').disabled,alt:alt(),png:url.slice(0,22),footer:footer(),...(captureLayouts?{image:url.slice(22)}:{})};}
      const sq=buttons.find(b=>b.textContent===initialLabel);sq.click();if(mode==='share-check'){show();out.withNameAlt=alt();out.withNamePixels=value()!==initial;out.photosNamed=window.__qaPhotos;out.namedLayouts={};for(const lab of layouts){buttons.find(b=>b.textContent===lab).click();out.namedLayouts[lab]={hidden:canvas.hidden,disabled:buttons.find(x=>x.textContent==='Download PNG').disabled,alt:alt(),footer:footer(),dims:[canvas.width,canvas.height],photos:window.__qaPhotos,...(captureLayouts?{image:value().slice(22)}:{})};}sq.click();show();out.hiddenAgainAlt=alt();out.hiddenAgainPixels=value()===initial;out.photosHidden=window.__qaPhotos;}
     }
     if(mode==='named-preview'||mode==='reference-qa'){show();out.namedPreviewAlt=alt();if(mode==='reference-qa')out.referenceImage=value().slice(22);out.namedPreviewPhotos=window.__qaPhotos;out.namedPreviewVisible=!canvas.hidden&&!buttons.find(x=>x.textContent==='Download PNG').disabled;}
     out.minTarget=Math.min(...buttons.map(b=>b.getBoundingClientRect().height));out.disabled=buttons.find(b=>b.textContent==='Download PNG').disabled;
     const box=buttons.find(b=>b.textContent==='Download PNG').getBoundingClientRect();out.downloadBox={x:box.left+box.width/2,y:box.top+box.height/2};
   }
   parent.postMessage(out,'*');
  },110);
 });
 addEventListener('focusin',e=>parent.postMessage({focus:true,text:e.target.textContent,ring:getComputedStyle(e.target).outlineWidth},'*'));
 addEventListener('click',e=>{if(e.target.textContent!=='Download PNG')return;let ticks=0;const timer=setInterval(()=>{const status=document.querySelector('.status')?.textContent;if(status&&status!=='Confirm the PNG download in your chat.'||++ticks>=120){clearInterval(timer);parent.postMessage({downloadStatus:true,text:status},'*');}},25);});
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
 f.srcdoc=${js(asset.replace('<script>',instrument+'<script>').replace('</body>',probe+'</body>'))};document.body.append(f);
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
  assert.equal(qa.vw,width);assert.equal(qa.theme,theme);const visual=payload.structuredContent.visual,referenceArt=visual.type==='move-quality'||visual.type==='share-card'&&visual.data.player;assert.equal(qa.bg,referenceArt||theme==='dark'?'rgb(0, 0, 0)':'rgb(255, 255, 255)');assert.ok(qa.sw<=width,JSON.stringify(qa));assert.equal(qa.scrollAreas,0);
  if(label in invalids)assert.match(qa.text,/invalid data|No valid visual/);
  else if(['share-card','move-quality'].includes(payload.structuredContent.visual.type))assert.equal(qa.title,payload.structuredContent.visual.title);
  else assert.match(qa.text,new RegExp(payload.structuredContent.visual.title.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')));
  if(label==='rating')assert.ok(qa.height<=520&&qa.paths.length===1&&qa.text.includes('1,514'),JSON.stringify(qa));
  if(label==='outcomes')assert.ok(qa.height<=390&&qa.text.includes('90 of 120'));
  if(label==='quality')assert.ok(qa.artText.includes('Not reviewed')&&qa.tableRows===5&&qa.semanticIcons.length===5);
  if(label==='matchup'){assert.ok(qa.artAlt.includes('FixtureWhite_ReallyLongChessNickname_123456789')&&qa.artAlt.includes('FixtureBlack')&&qa.artText.includes('1428')&&qa.artText.includes('1462')&&qa.artText.includes('Rapid')&&qa.artText.includes('91.5%')&&qa.artAlt.includes('14/15'));assert.equal(qa.semanticIcons.length,11);assert.equal(qa.imgCount,1);assert.equal(qa.visibleImgs,1);if(options.mode==='identity-check'){assert.ok(!qa.identityHidden.includes('FixtureWhite')&&!qa.identityHidden.includes('FixtureBlack'));assert.equal(qa.imagesHidden,0);assert.ok(qa.identityRestored.includes('FixtureWhite')&&qa.identityRestored.includes('FixtureBlack'));assert.equal(qa.imagesRestored,1);}}
  if(visual.type==='move-quality'&&qa.nameBounds){
   assert.equal(qa.nameBounds.length,2);const [left,right]=qa.nameBounds;
   assert.ok(left.left>=51&&right.right<=848&&left.right<=right.left-14,JSON.stringify(qa.nameBounds));
   if(qa.timeBounds){assert.ok(left.right<=qa.timeBounds.left-14&&right.left>=qa.timeBounds.right+14,JSON.stringify({names:qa.nameBounds,time:qa.timeBounds}));}
   if(label==='matchup')assert.ok(left.full==='FixtureWhite_ReallyLongChessNickname_123456789'&&left.display.endsWith('…'),'Long names must retain accessible full identity with visual ellipsis.');
  }
  if(label==='evaluation')assert.ok(qa.paths[0].split('M').length===3&&qa.text.includes('Gaps are not measured'));
  if(label==='skills')assert.ok(qa.text.includes('Not measured')&&qa.text.includes('7 / 10'));
  if(label==='comparison')assert.ok(qa.text.includes('— means not measured'));
  if(label==='share'){assert.ok(qa.png&&!qa.disabled);assert.equal(qa.initialNameDOM,false);assert.ok(!qa.initialAlt.includes('FixturePrivateName'));assert.ok(qa.initialAlt.includes('42 of 44 plies reviewed'));assert.deepEqual(qa.initialDims,[1080,1080]);assert.ok(qa.minTarget>=44);}
  const isShare=payload.structuredContent.visual.type==='share-card'&&!(label in invalids)&&label!=='overfullShare';
  const normalized=value=>value.replace(/\s+/g,' ').trim();
  const verifyFoot=(rows,dims)=>{const visual=payload.structuredContent.visual,game=!!visual.data.player,qual=[visual.data.qualification,(!game||visual.data.accuracyScope?.partial)?visual.coverage:null].filter((v,i,a)=>v&&a.indexOf(v)===i);if(!qual.length)return;assert.ok(rows?.length,'Missing material card scope');assert.equal(normalized(rows.map(x=>x.text).join(' ')),normalized(qual.join(' ')));for(const row of rows){const left=row.align==='center'?row.x-row.width/2:row.x;assert.ok(left>=0&&left+row.width<=dims[0]+.5&&row.y+row.fontPx*1.18<=dims[1],JSON.stringify(row));if(width===390&&(!game||dims[0]===1080&&dims[1]===1440))assert.ok(row.effectivePx>=11.2,JSON.stringify(row));}};
  if(isShare){verifyFoot(qa.footer,qa.initialDims);const v=payload.structuredContent.visual;if(v.data.player){const a=v.data.accuracyScope;if(a?.partial||a?.tiny)assert.ok(qa.drawText.some(x=>x.text==='Sample accuracy'));assert.ok(qa.drawText.some(x=>x.text==='Give your AI a chess brain.'));if(v.data.game?.result){const side=v.data.player.side==='white'?'White':'Black',result={'1-0':'1 – 0','0-1':'0 – 1','1/2-1/2':'½ – ½'}[v.data.game.result];assert.ok(qa.drawText.some(x=>x.text.includes(side)&&x.text.includes(result)), 'Exact metadata must retain side and actual result without clipping');}}if(v.subtitle?.trim().toLowerCase()===v.title.trim().toLowerCase())assert.equal(qa.subtitleHidden,true);}
  if(options.mode==='identity-check'&&options.actual){const m=payload.structuredContent.visual.data.match;for(const side of ['white','black'])if(m[side].name){assert.ok(qa.identityBefore.includes(m[side].name)&&!qa.identityHidden.includes(m[side].name)&&qa.identityRestored.includes(m[side].name));}assert.equal(qa.imagesHidden,0);assert.equal(qa.imagesRestored,['white','black'].filter(side=>!!m[side].avatar).length);}
  if(options.mode==='share-check'||options.mode==='share-layouts'){
   if(payload.structuredContent.visual.data.player)assert.deepEqual(qa.layouts['3:4'].dims,[1080,1440]);assert.deepEqual(qa.layouts['1:1'].dims,[1080,1080]);assert.deepEqual(qa.layouts['9:16'].dims,[1080,1920]);assert.deepEqual(qa.layouts['16:9'].dims,[1600,900]);
   for(const [layout,l] of Object.entries(qa.layouts)){assert.ok(!l.hidden&&!l.disabled&&l.png==='data:image/png;base64,'&&l.signature==='137,80,78,71,13,10,26,10'&&l.dims.every((n,i)=>n===l.encoded[i]),JSON.stringify({...l,image:undefined}));verifyFoot(l.footer,l.dims);if(screenshotDir&&l.image)writeFileSync(join(screenshotDir,'rendered-'+label+'-'+layout.replace(':','x')+'.png'),Buffer.from(l.image,'base64'));}
   if(options.mode==='share-check'){const data=payload.structuredContent.visual.data,name=data.player?.name??data.playerName;assert.ok(qa.withNameAlt.includes(name)&&qa.withNamePixels);assert.ok(!qa.hiddenAgainAlt.includes(name)&&qa.hiddenAgainPixels);for(const [layout,l] of Object.entries(qa.namedLayouts)){assert.ok(!l.hidden&&!l.disabled&&l.alt.includes(name),JSON.stringify({...l,image:undefined}));verifyFoot(l.footer,l.dims);if(data.player?.avatar)assert.equal(l.photos,1);if(screenshotDir&&l.image)writeFileSync(join(screenshotDir,'named-'+label+'-'+layout.replace(':','x')+'.png'),Buffer.from(l.image,'base64'));}if(data.player?.avatar){assert.equal(qa.photosInitial,0);assert.equal(qa.photosNamed,1);assert.equal(qa.photosHidden,0);}}
   // A real keyboard Tab enters the sandboxed UI; focus ring must be visible.
   await cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});await cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
   const focus=await read('focus');assert.ok(parseFloat(focus.ring)>=2,JSON.stringify(focus));
   // Genuine user-gesture download; do not mistake an anchor click for a saved file.
   const {x,y}=qa.downloadBox;await cmd('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,x,y});await cmd('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,x,y});
   const status=await read('download');
   if(options.mediated){
    assert.match(status.text,options.mediated==='accept'?/accepted the PNG download request/:/did not complete the PNG download/);
    const request=await read('hostDownload');assert.equal(request.contents.length,1);const c=request.contents[0];assert.equal(c.type,'resource');assert.equal(c.resource.uri,'file:///openchess-square.png');assert.equal(c.resource.mimeType,'image/png');const png=Buffer.from(c.resource.blob,'base64');
    assert.equal(png.subarray(0,8).toString('hex'),'89504e470d0a1a0a');assert.equal(png.readUInt32BE(16),qa.initialDims[0]);assert.equal(png.readUInt32BE(20),qa.initialDims[1]);
    if(screenshotDir&&options.mediated==='accept')writeFileSync(join(screenshotDir,'host-mediated-example.png'),png);
    await delay(300);assert.equal(readdirSync(downloads).length,0,'Mediated request must never bypass host confirmation with a direct download');
   }else if(options.allowDownload){
    assert.match(status.text,/If your chat allows downloads/);
    for(let i=0;i<100&&!readdirSync(downloads).some(x=>x.endsWith('.png'));i++)await delay(50);
    const file=readdirSync(downloads).find(x=>x.endsWith('.png'));assert.ok(file,'PNG download did not reach disk');
    const png=readFileSync(join(downloads,file));assert.equal(png.subarray(0,8).toString('hex'),'89504e470d0a1a0a');assert.equal(png.readUInt32BE(16),qa.initialDims[0]);assert.equal(png.readUInt32BE(20),qa.initialDims[1]);
    if(screenshotDir)writeFileSync(join(screenshotDir,'downloaded-'+label+'.png'),png);
    rmSync(join(downloads,file));
   }else{assert.match(status.text,/If your chat allows downloads/);await delay(300);assert.equal(readdirSync(downloads).filter(x=>x.endsWith('.png')).length,0,'Download unexpectedly bypassed sandbox');}
  }
  if(label==='personal')assert.ok(qa.png&&!qa.disabled&&qa.initialAlt.includes('Black player')&&!qa.initialAlt.includes('FixturePrivateName')&&qa.photosInitial===0);
  if(label==='milestone'||label==='wrapped')assert.ok(qa.png&&!qa.disabled&&qa.initialAlt.includes('Sample'))
  if(label==='unknownSkills')assert.ok(qa.height<=320&&qa.text.includes('Not measured · 12 areas')&&qa.tableRows===12&&qa.detail,JSON.stringify(qa));
  if(label==='overfullShare')assert.ok(qa.canvasHidden&&qa.downloadDisabled&&/cannot fit the supplied card details safely/.test(qa.text)&&!qa.png,JSON.stringify(qa));
  if(label==='zero')assert.match(qa.text,/No completed games/);
  if(label==='single')assert.match(qa.text,/no trend yet/);
  if(label==='inert')assert.ok(qa.text.includes('<script>bad</script>')&&qa.imgCount===0);
  if(label==='pagination')assert.ok(qa.page1.length===16&&qa.page2.length===16&&qa.page3.length===8&&qa.nextDisabled&&qa.pageHeight<1000);
  if(options.mode==='reference-qa'&&qa.referenceImage&&screenshotDir)writeFileSync(join(screenshotDir,'recreated-reference-card.png'),Buffer.from(qa.referenceImage,'base64'));
  if(options.mode==='reference-qa'&&qa.artBox&&screenshotDir){const img=await cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,clip:{...qa.artBox,scale:1}});writeFileSync(join(screenshotDir,'recreated-reference-match.png'),Buffer.from(img.data,'base64'));}
  if(options.mode==='named-preview'){const data=payload.structuredContent.visual.data,identity=data.player?.name??data.playerName;assert.ok(qa.namedPreviewVisible&&qa.namedPreviewAlt.includes(identity)&&!qa.initialAlt.includes(identity));if(data.player?.avatar)assert.equal(qa.namedPreviewPhotos,1);}
  if(options.actual){
   assert.ok(!qa.text.includes('invalid data')&&!qa.text.includes('No valid visual')&&!qa.text.includes('Waiting for OpenChess'),JSON.stringify(qa));
   const d=payload.structuredContent.visual.data,type=payload.structuredContent.visual.type;
   if(type==='rating-history')assert.ok(qa.paths.length===1&&qa.text.includes(d.pool)&&qa.text.includes(new Intl.NumberFormat('en-US').format(d.points.at(-1).rating)));
   if(type==='outcomes')assert.ok(qa.text.includes('Completed games')&&qa.text.includes(String(d.wins+d.draws+d.losses)));
   if(type==='comparison')assert.ok(qa.text.includes(d.firstLabel)&&qa.text.includes(d.secondLabel)&&qa.tableRows===d.rows.length);
   if(type==='skill-profile'){assert.ok(qa.text.includes('Not measured'));if(d.items.some(x=>x.value!==null))assert.ok(qa.text.includes('observed 95% interval'));}
   if(type==='opening-performance')assert.ok(qa.text.includes('Game score · win = 1, draw = ½')&&d.openings.every(x=>qa.text.includes(x.label)&&qa.text.includes(`${x.wins}W ${x.draws}D ${x.losses}L`)));
   if(type==='training-progress')assert.ok(qa.text.includes('Independent first attempts')&&qa.text.includes(`${d.assessmentFirstCorrect} / ${d.assessmentFirstAttempts}`)&&qa.text.includes('Activity categories may overlap'));
   if(type==='move-quality'){assert.ok(qa.artAlt.includes('Best')&&qa.semanticIcons.length>=1);for(const side of ['white','black'])if(d.match?.[side]?.name&&!d.match.anonymous)assert.ok(qa.artAlt.includes(d.match[side].name));}
   if(type==='evaluation')assert.ok(qa.svgs===1&&qa.text.includes('Gaps are not measured'));
   if(type==='share-card'){assert.ok(qa.png&&!qa.disabled);assert.ok(!qa.initialAlt.includes('ReviewStudent'));if(d.player?.name)assert.ok(!qa.initialAlt.includes(d.player.name));assert.ok(qa.initialAlt.includes(d.player?Number.parseFloat(d.primary.value).toFixed(1)+'% OpenChess':d.primary.value+' '+d.primary.label));assert.deepEqual(qa.initialDims,d.player&&d.layout==='reference'?[1080,1440]:[1080,1080]);}
  }
  if(screenshotDir&&(label in fixtures||options.actual)&&[390,800].includes(width)&&(!options.mode||options.mode==='named-preview')){
   const capture=await cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,clip:{x:0,y:0,width,height:Math.min(referenceArt?2200:980,qa.height),scale:1}});
   writeFileSync(join(screenshotDir,`${label}-${width}-${theme}${options.mode==='named-preview'?'-named':''}.png`),Buffer.from(capture.data,'base64'));
  }
  console.log(JSON.stringify({label,width,theme,height:qa.height,scrollWidth:qa.sw,mode:options.mode??'normal',...(isShare?{footerCssPx:Math.round(qa.footer[0]?.effectivePx*100)/100,footerLines:qa.footer.length,subtitleHidden:qa.subtitleHidden,...qa.layouts?{layoutFooterCssPx:Object.fromEntries(Object.entries(qa.layouts).map(([k,v])=>[k,Math.round(v.footer[0]?.effectivePx*100)/100]))}:{}}:{})}));
 }finally{await send('Target.closeTarget',{targetId});}
}

/** A real historical game + local Stockfish, rendered using a synthetic host.
 * The practice button request is forwarded to the exact live loopback MCP
 * instance and only actual returned evidence is shown to the browser. */
async function premiumAcceptance({client,tools,asset,call,loadRules}){
 const tool=name=>tools.find(t=>t.name===name);
 assert.ok(tool('review_chess_game_page'));assert.equal(tool('review_chess_game_page')._meta?.ui?.resourceUri,undefined);assert.equal(tool('review_chess_game_page')._meta?.['openai/outputTemplate'],undefined);
 const historical=await call('show_teaching_game',{id:'opera-1858'}),pgn=historical.structuredContent.pgn;
 assert.equal(historical.structuredContent.game.plies,33);assert.equal(historical.structuredContent.game.result,'1-0');
 let review,pages=0;
 do{
  review=await call('review_chess_game_page',{...(review?{continuation:review.continuation}:{pgn}),pageSize:8,permitted:true}).then(x=>x.structuredContent);
  assert.equal(review.kind,'premium-game-review-page');assert.match(review.engine,/Stockfish/);assert.ok(++pages<=5,'Historical review page count exceeded');
  console.log(JSON.stringify({historicalReviewPage:pages,coverage:review.reviewCoverage,engine:review.engine}));
 }while(!review.complete);
 assert.equal(review.reviewCoverage.reviewedPlies,33);assert.equal(review.reviewCoverage.totalPlies,33);
 assert.equal(review.quality.sides.white.totalPlies,17);assert.equal(review.quality.sides.black.totalPlies,16);
 for(const side of ['white','black']){const q=review.quality.sides[side];assert.ok(q.accuracyRms>=0&&q.accuracyRms<=100);assert.equal(q.gameRating.estimate,null);console.log(JSON.stringify({side,accuracy:q.accuracyRms,reliability:q.reliability,coverage:q.accuracyCoverage,classified:q.categories,gameRating:q.gameRating.status}));}
 const returned=[],cardsOnly=process.env.OPENCHESS_VISUAL_ACCEPTANCE_CARDS_ONLY==='1';
 for(const option of review.visualOptions){
  if(cardsOnly&&option.type!=='share-card')continue;
  const result=await call('show_chess_visual',{receipt:review.visualReceipt,index:option.index}),v=result.structuredContent.visual;
  const label='premium-'+v.type+(v.type==='share-card'?'-'+(v.title.startsWith('White')?'white':'black'):'');
  assert.equal(v.type,option.type);assert.match(v.coverage,/33(?: of |\/)33 half-moves reviewed/);
  if(v.type==='move-quality'){
   assert.equal(v.data.match.white.name,'Paul Morphy');
   assert.equal(v.data.match.black.name,'Duke of Brunswick and Count Isouard (consultation)');
  }
  if(v.type==='share-card'){
   const q=review.quality.sides[v.title.startsWith('White')?'white':'black'];
   assert.equal(v.data.primary.value,String(q.accuracyRms)+'%');assert.equal(v.data.primary.label,'OpenChess accuracy');assert.ok(!v.data.playerName);
   if(q.sampleBased)assert.match(v.data.qualification,/sample|tiny/i);
   assert.ok(v.data.qualification.includes(String(q.eligibleScoredPlies)));
   assert.ok(!/Elo|game rating/i.test(v.data.qualification));
  }
  returned.push(v.type);
  for(const theme of ['light','dark'])for(const width of [320,390,800])await run(label,result,width,theme,{asset,actual:true});
  if(v.type==='share-card')await run(label,result,390,'dark',{asset,actual:true,mode:'share-layouts',allowDownload:true});
 }
 if(cardsOnly){assert.deepEqual(returned,['share-card','share-card']);console.log(JSON.stringify({premiumCards:true,source:'actual historical Opera Game; native Stockfish',reviewedPlies:33,pages,renderedCases:14,host:'browser protocol harness'}));return;}
 assert.deepEqual(returned,['move-quality','evaluation','share-card','share-card']);
 const boardUri=tool('show_chess_replay')._meta.ui.resourceUri;assert.equal(tool('practice_reviewed_chess_mistake')._meta.ui.resourceUri,boardUri);
 const boardAsset=(await client.readResource({uri:boardUri})).contents[0].text;
 const replay=await call('show_chess_replay',{pgn,permitted:true});assert.equal(replay.structuredContent.positions.at(-1).san,'Rd8#');
 // A short controlled game supplies a verified missed defensive opportunity;
 // the game is not a claimed human player's personal history.
 const defensive=(await call('review_chess_game_page',{pgn:'[Result "0-1"]\n\n1. f3 e5 2. g4 Qh4# 0-1',pageSize:4,permitted:true})).structuredContent;
 const practice=await call('practice_reviewed_chess_mistake',{continuation:defensive.continuation,ply:3,permitted:true,minutes:5});
 assert.equal(practice.structuredContent.kind,'learning-step');assert.match(practice.structuredContent.goal,/no immediate checkmate/);
 assert.equal(practice.structuredContent.personalPractice.familiar,true);
 assert.ok(!JSON.stringify({...practice,structuredContent:{...practice.structuredContent,session:'[sealed]'}}).match(/solutions|PRIVATE_/));
 const training=await call('play_training_turn',{moves:[],move:'e2e4',permitted:true});assert.match(training.structuredContent.engine,/Stockfish/);
 for(const theme of ['light','dark'])for(const width of [320,390,800]){
  await boardRun({label:'replay',payload:replay,asset:boardAsset,width,theme,client});
  await boardRun({label:'mistake-practice',payload:practice,asset:boardAsset,width,theme,client});
  await boardRun({label:'training',payload:training,asset:boardAsset,width,theme,client});
 }
 await longReplayAcceptance({client,call,boardAsset,loadRules});
 console.log(JSON.stringify({premiumMcp:true,source:'repository sourced 1858 Opera Game; native Stockfish 19 supplied by operator',reviewedPlies:33,reviewPages:pages,analyticalUi:false,visualTypes:returned,visualCases:returned.length*6+2,boardCases:20,longReplayPlies:320,practiceActions:'actual loopback MCP tool calls after real browser click; separate composed Fool’s Mate fixture',host:'browser protocol harness; no named consumer account'}));
}
async function longReplayAcceptance({client,call,boardAsset,loadRules}){
 const {createReplay,toUci}=await loadRules();
 const startFen='rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
 const long=createReplay(startFen),longMoves=[];let seed=1;
 const random=()=>{seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;return (seed>>>0)/4294967296;};
 for(let i=0;i<320;i++){assert.equal(long.terminal(),null);const b=long.board,all=b.moves({verbose:true}).filter(m=>!m.san.endsWith('#'));assert.ok(all.length);const preferred=Number(b.fen().split(' ')[4])>75?all.filter(m=>m.piece==='p'||m.captured):all.filter(m=>!m.captured&&m.piece!=='p');const candidates=preferred.length?preferred:all,u=toUci(candidates[Math.floor(random()*candidates.length)]);long.play(u);longMoves.push(u);}
 const longReplay=await call('show_chess_replay',{fen:startFen,moves:longMoves,permitted:true});assert.equal(longReplay.structuredContent.positions.length,321);assert.equal(longReplay.structuredContent.positions.at(-1).fen,long.board.fen());
 for(const [width,theme] of [[390,'dark'],[800,'light']])await boardRun({label:'long-replay',payload:longReplay,asset:boardAsset,width,theme,client});
}
function boardHost({asset,payload,width,theme}){
 const probe=`<script>
 const report=()=>{const b=document.getElementById('board'),shell=document.querySelector('.shell'),id=x=>document.getElementById(x),visible=x=>!id(x)?.hidden&&!!id(x)?.getClientRects().length,current=id('timeline').querySelector('button[aria-current=true]')?.getBoundingClientRect();
  parent.postMessage({qa:true,width:innerWidth,scrollWidth:document.documentElement.scrollWidth,height:Math.ceil(shell.getBoundingClientRect().bottom+scrollY+5),theme:document.documentElement.dataset.theme,bg:getComputedStyle(shell).backgroundColor,squareCount:b.children.length,boardWidth:b.getBoundingClientRect().width,boardHeight:b.getBoundingClientRect().height,move:id('move').innerText,step:id('step').innerText,title:id('title').innerText,feedback:id('lessonFeedback').innerText,goal:id('lessonGoal').innerText,canSubmit:!id('submitMove').disabled&&!id('moveEntry').hidden,practiceActions:visible('lesson')&&visible('moveEntry'),lessonNext:visible('lessonNext'),flip:id('flip').getAttribute('aria-pressed'),analysisVisible:visible('perspective')&&!!id('perspective').innerText,timelineCount:id('timeline').children.length,timelineRange:id('timelineRange')?.innerText,timelinePager:visible('timelinePager'),timelineFocused:document.activeElement?.getAttribute('aria-current')==='true'&&id('timeline').contains(document.activeElement),timelineActiveBox:current?{x:current.x+current.width/2,y:current.y+current.height/2}:null,scrollAreas:[...document.querySelectorAll('*')].filter(e=>['auto','scroll'].includes(getComputedStyle(e).overflowY)&&e.scrollHeight>e.clientHeight).length},'*');};
 addEventListener('message',ev=>{if(ev.source!==parent)return;const m=ev.data;if(m?.method==='ui/notifications/tool-result'||(m?.id&&m.result))setTimeout(report,180);if(m?.qaClick){const target=m.qaClick.startsWith('square:')?[...document.getElementById('board').children].find(x=>x.getAttribute('aria-label')?.startsWith(m.qaClick.slice(7)+',')):document.getElementById(m.qaClick);target?.click();setTimeout(report,180);}});
 addEventListener('keydown',()=>setTimeout(report,180));addEventListener('focusin',()=>setTimeout(report,100));
 </script>`;
 return `<!doctype html><html><head><meta charset=utf-8><style>body{margin:0;background:${theme==='dark'?'#000':'#fff'}}iframe{border:0;width:${width}px;height:950px;display:block}</style></head><body><script>
 const f=document.createElement('iframe');f.setAttribute('sandbox','allow-scripts');const data=${js(payload)};
 window.qaClick=id=>f.contentWindow.postMessage({qaClick:id},'*');window.qaRespond=m=>f.contentWindow.postMessage(m,'*');
 addEventListener('message',e=>{if(e.source!==f.contentWindow)return;const m=e.data;
 if(m?.method==='ui/initialize')f.contentWindow.postMessage({jsonrpc:'2.0',id:m.id,result:{protocolVersion:'2026-01-26',hostContext:{theme:'${theme}'},hostCapabilities:{serverTools:{}}}},'*');
 if(m?.method==='ui/notifications/initialized')f.contentWindow.postMessage({jsonrpc:'2.0',method:'ui/notifications/tool-result',params:data},'*');
 if(m?.method==='ui/notifications/size-changed')f.style.height=m.params.height+'px';
 if(m?.method==='tools/call')document.body.dataset.action=JSON.stringify(m);
 if(m?.qa)document.body.dataset.qa=JSON.stringify(m);
 });f.srcdoc=${js(asset.replace('</body>',probe+'</body>'))};document.body.append(f);
 </script></body></html>`;
}
async function boardRun({label,payload,asset,width,theme,client}){
 const {targetId}=await send('Target.createTarget',{url:'about:blank'}),{sessionId}=await send('Target.attachToTarget',{targetId,flatten:true}),cmd=(m,p={})=>send(m,p,sessionId);
 async function poll(key,predicate=()=>true){for(let i=0;i<100;i++){const raw=(await cmd('Runtime.evaluate',{expression:`document.body.dataset.${key}`,returnByValue:true})).result?.value;if(raw){const v=JSON.parse(raw);if(predicate(v))return v;}await delay(40);}throw Error('Board timeout '+label+' '+width+' '+theme+' '+key);}
 async function click(id,predicate){await cmd('Runtime.evaluate',{expression:`delete document.body.dataset.qa;window.qaClick(${js(id)})`});return poll('qa',predicate);}
 async function capture(suffix,q){if(screenshotDir&&[390,800].includes(width)){const img=await cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,clip:{x:0,y:0,width,height:Math.min(q.height,1600),scale:1}});writeFileSync(join(screenshotDir,`${label}-${suffix}-${width}-${theme}.png`),Buffer.from(img.data,'base64'));}}
 function verify(q){assert.equal(q.width,width);assert.equal(q.theme,theme);assert.equal(q.bg,theme==='dark'?'rgb(0, 0, 0)':'rgb(255, 255, 255)');assert.ok(q.scrollWidth<=width);assert.equal(q.squareCount,64);assert.ok(Math.abs(q.boardWidth-q.boardHeight)<=1);assert.equal(q.scrollAreas,0);}
 try{
  await cmd('Page.enable');await cmd('Page.bringToFront');await cmd('Emulation.setDeviceMetricsOverride',{width,height:1500,deviceScaleFactor:1,mobile:false});const {frameTree}=await cmd('Page.getFrameTree');await cmd('Page.setDocumentContent',{frameId:frameTree.frame.id,html:boardHost({asset,payload,width,theme})});
  let q=await poll('qa');verify(q);
  if(label==='replay'){
    q=await click('last',x=>x.move.includes('Rd8#'));verify(q);await capture('checkmate',q);
    q=await click('previous',x=>x.move.includes('Nxb8'));verify(q);
    q=await click('previous',x=>x.move.includes('Qb8+'));verify(q);await capture('queen-sacrifice',q);
    q=await click('flip',x=>x.flip==='true');verify(q);
    q=await click('first',x=>x.step.includes('1 / 34'));verify(q);
  }else if(label==='long-replay'){
    assert.ok(q.timelinePager&&q.timelineCount===12&&q.timelineRange==='1–12 of 321');assert.equal(q.analysisVisible,false);
    q=await click('timelineLater',x=>x.step.includes('13 / 321'));verify(q);assert.equal(q.timelineRange,'13–24 of 321');
    q=await click('last',x=>x.step.includes('321 / 321'));verify(q);assert.equal(q.timelineRange,'313–321 of 321');assert.equal(q.timelineCount,9);await capture('last-page',q);
    const target=q.timelineActiveBox;assert.ok(target);await cmd('Runtime.evaluate',{expression:'delete document.body.dataset.qa'});await cmd('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...target});await cmd('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...target});q=await poll('qa',x=>x.timelineFocused);
    for(const [key,code,expected] of [['Home',36,'1 / 321'],['End',35,'321 / 321']]){await cmd('Runtime.evaluate',{expression:'delete document.body.dataset.qa'});await cmd('Input.dispatchKeyEvent',{type:'keyDown',code:key,key,windowsVirtualKeyCode:code});await cmd('Input.dispatchKeyEvent',{type:'keyUp',code:key,key,windowsVirtualKeyCode:code});q=await poll('qa',x=>x.step.startsWith(expected)&&x.timelineFocused);verify(q);assert.ok(q.timelineCount<=12);}
    q=await click('timelineEarlier',x=>x.step.startsWith('301 / 321'));verify(q);assert.equal(q.timelineRange,'301–312 of 321');await capture('earlier-page',q);
  }else if(label==='training'){
    assert.match(q.title,/Training game/i);assert.match(q.step,/3 \/ 3/);assert.equal(q.analysisVisible,false);await capture('after-engine-reply',q);
  }else{
    assert.match(q.goal,/no immediate checkmate/);assert.equal(q.practiceActions,true);await capture('before-answer',q);
    let current=payload.structuredContent.session;
    for(const [move,correct] of [['g2g4',false],['g2g3',true]]){
      q=await click('square:'+move.slice(0,2));verify(q);
      q=await click('square:'+move.slice(2),x=>x.canSubmit);verify(q);
      await cmd('Runtime.evaluate',{expression:"delete document.body.dataset.action;delete document.body.dataset.qa;window.qaClick('submitMove')"});
      const requested=await poll('action');assert.equal(requested.method,'tools/call');assert.equal(requested.params.name,'advance_learning');assert.deepEqual(requested.params.arguments,{session:current,action:'move',move});
      const response=await client.callTool({name:requested.params.name,arguments:requested.params.arguments});assert.ok(!response.isError,JSON.stringify(response));assert.equal(response.structuredContent.feedback.correct,correct);assert.equal(response.structuredContent.feedback.legal,true);current=response.structuredContent.session;
      await cmd('Runtime.evaluate',{expression:`delete document.body.dataset.qa;window.qaRespond(${js({jsonrpc:'2.0',id:requested.id,result:response})})`});
      q=await poll('qa',x=>x.feedback.includes(response.structuredContent.feedback.message));verify(q);await capture(correct?'corrected-defense':'failed-attempt',q);
    }
    assert.equal(q.lessonNext,true);
  }
  console.log(JSON.stringify({label,width,theme,boardPixels:Math.round(q.boardWidth),height:q.height,scrollWidth:q.scrollWidth,actualMcp:true}));
 }finally{await send('Target.closeTarget',{targetId});}
}

async function publicPresentationAcceptance({client,tools,asset,call,captures}){
 const name=source=>source.platform.replace('.','-');
 for(const [index,source] of captures.entries()){
  assert.equal(source.kind,'public-completed-game');assert.equal(source.presentation.public,true);
  const token=String.fromCharCode(65+index).repeat(43),total=source.totalPlies,target=source.platform==='lichess'?total:Math.min(total,8);
  let review,pages=0;
  do{review=(await call('review_chess_game_page',{...(review?{continuation:review.continuation}:{jobToken:token}),pageSize:Math.min(8,target-(review?.reviewCoverage.reviewedPlies??0)),permitted:true})).structuredContent;
    assert.equal(review.kind,'premium-game-review-page');assert.match(review.engine,/Stockfish/);assert.ok(++pages<=Math.ceil(target/8));
  }while(review.reviewCoverage.reviewedPlies<target);
  assert.equal(review.reviewCoverage.totalPlies,total);assert.equal(review.reviewCoverage.reviewedPlies,target);assert.equal(review.complete,target===total);
  console.log(JSON.stringify({publicSource:source.platform,totalPlies:total,reviewedPlies:target,complete:review.complete,engine:review.engine}));
  const views=review.visualOptions;assert.ok(views);
  const match=await call('show_chess_visual',{receipt:review.visualReceipt,index:views.find(x=>x.type==='move-quality').index,publicGameToken:token});
  const d=match.structuredContent.visual.data;assert.equal(d.match.result,source.presentation.result);assert.equal(d.match.timeControl,source.presentation.timeControl.label);
  for(const side of ['white','black']){const actual=source.presentation[side],p=d.match[side];assert.equal(p.name,actual.name);assert.equal(p.rating,actual.rating);assert.equal(p.ratingBasis,actual.ratingBasis);if(actual.avatar)assert.equal(p.avatar,actual.avatar.dataUri);const q=review.quality.sides[side];assert.equal(p.accuracy.value,q.accuracyRms);assert.equal(p.accuracy.scored,q.eligibleScoredPlies);}
  for(const theme of ['light','dark'])for(const width of [320,390,800])await run('actual-'+name(source)+'-matchup',match,width,theme,{asset,actual:true});
  await run('actual-'+name(source)+'-matchup',match,390,'dark',{asset,actual:true,mode:'identity-check'});
  for(const opt of views.filter(x=>x.type==='share-card')){
   const result=await call('show_chess_visual',{receipt:review.visualReceipt,index:opt.index,publicGameToken:token,showName:true}),v=result.structuredContent.visual,p=v.data.player;
   assert.ok(p?.name);const actual=source.presentation[p.side],q=review.quality.sides[p.side];assert.equal(p.name,actual.name);assert.equal(p.rating,actual.rating);assert.equal(p.ratingBasis,actual.ratingBasis);assert.equal(v.data.primary.value,String(q.accuracyRms)+'%');
   if(actual.avatar)assert.equal(p.avatar,actual.avatar.dataUri);for(const x of v.data.secondary){assert.ok(q.categories[x.category]>0);assert.equal(x.value,String(q.categories[x.category]));}
   const label='actual-'+name(source)+'-'+p.side+'-card';
   for(const [width,theme] of [[390,'dark'],[800,'light']])await run(label,result,width,theme,{asset,actual:true,mode:'named-preview'});
   await run(label,result,390,'dark',{asset,actual:true,mode:'share-check',allowDownload:true});
  }
 }
 console.log('PASS: captured public-provider source metadata via actual MCP review; real local Stockfish results, avatar bytes, privacy, chart rendering and PNG exports; no live provider/network call in this isolated browser harness.');
}

async function integratedCheckout(checkout){
 const r=resolve(checkout),load=p=>import(pathToFileURL(join(r,p)).href);
 const {Client}=await load('node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js');
 const {StreamableHTTPClientTransport}=await load('node_modules/@modelcontextprotocol/sdk/dist/esm/client/streamableHttp.js');
 const {createConsumerHttp}=await load('src/consumer-http.mjs');
 const {createOvernightConsumerExtension}=await load('src/consumer-overnight.mjs');
 const enginePath=process.env.OPENCHESS_VISUAL_ACCEPTANCE_STOCKFISH;
 const capturePath=process.env.OPENCHESS_VISUAL_PUBLIC_CAPTURE,captures=capturePath?JSON.parse(readFileSync(capturePath,'utf8')):null;
 const publicHistoryJobs=captures?{start(){throw Error('Not used in captured-source qualification')},status(){throw Error('Not used in captured-source qualification')},cancel(){throw Error('Not used in captured-source qualification')},gameEvidence({jobToken}){const idx=jobToken.charCodeAt(0)-65;if(jobToken!==String.fromCharCode(65+idx).repeat(43)||!captures[idx])throw Error('Invalid capture token');return captures[idx];}}:undefined;
 const server=createConsumerHttp({...(enginePath?{enginePath,reviewNodes:16000}:{}),extension:createOvernightConsumerExtension({learningSecret:'fixture-only visual qualification secret 2026 alpha beta',...(publicHistoryJobs?{publicHistoryJobs}:{})})});
 const client=new Client({name:'openchess-real-mcp-presentation-fixture',version:'0.1.0'});
 try{
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+server.address().port+'/mcp')));
  const tools=(await client.listTools()).tools,tool=name=>tools.find(x=>x.name===name);
  const analytical=['analyze_chess_history','compare_chess_performance','get_player_skill_profile','plan_chess_training','get_learning_evidence','review_completed_game','review_completed_game_page','analyze_deep_position','explore_chess_opening'];
  for(const name of analytical){const t=tool(name);assert.ok(t,name);assert.equal(t._meta?.ui?.resourceUri,undefined,name+' unexpectedly auto-renders');assert.equal(t._meta?.['openai/outputTemplate'],undefined,name+' has legacy auto-render');}
  const uri='ui://openchess/visuals-v1.html';assert.equal(tool('show_chess_visual')._meta.ui.resourceUri,uri);
  for(const name of ['show_career_overview','start_learning','advance_learning'])assert.ok(tool(name)?._meta?.ui?.resourceUri,name+' lost its explicit interactive view');
  const resource=await client.readResource({uri});
  const asset=resource.contents[0].text;assert.equal(asset,readFileSync(join(r,'assets/consumer/visuals.html'),'utf8'));assert.equal(resource.contents[0].mimeType,'text/html;profile=mcp-app');
  const call=async(name,args)=>{
   let result=await client.callTool({name,arguments:args});
   // A scripted diagnostic and review runs faster than human interactions.
   // Honor the actual service's explicit admission denial; the exact rejected
   // request did not execute, so a single retry after expiry is safe.
   if(process.env.OPENCHESS_VISUAL_ACCEPTANCE_NON_GAME==='1'&&result.isError&&result.content?.[0]?.text==='OpenChess is at its learning or insights limit. Try again shortly.'){
    console.log('Actual service admission throttled fixture; waiting 61 seconds before retry '+name);await delay(61_000);result=await client.callTool({name,arguments:args});
   }
   assert.ok(!result.isError,JSON.stringify(result));assert.ok(result.structuredContent,name);return result;
  };
  if(enginePath&&captures){await publicPresentationAcceptance({client,tools,asset,call,captures});return;}
  if(enginePath){const loadRules=()=>load('src/rules.mjs');if(process.env.OPENCHESS_VISUAL_ACCEPTANCE_LONG_REPLAY_ONLY==='1'){const boardAsset=(await client.readResource({uri:tool('show_chess_replay')._meta.ui.resourceUri})).contents[0].text;await longReplayAcceptance({client,call,boardAsset,loadRules});console.log('PASS: actual 320-ply offline replay, 321 positions, both widths, keyboard and page controls');}else await premiumAcceptance({client,tools,asset,call,loadRules});return;}
  const pgn=readFileSync(join(r,'test/fixtures/overnight-review/controlled-career.pgn'),'utf8'),player='ReviewStudent';
  const outcome=await call('analyze_chess_history',{pgn,player,permitted:true});assert.equal(outcome.structuredContent.overall.games,12);assert.deepEqual(['wins','draws','losses'].map(k=>outcome.structuredContent.overall[k]),[5,2,5]);
  const compare=await call('compare_chess_performance',{pgn,player,permitted:true,left:{label:'Rapid cohort',timeClasses:['rapid']},right:{label:'Blitz cohort',timeClasses:['blitz']}});assert.equal(compare.structuredContent.left.games,6);assert.equal(compare.structuredContent.right.games,6);
  const skills=await call('get_player_skill_profile',{pgn,player,permitted:true});assert.equal(skills.structuredContent.coverage.careerGames,12);assert.ok(skills.structuredContent.dimensions.every(x=>x.assessment.estimatePct===null),'No independent diagnostic grade should be invented');
  const returned=[];let serial=0;let exported=0;
  async function renderOptions(result,subset){
   const s=result.structuredContent;assert.equal(typeof s.visualReceipt,'string');assert.ok(Array.isArray(s.visualOptions)&&s.visualOptions.length);
   for(const option of s.visualOptions.filter(x=>!subset||subset(x))){
    const payload=await call('show_chess_visual',{receipt:s.visualReceipt,index:option.index});
    assert.equal(payload.structuredContent.kind,'openchess-visual');assert.equal(payload.structuredContent.visual.type,option.type);
    assert.ok(!JSON.stringify(payload).includes(player),'Presentation default exposed fixture player name');
    const label='actual-'+option.type+'-'+(++serial);returned.push(option.type);
    for(const theme of ['light','dark'])for(const width of [320,390,800])await run(label,payload,width,theme,{asset,actual:true});
    if(option.type==='share-card'&&process.env.OPENCHESS_VISUAL_ACCEPTANCE_NON_GAME==='1'){
      await run(label,payload,390,'dark',{asset,actual:true,mode:'share-layouts',allowDownload:true});exported++;
    }
   }
  }
  for(const result of [outcome,compare,skills])await renderOptions(result);
  if(process.env.OPENCHESS_VISUAL_ACCEPTANCE_NON_GAME==='1'){
   // Scripted QA only; actual service issues, verifies and grades all learning
   // continuations. The authored solution key is used solely by this controlled
   // browser test, not provided to a model or represented as a human assessment.
   const {learningBank}=await load('src/learning-bank.mjs'),bank=learningBank();
   const {Chess}=await import(pathToFileURL(join(r,'node_modules/chess.js/dist/esm/chess.js')).href);
   const {toUci}=await load('src/rules.mjs');
   let learning=(await call('start_learning',{mode:'diagnostic',focus:'positional'})).structuredContent;
   const withheld=(await call('get_learning_evidence',{session:learning.session})).structuredContent;
   assert.equal(withheld.withheld,true);assert.equal(withheld.visualReceipt,undefined);
   let attempted=0,correct=0;
   async function answer(wantCorrect){
    const row=bank.all.get(learning.exerciseId);assert.ok(row);
    const value=wantCorrect?row.solutions[0]:row.type==='choice'?row.choices.find(x=>!row.solutions.includes(x.id))?.id:new Chess(row.fen).moves({verbose:true}).map(toUci).find(x=>!row.solutions.includes(x));
    assert.ok(value);
    learning=(await call('advance_learning',{session:learning.session,action:row.type==='choice'?'answer':'move',...(row.type==='choice'?{answer:value}:{move:value})})).structuredContent;
    learning=(await call('advance_learning',{session:learning.session,action:'next'})).structuredContent;
   }
   while(learning.exerciseId){const good=attempted%2===0;await answer(good);attempted++;correct+=Number(good);assert.ok(attempted<=12);}
   assert.ok(attempted>=3);const diag=learning.evidence;assert.equal(diag.assessmentFirstAttempts,attempted);assert.equal(diag.assessmentFirstCorrect,correct);
   learning=(await call('start_learning',{mode:'beginner',session:learning.session})).structuredContent;
   await answer(true);await answer(true);
   const practice=bank.library.find(x=>x.title.includes('mate not stalemate'));assert.ok(practice,'Expected authored practice fixture');
   learning=(await call('start_learning',{mode:'practice',focus:'tactics',exerciseId:practice.id,session:learning.session})).structuredContent;
   const firstMiss=await call('advance_learning',{session:learning.session,action:'move',move:'g6f5'});assert.equal(firstMiss.structuredContent.feedback.correct,false);
   learning=(await call('advance_learning',{session:firstMiss.structuredContent.session,action:'hint'})).structuredContent;
   await answer(true);
   const progress=await call('get_learning_evidence',{session:learning.session});assert.equal(progress.structuredContent.assessmentFirstAttempts,attempted);assert.equal(progress.structuredContent.guidedCompletions,2);assert.equal(progress.structuredContent.practiceFirstAttempts,1);assert.equal(progress.structuredContent.practiceFirstCorrect,0);assert.equal(progress.structuredContent.assistedCompletions,1);
   await renderOptions(progress);
   const graded=await call('get_player_skill_profile',{learningSession:learning.session,pgn,player,permitted:true});
   assert.ok(graded.structuredContent.dimensions.some(x=>Number.isFinite(x.assessment.estimatePct)),'Actual controlled comparable-item estimate missing');await renderOptions(graded);
   const plan=await call('plan_chess_training',{session:learning.session,minutes:15});assert.equal(plan.structuredContent.visualReceipt,undefined,'Provisional plan must not be a completed progress graphic');
   console.log(JSON.stringify({learningFixture:true,assessmentAttempted:attempted,assessmentCorrect:correct,guidedCompletions:progress.structuredContent.guidedCompletions,practiceFirstAttempts:progress.structuredContent.practiceFirstAttempts,practiceFirstCorrect:progress.structuredContent.practiceFirstCorrect,assistedCompletions:progress.structuredContent.assistedCompletions,observedEstimate:graded.structuredContent.dimensions.filter(x=>x.assessment.estimatePct!==null).map(x=>({label:x.label,estimate:x.assessment.estimatePct,interval:x.assessment.interval95})),actualPngExports:exported}));
  }
  for(const type of ['outcomes','rating-history','share-card','skill-profile','comparison','opening-performance'])assert.ok(returned.includes(type),'Missing actual renderer '+type);
  const rejected=await client.callTool({name:'show_chess_visual',arguments:{receipt:outcome.structuredContent.visualReceipt,index:999}});
  assert.equal(rejected.isError,true);
  console.log(JSON.stringify({actualMcp:true,ordinaryAnalyticsWithoutUi:analytical.length,explicitUi:['show_chess_visual','show_career_overview','start_learning','advance_learning'],careerGames:12,wins:5,draws:2,losses:5,returnedTypes:returned,renderedCases:returned.length*6,source:'checked-in synthetic controlled-career PGN; authenticated provider and premium-game-review not tested here'}));
 }finally{await client.close();await new Promise(resolve=>{server.close(resolve);server.closeAllConnections();});}
}
try{
 await send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:downloads});
 if(process.env.OPENCHESS_VISUAL_ACCEPTANCE_ROOT){
   await integratedCheckout(process.env.OPENCHESS_VISUAL_ACCEPTANCE_ROOT);
 }else{
  if(process.env.OPENCHESS_VISUAL_FIXTURE==='exact'){await run('reference-match',exactMatch,903,'dark',{mode:'reference-qa'});await run('reference-card',exactCard,390,'dark',{mode:'reference-qa'});console.log('PASS: same illustrative data, reference-art-only comparison renders');}else if(process.env.OPENCHESS_VISUAL_FIXTURE==='semantic'){for(const lab of ['matchup','personal'])for(const width of [320,390,800])for(const theme of ['light','dark'])await run(lab,fixtures[lab],width,theme);await run('matchup',fixtures.matchup,390,'dark',{mode:'identity-check'});await run('personal',fixtures.personal,390,'dark',{mode:'share-check',allowDownload:true,actual:true});console.log('PASS: 14 semantic identity, icon, avatar, scope and share-layout browser cases');}else if(process.env.OPENCHESS_VISUAL_FIXTURE==='overfullShare'){await run('overfullShare',extras.overfullShare,390,'dark');console.log('PASS: extreme scope remains unreadable-safe, export disabled rather than clipped');}else{
  for(const [label,payload] of Object.entries(fixtures))for(const width of [320,390,800])for(const theme of ['light','dark'])await run(label,payload,width,theme);
  for(const [label,payload] of Object.entries(invalids))await run(label,payload,320,'dark');
  for(const [label,payload] of Object.entries(extras))await run(label,payload,390,'dark',{mode:label==='pagination'?'pagination':'normal'});
  await run('share',fixtures.share,390,'dark',{mode:'share-check',allowDownload:true});
  await run('share',fixtures.share,390,'dark',{mode:'share-check',allowDownload:false});
  await run('share',fixtures.share,390,'dark',{mode:'share-check',mediated:'accept'});
  await run('share',fixtures.share,390,'dark',{mode:'share-check',mediated:'deny'});
  await run('milestone',fixtures.milestone,390,'dark',{mode:'share-layouts',allowDownload:true});
  await run('wrapped',fixtures.wrapped,390,'dark',{mode:'share-layouts',allowDownload:true});
  await run('matchup',fixtures.matchup,390,'dark',{mode:'identity-check'});
  await run('personal',fixtures.personal,390,'dark',{mode:'share-check',allowDownload:true});
  console.log('PASS: 84 real browser scenarios, including compact missing evidence, exportable card examples, unfit-scope refusal, optional host-mediated PNG, direct saving and blocked-host fallback');
 }
 }
}finally{browser.kill();await delay(200);rmSync(temp,{recursive:true,force:true});}
