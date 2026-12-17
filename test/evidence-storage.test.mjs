import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Worker } from 'node:worker_threads';
import {
  initEvidenceStorage, saveAudit, recentAudit, saveAssignment, getAssignment, getAttempt, abandonAssignment,
  pendingAssignment, updateAssignment, loadScopedEvidence, submitAssignmentOnce,
  exportEvidenceStorage, eraseEvidenceStorage,
} from '../src/evidence-storage.mjs';

const fixedTime = '2026-12-17T05:00:00.000Z';
const assignment = (id, scopeId='a') => ({ id, scopeId, createdAt: fixedTime, item: { version: 2 }, hintsUsed: 0 });
const audit = (id, scopeId='a') => ({ id, scopeId, createdAt: fixedTime, condition: { detector:'v2' }, coverage: {}, observations:[] });
const grade = (record, move='a1a8') => ({
  id: record.id,
  scopeId: record.scopeId,
  submittedAt: fixedTime,
  expected: record,
  attempt:{ move, correct:true },
});
const file = new URL('../src/evidence-storage.mjs', import.meta.url).href;

test('additive initialization leaves legacy rows and identity intact; export and erase stay separate', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('PRAGMA application_id=1329808208; PRAGMA user_version=3; CREATE TABLE attempts(id,payload); INSERT INTO attempts VALUES(1,\'{"old":true}\');');
    initEvidenceStorage(db); initEvidenceStorage(db);
    saveAudit(db, audit('ax'));
    const row = assignment('x');
    saveAssignment(db,row); submitAssignmentOnce(db,grade(row));
    const result=exportEvidenceStorage(db);
    assert.equal(result.format,'openchess-evidence-v1');
    assert.equal(result.audits[0].id,'ax');
    assert.equal(result.assignments[0].id,'x');
    assert.equal(result.attempts[0].assignmentId,'x');
    eraseEvidenceStorage(db);
    assert.deepEqual(exportEvidenceStorage(db),{format:'openchess-evidence-v1',audits:[],assignments:[],attempts:[]});
    assert.equal(db.prepare('PRAGMA application_id').get().application_id,1329808208);
    assert.equal(db.prepare('PRAGMA user_version').get().user_version,3);
    assert.equal(db.prepare('SELECT payload FROM attempts').get().payload,'{"old":true}');
  } finally { db.close(); }
});

test('query selects exact scope before truncation and returns latest pending without exposing others', () => {
  const db = new DatabaseSync(':memory:');
  try {
    initEvidenceStorage(db);
    saveAssignment(db,assignment('origin','target'));
    saveAssignment(db,assignment('later','target'));
    saveAssignment(db,assignment('elsewhere','other'));
    submitAssignmentOnce(db,grade(assignment('origin','target')));
    saveAudit(db,audit('target','target'));
    saveAudit(db,{...audit('other','other'),createdAt:'2026-12-18T00:00:00.000Z'});
    assert.equal(recentAudit(db,'target').id,'target');
    assert.equal(getAssignment(db,'elsewhere','target'),null);
    assert.equal(pendingAssignment(db,'target').id,'later');
    assert.deepEqual(loadScopedEvidence(db,'target',{limit:1}).omitted,{assignments:true,attempts:false});
    assert.equal(loadScopedEvidence(db,'target',{limit:1}).attempts[0].assignmentId,'origin');
    assert.throws(()=>submitAssignmentOnce(db,{...grade(assignment('elsewhere','target')),expected:undefined}),/not found/);
    assert.throws(()=>saveAssignment(db,assignment('later','different')),/already in use/);
  } finally { db.close(); }
});

test('hint update invalidates stale grade; idempotent receipt retains first timestamp; done is frozen', () => {
  const db = new DatabaseSync(':memory:');
  try {
    initEvidenceStorage(db);
    const row=assignment('x');saveAssignment(db,row);
    const edited=updateAssignment(db,{id:'x',scopeId:'a',expected:row,record:{...row,hintsUsed:1}});
    assert.equal(edited.hintsUsed,1);
    assert.throws(()=>submitAssignmentOnce(db,grade(row)),/changed/);
    const result=submitAssignmentOnce(db,grade(edited));
    assert.equal(result.inserted,true);
    assert.deepEqual(submitAssignmentOnce(db,{...grade(edited),submittedAt:'2026-12-18T00:00:00.000Z'}),{...result,inserted:false});
    assert.throws(()=>submitAssignmentOnce(db,grade(edited,'a1a7')),/different/);
    assert.throws(()=>updateAssignment(db,{id:'x',scopeId:'a',expected:edited,record:{...edited,hintsUsed:2}}),/submitted/);
    assert.equal(pendingAssignment(db,'a'),null);
  } finally { db.close(); }
});

test('an outer transaction can rollback additive evidence writes', () => {
  const db = new DatabaseSync(':memory:');
  try {
    initEvidenceStorage(db);
    db.exec('BEGIN');
    saveAudit(db,audit('x'));
    assert.ok(recentAudit(db,'a'));
    db.exec('ROLLBACK');
    assert.equal(recentAudit(db,'a'),null);
  } finally { db.close(); }
});

test('two independent SQLite connections cannot both record the first competing attempt', async () => {
  const dir=await mkdtemp(join(tmpdir(),'oc-evidence-'));
  const path=join(dir,'state.sqlite'),db=new DatabaseSync(path);
  const row=assignment('racing');
  try {
    db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=3000;');
    initEvidenceStorage(db);saveAssignment(db,row);
    const run = (move) => new Promise((resolve,reject) => {
      const w=new Worker(`
        const {parentPort,workerData}=require('node:worker_threads');
        const {DatabaseSync}=require('node:sqlite');
        (async()=>{
          const {submitAssignmentOnce}=await import(workerData.file);
          const db=new DatabaseSync(workerData.path);
          db.exec('PRAGMA busy_timeout=3000;');
          await new Promise(res=>parentPort.once('message',res));
          try { parentPort.postMessage(submitAssignmentOnce(db,workerData.args)); }
          catch(error){parentPort.postMessage({error:error.message});}
          finally {db.close();}
        })().catch(error=>{throw error});
      `,{eval:true,workerData:{path,file,args:grade(row,move)}});
      w.on('message',resolve);w.on('error',reject);
      w.on('exit',(status)=>{if(status)reject(new Error('worker exited '+status));});
      w.postMessage(true);
    });
    const reports=await Promise.all([run('a1a8'),run('a1a7')]);
    assert.equal(reports.filter(r=>r.inserted).length,1);
    assert.equal(reports.filter(r=>r.error?.includes('different')).length,1);
    assert.equal(loadScopedEvidence(db,'a').attempts.length,1);
  } finally { db.close(); await rm(dir,{recursive:true,force:true}); }
});

test('abandonment keeps exposure and never counts as an attempt', () => {
  const db = new DatabaseSync(':memory:');
  try {
    initEvidenceStorage(db);
    const row = assignment('x');
    assert.deepEqual(saveAssignment(db,row,{onePending:true}),{inserted:true,assignment:row});
    assert.deepEqual(saveAssignment(db,assignment('ignored'),{onePending:true}),{inserted:false,assignment:row});
    const abandoned = abandonAssignment(db,{id:'x',scopeId:'a',abandonedAt:fixedTime,expected:row});
    assert.equal(abandoned.abandonedAt,fixedTime);
    assert.equal(getAttempt(db,'x','a'),null);
    assert.equal(getAssignment(db,'x','a').abandonedAt,fixedTime);
    assert.equal(pendingAssignment(db,'a'),null);
    assert.throws(()=>submitAssignmentOnce(db,grade(abandoned)),/changed|not found/);
    assert.throws(()=>updateAssignment(db,{id:'x',scopeId:'a',expected:row,record:{...row,hintsUsed:2}}),/changed/);
    const next = assignment('y');
    saveAssignment(db,next,{onePending:true});
    submitAssignmentOnce(db,grade(next));
    assert.equal(getAttempt(db,'y','a').move,'a1a8');
    assert.equal(getAttempt(db,'y','b'),null);
    assert.equal(loadScopedEvidence(db,'a').assignments.length,2);
    assert.equal(loadScopedEvidence(db,'a').attempts.length,1);
  } finally { db.close(); }
});

test('two connections issuing concurrently hand out the same scope pending record', async () => {
  const dir=await mkdtemp(join(tmpdir(),'oc-evidence-pending-'));
  const path=join(dir,'state.sqlite'),db=new DatabaseSync(path);
  try {
    db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=3000;');
    initEvidenceStorage(db);
    const run = row => new Promise((resolve,reject) => {
      const w=new Worker(`
        const {parentPort,workerData}=require('node:worker_threads');
        const {DatabaseSync}=require('node:sqlite');
        (async()=>{
          const {saveAssignment}=await import(workerData.file);
          const db=new DatabaseSync(workerData.path);
          db.exec('PRAGMA busy_timeout=3000;');
          await new Promise(res=>parentPort.once('message',res));
          try { parentPort.postMessage(saveAssignment(db,workerData.row,{onePending:true})); }
          finally {db.close();}
        })().catch(error=>{throw error});
      `,{eval:true,workerData:{path,file,row}});
      w.on('message',resolve);w.on('error',reject);
      w.on('exit',(status)=>{if(status)reject(new Error('worker exited '+status));});
      w.postMessage(true);
    });
    const reports=await Promise.all([run(assignment('a1')),run(assignment('a2'))]);
    assert.equal(reports.filter(r=>r.inserted).length,1);
    assert.equal(reports[0].assignment.id,reports[1].assignment.id);
    assert.equal(loadScopedEvidence(db,'a').assignments.length,1);
  } finally { db.close(); await rm(dir,{recursive:true,force:true}); }
});
