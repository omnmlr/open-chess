import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import {dirname, resolve, extname} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';

const root=fileURLToPath(new URL('../',import.meta.url));
const docs=['README.md','INSTALL.md','AGENTS.md','llms.txt','docs/assistant-guide.md',
  'docs/compatibility.md','skills/openchess/SKILL.md'];
const read=p=>readFileSync(resolve(root,p),'utf8');
const links=markdown=>[
  ...Array.from(markdown.matchAll(/\]\(([^\s)]+)\)/g),m=>m[1]),
  ...Array.from(markdown.matchAll(/\b(?:src|href)="([^"]+)"/g),m=>m[1])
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
    claude:'https://claude.ai/customize/connectors',
    chatgpt:'https://chatgpt.com/plugins',
    gemini:'https://gemini.google.com/apps',
    grok:'https://grok.com/connectors',
  };
  for(const [id,url] of Object.entries(providers)){
    const match=Array.from(readme.matchAll(/<a href="([^"]+)">\s*<img src="([^"]+)"[^>]*alt="([^"]+)"[^>]*>\s*<\/a>/g))
      .find(m=>m[2]===`assets/readme/assistants/${id}.svg`);
    assert.ok(match,`missing accessible settings button for ${id}`);
    assert.equal(match[1],url);
    assert.ok(match[3].length>5);
  }
});

test('machine-oriented guide and player setup agree on documented HTTPS connector address',()=>{
  const install=read('INSTALL.md'),guide=read('docs/assistant-guide.md');
  // The operator can change the exact address once an authorized stable domain
  // exists. This test does not assert the address is currently reachable or a
  // consumer account is qualified; it guards conflicting onboarding directions.
  const endpointRe=/https:\/\/[^\s`"<>]+\/mcp(?=[\s`"<>.,]|$)/g;
  const endpoints=Array.from(new Set(install.match(endpointRe)??[]));
  assert.ok(endpoints.length>0,'INSTALL must state the precise approved endpoint');
  assert.ok(endpoints.some(s=>guide.includes(s)),
    'the assistant guide should point to the same endpoint as INSTALL');
  assert.ok(read('llms.txt').includes('docs/assistant-guide.md'));
});
