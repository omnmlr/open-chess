/*
 * Research-only local comparison of the separately installed official Maia-3
 * 5M CPU UCI model with actual OpenChess Stockfish training policies.
 * OPENCHESS_MAIA_EXECUTABLE=/abs/maia3-uci OPENCHESS_MAIA_CHECKPOINT=/abs/maia3-5m.pt \
 * OPENCHESS_STOCKFISH=/abs/stockfish node scripts/benchmark-maia-policy.mjs
 */
import assert from 'node:assert/strict';
import {readFileSync,createReadStream,readdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {isAbsolute} from 'node:path';
import {performance} from 'node:perf_hooks';
import {cpus,platform,arch} from 'node:os';
import {predictMaiaPolicyBatch,predictMaiaPolicy,MAIA3_5M} from '../src/maia-policy.mjs';
import {analyzePosition,checkedPosition} from '../src/engine.mjs';
import {ADAPTIVE_TRAINING_MODES,chooseTrainingMove} from '../src/consumer-adaptive-play.mjs';
import {pushUci} from '../src/rules.mjs';
const modelConfig={enabled:true,executable:process.env.OPENCHESS_MAIA_EXECUTABLE,checkpointPath:process.env.OPENCHESS_MAIA_CHECKPOINT};
const fish=process.env.OPENCHESS_STOCKFISH;
if(![fish,modelConfig.executable,modelConfig.checkpointPath].every(x=>typeof x==='string'&&isAbsolute(x)))throw Error('Configure the independently installed trusted engines and pinned checkpoint.');
const bytes=readFileSync(new URL('../examples/overnight-maia-eval-fixtures.json',import.meta.url));
const fixture=JSON.parse(bytes),sha=b=>createHash('sha256').update(b).digest('hex');
const tasks=fixture.bands.flatMap(b=>b.games.flatMap(g=>g.positions.map(p=>({...p,band:b.label,ordinal:g.archiveRecordOrdinal,timeClass:g.timeClass}))));
for(const t of tasks){const p=checkedPosition(undefined,t.history);assert.equal(sha(p.board.fen()),t.positionSha256);pushUci(p.board,t.observed);}
const inputs=tasks.map(t=>({moves:t.history,selfElo:t.selfRating,opponentElo:t.opponentRating,topK:5,temperature:0,localModelOptIn:true,permitted:true}));
const maia=await predictMaiaPolicyBatch(inputs,modelConfig);
assert.equal(maia.queries.length,tasks.length);
const cold=await predictMaiaPolicy(inputs[0],modelConfig);
assert.equal(cold.selection.uci,maia.queries[0].selection.uci);assert.deepEqual(cold.rankedMoves,maia.queries[0].rankedMoves);
const nodeBudget=30000,modes=Object.keys(ADAPTIVE_TRAINING_MODES),rows=[];let fishName=null;
function children(){
  if(process.platform!=='linux')return [];
  try{
    // This managed Linux kernel exposes /proc/pid/status but not the
    // task children file. Discover only our direct engine subprocesses.
    return readdirSync('/proc').filter(x=>/^\d+$/.test(x)).map(Number).filter(pid=>{
      try{return Number(/(?:^|\n)PPid:\s+(\d+)/.exec(readFileSync(`/proc/${pid}/status`,'utf8'))?.[1])===process.pid;}catch{return false;}
    });
  }catch{return [];}
}
function readHwm(pid){try{return Number(/(?:^|\n)VmHWM:\s+(\d+)\s+kB/.exec(readFileSync(`/proc/${pid}/status`,'utf8'))?.[1])||null;}catch{return null;}}
async function fishCall(config){
  const before=new Set(children());let peak=null;
  const sample=()=>{for(const pid of children())if(!before.has(pid)){const v=readHwm(pid);if(v!==null)peak=Math.max(peak??0,v);}};
  const t=setInterval(sample,20);t.unref?.();
  try{const r=await analyzePosition(config);return {r,peak};}finally{clearInterval(t);}
}
for(let i=0;i<tasks.length;i++){
  const t=tasks[i],m=maia.queries[i],stockfish={};
  for(const difficulty of modes){
    const {r,peak}=await fishCall({moves:t.history,enginePath:fish,nodes:nodeBudget,multiPv:ADAPTIVE_TRAINING_MODES[difficulty].multiPv});
    fishName??=r.engine?.name;assert.equal(r.engine?.name,fishName);assert.match(fishName,/Stockfish/i);
    const chosen=chooseTrainingMove(r,difficulty,JSON.stringify(['rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',t.history,difficulty]));
    stockfish[difficulty]={selected:chosen.uci,engineReturnedMove:r.bestMove,matched:chosen.uci===t.observed,method:chosen.method,
      rankedMoves:r.lines.map(x=>x.pv[0]),coherentRankingCount:r.ranking.count,rankingComplete:r.ranking.complete,
      observedRank:r.lines.find(x=>x.pv[0]===t.observed)?.rank??null,bounds:r.ranking.hasBounds,
      requestedNodes:r.resources.requestedNodes,reportedNodes:r.resources.reportedNodes,processWallMs:r.resources.wallMs,
      sampledKernelPeakRssKiB:peak};
  }
  rows.push({band:t.band,archiveOrdinal:t.ordinal,timeClass:t.timeClass,ply:t.ply,turn:t.turn,selfRating:t.selfRating,opponentRating:t.opponentRating,
    observed:t.observed,maia:{selected:m.selection.uci,matched:m.selection.uci===t.observed,
      observedRank:m.rankedMoves.find(x=>x.uci===t.observed)?.policyRank??null,rankedMoves:m.rankedMoves.map(x=>x.uci),queryWallMs:m.resources.queryWallMs},stockfish});
  if((i+1)%12===0)process.stderr.write(`evaluated ${i+1}/${tasks.length} public positions\n`);
}
const percentile=(a,q)=>{const x=a.filter(Number.isFinite).sort((a,b)=>a-b);return x.length?x[Math.min(x.length-1,Math.ceil(q*x.length)-1)]:null;};
const latency=a=>({n:a.filter(Number.isFinite).length,medianMs:percentile(a,.5),p95Ms:percentile(a,.95)});
const summary=rs=>({positions:rs.length,distinctGames:new Set(rs.map(r=>r.archiveOrdinal)).size,
  maia:{top1:rs.filter(r=>r.maia.matched).length,top3:rs.filter(r=>r.maia.observedRank!==null&&r.maia.observedRank<=3).length,
    top5:rs.filter(r=>r.maia.observedRank!==null&&r.maia.observedRank<=5).length,warmQueryLatency:latency(rs.map(r=>r.maia.queryWallMs))},
  stockfish:Object.fromEntries(modes.map(k=>[k,{selectedMatches:rs.filter(r=>r.stockfish[k].matched).length,
      coherentRank1Matches:rs.filter(r=>r.stockfish[k].observedRank===1).length,
      coherentRank3Matches:rs.filter(r=>r.stockfish[k].observedRank!==null&&r.stockfish[k].observedRank<=3).length,
      coherentRank5Matches:rs.filter(r=>r.stockfish[k].observedRank!==null&&r.stockfish[k].observedRank<=5).length,
      coherentRankingN:rs.filter(r=>r.stockfish[k].rankingComplete).length,
      freshProcessLatency:latency(rs.map(r=>r.stockfish[k].processWallMs)),
      rssSamples:rs.filter(r=>r.stockfish[k].sampledKernelPeakRssKiB!==null).length,
      maxSampledKernelPeakRssKiB:Math.max(...rs.map(r=>r.stockfish[k].sampledKernelPeakRssKiB??0))||null,
      maiaOnlyMatches:rs.filter(r=>r.maia.matched&&!r.stockfish[k].matched).length,
      stockfishOnlyMatches:rs.filter(r=>!r.maia.matched&&r.stockfish[k].matched).length}])),
  timeClassCounts:Object.fromEntries([...new Set(rs.map(r=>r.timeClass))].map(k=>[k,rs.filter(r=>r.timeClass===k).length]))});
const fishSha=createHash('sha256');for await(const x of createReadStream(fish))fishSha.update(x);
console.log(JSON.stringify({kind:'maia3-5m-held-out-local-policy-diagnostic-v1',fixtureSha256:sha(bytes),model:{...MAIA3_5M,codeTarballSha256:'05cef5d2a34533e7b7a5a2997a7563c98d2c39cf4ad3155dbb8bc4cd25e7ff62',
  referenceResearchInstall:{python:'3.12.16',torch:'2.9.1+cpu',numpy:'2.2.6',chess:'1.11.2',note:'Verified original local venv; UCI does not attest versions of a later operator installation.'},temperature:0,topK:5,history:true,
  resources:maia.resources,coldSingleQuery:{...cold.processResources,queryWallMs:cold.resources.queryWallMs}},
  stockfish:{engine:fishName,sha256:fishSha.digest('hex'),requestedNodesPerSearch:nodeBudget,modeDefinitions:ADAPTIVE_TRAINING_MODES},
  environment:{platform:platform(),arch:arch(),cpu:cpus()[0]?.model,node:process.version},source:fixture.source,
  total:summary(rows),bands:fixture.bands.map(b=>({band:b.label,...summary(rows.filter(r=>r.band===b.label))})),rows,
  limitations:'Temporal sample after training cutoff and checkpoint publication, prospectively selected first eligible records; 24 games/two correlated moves per game, not random population sample or rating calibration. Bot tags excluded but unaided human status not independently verified. Move matching is not strength or teaching benefit. Maia UCI exposes policy ranks and human-outcome WDL, not move probabilities; no cross-entropy or calibration claim. Maia warm query and Stockfish fresh process latency are different execution forms; cold Maia separately measured. RSS is sampled kernel high-water of engine child only, not full service or AWS capacity. No live hosted deployment, AGPL code/weights bundled, paid inference or GPU.'},null,2));
