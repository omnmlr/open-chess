import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,rmSync,readFileSync,statSync,existsSync,chmodSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {openAccountStore} from '../src/account-store.mjs';
import {startAccountService} from '../src/account-service.mjs';

const cli=fileURLToPath(new URL('../bin/openchess-account.mjs',import.meta.url));
const fixture=t=>{
  const dir=mkdtempSync(join(tmpdir(),'openchess-account-operator-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const db=join(dir,'profiles.sqlite');
  const env={...process.env,OPENCHESS_ACCOUNT_DB:db};
  const run=(args,opts={})=>spawnSync(process.execPath,[cli,...args],{encoding:'utf8',env,...opts});
  return {dir,db,env,run};
};
const requireSuccess=r=>assert.equal(r.status,0,r.stderr);
test('operator CLI creates a private local profile, writes a token to a new restricted file, exports only owner and revokes across processes',t=>{
  const {dir,db,run}=fixture(t);
  const created=run(['create-local']);requireSuccess(created);const id=created.stdout.trim();
  assert.match(id,/^[a-f0-9]{32}$/);
  const tokenFile=join(dir,'session.token'),out=join(dir,'profile.json');
  const issued=run(['issue-local',id,tokenFile]);requireSuccess(issued);
  const token=readFileSync(tokenFile,'utf8').trim();
  assert.match(token,/^ocs_[a-f0-9]{64}$/);assert.ok(!issued.stdout.includes(token));
  assert.notEqual(run(['issue-local',id,tokenFile]).status,0);assert.equal(readFileSync(tokenFile,'utf8').trim(),token);
  if(process.platform!=='win32')assert.equal(statSync(tokenFile).mode&0o077,0);
  const store=openAccountStore(db);const owner=store.authenticateLocal(token);
  const other=store.createLocalAccount({goal:'isolated canary'});owner.saveCompletedGame('1. e4 e5 1-0');store.close();
  const exported=run(['export',tokenFile,out]);requireSuccess(exported);
  const report=JSON.parse(readFileSync(out,'utf8'));assert.equal(report.records.length,1);
  assert.ok(!JSON.stringify(report).includes(other));assert.ok(!JSON.stringify(report).includes('isolated canary'));
  assert.ok(!JSON.stringify(report).includes(token));assert.ok(!exported.stdout.includes(token));
  if(process.platform!=='win32'){
    assert.equal(statSync(out).mode&0o077,0);
    chmodSync(tokenFile,0o644);assert.notEqual(run(['export',tokenFile,join(dir,'must-not-write.json')]).status,0);
    chmodSync(tokenFile,0o600);
  }
  assert.notEqual(run(['export',tokenFile,out]).status,0);
  // A piped confirmation must not trigger full profile erasure.
  const blocked=run(['erase',tokenFile],{input:'DELETE MY OPENCHESS PROFILE\n'});
  assert.notEqual(blocked.status,0);
  const freshOut=join(dir,'still-owner.json');requireSuccess(run(['export',tokenFile,freshOut]));
  assert.equal(JSON.parse(readFileSync(freshOut)).records.length,1);
  requireSuccess(run(['revoke-local',tokenFile]));
  const denied=join(dir,'revoked-export.json');assert.notEqual(run(['export',tokenFile,denied]).status,0);
  assert.equal(existsSync(denied),false);
});
test('staged account route requires explicit operator activation and validates provider configuration before serving',async t=>{
  const {dir,env}=fixture(t);
  await assert.rejects(startAccountService({env:{...env,OPENCHESS_ACCOUNT_PREVIEW:'0'}}),/disabled/);
  assert.equal(existsSync(join(dir,'profiles.sqlite')),false);
  await assert.rejects(startAccountService({env:{...env,OPENCHESS_ACCOUNT_PREVIEW:'1',OPENCHESS_ACCOUNT_PORT:'80'}}),/unprivileged/);
  await assert.rejects(startAccountService({env:{...env,OPENCHESS_ACCOUNT_PREVIEW:'1',OPENCHESS_ACCOUNT_ISSUER:'http://unsafe.invalid'}}),/HTTPS/);
  assert.equal(existsSync(join(dir,'profiles.sqlite')),false);
});
