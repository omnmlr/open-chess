import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import {dirname, resolve, extname} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';

const root=fileURLToPath(new URL('../',import.meta.url));
const docs=['README.md','INSTALL.md','AGENTS.md','llms.txt','docs/assistant-guide.md',
  'docs/compatibility.md','skills/openchess/SKILL.md','docs/public-release.md','HANDOFF.md'];
const read=p=>readFileSync(resolve(root,p),'utf8');
const links=markdown=>[
  ...Array.from(markdown.matchAll(/\]\(([^\s)]+)\)/g),m=>m[1]),
  ...Array.from(markdown.matchAll(/\b(?:src|srcset|href)="([^"]+)"/g),m=>m[1])
];
// GitHub-style anchors for the simple unique headings used in onboarding docs.
const headings=markdown=>new Set([
  ...Array.from(markdown.matchAll(/^#{1,6}\s+(.+?)\s*#*$/gm),m=>m[1]
    .replace(/<[^>]*>/g,'').toLowerCase().replace(/[^\p{L}\p{N}_\- ]/gu,'').replaceAll(' ','-')),
  ...Array.from(markdown.matchAll(/<(?:a|span|div)\b[^>]*\bid="([^"]+)"/gi),m=>m[1]),
]);

test('consumer, agent, and developer entry points resolve local docs and media',()=>{
  let checked=0;
  for(const doc of docs){
    for(const link of links(read(doc))){
      if(/^(?:https?:|mailto:)/.test(link))continue;
      const [path,fragment]=link.split('#');
      const target=path?resolve(root,dirname(doc),decodeURIComponent(path)):resolve(root,doc);
      assert.ok(existsSync(target),`${doc}: missing ${link}`);
      if(fragment&&extname(target)==='.md'){
        assert.ok(headings(readFileSync(target,'utf8')).has(decodeURIComponent(fragment)),
          `${doc}: missing heading ${link}`);
      }
      checked++;
    }
  }
  assert.ok(checked>30,'entry guide should have actual linked documentation');
});

test('README settings buttons point to known official provider settings with accessible names',()=>{
  const readme=read('README.md');
  const providers={
    chatgpt:{url:'https://chatgpt.com/plugins',button:'connect'},
    claude:{url:'https://claude.ai/customize/connectors',button:'connect'},
    gemini:{url:'https://gemini.google.com/apps',button:'connect'},
  };
  // Identity is not the anchor. The right pill must be a real, separately
  // linked settings destination, and both host themes must resolve locally.
  const rows=Array.from(readme.matchAll(/<picture>\s*<source media="\(prefers-color-scheme: light\)" srcset="([^"]+)">\s*<img src="([^"]+)" width="68%" height="68" alt="([^"]+)">\s*<\/picture>\s*<a href="([^"]+)">\s*<picture>\s*<source media="\(prefers-color-scheme: light\)" srcset="([^"]+)">\s*<img src="([^"]+)" width="30%" height="68" alt="([^"]+)">\s*<\/picture>\s*<\/a>/g));
  assert.equal(rows.length,3);
  for(const [id,{url,button}] of Object.entries(providers)){
    const match=rows.find(m=>m[2]===`assets/readme/assistants/${id}.svg`);
    assert.ok(match,`missing separately linked settings button for ${id}`);
    assert.equal(match[1],`assets/readme/assistants/${id}-light.svg`);
    assert.equal(match[4],url);
    assert.equal(match[5],`assets/readme/assistants/${button}-light.svg`);
    assert.equal(match[6],`assets/readme/assistants/${button}.svg`);
    assert.ok(match[3].length>5&&match[7].length>5);
    for(const path of [match[1],match[2]]){
      const svg=read(path);assert.match(svg,/viewBox="0 0 393 102"/);assert.match(svg,/preserveAspectRatio="xMinYMid meet"/);
      assert.doesNotMatch(svg,/<(?:script|image|foreignObject)\b/i);
    }
    for(const path of [match[5],match[6]]){
      const svg=read(path);assert.match(svg,/viewBox="0 0 172 102"/);assert.match(svg,/rx="24.25"/);
      assert.doesNotMatch(svg,/<(?:script|image|foreignObject)\b/i);
    }
  }
  assert.doesNotMatch(readme,/grok\.com\/connectors|assistants\/grok\.svg/);
  assert.doesNotMatch(readme,/\bGrok\b/);
  assert.doesNotMatch(readme,/Free and Go unsupported|Free \/ Go: unsupported|test did not connect/);
  assert.match(read('assets/readme/assistants/gemini.svg'),/US availability/);
  assert.match(read('assets/readme/assistants/chatgpt.svg'),/Free connection tested/);
  assert.match(read('assets/readme/assistants/connect.svg'),/>Connect</);
  assert.doesNotMatch(readme,/assistants\/settings(?:-light)?\.svg/);
});

test('every address-bearing setup entry point matches the authoritative manifest',()=>{
  const m=JSON.parse(read('docs/setup-manifest.json'));
  const endpoint=m.connection.endpoint;
  const parsed=new URL(endpoint);
  assert.equal(parsed.protocol,'https:');
  assert.equal(parsed.pathname,'/mcp');
  assert.equal(parsed.username,''); assert.equal(parsed.password,'');
  assert.equal(parsed.search,''); assert.equal(parsed.hash,'');
  assert.equal(endpoint,'https://openchess.omnmlr.me/mcp');
  if(m.connection.publicRelease){
    assert.doesNotMatch(parsed.hostname,/^(?:\d+\.){3}\d+$|^\[/);
    assert.notEqual(m.connection.stage,'authorized-preview-only');
    assert.ok(!m.connection.notice,'Public setup must omit the invitation notice.');
  }else{
    assert.equal(m.connection.stage,'authorized-preview-only');
    assert.equal(m.connection.notice,'Preview access is by invitation.');
  }
  const endpointRe=/https:\/\/[\w.:[\]-]+\/mcp(?=[\s`"<>.,)\]]|$)/g;
  for(const path of ['README.md','INSTALL.md','docs/assistant-guide.md',m.presentation.nativeReference]){
    const source=read(path);
    assert.deepEqual([...new Set(source.match(endpointRe)??[])],[endpoint],path);
  }
  // The guide contains conditional instructions, while actual user-facing
  // setup surfaces must only display the preview notice during preview.
  for(const path of ['README.md','INSTALL.md',m.presentation.nativeReference]){
    assert.equal(read(path).includes('Preview access is by invitation.'),!m.connection.publicRelease,path);
  }
  const native=read(m.presentation.nativeReference);
  assert.ok(native.includes(m.repository+'/blob/main/INSTALL.md#verify-with-stockfish'));
  assert.doesNotMatch(native,/\/blob\/final\/release-candidate\//);
  if(m.connection.publicRelease){
    assert.doesNotMatch(native,/data-preview-notice/);
  }else{
    assert.ok(native.includes('data-preview-notice'));
  }
  assert.ok(read('llms.txt').includes('docs/assistant-guide.md'));
  assert.ok(read('llms.txt').includes('docs/setup-manifest.json'));
});

test('setup manifest, native reference and clickable README agree on Connect routes and concise tested availability',()=>{
  const m=JSON.parse(read('docs/setup-manifest.json'));
  const native=read(m.presentation.nativeReference);
  assert.equal(m.connection.authentication,'none');
  assert.deepEqual(m.assistants.map(a=>a.id),['chatgpt','claude','gemini']);
  assert.deepEqual(m.presentation.rowOrder,m.assistants.map(a=>a.id));
  for(const a of m.assistants){
    assert.equal(a.connect.label,'Connect');
    assert.equal(a.identifier,undefined,'Do not generate unapproved provider-logo substitutes.');
    assert.ok(read('README.md').includes(`href="${a.connect.url}"`));
    assert.ok(native.includes(`href="${a.connect.url}"`));
    assert.ok(native.includes(a.name));
    assert.equal(a.availability.length,1);
    for(const line of a.availability){
      assert.ok(native.includes(line),line);
      for(const file of Object.values(a.identityAssets)){
        assert.ok(read(file).includes(line),line);
        // With no mark permission, use labels rather than invented letters,
        // brand imitations or external logos.
        assert.doesNotMatch(read(file),/<(?:path|rect|image|circle)\b/);
      }
    }
    for(const f of [...Object.values(a.identityAssets),...Object.values(a.connect.assets)]){
      assert.ok(existsSync(resolve(root,f)),f);
      assert.doesNotMatch(read(f),/<(?:script|image|foreignObject)\b/i);
    }
  }
  assert.equal((native.match(/>Connect <svg/g)??[]).length,3);
  assert.doesNotMatch(native,/monogram|>Settings <svg|Free \/ Go: unsupported|Connection unverified/);
  assert.match(m.assistants[0].qualification,/confirms successful OpenChess connection on ChatGPT Free/);
  assert.match(m.assistants[2].qualification,/US VPN/);
  assert.match(m.assistants[2].qualification,/remain unverified/);
  assert.doesNotMatch(native,/<(?:script|iframe|form)\b|grok\.com/i);
  assert.doesNotMatch(read('README.md'),/\bGrok\b/);
});
