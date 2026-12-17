import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,statSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
const entry=fileURLToPath(new URL('../bin/openchess.mjs',import.meta.url));
const suite=fileURLToPath(new URL('../examples/sealed-public-suite.json',import.meta.url));
test('sealed CLI exchanges answer-free tasks, locks replies, grades both arms and suppresses public inference',t=>{
 const dir=mkdtempSync(join(tmpdir(),'benchmark private '));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const at=(f)=>join(dir,f+'.json');
 const cli=(...args)=>{
   const r=spawnSync(process.execPath,[entry,...args],{encoding:'utf8',timeout:10000});
   assert.equal(r.status,0,r.stderr);return JSON.parse(r.stdout);
 };
 cli('benchmark-key',suite,at('grading-key'));
 if(process.platform!=='win32')assert.equal(statSync(at('grading-key')).mode&0o777,0o600);
 cli('benchmark-packet',at('grading-key'),at('prompts'));
 const prompts=JSON.parse(readFileSync(at('prompts'),'utf8'));
 assert.ok(prompts.prompts.length>=10);
 assert.ok(!JSON.stringify(prompts).includes('moveWdl5'));
 const results=['A','B'].map((arm,i)=>{
   writeFileSync(at('reply-'+arm),JSON.stringify([{id:prompts.prompts[0].id,response:i?'e2e4':'e2e5'}]));
   cli('benchmark-lock',at('prompts'),at('reply-'+arm),at('lock-'+arm));
   writeFileSync(at('condition-'+arm),JSON.stringify({model:'Scripted '+arm,modelRevision:arm+'1',harness:'cli fixture',promptVersion:'v1',representation:'fen',assistance:'unassisted',
     toolPolicy:'fixture no external tools',inferenceBudget:'fixed fixture',timeLimitMs:5000,skill:'none'}));
   return cli('benchmark-evaluate',at('grading-key'),at('prompts'),at('lock-'+arm),at('condition-'+arm),at('arm-'+arm));
 });
 assert.equal(results[0].totals.illegal,1);assert.equal(results[1].totals.passed,1);
 const paired=cli('benchmark-compare',at('arm-A'),at('arm-B'),'--vary','model');
 assert.equal(paired.inference.eligible,false);assert.equal(paired.inference.pValueTwoSided,null);
 assert.doesNotMatch(JSON.stringify(paired),/human equivalent Elo/);
 assert.ok(paired.manifestDigest);
});
