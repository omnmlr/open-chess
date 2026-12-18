// Fresh-process local consumer startup and first actual MCP lesson. This
// compares the complete verified evaluator bank, not just time to listen.
// No external service, account, model inference, or private player input.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {resolve} from 'node:path';
import {parseArgs} from 'node:util';
import {fileURLToPath} from 'node:url';

const {values}=parseArgs({options:{baseline:{type:'string'},candidate:{type:'string'},repeats:{type:'string'}}});
assert.ok(values.baseline,'Provide an installed baseline source tree (--baseline=/path).');
const dirs={baseline:resolve(values.baseline),candidate:resolve(values.candidate??fileURLToPath(new URL('../',import.meta.url)))};
const repeats=Number(values.repeats??3);assert.ok(Number.isSafeInteger(repeats)&&repeats>=1&&repeats<=8);
const probe=String.raw`
import {performance} from 'node:perf_hooks';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const started=performance.now(),cpuStart=process.cpuUsage();
const [{createOvernightConsumerExtension},{createConsumerHttp},{Client},{StreamableHTTPClientTransport}]=await Promise.all([
  import('./src/consumer-overnight.mjs'),import('./src/consumer-http.mjs'),
  import('@modelcontextprotocol/sdk/client/index.js'),import('@modelcontextprotocol/sdk/client/streamableHttp.js')]);
const imported=performance.now(),cpuImported=process.cpuUsage();
const extension=createOvernightConsumerExtension({learningSecret:'local-benchmark-only-not-a-user-secret'});
const built=performance.now(),extensionCpu=process.cpuUsage(cpuImported);
const server=createConsumerHttp({extension});
await new Promise((ok,fail)=>{server.once('error',fail);server.listen(0,'127.0.0.1',ok)});
const url='http://127.0.0.1:'+server.address().port;
const health=await fetch(url+'/healthz');assert.equal(health.status,200);await health.text();
const ready=performance.now(),readyCpu=process.cpuUsage(cpuStart);
const client=new Client({name:'local-cold-start-benchmark',version:'1'});
await client.connect(new StreamableHTTPClientTransport(new URL(url+'/mcp')));
const tools=(await client.listTools()).tools;assert.ok(tools.some(t=>t.name==='start_learning'));
const first=await client.callTool({name:'start_learning',arguments:{mode:'beginner',minutes:15}});
assert.ok(!first.isError);const step=first.structuredContent;assert.equal(step.interaction.type,'choice');assert.ok(step.session);
assert.doesNotMatch(first.content[0].text,/solutions/);
const firstDone=performance.now();
const reply=await client.callTool({name:'advance_learning',arguments:{session:step.session,action:'answer',answer:step.interaction.choices[0].id}});
assert.ok(!reply.isError);assert.equal(reply.structuredContent.feedback.correct,true);
const corrected=performance.now();
// Already verified at construction. Include every row, exact answer set,
// proof receipt/visited count, full lesson/order and all old migration maps.
const {learningBank}=await import('./src/learning-bank.mjs'),bank=learningBank();
const data={all:[...bank.all],legacy:[...bank.legacyAll],prior:[...bank.priorAll],lessons:bank.lessons.map(x=>x.id),
  assessment:bank.assessment.map(x=>x.id),games:bank.games.map(x=>x.id),library:bank.library.map(x=>x.id),focused:bank.focusedAssessment.map(x=>x.id)};
const digest=createHash('sha256').update(JSON.stringify(data)).digest('hex');
const ms=x=>Math.round(x*100)/100,cpuMs=x=>ms((x.user+x.system)/1000);
console.log(JSON.stringify({node:process.version,arch:process.arch,importMs:ms(imported-started),
  extensionMs:ms(built-imported),extensionCpuMs:cpuMs(extensionCpu),readyMs:ms(ready-started),readyCpuMs:cpuMs(readyCpu),
  firstLearningMs:ms(firstDone-started),firstLearningAfterHealthMs:ms(firstDone-ready),firstCorrectedMs:ms(corrected-started),
  bankRows:bank.all.size,bankSha256:digest,firstLessonTitle:step.title,firstChoiceCorrect:reply.structuredContent.feedback.correct,
  discoverableTools:tools.length}));
await client.close();await new Promise(ok=>{server.close(ok);server.closeAllConnections()});
`;
const runs=[];
for(let i=0;i<repeats;i++)for(const variant of i%2?['candidate','baseline']:['baseline','candidate']){
  const run=spawnSync(process.execPath,['--input-type=module','--eval',probe],{cwd:dirs[variant],encoding:'utf8',timeout:60_000,maxBuffer:512_000});
  assert.equal(run.status,0,`${variant}: ${run.error??run.stderr}`);
  const row=JSON.parse(run.stdout.trim());runs.push({variant,repeat:i+1,...row});
}
for(const field of ['bankSha256','bankRows','firstLessonTitle','firstChoiceCorrect','discoverableTools'])
  assert.equal(new Set(runs.map(x=>x[field])).size,1,`Unmatched evidence: ${field}`);
const median=values=>{const s=[...values].sort((a,b)=>a-b),m=s.length>>1;return s.length%2?s[m]:(s[m-1]+s[m])/2};
const round=n=>Math.round(n*100)/100;
const stats={};
for(const name of ['extensionMs','extensionCpuMs','readyMs','readyCpuMs','firstLearningMs','firstLearningAfterHealthMs','firstCorrectedMs']){
  const per=variant=>{const v=runs.filter(x=>x.variant===variant).map(x=>x[name]);return {median:round(median(v)),range:[Math.min(...v),Math.max(...v)]}};
  const baseline=per('baseline'),candidate=per('candidate');stats[name]={baseline,candidate,speedup:round(baseline.median/candidate.median)};
}
console.log(JSON.stringify({scope:'Alternating fresh Node processes; actual HTTP health and MCP tool discovery/learning. Identical verified bank digest; no external consumer or AWS latency claim.',repeats,stats,runs},null,2));
