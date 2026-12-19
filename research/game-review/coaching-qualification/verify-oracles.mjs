import {mkdirSync as makeLocalResultsDirectory} from 'node:fs';
makeLocalResultsDirectory(new URL('./results/',import.meta.url),{recursive:true});
if(!process.env.OPENCHESS_TEST_STOCKFISH)throw Error('Set OPENCHESS_TEST_STOCKFISH to the checksum-verified Stockfish 19 native binary absolute path.');
import {readFileSync,writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
const root=resolve(process.env.CHECKOUT??new URL('../../../',import.meta.url).pathname);
const enginePath=process.env.OPENCHESS_TEST_STOCKFISH;
const load=f=>import(pathToFileURL(resolve(root,'src',f)).href);
const {analyzePosition,analyzePlayed}=await load('engine.mjs');
const {normalizeCareerPgns}=await load('career-history.mjs');
const {careerClockRows}=await load('career-clocks.mjs');
const records=JSON.parse(readFileSync(new URL('./fixtures/manifest.json',import.meta.url))).records;
const posClass=score=>{if(!score||score.bound!=='exact')return 'unknown';if(score.kind==='mate')return score.value>0?'favorable':'losing';return score.value>=200?'favorable':score.value<=-200?'losing':'competitive';};
const output=[];const problems=[];
for(const m of records){
 const pgn=readFileSync(new URL('./fixtures/'+m.id+'.pgn',import.meta.url),'utf8');
 const n=normalizeCareerPgns(pgn);assert.equal(n.rejected.length,0,m.id+': '+JSON.stringify(n.rejected));assert.equal(n.games.length,1,m.id);const g=n.games[0];assert.equal(g.endFen,m.endFen,m.id);
 const checks={id:m.id,clockRows:careerClockRows(g,m.target),flag:m.oracle?.terminal??null};
 if(m.oracle?.terminal){
   checks.terminalEvidence=[];
   for(const nodes of [20000,50000]){
     const r=await analyzePosition({fen:g.startFen,moves:g.plies.map(x=>x.uci),enginePath,nodes,timeoutMs:15000,multiPv:1});
     const s=r.bestMoveEvidence?.score;
     const classification=posClass(s);
     checks.terminalEvidence.push({nodes,score:s,wdl:r.bestMoveEvidence?.wdl,classification,engine:r.engine?.name,depth:r.bestMoveEvidence?.depth,bestSan:r.bestSan,resources:r.resources});
     if(classification!==m.oracle.terminal){const boundCompatible=m.oracle.boundedScoreAllowed&&s?.kind==='cp'&&s.bound==='upperbound'&&s.value<=-200&&m.oracle.terminal==='losing';if(!boundCompatible)problems.push({id:m.id,expect:m.oracle.terminal,classification,nodes,score:s});}
   }
   if(m.oracle.earlierAdvantageCandidate){
     const r=await analyzePlayed({fen:g.startFen,played:g.plies[0].uci,enginePath,nodes:50000,timeoutMs:15000});
     checks.earlier={best:r.best?.bestMoveEvidence?.score,played:r.forced?.bestMoveEvidence?.score,cpLoss:r.cpLoss};
   }
 }
 if(m.oracle?.longThinkPly){
   const at=m.oracle.longThinkPly,move=g.plies[at-1],prefix=g.plies.slice(0,at-1).map(x=>x.uci),r=await analyzePosition({fen:g.startFen,moves:prefix,enginePath,nodes:50000,multiPv:5,timeoutMs:15000});
   const p=await analyzePlayed({fen:g.startFen,moves:prefix,played:move.uci,enginePath,nodes:50000,timeoutMs:15000});
   checks.longThink={ply:at,san:move.san,fen:move.before,legalCount:m.roots[at-1].legalCount,rankings:r.lines.map(x=>({san:x.san,score:x.score,wdl:x.wdl})),best:p.best?.bestMoveEvidence?.score,forced:p.forced?.bestMoveEvidence?.score,loss:p.cpLoss,forcedLine:p.forced?.bestMoveEvidence?.san,depth:p.best?.bestMoveEvidence?.depth};
 }
 output.push(checks);console.log(m.id,checks.terminalEvidence?.map(e=>[e.classification,e.score?.value])??checks.longThink?.rankings?.map(r=>r.san[0])??'legal');
}
writeFileSync(new URL('./results/oracles.json',import.meta.url),JSON.stringify({root,enginePath,problems,output},null,2)+'\n');
if(problems.length){console.error(problems);process.exitCode=1;}
