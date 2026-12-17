import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const bin=fileURLToPath(new URL('../bin/openchess.mjs',import.meta.url));
const player={player:'Learner',source:'pgn',timeControl:'unclassified',rated:null};
const pgn=`[Event "Training fixture"]
[Date "2026.11.01"]
[White "Learner"]
[Black "Sparring"]
[SetUp "1"]
[FEN "6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1"]
[Result "0-1"]
1. Ra7 0-1`;

test('live CLI: scoped audit, durable assessment, exact retry and erase across new subprocesses',()=>{
 const dir=mkdtempSync(join(tmpdir(),'oc evidence '));
 const env={...process.env,OPENCHESS_DB:join(dir,'records.sqlite')};
 const cli=(command,args=[],ok=true)=>{
   const cp=spawnSync(process.execPath,[bin,command,...args],{env,encoding:'utf8',timeout:10000});
   if(!ok){assert.notEqual(cp.status,0);return cp.stderr;}
   assert.equal(cp.status,0,cp.stderr);return JSON.parse(cp.stdout);
 };
 const call=(command,input,ok)=>cli(command,[JSON.stringify(input)],ok);
 try{
   const file=join(dir,'sample.pgn');writeFileSync(file,pgn);
   assert.equal(cli('import',[file]).inserted,1);
   assert.match(call('coach_evidence',{...player,windows:{earlier:{from:1,to:4},recent:{from:3,to:5}}},false),/disjoint/i);
   const pre=join(dir,'before.json');cli('export',[pre]);
   assert.equal(JSON.parse(readFileSync(pre,'utf8')).observations.length,0);
   const a=call('coach_evidence',player);
   assert.equal(a.coverage.games,1);assert.equal(a.report.strata.length,1);
   assert.equal(a.report.strata[0].firstEligible.misses,1);
   assert.equal(call('coach_evidence_latest',player).id,a.id);
   assert.equal(call('coach_evidence_latest',{...player,source:'lichess'}),null);
   const assignment=call('training_assign',{...player,mode:'assessment'});
   assert.ok(assignment.id);assert.equal(assignment.mode,'assessment');
   assert.ok(!('solutions' in assignment)&&!('motif' in assignment));
   assert.equal(call('training_assign',{...player,mode:'assessment'}).id,assignment.id);
   assert.match(call('training_cue',{...player,id:assignment.id,cue:'answer'},false),/disabled/i);
   assert.match(call('training_attempt',{...player,rated:false,id:assignment.id,move:'d4e3'},false),/No assignment/);
   const first=call('training_attempt',{...player,id:assignment.id,move:'d4e3'});
   assert.equal(first.result,'correct');
   assert.equal(call('training_attempt',{...player,id:assignment.id,move:'d4e3'}).replayed,true);
   assert.match(call('training_attempt',{...player,id:assignment.id,move:'f4e3'},false),/different attempt/);
   assert.equal(call('training_progress',player).attempts,1);
   const practice=call('training_assign',player);
   assert.equal(call('training_skip',{...player,id:practice.id}).skipped,true);
   assert.notEqual(call('training_assign',player).id,practice.id);
   const out=join(dir,'export.json');cli('export',[out]);
   const evidence=JSON.parse(readFileSync(out,'utf8')).evidence;
   assert.equal(evidence.audits.length,1);assert.equal(evidence.attempts.length,1);
   assert.equal(evidence.assignments.length,3);
   cli('erase',['--confirm']);assert.equal(call('training_progress',player).attempts,0);
   assert.equal(call('coach_evidence_latest',player),null);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
