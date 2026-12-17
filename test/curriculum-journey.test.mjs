import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {curriculumCatalog} from '../src/curriculum-bank.mjs';
const bin=fileURLToPath(new URL('../bin/openchess.mjs',import.meta.url));
const pool={player:'Ari',source:'pgn',timeControl:'unclassified',rated:null};
test('novice, improver and advanced coach paths use a common durable CLI without leaking assessment cues',t=>{
 const root=mkdtempSync(join(tmpdir(),'openchess curriculum '));
 t.after(()=>rmSync(root,{force:true,recursive:true}));
 const cli=(name,payload)=>{
   const r=spawnSync(process.execPath,[bin,name,JSON.stringify(payload)],{
     env:{...process.env,OPENCHESS_DB:join(root,'curriculum.sqlite')},encoding:'utf8',timeout:10000,
   });
   assert.equal(r.status,0,r.stderr);return JSON.parse(r.stdout);
 };
 const novice=cli('curriculum_plan',{...pool,level:'beginner',goal:'beginner',minutes:12});
 assert.ok(novice.plan.activities.length);
 assert.equal(novice.plan.plannedMinutes+novice.plan.unfilledMinutes,12);
 assert.equal(novice.plan.level,'novice');
 assert.equal(cli('training_assign',{...pool,mode:'assessment',level:'advanced',goal:'opening',minutes:15}),null);
 const deep=cli('curriculum_plan',{...pool,level:'advanced',goal:'endgame',minutes:15});
 assert.ok(deep.plan.activities.some(x=>x.difficulty===3),'a new expert can take a hard diagnostic without a novice prerequisite block');
 const advanced=cli('curriculum_plan',{...pool,level:'advanced',goal:'opening',minutes:15});
 assert.equal(advanced.plan.notices.goalAvailable,false);
 assert.equal(advanced.plan.unfilledMinutes,15);
 assert.ok(advanced.researchOptions.length===1&&advanced.researchOptions[0].type==='ungraded');
 for(const level of ['beginner','intermediate','advanced']){
   const scoped={...pool,player:'Ari '+level};
   const a=cli('training_assign',{...scoped,level,mode:'assessment'});
   assert.ok(a.id,'assessment bank must provide a starting item for '+level);
   assert.ok(!('solutions' in a)&&!('motif' in a)&&!('familyId' in a));
   const items=curriculumCatalog({track:'assessment',audience:level});
   const selected=items.find(x=>x.fen===a.fen);assert.ok(selected);
   const r=cli('training_attempt',{...scoped,id:a.id,move:selected.solutions[0]});
   assert.equal(r.result,'correct');assert.notEqual(r.evidence,'cued-practice');
   assert.equal(cli('training_progress',scoped).attempts,1);
 }
});
