import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,delimiter} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';

const script=fileURLToPath(new URL('../examples/consumer-hosting/aws/preflight.sh',import.meta.url));
const stub=`#!/usr/bin/env bash
set -eu
[[ $1 == --no-cli-pager && $2 == --region && $3 == us-east-1 ]]
shift 3
printf '%s %s\\n' "$1" "$2" >> "$TRACE"
case "$1 $2" in
'sts get-caller-identity') echo 123456789012 ;;
'ssm get-parameter') echo "${'${'}FIXTURE_AMI:-ami-0123456789abcdef0}" ;;
'ec2 describe-images')
  [[ " $* " == *" --owners 099720109477 "* && " $* " == *"hvm-ssd-gp3/ubuntu-noble-24.04-arm64-server-"* ]] || exit 44
  printf '%s\\tavailable\\t/dev/sda1\\tebs\\thvm\\tami-0123456789abcdef0\\n' "${'${'}FIXTURE_ARCH:-arm64}" ;;
'cloudformation validate-template') echo 'PinnedAmiId PilotPublicIngress' ;;
*) exit 42 ;;
esac
`;
test('AWS preflight uses only read/validation calls and stops for wrong accounts and AMIs',
  {skip:process.platform==='win32'},t=>{
    const dir=mkdtempSync(join(tmpdir(),'openchess-aws-preflight-'));
    t.after(()=>rmSync(dir,{recursive:true,force:true}));
    const TRACE=join(dir,'trace');
    writeFileSync(join(dir,'aws'),stub,{mode:0o700});
    const run=(account='123456789012',extra={})=>{
      writeFileSync(TRACE,'');
      const proc=spawnSync('bash',[script,account],{encoding:'utf8',
        env:{PATH:dir+delimiter+process.env.PATH,TRACE,...extra}});
      assert.ifError(proc.error);
      return {status:proc.status,stdout:proc.stdout,trace:readFileSync(TRACE,'utf8').trimEnd().split('\n')};
    };
    const valid=run();
    assert.equal(valid.status,0);
    assert.match(valid.stdout,/No resources created/);
    const calls=['sts get-caller-identity','ssm get-parameter','ec2 describe-images','cloudformation validate-template'];
    assert.deepEqual(valid.trace,calls);
    const wrongAccount=run('210987654321');
    assert.equal(wrongAccount.status,3);
    assert.deepEqual(wrongAccount.trace,calls.slice(0,1));
    const badAmi=run(undefined,{FIXTURE_AMI:'None'});
    assert.equal(badAmi.status,4);
    assert.deepEqual(badAmi.trace,calls.slice(0,2));
    const wrongArch=run(undefined,{FIXTURE_ARCH:'x86_64'});
    assert.equal(wrongArch.status,4);
    assert.deepEqual(wrongArch.trace,calls.slice(0,3));
  });
