import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {runInNewContext} from 'node:vm';
const html=readFileSync(new URL('../assets/consumer/insights.html',import.meta.url),'utf8');
const code=html.split('<script>')[1].split('</script>')[0];
function mount(openai){
  const el=(tag='div')=>({
    tag,children:[],attrs:{},style:{},dataset:{},listeners:{},hidden:false,textContent:'',
    get childElementCount(){return this.children.length;},
    append(...kids){this.children.push(...kids);},
    replaceChildren(...kids){this.children=[...kids];},
    setAttribute(k,v){this.attrs[k]=v;},
    addEventListener(k,fn){this.listeners[k]=fn;},
    getBoundingClientRect(){return {bottom:600};},
  });
  const nodes={};for(const m of html.matchAll(/id="([a-zA-Z]+)"/g))nodes[m[1]]=el();
  const doc={documentElement:el('html'),getElementById:k=>nodes[k],createElement:el,createElementNS:(_,tag)=>el(tag)};
  const sent=[],parent={postMessage:(m,o)=>sent.push({m,o})},window={parent,openai,addEventListener:(k,f)=>{window[k]=f}};
  runInNewContext(code,{window,document:doc,setTimeout:()=>1,clearTimeout(){},ResizeObserver:null});
  const receive=(data,source=parent,origin='https://host.example')=>window.message({data:{jsonrpc:'2.0',...data},source,origin});
  return {nodes,doc,sent,window,receive};
}
const text=node=>[node.textContent,...node.children.map(text)].join(' ');
const collect=(node,tag)=>[...(node.tag===tag?[node]:[]),...node.children.flatMap(n=>collect(n,tag))];
const count=(games,wins,draws,losses)=>({games,wins,draws,losses,scorePercentage:(wins+draws/2)*100/games});
const rapid={source:'lichess',timeClass:'rapid',rated:true,...count(6,4,1,1),ratings:[{at:1796520000000,rating:1500},{at:1797124800000,rating:1531}],clock:{games:5},openings:[]};
const blitz={source:'lichess',timeClass:'blitz',rated:true,...count(6,1,2,3),ratings:[{at:1796520000000,rating:1200},{at:1797124800000,rating:1189}],clock:{games:4},openings:[]};
const fixture={schemaVersion:1,kind:'career-insights',player:{name:'Test <img src=x>'},coverage:{eligibleGames:12,inputGames:13,clockGames:9,engineGames:0},
  overall:{...count(12,5,3,4),scoreInterval95:[15,90],averageMoves:28.5,trends:[{month:'2026-12',...count(12,5,3,4)}]},
  pools:[rapid,blitz],rapidVsBlitz:[{source:'lichess',rated:true,rapid,blitz,matched:{pairs:3,scoreDifferencePoints:14.5,limitation:'Sample not causal.'},
    observations:[{metric:'Median move time',rapid:7.3,blitz:3.2,unit:'s',interpretation:'A measured difference, not hidden cognition.'},
      {metric:'Median cp loss',rapid:null,blitz:41,unit:'cp'}],confounders:['Clock conditions differ.'],
    recommendations:[{title:'Clock review',reason:'Observed sample.',practice:'Practice checks, captures and threats.'}]}],
  skillDimensions:[{label:'Time management',status:'observed',observations:9,value:44.4,unit:'percent games reaching trouble',interval95:[18,72],meaning:'Observed time-trouble rate.',limitations:'Not a skill rating.'},
    {label:'Tactical awareness',status:'insufficient-evidence',observations:0,value:100,unit:'%',meaning:'Not measured.'}],
  trainingPlan:[{title:'Time practice',reason:'Observed timing.',practice:'Try a timed exercise.'}],
  wrapped:{...count(12,5,3,4),period:{from:1796520000000,through:1797124800000},moves:342,averageMoves:28.5,streaks:{longestWin:3},
    color:{white:count(6,2,1,3),black:count(6,3,2,1)},openings:[{name:'Italian Game',eco:'C50',...count(5,3,1,1)}],ratingSeries:[{source:'lichess',timeClass:'rapid',rated:true,points:rapid.ratings}]},
  limitations:['No engine-measured decisions.','Public game data does not imply authenticated identity.']};
function connect(c){const id=c.sent[0].m.id;c.receive({id,result:{protocolVersion:'2026-01-26',hostContext:{theme:'dark'}}});}
function report(c,s=fixture,origin){c.receive({method:'ui/notifications/tool-result',params:{structuredContent:s}},undefined,origin);}

test('career insight views render bounded evidence, actual timestamps, and separate rating pools',()=>{
 const c=mount(),n=c.nodes;
 report(c);assert.equal(n.overview.children.length,0);
 connect(c);report(c);
 assert.equal(c.doc.documentElement.dataset.theme,'dark');
 assert.equal(n.content.hidden,false);assert.equal(n.title.textContent,'Test <img src=x> · Insights');
 assert.equal(n.title.children.length,0);
 assert.match(n.scope.textContent,/12 eligible games.*9 with clocks.*0 with engine evidence/);
 assert.equal(n.scopeSummary.textContent,'12 completed games analysed');
 assert.equal(n.limitations.hidden,false);
 assert.equal(n.overview.hidden,false);assert.equal(n.compare.hidden,true);
 assert.match(text(n.overview),/58\.3%|54\.2%/);
 assert.match(text(n.overview),/1500|1,500/);assert.match(text(n.overview),/1,189/);
 assert.equal(collect(n.overview,'svg').length,2);
 assert.match(text(n.overview),/Monthly results/);
 n.compareTab.listeners.click();assert.equal(n.compare.hidden,false);assert.equal(n.overview.hidden,true);
 assert.match(text(n.compare),/7\.3 s/);assert.match(text(n.compare),/Not available/);
 assert.match(text(n.compare),/3 matched pairs/);assert.match(text(n.compare),/14\.5 pp score difference/);
 assert.match(text(n.compare),/What these numbers cannot establish/);
 n.skillsTab.listeners.click();assert.equal(n.skills.hidden,false);
 assert.match(text(n.skills),/44\.4%/);assert.match(text(n.skills),/9 observations/);
 assert.match(text(n.skills),/Insufficient evidence/);
 assert.doesNotMatch(text(n.skills),/100%/); // never show unsupported skill score
 n.wrappedTab.listeners.click();assert.equal(n.wrapped.hidden,false);
 assert.match(text(n.wrapped),/Your chess, in review/);
 assert.match(text(n.wrapped),/2026-12-/);
 assert.match(text(n.wrapped),/342/);assert.match(text(n.wrapped),/Italian Game/);
 assert.match(text(n.wrapped),/Streaks reflect the supplied sample only/);
 assert.equal(n.limits.children.length,2);
 assert.equal(c.sent.some(x=>x.m.method==='tools/call'),false);
});

test('insight report supports zero and sparse evidence without inventing scores; malformed or stale results fail closed',()=>{
 const c=mount(),n=c.nodes;connect(c);report(c,fixture,'https://unexpected.example');
 assert.equal(n.overview.children.length,0);
 report(c,{...fixture,overall:count(0,0,0,0),pools:[null],rapidVsBlitz:[],skillDimensions:[],wrapped:{games:null},coverage:{}});
 assert.equal(n.content.hidden,false);assert.match(text(n.overview),/No complete outcome counts available/);assert.match(text(n.compare),/Not enough matched/);
 assert.match(text(n.skills),/No skill evidence/);assert.match(text(n.wrapped),/No retrospective/);
 report(c,{...fixture,overall:{games:2,wins:3,draws:0,losses:0}});
 assert.equal(n.status.hidden,false);assert.equal(n.content.hidden,true);assert.equal(n.overview.children.length,0);
 report(c);assert.equal(n.content.hidden,false);
 c.receive({method:'ui/resource-teardown',id:'bye'});
 assert.equal(n.content.hidden,true);assert.equal(n.overview.children.length,0);
 report(c);assert.equal(n.content.hidden,true);
});

test('legacy OpenAI output works without claiming an MCP host live integration',()=>{
 const c=mount({toolOutput:fixture,theme:'light'});
 assert.equal(c.nodes.content.hidden,false);assert.equal(c.doc.documentElement.dataset.theme,'light');
 assert.match(text(c.nodes.overview),/Completed games/);
});

test('pending public import is explicit, no background polling or opaque token display; share card can hide name',()=>{
 const c=mount(),n=c.nodes;connect(c);
 report(c,{kind:'career-import-job',status:'running',summary:'Collecting completed public games.',jobToken:'TOKEN_SENTINEL'});
 assert.equal(n.status.hidden,false);assert.match(n.status.textContent,/being prepared/);
 assert.match(n.status.textContent,/Collecting completed public games/);assert.doesNotMatch(n.status.textContent,/TOKEN_SENTINEL/);
 assert.equal(c.sent.some(x=>x.m.method==='tools/call'),false);
 report(c);n.wrappedTab.listeners.click();
 const privacy=collect(n.wrapped,'button').find(x=>x.textContent==='Hide player name'),summary=collect(n.wrapped,'textarea')[0];
 assert.ok(privacy);assert.match(summary.value,/Test <img src=x>/);
 privacy.listeners.click();assert.match(text(n.wrapped),/Anonymous player/);assert.doesNotMatch(summary.value,/Test <img src=x>/);
 assert.equal(n.title.textContent,'Anonymous player · Insights');n.overviewTab.listeners.click();assert.equal(n.title.textContent,'Anonymous player · Insights');
 n.wrappedTab.listeners.click();assert.equal(n.title.textContent,'Anonymous player · Insights');
 privacy.listeners.click();assert.match(summary.value,/Test <img src=x>/);assert.equal(n.title.textContent,'Test <img src=x> · Insights');
});

const learningEvidence={independentFirstAttempts:2,independentFirstCorrect:1,assessmentFirstAttempts:0,assessmentFirstCorrect:0,
 practiceFirstAttempts:2,practiceFirstCorrect:1,postPracticeAssessmentAttempts:0,postPracticeAssessmentCorrect:0,
 delayedRecallSuccesses:0,guidedCompletions:3,assistedCompletions:1,familiarCompletions:0,skipped:1,
 topics:[{topic:'board',samples:0,firstAttemptCorrect:0,interpretation:'not independently assessed'},{topic:'time-pressure',samples:2,firstAttemptCorrect:1,interpretation:'limited observations'}],
 limitation:'Observed evidence, not a skill score.'};
const activity={title:'Learn the knight',topic:'knight',activity:'guided-lesson',plannedMinutes:5,reason:'The lesson is not demonstrated yet.'};
const week=Array.from({length:7},(_,i)=>({date:'2026-12-'+String(17+i),offsetDays:i,plannedMinutes:i===0?5:0,unfilledMinutes:i===0?10:15,activities:i===0?[activity]:[]}));
test('weekly coaching view distinguishes planned minutes, unallocated days and actual learning records',()=>{
 const c=mount(),n=c.nodes;connect(c);
 report(c,{kind:'learning-plan',budgetMinutes:15,plannedMinutes:5,unfilledMinutes:10,focus:'beginner',activities:[activity],
  week,weekTotalPlannedMinutes:5,weekNotice:'Provisional schedule; future exercises are not completed.',evidence:learningEvidence,nextReviews:[{title:'Recall a knight move',dueAt:'2026-12-20T00:00:00.000Z'}]});
 assert.equal(n.learningContent.hidden,false);assert.equal(n.content.hidden,true);assert.equal(n.title.textContent,'Your 7-day training plan');
 assert.match(text(n.learningReport),/15 minutes available|Today, allocated/);
 assert.match(text(n.learningReport),/5 \/ 15 min allocated/);
 assert.match(text(n.learningReport),/10 minutes remain available/);
 assert.match(text(n.learningReport),/Learn the knight/);assert.match(text(n.learningReport),/1 \/ 2/);
 assert.match(text(n.learningReport),/Guided completions/);assert.match(text(n.learningReport),/No observations recorded/);
 const days=collect(n.learningReport,'button');assert.equal(days.length,7);
 assert.match(days[0].attrs['aria-label'],/Day 1.*5 planned minutes/);
 days[1].listeners.click();assert.equal(days[0].attrs['aria-pressed'],'false');assert.equal(days[1].attrs['aria-pressed'],'true');
 assert.match(text(n.learningReport),/15 minutes remain available/);
 assert.match(text(n.learningReport),/No exercises are allocated for this day/);assert.match(text(n.learningReport),/Provisional schedule/);
 assert.equal(c.sent.some(x=>x.m.method==='tools/call'),false);
 report(c,{kind:'learning-plan',budgetMinutes:15,plannedMinutes:5,unfilledMinutes:10,focus:'beginner',activities:[activity],evidence:learningEvidence});
 assert.equal(n.title.textContent,'Your practice plan');
 assert.equal(collect(n.learningReport,'button').length,0);
 report(c,{kind:'learning-evidence',...learningEvidence});
 assert.equal(n.title.textContent,'Your learning progress');assert.match(text(n.learningReport),/Uncued first attempts/);
 report(c,{kind:'learning-evidence',withheld:true,independentFirstCorrect:100,limitation:'Results appear at the end.'});
 assert.match(text(n.learningReport),/Assessment in progress/);assert.doesNotMatch(text(n.learningReport),/100/);
 report(c,{kind:'learning-plan',budgetMinutes:15,plannedMinutes:14,unfilledMinutes:1,activities:[activity]});
 assert.equal(n.learningContent.hidden,true);assert.match(n.status.textContent,/No valid training plan/);
});

test('career display separates learning observations from game-derived measures',()=>{
 const c=mount(),n=c.nodes;connect(c);report(c,{...fixture,learningEvidence:{...learningEvidence,provenance:'Anonymous learning record; not player identity.'}});
 n.skillsTab.listeners.click();
 assert.match(text(n.skills),/Saved learning observations/);assert.match(text(n.skills),/Anonymous learning record; not player identity/);
 assert.match(text(n.skills),/Uncued first attempts/);assert.match(text(n.skills),/44\.4%/);
 assert.match(text(n.skills),/Insufficient evidence/);
});

test('account profile read-only card shows safe counts and allowlisted settings, not aliases or goal text',()=>{
 const c=mount(),n=c.nodes;connect(c);
 report(c,{kind:'account-profile',readOnly:true,enrolled:true,profile:{learningSaved:true,version:2,counts:{games:4,lines:2,practice:7},
  preferences:{experience:'beginner',theme:'dark',studyMinutes:15,boardOrientation:'auto',reducedMotion:false,
    lichessUsername:'ALIAS_SENTINEL',chessComUsername:'ALIAS2',goal:'GOAL_SENTINEL'}}});
 assert.equal(n.title.textContent,'Your OpenChess profile');assert.match(text(n.learningReport),/Saved games/);
 assert.match(text(n.learningReport),/15 minutes/);assert.match(text(n.learningReport),/learning record is saved/);
 assert.doesNotMatch(text(n.learningReport),/ALIAS|GOAL_SENTINEL/);
 assert.equal(c.sent.some(x=>x.m.method==='tools/call'),false);
 report(c,{kind:'account-profile',readOnly:true,enrolled:false});
 assert.match(text(n.learningReport),/No saved profile/);
});


test('rating-pool selector keeps the displayed rating separate from career totals',()=>{
 const c=mount();connect(c);report(c);
 const root=c.nodes.overview;
 const picker=root.children.find(x=>x.className==='pool-picker');
 const panels=root.children.find(x=>x.className==='pool-grid');
 assert.equal(picker.children.length,2);
 assert.equal(panels.children[0].hidden,false);assert.equal(panels.children[1].hidden,true);
 assert.equal(picker.children[0].attrs['aria-pressed'],'true');
 picker.children[1].listeners.click();
 assert.equal(panels.children[0].hidden,true);assert.equal(panels.children[1].hidden,false);
 assert.equal(picker.children[0].attrs['aria-pressed'],'false');assert.equal(picker.children[1].attrs['aria-pressed'],'true');
 assert.match(text(panels.children[1]),/1,189/);
 const stats=root.children.find(x=>x.className==='grid overview-metrics');
 assert.match(text(stats),/Completed games.*41\.7%.*Win rate.*342.*Moves played/);
 assert.equal(c.sent.some(x=>x.m.method==='tools/call'),false);
});
