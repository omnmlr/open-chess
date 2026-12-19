import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {admissionStatus,verifyRelease} from '../scripts/check-consumer-https.mjs';
import metadata from '../package.json' with {type:'json'};

const script=fileURLToPath(new URL('../scripts/check-consumer-https.mjs',import.meta.url));
function rejects(args,expected,env=process.env){
  const result=spawnSync(process.execPath,[script,...args],{timeout:5000,encoding:'utf8',env});
  assert.ifError(result.error);
  assert.equal(result.status,1);
  assert.match(result.stderr,expected);
  assert.equal(result.stdout,'');
}
test('live HTTPS acceptance requires explicit authorization before issuing requests',()=>{
  rejects(['https://127.0.0.1/mcp'],/--authorized-test/);
});
test('live HTTPS acceptance rejects unsafe URLs and insecure certificate mode before issuing requests',()=>{
  for(const url of ['http://127.0.0.1/mcp','https://127.0.0.1/not-mcp',
    'https://test:test@127.0.0.1/mcp','https://127.0.0.1/mcp?q=x','https://127.0.0.1/mcp#x']){
    rejects(['--authorized-test',url],/Use an HTTPS \/mcp URL/);
  }
  rejects(['--authorized-test','https://127.0.0.1/mcp'],/TLS checks must not be disabled/,
    {...process.env,NODE_TLS_REJECT_UNAUTHORIZED:'0'});
});

test('HTTPS acceptance requires the release being checked even when the service name matches',()=>{
  const current={name:'OpenChess',version:metadata.version};
  assert.equal(verifyRelease(current),metadata.version);
  assert.throws(()=>verifyRelease({...current,name:'Unknown'}),/identity/);
  for(const version of ['0.1.0',undefined,metadata.version+'-rc.1'])
    assert.throws(()=>verifyRelease({...current,version}),/Expected OpenChess/);
});

test('parallel HTTPS checks recognize only explicit engine admission refusals',()=>{
  const refusal=text=>({isError:true,content:[{type:'text',text}]});
  const busy=refusal('OpenChess is temporarily busy with another bounded operation. Retry in a few seconds; non-engine chess questions can continue.');
  assert.equal(admissionStatus(busy),'engine-busy');
  assert.equal(admissionStatus(refusal('OpenChess is at its review limit. Wait one minute and try again.')),'engine-limit');
  assert.equal(admissionStatus(refusal('The engine could not complete a bounded review.')),null);
  assert.equal(admissionStatus({...busy,isError:false}),null);
  assert.equal(admissionStatus({...busy,structuredContent:{}}),null);
});
