/** Offline bounded actual engine scoring, research-only. Never runs unless
 * the explicit --authorized-score flag is supplied after protocol freeze.
 * Usage: node score-accuracy-reference.mjs ROOT RAW_DIR FROZEN_JSON ENGINE OUT_DIR --authorized-score
 * No network/providers, no PGN/identities/FEN/SAN/moves in emitted receipts.
 */
import assert from 'node:assert/strict';
import {readFileSync, writeFileSync, appendFileSync, existsSync, mkdirSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {selectReference} from './select-accuracy-reference.mjs';
const sha=x=>createHash('sha256').update(x).digest('hex');
const jsonHash=x=>sha(JSON.stringify(x));
const pins={
 'engine.mjs':'f8b2835f6435c902510621810df0b5447029356271fb3a179f579c1d34860483',
 'consumer-advanced-analysis.mjs':'a67ade304639128dc1a6180d8c4674139ad969ac652793a593bea13ae63e0418',
 'review-metrics.mjs':'5d6c0c4bfd54efb1354fce423b2a0131da7ff209b6eaba9d132140eece9b4fe8',
 'history.mjs':'f6e60da3fff4ef2fd40dcb9d8a37e38874c798d924233528a1884b8427bb0c44',
 'rules.mjs':'06bb611c562c780b96a0a914a8b9c2d9678536edd071fdc34a4377a50d71dd69'
};
const enginePin='0f83d24cc46d2c66c60f16001af5444873bc112b7d028594513426894c12da19';
const selectionPin='0195a24effcc54878b5125d77a4bd2b3c8e6e95ebe970da2efda4fd4245adcbd';
const frozenPin='42ab1b93161a0c3316f23e01a607f038fd7a192d94d711765733cc46eeb5c9d0';
const nodes=8000;
const clamp=(v,min,max)=>Math.min(max,Math.max(min,v));
export const winPct=cp=>100/(1+Math.exp(-0.00368208*clamp(cp,-1000,1000)));
export const refAccuracy=loss=>loss<=0?100:clamp(103.1668100711649*Math.exp(-0.04354415386753951*100*loss)-3.166924740191411+1,0,100);
const proofLine=row=>row?{uci:row.pv[0],score:row.score,wdl:row.wdl,depth:row.depth,nodes:row.nodes}:null;
const scalarLine=row=>row?{score:row.score,wdl:row.wdl,depth:row.depth,nodes:row.nodes}:null;
const cleanQuality=q=>({category:q.category,status:q.status,accuracyEligible:q.accuracyEligible,expectedScoreLoss:q.expectedScoreLoss,expectedScore:q.expectedScore});
function positionEval(annotation,p,Chess){
  if(annotation.value===null)return null;
  const raw=annotation.value;
  if(raw.startsWith('#')){
    const m=Number(raw.slice(1));
    if(!Number.isSafeInteger(m))return null;
    let sign=Math.sign(m);
    if(sign===0){const b=new Chess(p.after);if(!b.isCheckmate())return null;sign=b.turn()==='w'?-1:1;}
    return {kind:'mate',value:m,sign,cpForReference:sign*1000};
  }
  const cp=Math.round(Number(raw)*100);
  if(!Number.isSafeInteger(cp))return null;
  return {kind:'cp',value:cp,cpForReference:clamp(cp,-1000,1000)};
}
export function referencePair(before,after,side){
 if(!before||!after)return null;
 const w1=winPct(before.cpForReference),w2=winPct(after.cpForReference);
 const beforeMover=side==='white'?w1:100-w1,afterMover=side==='white'?w2:100-w2;
 const loss=Math.max(0,beforeMover-afterMover)/100;
 return {loss,accuracy:refAccuracy(loss),beforeMover,afterMover};
}
async function main(){
 const [rootArg,rawDir,frozenFile,engineArg,outArg,auth]=process.argv.slice(2);
 if(!rootArg||!rawDir||!frozenFile||!engineArg||!outArg||auth!=='--authorized-score')throw Error('Explicit --authorized-score is required');
 const root=resolve(rootArg),enginePath=resolve(engineArg),out=resolve(outArg);
 const frozenBytes=readFileSync(frozenFile);
 if(sha(frozenBytes)!==frozenPin)throw Error('Wrong frozen manifest bytes');
 const frozen=JSON.parse(frozenBytes);
 if(frozen.selectionHash!==selectionPin||frozen.selectedGames!==35||frozen.plannedPlies!==2005)throw Error('Wrong frozen selection');
 for(const [name,expected] of Object.entries(pins))if(sha(readFileSync(join(root,'src',name)))!==expected)throw Error('Scoring source changed: '+name);
 if(sha(readFileSync(enginePath))!==enginePin)throw Error('Engine changed');
 const {manifest,selected}=await selectReference(root,rawDir);
 if(jsonHash(manifest)!==jsonHash(frozen))throw Error('Frozen selection no longer reproduced exactly');
 const {Chess}=await import(pathToFileURL(join(root,'node_modules/chess.js/dist/esm/chess.js')));
 const {analyzeSelectedMovesBatch}=await import(pathToFileURL(join(root,'src/engine.mjs')));
 const {compareMoveEvidence,commonExactScoringFrame,immediateTactics}=await import(pathToFileURL(join(root,'src/consumer-advanced-analysis.mjs')));
 const {scoreMoveQuality,summarizeMoveQuality,REVIEW_METRICS_VERSION}=await import(pathToFileURL(join(root,'src/review-metrics.mjs')));
 mkdirSync(out,{recursive:true});
 const ledger=join(out,'primary.jsonl');
 const done=new Set(),byKey=new Map(frozen.selection.map(x=>[x.key,x]));
 if(existsSync(ledger)){
  for(const line of readFileSync(ledger,'utf8').split('\n').filter(Boolean)){
   const r=JSON.parse(line);
   if(done.has(r.key)||!byKey.has(r.key)||r.selectionHash!==selectionPin||r.engineSHA!==enginePin||r.nodes!==nodes||jsonHash(r.sourcePins)!==jsonHash(pins))throw Error('Mixed or duplicate scoring ledger');
   done.add(r.key);
  }
 }
 const start=performance.now();
 for(const item of selected.filter(x=>!done.has(x.key))){
  const t=performance.now(),game=item.game,moves=game.plies.map(x=>x.uci),source=item.annotations.map((a,i)=>positionEval(a,game.plies[i],Chess));
  const sourceRows=game.plies.map((p,i)=>({ply:i+1,side:p.turn==='w'?'white':'black',annotation:source[i],sourceErrorGlyph:item.annotations[i].sourceErrorGlyph,
    reference:referencePair(source[i-1]??null,source[i],p.turn==='w'?'white':'black')}));
  const rows=[],failures=[];let searches=0,requested=0,reported=0,batches=0,attempted=0;
  for(let i=0;i<game.plies.length;i+=8){
   const batch=Array.from({length:Math.min(8,game.plies.length-i)},(_,k)=>i+k+1);batches++;attempted+=batch.length;
   try{
    const r=await analyzeSelectedMovesBatch({fen:game.startFen,moves,selectedPlies:batch,nodes,enginePath,timeoutMs:30000,retainExactEvidence:true});
    if(r.stopError)failures.push({batch:batches,reason:'bounded-engine-stop'});
    for(const comp of r.comparisons){
     const p=game.plies[comp.ply-1],side=p.turn==='w'?'white':'black';
     const best=comp.best.bestMoveEvidence,played=comp.forced.bestMoveEvidence;
     const legalMoveCount=new Chess(p.before).moves().length;
     const tactical=immediateTactics(game.startFen,moves.slice(0,p.ply-1),comp.played,comp.best.bestMove);
     const finalRow={ply:p.ply,side,uci:p.uci,best:proofLine(best),played:proofLine(played),legalMoveCount,tactical,comparison:compareMoveEvidence(best,played)};
     const fallback=commonExactScoringFrame(comp,best,played,tactical);
     const scoring=fallback?{...finalRow,best:fallback.best,played:fallback.played,comparison:fallback.comparison}:finalRow;
     const q=scoreMoveQuality(scoring),fq=scoreMoveQuality(finalRow);
     rows.push({ply:p.ply,side,legalMoveCount,quality:cleanQuality(q),finalQuality:cleanQuality(fq),
       evidenceSource:fallback?(fallback.achievedDepth===null?'proved-immediate-mate':'common-exact-frame'):'final',
       scoringDepth:fallback?.achievedDepth??null,
       scoringBest:scalarLine(scoring.best),scoringPlayed:scalarLine(scoring.played),
       finalBest:scalarLine(finalRow.best),finalPlayed:scalarLine(finalRow.played)});
     requested+=comp.resources.requestedNodes;reported+=comp.resources.reportedNodes;searches+=comp.resources.searches;
    }
   }catch{failures.push({batch:batches,reason:'bounded-engine-or-evidence-error'});}
  }
  assert.ok(searches<=2*game.plies.length&&requested<=2*game.plies.length*nodes);
  const local=summarizeMoveQuality(rows,{totalPlies:game.plies.length,startTurn:'white'});
  assert.equal(new Set(rows.map(x=>x.ply)).size,rows.length);
  const record={key:item.key,selectionHash:selectionPin,sourcePins:pins,engineSHA:enginePin,nodes,metric:REVIEW_METRICS_VERSION,
    month:item.month,pool:item.pool,ratingBand:item.ratingBand,lengthBand:item.lengthBand,plies:game.plies.length,
    attempted,batches,sourceRows,localRows:rows,localSummary:local,failures,
    resources:{searches,requestedNodes:requested,reportedNodes:reported,wallMs:Math.round(performance.now()-t)}};
  appendFileSync(ledger,JSON.stringify(record)+'\n');done.add(item.key);
  console.log(JSON.stringify({completed:done.size,total:frozen.selectedGames,attempted:record.attempted,measured:rows.length}));
 }
 const receipt={status:done.size===frozen.selectedGames?'all-games-attempted':'partial',selectionHash:selectionPin,games:done.size,total:frozen.selectedGames,elapsedMs:Math.round(performance.now()-start)};
 writeFileSync(join(out,'run-receipt.json'),JSON.stringify(receipt,null,2)+'\n');console.log(JSON.stringify(receipt));
}
if(process.argv[1]&&resolve(process.argv[1])===resolve(new URL(import.meta.url).pathname))await main();

