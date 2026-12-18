// Native engine A/B benchmark. Private input PGNs and raw move/PV outputs are
// not persisted here; only exact evidence digests and resource measurements.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {performance} from 'node:perf_hooks';
import {resolve,dirname} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'../..');
const {values:opts}=parseArgs({options:{baseline:{type:'string'},candidate:{type:'string'},engine:{type:'string'},pgn:{type:'string'},repeats:{type:'string'},nodes:{type:'string'},from:{type:'string'},mode:{type:'string'},timeout:{type:'string'}}});
const integer=(value,fallback,min,max)=>{const n=value===undefined?fallback:Number(value);assert.ok(Number.isSafeInteger(n)&&n>=min&&n<=max);return n;};
assert.ok(opts.baseline&&opts.engine,'Set --baseline=... to a separately prepared baseline tree and --engine=... to a native Stockfish binary');
const baseline=resolve(opts.baseline),candidate=resolve(opts.candidate??root),enginePath=resolve(opts.engine);
const nodes=integer(opts.nodes,8000,1000,50_000),repeats=integer(opts.repeats,3,1,8),timeoutMs=integer(opts.timeout,30000,1000,30000);
const mode=opts.mode??'both';assert.ok(['page','raw','both'].includes(mode));
const load=(dir,file)=>import(pathToFileURL(resolve(dir,'src',file)));
const [{createReplay,toUci},{framePgn,parseFrame}]=await Promise.all([load(candidate,'rules.mjs'),load(candidate,'history.mjs')]);

// Reproducible authored game for public/offline reruns; avoid using a
// proprietary dataset. It is an artificial legal walk, not a human sample.
function authoredPgn(){
  for(let seed=1;seed<=32;seed++){
    let x=seed;const next=n=>{x=(Math.imul(x,1664525)+1013904223)>>>0;return x%n;};
    const g=createReplay('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'),line=[];
    while(line.length<178&&!g.terminal()){
      const legal=g.board.moves({verbose:true}).filter(m=>!m.san.endsWith('#')).sort((a,b)=>toUci(a).localeCompare(toUci(b)));
      if(!legal.length)break;
      const quiet=legal.filter(m=>!m.captured),pawns=quiet.filter(m=>m.piece==='p');
      const choices=Number(g.board.fen().split(' ')[4])>60&&pawns.length?pawns:quiet.length&&next(5)!==0?quiet:legal;
      const m=g.play(toUci(choices[next(choices.length)]));line.push(m);
    }
    if(line.length===178&&g.terminal()!=='checkmate')return '[Event "Authored deterministic legal walk"]\n[Result "1/2-1/2"]\n\n'+line.map((m,i)=>`${Math.floor(i/2)+1}${i%2?'...':'.'} ${m.san}`).join(' ')+' 1/2-1/2';
  }
  throw Error('Unable to generate the bounded authored fixture');
}
const pgn=opts.pgn?await readFile(resolve(opts.pgn),'utf8'):authoredPgn();
const frames=framePgn(pgn);assert.equal(frames.length,1);const game=parseFrame(frames[0]);assert.ok(game.complete&&game.plies.length>=16);
const moves=game.plies.map(m=>m.uci),total=moves.length;
const starts=opts.from?opts.from.split(',').map(x=>integer(x,1,1,total)):[1,total-17,total-7].filter(x=>x>=1);
assert.equal(new Set(starts).size,starts.length);
const work=[];
for(const fromPly of starts){
  const throughPly=Math.min(total,fromPly+7),selectedPlies=Array.from({length:throughPly-fromPly+1},(_,i)=>fromPly+i);
  if(mode!=='raw')work.push({kind:'consumer-page',fromPly,throughPly,selectedPlies});
  if(mode==='raw'||mode==='both'&&fromPly===starts.at(-1))work.push({kind:'raw-exact-frames',fromPly,throughPly,selectedPlies});
}
const modules={};
for(const [name,dir] of [['baseline',baseline],['candidate',candidate]])modules[name]={
  ...(await load(dir,'consumer-advanced-analysis.mjs')),...(await load(dir,'engine.mjs'))};
const sha=text=>createHash('sha256').update(text).digest('hex');
const engineHash=createHash('sha256');for await(const chunk of createReadStream(enginePath))engineHash.update(chunk);
// All score, PV/SAN, position, achieved depth, WDL/bounds, classification,
// search count, requested/reported nodes and completeness remain in the hash.
const evidenceHash=value=>sha(JSON.stringify(value,(k,v)=>['wallMs','wallLimitMs'].includes(k)?undefined:v));
const ms=x=>Math.round(x*100)/100;
const runs=[];
for(let repeat=0;repeat<repeats;repeat++)for(const [workIndex,w] of work.entries()){
  const order=(repeat+workIndex)%2?['candidate','baseline']:['baseline','candidate'];
  for(const variant of order){
    const api=modules[variant],before=process.cpuUsage(),started=performance.now();
    const out=w.kind==='consumer-page'?await api.reviewCompletedGamePage({pgn,permitted:true,fromPly:w.fromPly,pageSize:w.selectedPlies.length},{enginePath,nodes,timeoutMs,retainExactEvidence:true}):
      await api.analyzeSelectedMovesBatch({fen:game.startFen,moves,selectedPlies:w.selectedPlies,enginePath,nodes,timeoutMs,retainExactEvidence:true});
    const wallMs=ms(performance.now()-started),cpu=process.cpuUsage(before),nodeCpuMs=ms((cpu.user+cpu.system)/1000);
    const page=w.kind==='consumer-page';
    assert.ok(page?out.pageComplete:out.stopError===null&&out.comparisons.length===w.selectedPlies.length,`Incomplete ${variant} ${w.kind} at ply ${w.fromPly}; not a matched trial`);
    const row={repeat:repeat+1,variant,kind:w.kind,fromPly:w.fromPly,throughPly:w.throughPly,wallMs,nodeCpuMs,completedPlies:w.selectedPlies.length,
      searches:out.resources.searches,reportedNodes:page?out.resources.reportedNodes:out.resources.completedSearchNodes,
      engine:page?out.engine:out.comparisons[0].best.engine.name,evidenceSha256:evidenceHash(out)};
    runs.push(row);
  }
}
function median(a){const s=[...a].sort((x,y)=>x-y),m=Math.floor(s.length/2);return ms(s.length%2?s[m]:(s[m-1]+s[m])/2);}
const summaries=work.map(w=>{
  const rows=runs.filter(r=>r.fromPly===w.fromPly&&r.kind===w.kind);
  assert.equal(new Set(rows.map(r=>r.evidenceSha256)).size,1,'Unmatched non-timing evidence; optimization not qualified');
  assert.equal(new Set(rows.map(r=>r.reportedNodes)).size,1);
  const stats=v=>{const subset=rows.filter(r=>r.variant===v);return {medianWallMs:median(subset.map(r=>r.wallMs)),medianNodeCpuMs:median(subset.map(r=>r.nodeCpuMs)),
    wallRangeMs:[Math.min(...subset.map(r=>r.wallMs)),Math.max(...subset.map(r=>r.wallMs))]};};
  const b=stats('baseline'),c=stats('candidate');return {kind:w.kind,fromPly:w.fromPly,throughPly:w.throughPly,completedPlies:w.selectedPlies.length,
    searches:rows[0].searches,reportedNodes:rows[0].reportedNodes,evidenceSha256:rows[0].evidenceSha256,baseline:b,candidate:c,
    medianWallSpeedup:ms(b.medianWallMs/c.medianWallMs),medianNodeCpuSpeedup:ms(b.medianNodeCpuMs/c.medianNodeCpuMs)};
});
console.log(JSON.stringify({scope:'Matched native Stockfish, alternating separately prepared source trees. Node CPU excludes child engine CPU; wall includes the child and local processing. No hosted-capacity claim.',
  node:process.version,platform:process.platform,arch:process.arch,fixture:opts.pgn?'locally provided completed PGN':'authored deterministic legal walk (not human data)',
  gameFingerprint:sha(JSON.stringify([game.startFen,moves,game.result])),totalPlies:total,engineBinarySha256:engineHash.digest('hex'),nodesPerSearch:nodes,timeoutMs,repeats,summaries,runs},null,2));
