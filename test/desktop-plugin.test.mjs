import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import {buildDesktopPlugin} from '../scripts/build-desktop-plugin.mjs';

const cache=process.env.OPENCHESS_TEST_NPM_CACHE;
const sourceRoot=process.env.OPENCHESS_PLUGIN_SOURCE;

test('private offline package is reproducible and its actual manifest command speaks MCP', {
  skip: !cache&&'Set OPENCHESS_TEST_NPM_CACHE to a populated trusted offline npm cache.',
},async t=>{
  const tmp=mkdtempSync(join(tmpdir(),'openchess plugin evidence '));
  t.after(()=>rmSync(tmp,{recursive:true,force:true}));
  const build=name=>buildDesktopPlugin({sourceRoot,cache,output:join(tmp,name)});
  const a=build('first package'),b=build('second package');
  assert.equal(a.checksumsSha256,b.checksumsSha256);
  assert.equal(a.desktopInstalled,false);
  assert.throws(()=>build('first package'),/exist/i);
  const root=a.pluginDirectory;
  const read=name=>JSON.parse(readFileSync(join(root,name),'utf8'));
  const manifest=read('plugin.json'),config=read('mcp.json');
  assert.equal(manifest.name,'openchess');assert.equal(manifest.version,a.version);
  const declaration=config.mcpServers.openchess;
  assert.equal(declaration.type,'stdio');
  assert.equal(Object.hasOwn(declaration,'url'),false);
  assert.deepEqual(declaration.args,['${PLUGIN_ROOT}/bin/openchess.mjs','mcp']);
  const expand=value=>value.replaceAll('${PLUGIN_ROOT}',()=>root);
  const load=path=>import(pathToFileURL(join(root,'node_modules','@modelcontextprotocol','sdk','dist','esm','client',path)).href);
  const [{Client},{StdioClientTransport}]=await Promise.all([load('index.js'),load('stdio.js')]);
  const client=new Client({name:'openchess-plugin-offline-proof',version:'1.0.0'});
  const transport=new StdioClientTransport({command:declaration.command,args:declaration.args.map(expand),
    cwd:expand(declaration.cwd),env:{OPENCHESS_DB:resolve(tmp,'synthetic local sqlite.sqlite'),
      OPENCHESS_MATCH_DIR:resolve(tmp,'synthetic matches'),OPENCHESS_STOCKFISH:resolve(tmp,'no engine')}});
  await client.connect(transport);
  try{
    const tools=(await client.listTools()).tools.map(x=>x.name);
    for(const name of ['doctor','import_pgn','history','prove_mate','benchmark_pack'])assert.ok(tools.includes(name),name);
    assert.ok(!tools.some(name=>name.includes('bot')||name.includes('study_write')));
    const call=async (name,args)=>{
      const response=await client.callTool({name,arguments:args});
      assert.ok(!response.isError,JSON.stringify(response));
      return JSON.parse(response.content[0].text);
    };
    assert.equal(typeof (await call('doctor',{})).node,'string');
    const imported=await call('import_pgn',{pgn:'[White "FixtureOne"]\n[Black "FixtureTwo"]\n[Result "0-1"]\n\n1. f3 e5 2. g4 Qh4# 0-1'});
    assert.equal(imported.inserted,1);
    const history=await call('history',{player:'FixtureOne',result:'loss'});
    assert.equal(history.length,1);assert.equal(history[0].result,'0-1');
    assert.equal(client.getServerVersion().version,manifest.version);
    const skill=readFileSync(join(root,'skills/openchess/SKILL.md'),'utf8');
    assert.match(skill,/current-coaching/);
    assert.match(skill,/playAndReview/);
    const plan=await call('plan_chess_training',{minutes:45,playAndReview:true,playMinutes:30});
    assert.equal(plan.remainingMinutes,15);
    assert.equal(plan.actions[0].kind,'play');
    const proof=await call('prove_mate',{fen:'7k/5Q2/6K1/8/8/8/8/8 w - - 0 1',maxMoves:1,permitted:true});
    assert.equal(proof.status,'proven');
    assert.equal(proof.solutions.length,4);
    const pack=await call('benchmark_pack',{mode:'unassisted',seed:44,limit:1});
    assert.equal(pack.tasks.length,1);assert.ok(!('legalMoves' in pack.tasks[0]));
  }finally{await client.close();}
});
