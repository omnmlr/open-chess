import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync,readdirSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {prepareConsumerPlugin} from '../scripts/prepare-consumer-plugin.mjs';

const config={publisher:'OpenChess test publisher',category:'Education',endpoint:'https://fixture.example.org/mcp',
  websiteURL:'https://fixture.example.org/openchess',supportURL:'https://fixture.example.org/support',
  privacyPolicyURL:'https://fixture.example.org/privacy',termsOfServiceURL:'https://fixture.example.org/terms',
  demoURL:'https://fixture.example.org/review-video'};
test('prepares only portable listing fields and one anonymous remote server, never overwrites',t=>{
  const work=mkdtempSync(join(tmpdir(),'oc-pack-'));
  t.after(()=>rmSync(work,{recursive:true,force:true}));
  const output=join(work,'preview');
  assert.throws(()=>prepareConsumerPlugin({config:{...config,endpoint:'http://127.0.0.1:8787/mcp'},output}),/HTTPS/);
  assert.equal(existsSync(output),false);
  assert.throws(()=>prepareConsumerPlugin({config:{...config,token:'secret'},output}),/Unexpected/);
  prepareConsumerPlugin({config,output});
  assert.deepEqual(readdirSync(output).sort(),['assets','mcp.json','plugin.json']);
  const plugin=JSON.parse(readFileSync(join(output,'plugin.json')));
  const metadata=plugin.extensions['com.openai'];
  assert.equal(metadata.review.test_cases.positive.length,5);
  assert.equal(metadata.review.test_cases.negative.length,3);
  assert.ok(existsSync(join(output,metadata.interface.logo)));
  const wire=JSON.parse(readFileSync(join(output,'mcp.json')));
  assert.deepEqual(Object.keys(wire.mcpServers),['openchess']);
  assert.deepEqual(wire.mcpServers.openchess.extensions['com.openai'].auth,{type:'none'});
  assert.throws(()=>prepareConsumerPlugin({config,output}),/already exists/);
});
