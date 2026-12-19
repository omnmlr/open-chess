import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {DEFAULT_POSITION} from 'chess.js';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {createConsumerHttp} from '../src/consumer-http.mjs';
import {createOvernightConsumerExtension} from '../src/consumer-overnight.mjs';
import {analyzeDeepPosition} from '../src/consumer-advanced-analysis.mjs';

const enginePath=process.env.OPENCHESS_TEST_STOCKFISH;
async function open(t,opts){
  const server=createConsumerHttp({extension:createOvernightConsumerExtension(),...opts});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const client=new Client({name:'depth profile acceptance',version:'1'});
  await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+server.address().port+'/mcp')));
  t.after(async()=>{await client.close();await new Promise(resolve=>{server.close(resolve);server.closeAllConnections();});});
  return (name,args)=>client.callTool({name,arguments:args});
}
async function fixture(t,{stall=false,noInfo=false,zeroNodes=false}={}){
  const dir=await mkdtemp(join(tmpdir(),'openchess-profile-fixture-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const path=join(dir,'fixture');
  await writeFile(path,`#!${process.execPath}
const rl=require('node:readline').createInterface({input:process.stdin});
let multiPv=1;
rl.on('line',cmd=>{
  if(cmd==='uci')console.log('id name Scripted Fixture (not Stockfish)\\noption name Threads type spin default 1 min 1 max 8\\noption name Hash type spin default 16 min 1 max 1024\\noption name MultiPV type spin default 1 min 1 max 5\\nuciok');
  if(cmd==='isready')console.log('readyok');
  if(cmd.startsWith('setoption name MultiPV value '))multiPv=Number(cmd.split(' ').at(-1));
  if(cmd.startsWith('go nodes ')){
    const nodes=Number(cmd.split(' ')[2]),depth=${stall}?123:nodes<8000?6:9;
    if(![4000,6000,20000].includes(nodes))process.exit(42);
    if(!${noInfo})for(let i=0;i<multiPv;i++)console.log('info depth '+depth+' multipv '+(i+1)+' score cp '+(20-i)+' nodes '+(${zeroNodes}?0:nodes)+' pv '+['e2e4 e7e5','d2d4 d7d5','g1f3 g8f6'][i]);
    if(!${stall})console.log('bestmove e2e4');
  }
  if(cmd==='quit')rl.close();
});`,{mode:0o700});
  return path;
}
const args={fen:DEFAULT_POSITION,permitted:true,multiPv:3};
test('separate deep cap preserves default budget, rejects invalid operator settings, and actual MCP sends distinct UCI limits', {skip:process.platform==='win32'},async t=>{
  assert.throws(()=>createConsumerHttp({deepNodes:50001}),/Invalid host or request budget/);
  assert.throws(()=>createConsumerHttp({deepNodes:4000,reviewNodes:6000}),/Invalid host or request budget/);
  const path=await fixture(t);
  const safe=await open(t,{enginePath:path});
  const defaultSearch=await safe('analyze_deep_position',args);
  assert.ok(!defaultSearch.isError);assert.equal(defaultSearch.structuredContent.searchProfile.effectiveNodes,6000);
  const capped=await safe('analyze_deep_position',{...args,analysisLevel:'maximum'});
  assert.ok(!capped.isError);assert.equal(capped.structuredContent.searchProfile.effectiveNodes,6000);
  assert.equal(capped.structuredContent.searchProfile.requestedNodes,50000);assert.equal(capped.structuredContent.searchProfile.limitedByOperator,true);
  assert.match(capped.content[0].text,/Requested level limited by operator cap/);
  const cap=capped.structuredContent.searchProfile;
  assert.deepEqual(cap.effectiveNodesByLevel,{quick:4000,standard:6000,deep:6000,maximum:6000});
  assert.deepEqual(cap.sameNodeBudgetAs,['standard','deep']);
  assert.match(capped.content[0].text,/Switching to one of those labels does not buy more search nodes/);
  assert.equal(cap.operationTimeBudgetMs,9000);
  assert.equal(cap.engineProcessTimeCapMs,8000);
  assert.ok(cap.engineAppliedWallLimitMs>0&&cap.engineAppliedWallLimitMs<=8000);
  const enabled=await open(t,{enginePath:path,deepNodes:20000});
  for(const [analysisLevel,expected] of [['quick',4000],['standard',6000],['deep',20000],['maximum',20000]]){
    const r=await enabled('analyze_deep_position',{...args,analysisLevel});assert.ok(!r.isError,r.content[0].text);
    const p=r.structuredContent.searchProfile;
    assert.equal(p.effectiveNodes,expected);assert.equal(p.reportedNodes,expected);assert.equal(p.executed,true);
    assert.deepEqual(p.sameNodeBudgetAs,analysisLevel==='deep'?['maximum']:analysisLevel==='maximum'?['deep']:[]);
    assert.equal(p.rankingDepth,expected<8000?6:9);assert.equal(p.searchedMultiPv,3);
    assert.equal(r.structuredContent.alternatives.length,3);assert.match(r.content[0].text,/achieved depth/);
    assert.match(r.content[0].text,/Scores are bounded estimates, not proofs/);
  }
  const terminal=await enabled('analyze_deep_position',{fen:'7k/5Q2/6K1/8/8/8/8/8 b - - 0 1',permitted:true,analysisLevel:'deep'});
  assert.ok(!terminal.isError);
  assert.equal(terminal.structuredContent.searchProfile.executed,false);
  assert.equal(terminal.structuredContent.searchProfile.reportedNodes,null);
  assert.equal(terminal.structuredContent.attribution,undefined);
  assert.match(terminal.content[0].text,/No engine search executed/);
  const bad=await enabled('analyze_deep_position',{...args,analysisLevel:'unlimited'});
  assert.ok(bad.isError);assert.equal(bad.structuredContent?.attribution,undefined);
  const replay=await enabled('show_chess_replay',{fen:DEFAULT_POSITION,permitted:true});
  assert.ok(!replay.isError);assert.equal(replay.structuredContent.attribution,undefined);
  const pgn='[White "Tester"]\n[Black "Other"]\n[Result "0-1"]\n\n1. f3 e5 2. g4 Qh4# 0-1';
  const career=await enabled('analyze_chess_history',{pgn,player:'Tester',permitted:true});
  assert.ok(!career.isError,career.content[0].text);
  assert.equal(career.structuredContent.attribution.label,'Analyzed with OpenChess');
});
test('actual HTTP MCP distinguishes no UCI node/line observation from an explicit reported zero',
  {skip:process.platform==='win32'},async t=>{
    const quiet=await open(t,{enginePath:await fixture(t,{noInfo:true})});
    const response=await quiet('analyze_deep_position',args);
    assert.equal(response.isError,undefined);
    const r=response.structuredContent,p=r.searchProfile;
    assert.equal(p.hasReportedNodes,false);assert.equal(p.reportedNodes,null);
    assert.equal(r.resources.reportedNodes,0); // legacy counter, not evidence of an observed zero
    assert.equal(p.configuredMultiPv,3);assert.equal(p.verifiedRankedAlternatives,0);
    assert.deepEqual(r.alternatives,[]);assert.equal(r.actualBestMove.san,'e4');
    assert.equal(r.actualBestMove.evidence,null);assert.equal(r.attribution,undefined);
    assert.match(response.content[0].text,/actual engine reported unknown nodes/);
    assert.match(response.content[0].text,/MultiPV configured for 3; 0 verified ranked alternatives/);
    assert.doesNotMatch(response.content[0].text,/3 alternatives searched/);

    const zero=await open(t,{enginePath:await fixture(t,{zeroNodes:true})});
    const z=(await zero('analyze_deep_position',args)).structuredContent.searchProfile;
    assert.equal(z.hasReportedNodes,true);assert.equal(z.reportedNodes,0);
    assert.equal(z.configuredMultiPv,3);assert.equal(z.verifiedRankedAlternatives,3);
  });
test('actual HTTP MCP returns a typed engine deadline without certifying unfinished UCI output',
  {skip:process.platform==='win32',timeout:15000},async t=>{
    const path=await fixture(t,{stall:true});
    const call=await open(t,{enginePath:path});
    const response=await call('analyze_deep_position',{...args,analysisLevel:'maximum'});
    assert.equal(response.isError,true);
    const r=response.structuredContent;
    assert.equal(r.kind,'deep-position-unavailable');
    assert.equal(r.reason,'engine-deadline-exceeded');
    assert.equal(r.searchProfile.requestedNodes,50000);
    assert.equal(r.searchProfile.effectiveNodes,6000);
    assert.equal(r.searchProfile.operationTimeBudgetMs,9000);
    assert.equal(r.searchProfile.engineProcessTimeCapMs,8000);
    assert.equal(r.searchProfile.engineAppliedWallLimitMs,undefined);
    assert.equal(r.searchProfile.reportedNodes,null);
    assert.equal(r.searchProfile.rankingDepth,null);
    assert.equal(r.searchProfile.executed,null);
    for(const field of ['alternatives','engine','attribution','actualBestMove','resources'])assert.equal(r[field],undefined);
    assert.match(response.content[0].text,/engine process cap 8 seconds within the 9-second review time budget/);
    assert.match(response.content[0].text,/No achieved depth or completed lines/);
    assert.doesNotMatch(JSON.stringify(response),/123|Scripted Fixture|e2e4/);

    const invalid=await call('analyze_deep_position',{...args,fen:'not a position'});
    assert.ok(invalid.isError);assert.equal(invalid.structuredContent,undefined);
    const cancelled=new AbortController();
    const pending=analyzeDeepPosition(args,{enginePath:path,timeoutMs:1000,signal:cancelled.signal});
    cancelled.abort();
    await assert.rejects(pending,{code:'cancelled'});
  });
test('native Stockfish progressive search receipts reflect real achieved depth, candidates and bounded engine runs',
 {skip:!enginePath&&'Set OPENCHESS_TEST_STOCKFISH to an independently installed Stockfish binary'},async t=>{
  const ask=await open(t,{enginePath,deepNodes:32000});
  for(const [analysisLevel,nodes] of [['quick',4000],['standard',6000],['deep',32000]]){
    const r=await ask('analyze_deep_position',{...args,analysisLevel});assert.ok(!r.isError,r.content[0].text);
    const {searchProfile:p,alternatives,attribution}=r.structuredContent;
    assert.equal(p.effectiveNodes,nodes);assert.ok(p.reportedNodes>0);assert.ok(p.rankingDepth>0);assert.ok(alternatives.length>0);
    assert.ok(alternatives.every(x=>x.sanLine.length&&x.depth>0));
    assert.equal(attribution.label,'Analyzed with OpenChess');
  }
  const baseline=await ask('analyze_offline_position',{fen:DEFAULT_POSITION,permitted:true});
  assert.ok(!baseline.isError);assert.equal(baseline.structuredContent.coverage.requestedNodesPerSearch,6000);
  assert.equal(baseline.structuredContent.attribution.label,'Analyzed with OpenChess');
});
