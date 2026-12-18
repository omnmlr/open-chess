/** Contract/security smoke tests. Actual visual + PNG tests live in
 * scripts/check-visuals-browser.mjs and run separately in Chromium.
 */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {runInNewContext} from 'node:vm';
const html=readFileSync(new URL('../assets/consumer/visuals.html',import.meta.url),'utf8');
const js=html.split('<script>')[1].split('</script>')[0];
const expectedIds=['shell','title','subtitle','empty','visual','coverage'];

function mount(openai){
 const node=(tag='div')=>({tag,children:[],attrs:{},style:{},dataset:{},listeners:{},hidden:false,_text:'',get textContent(){return this._text+this.children.map(n=>n.textContent).join('');},set textContent(s){this._text=String(s);this.children=[];},append(...children){this.children.push(...children);},replaceChildren(...children){this._text='';this.children=[...children];},setAttribute(k,v){this.attrs[k]=String(v);},addEventListener(k,fn){this.listeners[k]=fn;},getBoundingClientRect(){return{bottom:300};}});
 const nodes=Object.fromEntries(expectedIds.map(id=>[id,node()]));
 const document={documentElement:node('html'),getElementById:id=>nodes[id],createElement:node,createElementNS:(_,tag)=>node(tag)};
 const sent=[],parent={postMessage:(m,target)=>sent.push({m,target})},window={parent,openai,addEventListener:(e,h)=>{window[e]=h;}};
 runInNewContext(js,{window,document,setTimeout:()=>1,clearTimeout:()=>{},ResizeObserver:null});
 const receive=(m,origin='https://widget-host.invalid',source=parent)=>window.message({source,origin,data:{jsonrpc:'2.0',...m}});
 return {nodes,sent,parent,window,document,receive};
}
function connect(c){assert.equal(c.sent[0].m.method,'ui/initialize');c.receive({id:c.sent[0].m.id,result:{protocolVersion:'2026-01-26',hostContext:{theme:'dark'}}});assert.ok(c.sent.some(x=>x.m.method==='ui/notifications/initialized'));assert.equal(c.document.documentElement.dataset.theme,'dark');}
const result=(type,data,more={})=>({structuredContent:{kind:'openchess-visual',visual:{type,title:'A visual',data,...more}}});
const show=(c,r,origin,source)=>c.receive({method:'ui/notifications/tool-result',params:r},origin,source);
const tags=(node,tag)=>[...(node.tag===tag?[node]:[]),...node.children.flatMap(n=>tags(n,tag))];

test('one visual contract; no data or rendering before parent handshake, origin pinned after connect',()=>{
 const c=mount(),r=result('outcomes',{wins:4,draws:1,losses:5});show(c,r);assert.equal(c.nodes.visual.children.length,0);
 connect(c);show(c,r,'https://wrong-origin.invalid');assert.equal(c.nodes.visual.children.length,0);
 show(c,r,undefined,{});assert.equal(c.nodes.visual.children.length,0);
 show(c,r);assert.equal(c.nodes.title.textContent,'A visual');assert.equal(c.nodes.visual.hidden,false);assert.match(c.nodes.visual.textContent,/Completed games/);assert.match(c.nodes.visual.textContent,/Wins/);
 c.receive({id:44,method:'ping'});assert.ok(c.sent.some(x=>x.m.id===44&&x.m.result));assert.ok(c.sent.every(x=>x.target==='*'||x.target==='https://widget-host.invalid'));
 assert.ok(!c.sent.some(x=>x.m.method==='tools/call'));
});
test('safe text in the actual widget; unknown values distinct from zero and partial scope retained',()=>{
 const c=mount();connect(c);show(c,result('comparison',{firstLabel:'<img src=x onerror=alert(1)>',secondLabel:'B',rows:[{label:'<script>bad</script>',first:0,second:null}]},{coverage:'Partial history · 1 of 2 games'}));
 assert.equal(c.nodes.visual.hidden,false);assert.equal(tags(c.nodes.visual,'img').length,0);assert.equal(tags(c.nodes.visual,'script').length,0);
 assert.match(c.nodes.visual.textContent,/<script>bad<\/script>/);assert.match(c.nodes.visual.textContent,/— means not measured/);assert.match(c.nodes.visual.textContent,/0/);assert.equal(c.nodes.coverage.textContent,'Partial history · 1 of 2 games');
});
test('identical title and subtitle are shown once, meaningful subtitles remain',()=>{
 const c=mount();connect(c);show(c,result('outcomes',{wins:3,draws:2,losses:1},{title:'Game outcomes',subtitle:'Game outcomes'}));
 assert.equal(c.nodes.title.textContent,'Game outcomes');assert.equal(c.nodes.subtitle.hidden,true);assert.equal(c.nodes.subtitle.textContent,'');
 show(c,result('outcomes',{wins:3,draws:2,losses:1},{title:'Game outcomes',subtitle:'Rapid · December'}));
 assert.equal(c.nodes.subtitle.hidden,false);assert.equal(c.nodes.subtitle.textContent,'Rapid · December');
});
test('rating chronology enforced, a single point does not become a trend, malformed report clears earlier view',()=>{
 const c=mount();connect(c);const t=Date.UTC(2026,0,1);
 show(c,result('rating-history',{pool:'Rapid',points:[{at:t,rating:1200}]}));assert.match(c.nodes.visual.textContent,/no trend yet/);assert.equal(tags(c.nodes.visual,'svg').length,0);
 show(c,result('rating-history',{pool:'Rapid',points:[{at:t+1000,rating:1250},{at:t,rating:1200}]}));assert.equal(c.nodes.visual.hidden,true);assert.match(c.nodes.empty.textContent,/invalid data/);
 show(c,result('outcomes',{wins:0,draws:0,losses:0}));assert.match(c.nodes.visual.textContent,/No completed games/);
});
test('classification rows and missing counts are literal, not invented',()=>{
 const c=mount();connect(c);show(c,result('move-quality',{white:[{label:'Best',count:5}],black:[{label:'Good',count:2}],unreviewed:{white:2}}));
 assert.match(c.nodes.visual.textContent,/Best/);assert.match(c.nodes.visual.textContent,/Good/);assert.match(c.nodes.visual.textContent,/Not reviewed/);assert.match(c.nodes.visual.textContent,/no count was supplied/);
});
test('matchup uses original semantic badges, exact counts, source-labeled identity and local anonymization',()=>{
 const c=mount();connect(c);show(c,result('move-quality',{white:[{label:'Best',count:2},{label:'Brilliant',count:0}],black:[{label:'Best',count:1},{label:'Brilliant',count:1}],match:{white:{name:'ExactWhite',rating:1428,ratingBasis:'pre-game',avatar:'https://invalid.example/avatar.png',accuracy:{value:98,scored:2,eligible:2}},black:{name:'ExactBlack',rating:1462,ratingBasis:'post-game',accuracy:{value:91,scored:1,eligible:2,sampleBased:true}},result:'1-0',timeClass:'Rapid',timeControl:'10+5'}}));
 assert.match(c.nodes.visual.textContent,/ExactWhite/);assert.match(c.nodes.visual.textContent,/1428/);assert.match(c.nodes.visual.textContent,/1462/);assert.match(c.nodes.visual.textContent,/Ratings: White pre-game · Black after-game/);assert.match(c.nodes.visual.textContent,/1 – 0/);assert.match(c.nodes.visual.textContent,/Black 1\/2 choices scored/);assert.match(c.nodes.visual.textContent,/98\.0%/);
 assert.equal(tags(c.nodes.visual,'img').length,0);assert.equal(tags(c.nodes.visual,'svg').filter(n=>n.attrs['data-classification']).length,2);
 const privacy=tags(c.nodes.visual,'button').find(x=>x.textContent==='Hide names & photos');assert.ok(privacy);privacy.listeners.click();assert.doesNotMatch(c.nodes.visual.textContent,/ExactWhite|ExactBlack/);assert.match(c.nodes.visual.textContent,/White player/);privacy.listeners.click();assert.match(c.nodes.visual.textContent,/ExactWhite/);
});
test('evaluation only plots White perspective; measured points never bridged across gaps',()=>{
 const c=mount();connect(c);show(c,result('evaluation',{perspective:'White',points:[{ply:0,value:12},{ply:1,value:null},{ply:3,value:-50},{ply:4,value:null,mate:-2}]}));
 const p=tags(c.nodes.visual,'path').find(n=>n.attrs.class==='series');assert.ok(p);assert.equal(p.attrs.d.split('M').length,3);assert.match(c.nodes.visual.textContent,/Mate -2/);assert.match(c.nodes.visual.textContent,/Gaps are not measured/);
 show(c,result('evaluation',{perspective:'Black',points:[{ply:1,value:0}]}));assert.equal(c.nodes.visual.hidden,true);
});
test('unmeasured skill not decorated with a progress bar',()=>{
 const c=mount();connect(c);show(c,result('skill-profile',{items:[{label:'Tactical puzzles',value:0,max:5},{label:'Endgame',value:null}]}));
 assert.match(c.nodes.visual.textContent,/0 \/ 5/);assert.match(c.nodes.visual.textContent,/Not measured/);
 assert.equal(tags(c.nodes.visual,'div').filter(n=>n.className==='track').length,1);
});
test('large unmeasured skill profiles use one compact summary with complete expandable evidence',()=>{
 const c=mount();connect(c);show(c,result('skill-profile',{items:Array.from({length:12},(_,i)=>({label:'Skill '+i,value:null,detail:'Insufficient evidence'}))}));
 assert.match(c.nodes.visual.textContent,/Not measured · 12 areas/);assert.match(c.nodes.visual.textContent,/No measured skill estimates yet/);
 assert.equal(tags(c.nodes.visual,'details').length,1);assert.equal(tags(c.nodes.visual,'summary')[0].textContent,'Show unmeasured areas');
 assert.equal(tags(c.nodes.visual,'tbody')[0].children.length,12);assert.equal(tags(c.nodes.visual,'div').filter(n=>n.className==='track').length,0);
});
test('closed or cancelled resources clear prior data; host context updates theme only',()=>{
 const c=mount();connect(c);show(c,result('outcomes',{wins:1,draws:2,losses:3}));
 c.receive({method:'ui/notifications/host-context-changed',params:{theme:'light'}});assert.equal(c.document.documentElement.dataset.theme,'light');
 c.receive({method:'ui/notifications/tool-cancelled'});assert.equal(c.nodes.visual.hidden,true);assert.equal(c.nodes.visual.children.length,0);
 show(c,result('outcomes',{wins:3,draws:2,losses:1}));c.receive({method:'ui/resource-teardown',id:7});assert.match(c.nodes.empty.textContent,/closed/);
 show(c,result('outcomes',{wins:1,draws:1,losses:1}));assert.equal(c.nodes.visual.hidden,true);assert.ok(c.sent.some(x=>x.m.id===7&&x.m.result));
});
test('legacy OpenAI tool output fallback renders only canonical visual payloads',()=>{
 const r=result('outcomes',{wins:3,draws:1,losses:1}),c=mount({toolOutput:r.structuredContent,theme:'dark'});
 assert.equal(c.nodes.visual.hidden,false);assert.match(c.nodes.visual.textContent,/Completed games/);
 c.window.openai.toolOutput={kind:'career-insights'};c.window['openai:set_globals']();assert.equal(c.nodes.visual.hidden,true);assert.match(c.nodes.empty.textContent,/No valid visual/);
});
test('resource has no network/form capabilities or untrusted HTML interpretation',()=>{
 assert.match(html,/default-src 'none'/);assert.match(html,/connect-src 'none'/);assert.match(html,/form-action 'none'/);
 assert.ok(!/\b(?:innerHTML|outerHTML|insertAdjacentHTML|fetch|XMLHttpRequest|WebSocket|eval)\b/.test(js));
 assert.ok(!/<script\s+src=|<link\s+rel=.stylesheet|<iframe\b/.test(html));
});

test('opening performance is a single score chart with honest W/D/L and sample counts',()=>{
 const c=mount();connect(c);const item={label:'Italian Game: <b>Two Knights</b>',games:4,wins:2,draws:1,losses:1,score:62.5};show(c,result('opening-performance',{openings:[item]}));
 assert.match(c.nodes.visual.textContent,/62.5%/);assert.match(c.nodes.visual.textContent,/4 games · 2W 1D 1L/);assert.match(c.nodes.visual.textContent,/<b>Two Knights<\/b>/);assert.equal(tags(c.nodes.visual,'b').length,0);
 show(c,result('opening-performance',{openings:[{...item,score:99}]}));assert.equal(c.nodes.visual.hidden,true);
});
test('training progress separates independent diagnostic/practice counts from supported activity and missing evidence',()=>{
 const c=mount();connect(c);const d={assessmentFirstAttempts:4,assessmentFirstCorrect:3,practiceFirstAttempts:0,practiceFirstCorrect:0,guidedCompletions:1,assistedCompletions:1,familiarCompletions:0,delayedRecallSuccesses:0};show(c,result('training-progress',d));
 assert.match(c.nodes.visual.textContent,/3 \/ 4/);assert.match(c.nodes.visual.textContent,/Not measured/);assert.match(c.nodes.visual.textContent,/Activity categories may overlap/);assert.equal(tags(c.nodes.visual,'div').filter(x=>x.className==='track').length,1);
 show(c,result('training-progress',{...d,practiceFirstCorrect:1}));assert.equal(c.nodes.visual.hidden,true);
});
test('comparison includes metric-specific observed sample counts without turning missing observations into zero',()=>{
 const c=mount();connect(c);show(c,result('comparison',{firstLabel:'Before',secondLabel:'After',rows:[{label:'Move time',first:0,second:null,unit:'s',firstN:10,secondN:0,sampleUnit:'moves'}]}));
 assert.match(c.nodes.visual.textContent,/0 s10 moves/);assert.match(c.nodes.visual.textContent,/— means not measured/);assert.doesNotMatch(c.nodes.visual.textContent,/\b0 moves/);
});
