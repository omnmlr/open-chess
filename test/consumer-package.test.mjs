import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync,readdirSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {prepareConsumerPlugin,prepareConsumerBrandingPreview} from '../scripts/prepare-consumer-plugin.mjs';
import release from '../package.json' with {type:'json'};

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
  assert.equal(plugin.version,release.version);
  const metadata=plugin.extensions['com.openai'];
  assert.equal(metadata.review.test_cases.positive.length,5);
  assert.equal(metadata.review.test_cases.negative.length,3);
  assertBranding(metadata.interface,output);
  const wire=JSON.parse(readFileSync(join(output,'mcp.json')));
  assert.deepEqual(Object.keys(wire.mcpServers),['openchess']);
  assert.deepEqual(wire.mcpServers.openchess.extensions['com.openai'].auth,{type:'none'});
  assert.throws(()=>prepareConsumerPlugin({config,output}),/already exists/);
});

const luminance=hex=>{
  const c=hex.slice(1).match(/../g).map(x=>parseInt(x,16)/255).map(x=>x<=0.04045?x/12.92:((x+0.055)/1.055)**2.4);
  return .2126*c[0]+.7152*c[1]+.0722*c[2];
};
const contrast=(a,b)=>{const l=[luminance(a),luminance(b)].sort((x,y)=>y-x);return (l[0]+.05)/(l[1]+.05)};
function assertBranding(m,root){
  for(const key of ['logo','logoDark','composerIcon','composerIconDark']){
    assert.match(m[key],/^\.\/assets\/[^/]+\.svg$/);
    const svg=readFileSync(join(root,m[key]),'utf8');
    assert.match(svg,/viewBox="0 0 96 96"/);
  }
  const original=readFileSync(new URL('../assets/openchess-mark.svg',import.meta.url),'utf8');
  const light=readFileSync(join(root,m.logo),'utf8');
  const dark=readFileSync(join(root,m.logoDark),'utf8');
  assert.equal(light,original);
  assert.equal(dark.match(/ d="([^"]+)"/)[1],original.match(/ d="([^"]+)"/)[1]);
  assert.notEqual(light,dark);
  assert.ok(contrast(m.brandColor,'#FFFFFF')>=2);
  assert.ok(contrast(m.brandColorDark,'#212121')>=2);
}
test('inspection package references real branding and does not invent review prerequisites',t=>{
  const work=mkdtempSync(join(tmpdir(),'oc-brand-'));
  t.after(()=>rmSync(work,{recursive:true,force:true}));
  const output=join(work,'preview');
  prepareConsumerBrandingPreview({endpoint:config.endpoint,output});
  const manifest=JSON.parse(readFileSync(join(output,'plugin.json')));
  assert.equal(manifest.version,release.version);
  const metadata=manifest.extensions['com.openai'];
  assertBranding(metadata.interface,output);
  assert.equal(metadata.interface.termsOfServiceURL,undefined);
  assert.equal(metadata.review,undefined);
  assert.equal(metadata.publication,undefined);
  const wire=JSON.parse(readFileSync(join(output,'mcp.json')));
  assert.equal(wire.mcpServers.openchess.url,config.endpoint);
  const localRoot=new URL('../plugins/openchess/',import.meta.url);
  const local=JSON.parse(readFileSync(new URL('plugin.json',localRoot)));
  assert.equal(local.version,release.version);
  assertBranding(local.extensions['com.openai'].interface,new URL(localRoot).pathname);
  const png=readFileSync(new URL('assets/knight-512.png',localRoot));
  assert.equal(png.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
  assert.equal(png.readUInt32BE(16),512);
  assert.equal(png.readUInt32BE(20),512);
  assert.ok(png.length<1_000_000);
});
