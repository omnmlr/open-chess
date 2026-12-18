/** Bounded independent mate-opportunity probe against real CC0 Lichess puzzle
 * positions and native Stockfish. This measures exact immediate-mate evidence,
 * not all deeper tactics or proprietary move-classification agreement.
 * Usage: node scripts/benchmark-review-mates.mjs RAW_DIR ENGINE OUTPUT_JSON
 */
import {readFileSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {Chess} from 'chess.js';
import {analyzeSelectedMovesBatch} from '../src/engine.mjs';
import {compareMoveEvidence,commonExactScoringFrame,immediateTactics} from '../src/consumer-advanced-analysis.mjs';
import {scoreMoveQuality} from '../src/review-metrics.mjs';
const [dir,engineArg,out]=process.argv.slice(2);
if(!dir||!engineArg||!out)throw Error('Provide RAW_DIR ENGINE OUTPUT_JSON');
const hash=v=>createHash('sha256').update(v).digest('hex');
const compressed=readFileSync(join(dir,'puzzle.partial.zst')),raw=readFileSync(join(dir,'puzzle.raw.csv'));
const source={url:'https://database.lichess.org/lichess_db_puzzle.csv.zst',bytes:1048576,lastModified:'2026-12-01T20:55:29Z',
  sha:'9dac08638e1f0b1a97592875f9ad901e6267cc668cfacad0a8722af525f31b25',
  decodedSha:'03ba13aadb22549046e66fc8545712f6b62c2864b84baf5152037d6bd53d51e9',license:'CC0'};
if(compressed.length!==source.bytes||hash(compressed)!==source.sha||hash(raw)!==source.decodedSha)
  throw Error('Mismatched puzzle data prefix');
const ENGINE=resolve(engineArg),engineSha=hash(readFileSync(ENGINE));
const seed='openchess-tactical-mate-v1';
const uci=m=>m.from+m.to+(m.promotion??'');
const move=(b,m)=>b.move({from:m.slice(0,2),to:m.slice(2,4),promotion:m.length===5?m[4]:undefined});
const legal=b=>b.moves({verbose:true}).map(uci);
// Independent proof of immediate checkmate: for every legal board move
// construct a fresh resulting board and check its terminal checkmate state;
// do not consume the toolkit's SAN-# search helper.
function independentMates(fen){
  const board=new Chess(fen);if(board.isGameOver())return [];
  return legal(board).filter(x=>{const child=new Chess(fen);move(child,x);return child.isCheckmate();}).sort();
}
const groups={positive:[],negative:[]};
const possible=raw.toString('utf8').split('\n').slice(1,-1).map(line=>{
  const [id,fen,moves,rating,,, ,themes]=line.split(',');
  return {id,fen,moves:moves?.split(' '),rating:Number(rating),themes:themes?.split(' ')??[]};
}).filter(x=>x.id&&x.fen&&x.moves?.length>=2&&Number.isSafeInteger(x.rating))
  .sort((a,b)=>hash(seed+':'+a.id).localeCompare(hash(seed+':'+b.id)));
const seen=new Set();
for(const x of possible){
  const positive=x.themes.includes('mateIn1');
  if(!positive&&!x.themes.some(t=>['fork','pin','skewer','discoveredAttack','hangingPiece'].includes(t)))continue;
  const group=positive?'positive':'negative';
  if(groups[group].length>=30)continue;
  try {
    const board=new Chess(x.fen);move(board,x.moves[0]);if(board.isGameOver())continue;
    const root=board.fen(),rootKey=hash(root.split(' ').slice(0,4).join(' '));
    if(seen.has(rootKey))continue;
    const mates=independentMates(root),choices=legal(board),wrong=choices.filter(m=>!mates.includes(m));
    const provided=x.moves[1];
    if(choices.length<2||!choices.includes(provided))continue;
    if(positive&&(!mates.includes(provided)||!wrong.length)||!positive&&mates.length)continue;
    const deterministicWrong=wrong.sort((a,b)=>hash(seed+':'+x.id+':'+a).localeCompare(hash(seed+':'+x.id+':'+b)))[0];
    const played=positive?deterministicWrong:(groups.negative.length%2===0?provided:deterministicWrong);
    seen.add(rootKey);
    groups[group].push({id:x.id,group,root,provided,played,legalMoves:choices.length,puzzleRating:x.rating,
      independentRootMates:mates});
    if(groups.positive.length===30&&groups.negative.length===30)break;
  }catch{continue;}
}
if(groups.positive.length!==30||groups.negative.length!==30)throw Error('Insufficient independent tactical controls');
const fixtures=[...groups.positive,...groups.negative];
const rows=[];
function line(x){return {uci:x.pv[0],score:x.score,wdl:x.wdl,depth:x.depth,nodes:x.nodes};}
for(const p of fixtures){
  const records=[];
  for(const nodes of [8000,32000]){
    const batch=await analyzeSelectedMovesBatch({fen:p.root,moves:[p.played],selectedPlies:[1],nodes,
      enginePath:ENGINE,timeoutMs:30000,retainExactEvidence:true});
    const c=batch.comparisons[0];
    if(!c){records.push({nodes,error:String(batch.stopError??'missing receipt').slice(0,160)});continue;}
    const best=c.best.bestMoveEvidence,played=c.forced.bestMoveEvidence;
    const tactical=immediateTactics(p.root,[],p.played,c.best.bestMove),side=p.root.split(' ')[1]==='w'?'white':'black';
    const independentlyMissed=p.independentRootMates.length>0&&!p.independentRootMates.includes(p.played);
    const after=new Chess(p.root);move(after,p.played);
    const alt=new Chess(p.root);move(alt,c.best.bestMove);
    const afterMates=independentMates(after.fen()),alternativeMates=independentMates(alt.fen());
    const allows=!!afterMates.length&&!alternativeMates.length&&p.played!==c.best.bestMove;
    const expectedTactical=independentlyMissed?'missed-mate-in-one':allows?'played-move-allows-immediate-mate':null;
    const proofCorrect=(tactical?.kind??null)===expectedTactical &&
      (!independentlyMissed||JSON.stringify(tactical.legalMates.map(x=>x.uci).sort())===JSON.stringify(p.independentRootMates)) &&
      (expectedTactical!=='played-move-allows-immediate-mate'||JSON.stringify(tactical.opponentMates.map(x=>x.uci).sort())===JSON.stringify(afterMates));
    const fallback=commonExactScoringFrame(c,best,played,tactical);
    const reference={ply:1,side,uci:p.played,legalMoveCount:p.legalMoves,tactical,
      best:line(best),played:line(played),comparison:compareMoveEvidence(best,played)};
    const q=scoreMoveQuality(fallback?{...reference,best:fallback.best,played:fallback.played,comparison:fallback.comparison}:reference);
    records.push({nodes,bestUci:c.best.bestMove,independentExpectedTactical:expectedTactical,
      toolkitTactical:tactical?.kind??null,proofCorrect,opponentMatesAfterPlayed:afterMates,
      opponentMatesAfterAlternative:alternativeMates,category:q.category,status:q.status,expectedScoreLoss:q.expectedScoreLoss,
      scoreable:q.accuracyEligible,bestExpectedScore:q.expectedScore.best,
      basis:fallback?.achievedDepth===null?'immediate-mate-exact-proof':fallback?'common-exact-frame':'final',
      actualSearchNodes:c.resources.reportedNodes,requestedSearchNodes:c.resources.requestedNodes});
  }
  rows.push({...p,records});
  if(rows.length%10===0)console.log(JSON.stringify({evaluated:rows.length,total:fixtures.length}));
}
const tallyByBudget=Object.fromEntries([8000,32000].map(nodes=>{
  const r=rows.map(x=>({...x,record:x.records.find(t=>t.nodes===nodes)}));
  const ok=r.filter(x=>!x.record.error);
  const pos=ok.filter(x=>x.group==='positive'),neg=ok.filter(x=>x.group==='negative');
  return [nodes,{total:r.length,receiptCount:ok.length,errorCount:r.length-ok.length,scoreable:ok.filter(x=>x.record.scoreable).length,
    independentlyCorrectTacticalProofs:ok.filter(x=>x.record.proofCorrect).length,
    positiveMissFlags:pos.filter(x=>x.record.toolkitTactical==='missed-mate-in-one').length,
    negativeMissFlags:neg.filter(x=>x.record.toolkitTactical==='missed-mate-in-one').length,
    independentOtherImmediateMateOpportunities:ok.filter(x=>x.record.independentExpectedTactical==='played-move-allows-immediate-mate').length,
    positiveClassifiedMiss:pos.filter(x=>x.record.category==='miss').length,
    positiveUnclassified:pos.filter(x=>x.record.category==='unclassified').length,
    positiveCategories:Object.fromEntries([...new Set(pos.map(x=>x.record.category))].map(k=>[k,pos.filter(x=>x.record.category===k).length]))}];
}));
const both=rows.filter(x=>x.records.every(r=>r.scoreable));
const result={source,engineSha,seed,method:'Fixed 30 independently proved missed immediate mates and 30 no-immediate-mate tactical controls; alternate legal moves selected deterministically, not by desired evaluation. Exact chess.js checkmate after independently enumerating moves, plus actual same-root Stockfish search both budgets. Puzzle rating is not a player game rating.',
  selectionHash:hash(JSON.stringify(fixtures)),total:rows.length,
  summary:tallyByBudget,pairedScoreable:both.length,pairedCategoryAgreement:both.length?both.filter(x=>x.records[0].category===x.records[1].category).length/both.length:null,
  rows};
writeFileSync(out,JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify(result.summary));
