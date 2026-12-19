import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const entry=fileURLToPath(new URL('../bin/openchess.mjs',import.meta.url));
const pgn=(from,count)=>Array.from({length:count},(_,i)=>{
  const n=from+i,day=new Date(Date.UTC(2020,0,n+1)).toISOString().slice(0,10).replaceAll('-','.');
  return `[Event "Synthetic local import"]\n[Date "${day}"]\n[White "Learner"]\n[Black "Opponent${n}"]\n[Result "1-0"]\n[TimeControl "600+0"]\n\n1. e4 e5 2. Nf3 Nc6 1-0\n`;
}).join('\n');

test('real local CLI copies full existing archive across process restarts, refreshes, and erases derivations',()=>{
  const dir=mkdtempSync(join(tmpdir(),'oc-final-local-')),env={...process.env,OPENCHESS_DB:join(dir,'player.sqlite')};
  const run=(args,input,expect=true)=>{const r=spawnSync(process.execPath,[entry,...args],{input:input?JSON.stringify(input):undefined,encoding:'utf8',env,timeout:20000});if(!expect){assert.notEqual(r.status,0);return;}assert.equal(r.status,0,r.stderr);return JSON.parse(r.stdout);};
  const cmd=(name,input,expect)=>run([name,'-'],input,expect);
  try{
    const file=join(dir,'games.pgn');writeFileSync(file,pgn(0,120));assert.equal(run(['import',file]).inserted,120);
    let status=cmd('start_local_career_archive',{player:'Learner',permitted:true}),token=status.jobToken;
    assert.equal(status.sourceKind,'local-store');assert.equal(status.imported,20);assert.equal(status.complete,false);
    for(let i=0;i<10&&!status.complete;i++)status=cmd('sync_local_career_archive',{jobToken:token});
    assert.equal(status.complete,true);assert.equal(status.imported,120);
    let report=cmd('analyze_full_chess_history',{jobToken:token});assert.equal(report.overall.games,120);assert.equal(report.overall.wins,120);
    writeFileSync(file,pgn(120,1));assert.equal(run(['import',file]).inserted,1);
    status=cmd('sync_local_career_archive',{jobToken:token});assert.equal(status.complete,true);assert.equal(status.imported,121);
    report=cmd('analyze_full_chess_history',{jobToken:token});assert.equal(report.overall.games,121);
    const profile=cmd('get_full_history_skill_profile',{jobToken:token});assert.equal(profile.coverage.careerGames,121);assert.ok(profile.dimensions.length>=10);
    const filters={from:Date.UTC(2020,0,1),through:Date.UTC(2020,0,5,23,59,59),color:'white'};
    for(const tool of ['analyze_full_chess_history','get_full_history_skill_profile']){
      const scoped=cmd(tool,{jobToken:token,purpose:'current-coaching',filters});
      assert.deepEqual(scoped.coachingScope.requestedFilters,filters);
      assert.equal(scoped.coachingScope.expanded,false);
      assert.equal(scoped.coachingScope.selectedGames,5);
      assert.equal(scoped.overall?.games??scoped.coverage.careerGames,5);
    }
    const purged=run(['erase','--confirm']);assert.equal(purged.derivedLocalCareerArchivesCleared,true);
    cmd('analyze_full_chess_history',{jobToken:token},false);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test('explicit local PGN stream CLI ingests 450 games and permits resume/dedup',()=>{
  const dir=mkdtempSync(join(tmpdir(),'oc-final-pgn-')),env={...process.env,OPENCHESS_DB:join(dir,'player.sqlite')};
  const run=(args,input)=>{const r=spawnSync(process.execPath,[entry,...args],{input:JSON.stringify(input),encoding:'utf8',env,timeout:20000});assert.equal(r.status,0,r.stderr);return JSON.parse(r.stdout);};
  try{
    const file=join(dir,'large.pgn');writeFileSync(file,pgn(0,450));
    const {jobToken}=run(['start_pgn_career_archive','-'],{player:'Learner',permitted:true});
    const imported=run(['career-import-file',file,'-'],{jobToken,permitted:true});assert.equal(imported.imported,450);
    const duplicate=run(['career-import-file',file,'-'],{jobToken,permitted:true});assert.equal(duplicate.imported,450);
    const done=run(['finish_pgn_career_archive','-'],{jobToken});assert.equal(done.complete,true);
    assert.equal(run(['analyze_full_chess_history','-'],{jobToken}).overall.games,450);
  }finally{rmSync(dir,{recursive:true,force:true});}
});
