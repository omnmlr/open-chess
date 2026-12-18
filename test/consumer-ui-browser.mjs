// Real Chromium sandboxed local UI harness. Not an MCP client/provider
// qualification. Actual engine/learning outputs + local fixture or supplied
// public career report; no credentials or live gameplay. Run explicitly:
// OPENCHESS_TEST_CHROME=/abs/browser OPENCHESS_TEST_STOCKFISH=/abs/stockfish \
 // OPENCHESS_TEST_TRUST_SANDBOX=containerized-fixture-only node test/consumer-ui-browser.mjs
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {readFileSync,writeFileSync,mkdtempSync,mkdirSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const chrome=process.env.OPENCHESS_TEST_CHROME,enginePath=process.env.OPENCHESS_TEST_STOCKFISH;
if(!chrome?.startsWith('/')||!enginePath?.startsWith('/'))throw Error('Set absolute browser and Stockfish paths.');
const load=(name,fallback)=>import(process.env[name]?pathToFileURL(resolve(process.env[name])).href:new URL(fallback,import.meta.url).href);
const {getTeachingGame}=await import('../src/teaching-games.mjs');
const {createConsumerLearning}=await load('OPENCHESS_UI_LEARNING_MODULE','../src/consumer-learning.mjs');
const {analyzeDeepPosition,reviewCompletedGamePage}=await load('OPENCHESS_UI_ENGINE_MODULE','../src/consumer-advanced-analysis.mjs');
const {playAdaptiveTrainingTurn}=await load('OPENCHESS_UI_ADAPTIVE_MODULE','../src/consumer-adaptive-play.mjs');
const learning=createConsumerLearning({secret:'openchess-ui-harness-ephemeral-non-production-credential'});
const lesson=learning.start({mode:'beginner'});
assert.equal(lesson.interaction.type,'choice');
const hinted=learning.act({session:lesson.session,action:'hint'});
const firstCorrect=lesson.interaction.choices.find(c=>c.label==='e1')?.id;
assert.ok(firstCorrect!==undefined);
const answered=learning.act({session:hinted.session,action:'answer',answer:firstCorrect});
assert.equal(answered.feedback.correct,true);
const advanced=learning.act({session:answered.session,action:'next'});
const weekly=learning.plan({session:answered.session,minutes:15,days:7});
assert.equal(weekly.week.length,7);
const openingDrill=learning.library({focus:'opening',query:'control the center'}).items.find(x=>x.title==='Opening: control the center');
assert.ok(openingDrill,'Opening practice library must contain the legal center-control drill');
const openingLesson=learning.start({mode:'practice',focus:'opening',exerciseId:openingDrill.exerciseId});
assert.equal(openingLesson.interaction.type,'move');
const incorrectOpening=learning.act({session:openingLesson.session,action:'move',move:'e2e4'});
assert.equal(incorrectOpening.feedback.correct,false);
const correctedOpening=learning.act({session:incorrectOpening.session,action:'move',move:'d2d4'});
assert.equal(correctedOpening.feedback.correct,true);
const engine={enginePath,nodes:6000,timeoutMs:8000};
const reviewed=await reviewCompletedGamePage({pgn:'[Result "0-1"]\n\n1. f3 e5 2. g4 Qh4# 0-1',fromPly:2,pageSize:3,permitted:true},engine);
assert.equal(reviewed.positions[0].ply,1);
assert.ok(reviewed.positions.some(x=>x.evaluation));
const deep=await analyzeDeepPosition({permitted:true,multiPv:3},engine);
assert.ok(deep.alternatives.length>=2);
const game=await playAdaptiveTrainingTurn({humanColor:'black',permitted:true,difficulty:'gentle'},engine);
assert.equal(game.phase,'black-to-move');
const replied=await playAdaptiveTrainingTurn({startFen:game.startFen,moves:game.moves,humanColor:'black',difficulty:'gentle',move:'e7e5',permitted:true},engine);
assert.equal(replied.phase,'black-to-move');
let career,reportLabel;
if(process.env.OPENCHESS_UI_CAREER_REPORT){
 career=JSON.parse(readFileSync(resolve(process.env.OPENCHESS_UI_CAREER_REPORT),'utf8'));reportLabel='supplied public report';
}else{
 const {normalizeCareerPgns}=await load('OPENCHESS_UI_CAREER_HISTORY_MODULE','../src/career-history.mjs');
 const {buildCareerReport}=await load('OPENCHESS_UI_CAREER_MODULE','../src/career.mjs');
 const matches=Array.from({length:4},(_,i)=>`[Event "Synthetic UI Fixture"]\n[Date "2026.12.0${i+1}"]\n[White "Fixture"]\n[Black "Opponent"]\n[WhiteElo "${1200+12*i}"]\n[BlackElo "1200"]\n[TimeControl "${i<2?'600+0':'180+0'}"]\n[Result "0-1"]\n\n1. f3 {[%clk 0:02:58]} e5 2. g4 {[%clk 0:02:54]} Qh4# 0-1`).join('\n\n');
 const {games}=normalizeCareerPgns(matches);career=buildCareerReport({games,player:'Fixture'});reportLabel='synthetic legal PGN fixture through actual career engine';
}
assert.equal(career.kind,'career-insights');assert.ok(career.overall.games>0);
const optionalReport=name=>process.env[name]?JSON.parse(readFileSync(resolve(process.env[name]),'utf8')):null;
const comparisonReport=optionalReport('OPENCHESS_UI_COMPARISON_REPORT');
const publicProfileReport=optionalReport('OPENCHESS_UI_PUBLIC_PROFILE_REPORT');
const assessmentReport=optionalReport('OPENCHESS_UI_ASSESSMENT_REPORT');
const archiveReport=optionalReport('OPENCHESS_UI_ARCHIVE_REPORT');
const rootDir=mkdtempSync(join(tmpdir(),'openchess-widget-cdp-')),artifacts=process.env.OPENCHESS_UI_SCREENSHOTS;
if(artifacts)mkdirSync(artifacts,{recursive:true});
const flags=['--headless','--disable-background-networking','--disable-dev-shm-usage','--no-first-run','--remote-debugging-pipe','--user-data-dir='+rootDir];
if(process.env.OPENCHESS_TEST_TRUST_SANDBOX==='containerized-fixture-only')flags.push('--no-sandbox','--single-process','--no-zygote');
if(process.env.OPENCHESS_UI_SWIFTSHADER==='1')flags.push('--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader');
const browser=spawn(chrome,flags,{stdio:['ignore','pipe','pipe','pipe','pipe'],env:{...process.env,XDG_CACHE_HOME:rootDir}});
let seq=0,buffer='',stderr='',pending=new Map();
browser.stderr.on('data',b=>{stderr=(stderr+b.toString()).slice(-2000)});
browser.stdio[4].on('data',b=>{
 buffer+=b.toString();let messages=buffer.split('\0');buffer=messages.pop();
 for(const raw of messages){if(!raw)continue;let j;try{j=JSON.parse(raw)}catch{continue}
  if(!pending.has(j.id))continue;
  const {yes,no,timer}=pending.get(j.id);pending.delete(j.id);clearTimeout(timer);
  if(j.error)no(Error(JSON.stringify(j.error)));else yes(j.result);
 }
});
const send=(method,params={},sessionId)=>new Promise((yes,no)=>{
 const id=++seq,timer=setTimeout(()=>{pending.delete(id);no(Error(method+' timed out. '+stderr))},12000);
 pending.set(id,{yes,no,timer});browser.stdio[3].write(JSON.stringify({id,method,params,sessionId})+'\0');
});
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const js=x=>JSON.stringify(x).replaceAll('<','\\u003c');
const toolResult=s=>({structuredContent:s});
const probe=`<script>
(()=>{
 const by=id=>document.getElementById(id),txt=id=>by(id)?.innerText??'',visible=id=>!!by(id)&&!by(id).hidden;
 const report=()=>parent.postMessage({qa:true,kind:'snapshot',vw:innerWidth,overflow:document.documentElement.scrollWidth,
   scrollTop:scrollY,documentScrollHeight:document.documentElement.scrollHeight,viewportHeight:innerHeight,
   title:txt('title'),board:by('board')?.childElementCount??0,boardWidth:by('board')?.getBoundingClientRect().width??0,
   move:txt('move'),step:txt('step'),coverage:txt('chartCoverage'),score:txt('evaluation'),chart:visible('chartSection'),
   chartDots:by('scorePlot')?.querySelectorAll('circle').length??0,alternatives:by('alternativeCards')?.childElementCount??0,
   lessonTitle:txt('lessonTitle'),lessonFeedback:txt('lessonFeedback'),lessonHint:txt('lessonHint'),lessonProgress:txt('lessonProgress'),
   toolBusy:txt('lessonStatus'),moveEntry:visible('moveEntry'),clockPanel:visible('clockPanel'),clockSettingsOpen:by('clockSettings')?.open,clockFaces:visible('clockFaces'),clockStatus:txt('clockStatus'),clockWhite:txt('clockWhite'),clockBlack:txt('clockBlack'),engineTime:txt('engineTime'),clockPauseDisabled:by('clockPause')?.disabled,clockResetDisabled:by('clockReset')?.disabled,undoDisabled:by('undoTurn')?.disabled,submitDisabled:by('submitMove')?.disabled,visibleLesson:visible('lesson'),moveStatus:txt('moveStatus'),summary:txt('summary'),
   scope:txt('scope'),scopeSummary:txt('scopeSummary'),compareAvailable:visible('compareTab'),overview:visible('overview')?txt('overview'):'',compare:visible('compare')?txt('compare'):'',
   skills:visible('skills')?txt('skills'):'',wrapped:visible('wrapped')?txt('wrapped'):'',plan:visible('learningContent')?txt('learningReport'):'',planDays:document.querySelectorAll('.plan-day').length,shareText:document.querySelector('.share-summary')?.value??'',theme:document.documentElement.dataset.theme,
   shellHeight:by('shell')?.getBoundingClientRect().height??0,shellBackground:getComputedStyle(by('shell')).backgroundColor,
   documentBackground:getComputedStyle(document.documentElement).backgroundColor,scrollbarWidth:getComputedStyle(document.documentElement).scrollbarWidth,
   boardTop:by('board')?.getBoundingClientRect().top??0,boardBottom:by('board')?.getBoundingClientRect().bottom??0,
   lessonTop:by('lessonIntro')?.getBoundingClientRect().top??0,clockPanelTop:by('clockPanel')?.getBoundingClientRect().top??0,
   clockStripTop:by('clockStrip')?.getBoundingClientRect().top??0,clockStrip:visible('clockStrip'),
   internalScrollers:Array.from(document.querySelectorAll('body *')).filter(e=>e.tagName!=='TEXTAREA'&&e.clientHeight>0&&e.scrollHeight>e.clientHeight+2&&['auto','scroll'].includes(getComputedStyle(e).overflowY)).map(e=>e.id||e.className).slice(0,12),choiceCount:by('lessonChoices')?.childElementCount??0,
   lessonAction:visible('lessonNext'),positionInfo:visible('positionInfo')},'*');
 addEventListener('message',e=>{
  if(e.source!==parent)return;const m=e.data;
  if(m?.method==='ui/notifications/tool-result'&&m.id===undefined||typeof m?.id==='string'&&m.id.startsWith('openchess-action-')&&m.result)setTimeout(report,30);
  if(!m?.qaAction)return;
  const selector=m.qaAction;
  if(selector==='snapshot'){report();return;}
  if(selector==='scrollToEnd'){window.scrollTo(0,document.documentElement.scrollHeight);setTimeout(report,120);return;}
  if(selector==='scrollToTop'){window.scrollTo(0,0);setTimeout(report,120);return;}
  if(selector.startsWith('clockConfig:')){
   const [,mode,increment,minutes]=selector.split(':');
   by('clockPreset').value=mode;by('clockIncrement').value=increment;
   if(minutes)by('clockCustom').value=minutes;
   by('clockPreset').dispatchEvent(new Event('change',{bubbles:true}));setTimeout(report,50);return;
  }
  const element=selector==='firstChoice'?by('lessonChoices')?.children[0]:
    selector==='firstAlternative'?by('alternativeCards')?.children[1]:
    selector==='hidePlayer'?Array.from(by('wrapped').querySelectorAll('button')).find(b=>b.textContent==='Hide player name'):
    selector==='showPlayer'?Array.from(by('wrapped').querySelectorAll('button')).find(b=>b.textContent==='Show player name'):
    selector.startsWith('planDay:')?document.querySelectorAll('.plan-day')[Number(selector.slice(8))]:
    selector.startsWith('square:')?Array.from(by('board').children).find(x=>x.getAttribute('aria-label')?.startsWith(selector.slice(7)+',')):by(selector);
  element?.click();setTimeout(report,50);setTimeout(report,150);setTimeout(report,300);
 });
})();
<\/script>`;
const htmlFor=(resource,initial,actions,theme)=>`<!doctype html><html><head><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><style>html,body{margin:0;height:100%;overflow:hidden;background:${theme==='dark'?'#000000':'#ffffff'}}iframe{border:0;width:100%;height:1120px;display:block}</style></head><body><script>
 const result=${js(toolResult(initial))},actions=${js(actions)},frame=document.createElement('iframe');
 frame.setAttribute('sandbox','allow-scripts');window.qa=null;window.calls=[];window.failures=[];
 addEventListener('message',e=>{
  if(e.source!==frame.contentWindow)return;const m=e.data;
  if(m?.method==='ui/initialize')frame.contentWindow.postMessage({jsonrpc:'2.0',id:m.id,result:{protocolVersion:'2026-01-26',hostContext:{theme:'${theme}'},hostCapabilities:{serverTools:{}}}},'*');
  if(m?.method==='ui/notifications/initialized')frame.contentWindow.postMessage({jsonrpc:'2.0',method:'ui/notifications/tool-result',params:result},'*');
  if(m?.method==='tools/call'){
   const expected=actions[window.calls.length];window.calls.push(m.params.name);
   const a=m.params.arguments,b=expected?.arguments;
   if(!expected||expected.name!==m.params.name||JSON.stringify(a)!==JSON.stringify(b)){window.failures.push('Unexpected call '+m.params.name);frame.contentWindow.postMessage({jsonrpc:'2.0',id:m.id,result:{isError:true}},'*');}
   else if(expected.delayMs)setTimeout(()=>frame.contentWindow.postMessage({jsonrpc:'2.0',id:m.id,result:{structuredContent:expected.response}},'*'),expected.delayMs);
   else frame.contentWindow.postMessage({jsonrpc:'2.0',id:m.id,result:{structuredContent:expected.response}},'*');
  }
  if(m?.qa&&m.kind==='snapshot'){window.qa=m;frame.style.height=Math.ceil(Math.max(100,Math.min(innerHeight,m.shellHeight+15)))+'px';}
 });
 window.qaclick=id=>frame.contentWindow.postMessage({qaAction:id},'*');
 frame.srcdoc=${js(resource.replace('</body>',probe+'</body>'))};document.body.appendChild(frame);
 <\/script></body></html>`;
const reviewHtml=readFileSync(new URL('../assets/consumer/review.html',import.meta.url),'utf8');
const insightHtml=readFileSync(new URL('../assets/consumer/insights.html',import.meta.url),'utf8');
async function browserCase(name,resource,data,width,theme,actions,exercise){
 const {targetId}=await send('Target.createTarget',{url:'about:blank'});
 const {sessionId}=await send('Target.attachToTarget',{targetId,flatten:true});
 const cmd=(method,params={})=>send(method,params,sessionId);
 const evalValue=async expression=>(await cmd('Runtime.evaluate',{expression,returnByValue:true})).result?.value;
 try{
  await cmd('Page.enable');await cmd('Page.bringToFront');await cmd('Emulation.setDeviceMetricsOverride',{width,height:1400,deviceScaleFactor:1,mobile:false});
  const {frameTree}=await cmd('Page.getFrameTree');
  await cmd('Page.setDocumentContent',{frameId:frameTree.frame.id,html:htmlFor(resource,data,actions,theme)});
  async function waitFor(pred){for(let i=0;i<70;i++){const state=await evalValue('({qa:window.qa,calls:window.calls,failures:window.failures})');if(state?.failures?.length)throw Error(state.failures.join('; '));if(state?.qa&&pred(state.qa,state.calls))return state.qa;await delay(40);}throw Error(name+' not ready: '+JSON.stringify(await evalValue('window.qa')).slice(0,600));}
  const initial=await waitFor(q=>q.title&&q.scope!==undefined&&q.theme===theme);
  assert.equal(initial.vw,width);assert.ok(initial.overflow<=width,name+' horizontal overflow '+initial.overflow);
  assert.ok(initial.shellHeight>60);
  assert.equal(initial.shellBackground,theme==='dark'?'rgb(0, 0, 0)':'rgb(255, 255, 255)');
  assert.equal(initial.documentBackground,initial.shellBackground);
  assert.equal(initial.scrollbarWidth,width<=600?'none':'thin');
  assert.deepEqual(initial.internalScrollers,[],name+' should have only the embed scroll boundary');
  async function click(id,pred){await evalValue('window.qaclick('+js(id)+')');return waitFor(pred);}
  async function screenshot(label){
   if(!artifacts)return;
   await delay(120);
   const q=await evalValue('window.qa');const height=Math.min(1400,Math.ceil(q.shellHeight+16));
   const image=await cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:false,clip:{x:0,y:0,width,height,scale:1}});
   const bytes=Buffer.from(image.data,'base64');assert.ok(bytes.length>6000,'Screenshot too small');
   writeFileSync(join(artifacts,label+'.png'),bytes);
  }
  await exercise({initial,click,screenshot,waitFor});
  console.log(JSON.stringify({case:name,width,theme,title:initial.title,board:initial.board,boardWidth:initial.boardWidth,overflow:initial.overflow,verifiedActions:(await evalValue('window.calls')).length}));
 }finally{await send('Target.closeTarget',{targetId}).catch(()=>{});}
}
try{
 console.log('Browser:',(await send('Browser.getVersion')).product,'Career source:',reportLabel);
 for(const width of [320,390,800])for(const theme of ['light','dark']){
  await browserCase('review',reviewHtml,reviewed,width,theme,[],async({initial,click,screenshot})=>{
   assert.equal(initial.board,64);assert.equal(initial.chart,true);assert.equal(initial.chartDots,reviewed.positions.filter(x=>x.evaluation?.bound==='exact').length);assert.match(initial.summary,/plies 1–4 of 4/);
   const last=await click('last',q=>q.move.includes('Qh4#'));assert.equal(last.score,'Not scored');assert.ok(last.overflow<=width);
   if(width===390&&theme==='dark'||width===800&&theme==='light'){await click('previous',q=>!q.move.includes('Qh4#'));await screenshot('review-'+width+'-'+theme);}
  });
 }
 await browserCase('deep',reviewHtml,deep,800,'dark',[],async({initial,click,screenshot})=>{
  assert.ok(initial.alternatives>=3);let branch=await click('firstAlternative',q=>q.alternatives>=3&&q.step.includes('/'));
  await screenshot('deep-analysis-desktop-dark');await click('next',q=>!q.move.includes('Start'));
 });
 await browserCase('learning',reviewHtml,lesson,390,'dark',[
  {name:'advance_learning',arguments:{session:lesson.session,action:'hint'},response:hinted},
  {name:'advance_learning',arguments:{session:hinted.session,action:'answer',answer:firstCorrect},response:answered},
  {name:'advance_learning',arguments:{session:answered.session,action:'next'},response:advanced},
 ],async({initial,click,screenshot})=>{
  assert.equal(initial.visibleLesson,true);assert.equal(initial.choiceCount,4);assert.equal(initial.board,64);
  assert.ok(initial.lessonTop<initial.boardTop,'lesson task must precede mobile board');
  await screenshot('learning-mobile-dark');
  await click('lessonHintButton',(q,c)=>c.length===1&&!!q.lessonHint);
  await click('firstChoice',(q,c)=>c.length===2&&q.lessonAction&&!!q.lessonFeedback);
  const proposed=await click('lessonNext',(q,c)=>c.length===3&&q.lessonTitle===advanced.title);assert.match(proposed.lessonProgress,/1 \/ /);
  await screenshot('learning-next-mobile-dark');
 });
 await browserCase('move-lesson',reviewHtml,openingLesson,390,'light',[
  {name:'advance_learning',arguments:{session:openingLesson.session,action:'move',move:'e2e4'},response:incorrectOpening},
  {name:'advance_learning',arguments:{session:incorrectOpening.session,action:'move',move:'d2d4'},response:correctedOpening},
 ],async({initial,click,screenshot})=>{
  assert.equal(initial.visibleLesson,true);assert.equal(initial.board,64);
  await click('square:e2',q=>q.board===64);await click('square:e4',q=>!q.submitDisabled);
  await click('submitMove',(q,c)=>c.length===1&&q.lessonFeedback.includes('Try again'));
  await click('square:d2',q=>q.board===64);await click('square:d4',q=>!q.submitDisabled);
  const correct=await click('submitMove',(q,c)=>c.length===2&&q.lessonAction&&!!q.lessonFeedback);
  assert.equal(correct.lessonAction,true);await screenshot('learning-board-corrected-mobile-light');
 });
 await browserCase('adaptive',reviewHtml,game,390,'light',[
  {name:'play_adaptive_training_turn',arguments:{startFen:game.startFen,moves:game.moves,humanColor:'black',difficulty:'gentle',move:'e7e5',permitted:true},response:replied},
 ],async({initial,click,screenshot})=>{
  assert.equal(initial.board,64);assert.match(initial.step,/Black to move/);
  await click('square:e7',q=>q.board===64);await click('square:e5',q=>q.board===64);
  const ended=await click('submitMove',(q,c)=>c.length===1&&q.moveStatus.includes('You played e5.'));
  assert.equal(ended.board,64);await screenshot('adaptive-training-mobile-light');
  const undone=await click('undoTurn',q=>q.moveStatus.includes('undone'));assert.match(undone.step,/Black to move/);
 });
 await browserCase('timed-adaptive',reviewHtml,game,390,'dark',[
  {name:'play_adaptive_training_turn',arguments:{startFen:game.startFen,moves:game.moves,humanColor:'black',difficulty:'gentle',move:'e7e5',permitted:true},response:replied,delayMs:1000},
 ],async({initial,click,screenshot,waitFor})=>{
  assert.equal(initial.clockPanel,true);assert.equal(initial.clockFaces,false);assert.equal(initial.moveEntry,true);
  await click('clockSettingsLabel',q=>q.clockSettingsOpen);
  await click('clockConfig:1:2',q=>q.clockFaces&&q.clockBlack==='1:00'&&!q.moveEntry);
  await click('clockStart',q=>q.clockStatus==='Your clock is running.'&&!q.clockSettingsOpen);
  await delay(1300);
  const elapsed=await click('snapshot',q=>q.clockBlack!=='1:00'&&q.clockWhite==='1:00');assert.match(elapsed.clockBlack,/^0:5[6-9]$/);
  const paused=await click('clockPause',q=>q.clockStatus.startsWith('Paused.'));
  await delay(400);
  const stable=await click('snapshot',q=>q.clockStatus.startsWith('Paused.'));assert.equal(stable.clockBlack,paused.clockBlack);assert.equal(stable.moveEntry,false);
  await click('clockStart',q=>q.clockStatus==='Your clock is running.'&&q.moveEntry);
  await click('square:e7',q=>q.board===64);await click('square:e5',q=>!q.submitDisabled);
  const pending=await click('submitMove',(q,c)=>c.length===1&&q.clockStatus.includes('stopped while Stockfish'));
  assert.equal(pending.clockPauseDisabled,true);assert.equal(pending.clockResetDisabled,true);assert.equal(pending.undoDisabled,true);
  await click('clockReset',q=>q.clockStatus.includes('stopped while Stockfish'));
  await click('undoTurn',q=>q.clockStatus.includes('stopped while Stockfish'));
  const played=await waitFor((q,c)=>c.length===1&&q.moveStatus.includes('You played e5.')&&q.clockStatus==='Your clock is running.');
  assert.ok(played.engineTime.includes(Math.round(replied.engine.wallMs)+' ms'));
  assert.ok(played.clockStrip&&played.clockStripTop<played.boardTop&&played.clockPanelTop>=played.boardBottom,'only compact clock faces may precede the playing board');
  await screenshot('timed-training-mobile-dark');
  const reset=await click('undoTurn',q=>q.clockStatus.includes('Both local clocks were reset'));
  assert.equal(reset.clockBlack,'1:00');assert.equal(reset.clockWhite,'1:00');assert.equal(reset.moveEntry,false);
 });
 await browserCase('read-only-learning',reviewHtml,{...lesson,session:undefined,readOnly:true},390,'light',[],async({initial,click,screenshot})=>{
  assert.equal(initial.visibleLesson,true);assert.equal(initial.moveEntry,false);assert.match(initial.toolBusy,/read-only lesson view/);
  await click('firstChoice',q=>q.toolBusy.includes('read-only lesson view'));await screenshot('account-learning-readonly-mobile-light');
 });
 for(const [width,theme] of [[320,'light'],[390,'dark'],[800,'light']])await browserCase('insights',insightHtml,career,width,theme,[],async({initial,click,screenshot})=>{
  assert.match(initial.overview,/Completed games/);assert.match(initial.scopeSummary,/completed .*analysed/);
  if(initial.documentScrollHeight>initial.viewportHeight+10){await click('scrollToEnd',q=>q.scrollTop>0||q.documentScrollHeight<=q.viewportHeight+10);await click('scrollToTop',q=>q.scrollTop===0);}
  const disclosed=await click('coverageToggle',q=>q.scope.includes('eligible games'));assert.match(disclosed.scope,/eligible games/);
  await click('coverageToggle',q=>!q.scope);
  if(width===800)await screenshot('career-overview-desktop-light');
  if(initial.compareAvailable){
   const compared=await click('compareTab',q=>q.compare.length>0);assert.match(compared.compare,/What differs|No matched metric/);
   if(width===390)await screenshot('career-comparison-mobile-dark');
  }else assert.equal(initial.compareAvailable,false);
  const skilled=await click('skillsTab',q=>q.skills.length>0);assert.match(skilled.skills,/Insufficient evidence|No skill evidence/);
  if(width===800)await screenshot('career-skills-desktop-light');
  const wrapped=await click('wrappedTab',q=>q.wrapped.length>0);assert.match(wrapped.wrapped,/Your chess, in review/);
  if(width===390){
   assert.ok(!wrapped.shareText.includes(career.player.name));assert.match(wrapped.title,/Anonymous player/);
   await screenshot('career-wrapped-mobile-dark');
   const named=await click('showPlayer',q=>q.title===career.player.name+' · Insights');assert.ok(named.shareText.includes(career.player.name));
   let hidden=await click('hidePlayer',q=>q.title==='Anonymous player · Insights'&&q.wrapped.includes('Anonymous player'));
   assert.ok(!hidden.shareText.includes(career.player.name));await screenshot('career-wrapped-anonymous-mobile-dark');
   await click('overviewTab',q=>q.overview.length>0&&q.title==='Anonymous player · Insights');
   await click('wrappedTab',q=>q.wrapped.length>0&&q.title==='Anonymous player · Insights');
  }
  assert.ok(wrapped.overflow<=width);
 });
 for(const [width,theme] of [[390,'dark'],[800,'light']])await browserCase('weekly-plan',insightHtml,weekly,width,theme,[],async({initial,click,screenshot})=>{
  assert.equal(initial.title,'Your 7-day training plan');assert.equal(initial.planDays,7);
  assert.match(initial.plan,/Today, allocated/);assert.match(initial.plan,/Observed progress/);
  assert.match(initial.plan,/Guided completions/);assert.match(initial.plan,/No observations recorded/);
  assert.ok(initial.plan.includes(weekly.week[0].activities[0].title));
  if(width===390)await screenshot('weekly-plan-mobile-dark');
  const next=await click('planDay:1',q=>q.plan.includes('Day 2 · '+weekly.week[1].date));
  assert.ok(next.plan.includes(weekly.week[1].activities[0].title));
  if(width===800)await screenshot('weekly-plan-desktop-light');
 });
 await browserCase('learning-progress',insightHtml,{kind:'learning-evidence',...weekly.evidence},390,'dark',[],async({initial,screenshot})=>{
  assert.equal(initial.title,'Your learning progress');assert.match(initial.plan,/Observed progress/);assert.match(initial.plan,/Guided completions/);
  await screenshot('learning-progress-mobile-dark');
 });
 await browserCase('account-profile',insightHtml,{kind:'account-profile',readOnly:true,enrolled:true,profile:{learningSaved:true,counts:{games:2,lines:1,practice:3},
  preferences:{studyMinutes:15,theme:'dark',experience:'beginner',lichessUsername:'ALIAS_SENTINEL',goal:'GOAL_SENTINEL'}}},390,'light',[],async({initial,screenshot})=>{
  assert.equal(initial.title,'Your OpenChess profile');assert.match(initial.plan,/Saved games/);assert.match(initial.plan,/15 minutes/);assert.doesNotMatch(initial.plan,/ALIAS_SENTINEL|GOAL_SENTINEL/);
  await screenshot('account-profile-fixture-mobile-light');
 });
 await browserCase('historic-teaching-game',reviewHtml,getTeachingGame({id:'opera-1858'}),390,'dark',[],async({initial,screenshot})=>{
  assert.equal(initial.title,'Teaching game');assert.equal(initial.board,64);
  await screenshot('classic-opera-game-mobile-dark');
 });
 if(comparisonReport)for(const [width,theme] of [[390,'dark'],[800,'light']])await browserCase('generic-career-comparison',insightHtml,comparisonReport,width,theme,[],async({initial,screenshot})=>{
  assert.equal(initial.title,'Performance comparison');assert.ok(initial.plan.includes(comparisonReport.left.label));assert.ok(initial.plan.includes(comparisonReport.right.label));
  assert.match(initial.plan,/What differs/);await screenshot('generic-career-comparison-'+width+'-'+theme);
 });
 if(publicProfileReport)await browserCase('public-game-skill-profile',insightHtml,publicProfileReport,390,'dark',[],async({initial,screenshot})=>{
  assert.equal(initial.title,'Your player skill profile');assert.match(initial.plan,/Assessment and game evidence/);assert.match(initial.plan,/Insufficient evidence/);
  assert.doesNotMatch(initial.plan,/Predicted success on comparable exercises/);await screenshot('public-game-skill-profile-mobile-dark');
 });
 if(assessmentReport)for(const [width,theme] of [[390,'dark'],[800,'light']])await browserCase('controlled-assessment-profile',insightHtml,assessmentReport,width,theme,[],async({initial,screenshot})=>{
  assert.equal(initial.title,'Your player skill profile');assert.match(initial.plan,/Correct observed first attempts/);
  const predicts=assessmentReport.dimensions.some(d=>d.assessment?.attempts>=3&&Number.isFinite(d.assessment?.estimatePct)&&d.status!=='insufficient-evidence');
  if(predicts)assert.match(initial.plan,/Predicted success on comparable exercises/);else assert.doesNotMatch(initial.plan,/Predicted success on comparable exercises/);
  if(assessmentReport.dimensions.some(d=>d.assessment?.attempts>0&&Array.isArray(d.assessment?.interval95)))assert.match(initial.plan,/Observed success 95% interval/);
  await screenshot('controlled-assessment-profile-'+width+'-'+theme);
 });
 if(archiveReport)await browserCase('full-archive-career',insightHtml,archiveReport,390,'dark',[],async({initial,click,screenshot})=>{
  assert.match(initial.scopeSummary,/saved completed .* detailed sample/);await screenshot('full-archive-overview-mobile-dark');
  const wrapped=await click('wrappedTab',q=>q.wrapped.length>0);assert.match(wrapped.wrapped,/completed games saved in this archive/);
  await screenshot('full-archive-wrapped-mobile-dark');
 });
 console.log('Actual Chromium sandboxed UI scenarios passed. Tool action replies are exact precomputed outputs from real services in this local harness; no consumer chat-platform compatibility claim.');
}finally{
 browser.kill();setTimeout(()=>browser.kill('SIGKILL'),300).unref();
 rmSync(rootDir,{recursive:true,force:true});
}
