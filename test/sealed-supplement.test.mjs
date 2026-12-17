import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createSealedKey,sealedPacket,lockSealedResponses,gradeSealedResponses} from '../src/sealed-benchmark.mjs';
import {exactMate} from '../src/puzzles.mjs';

const raw=JSON.parse(readFileSync(new URL('../examples/sealed-public-supplement.json',import.meta.url),'utf8'));
const key=createSealedKey(raw);
const byKind=Object.groupBy(key.entries,x=>x.kind);

test('36-case public supplement contains validated cases in five distinct domains',()=>{
  assert.equal(key.provenance,'public');
  assert.equal(key.independentGroups,false);
  assert.deepEqual(Object.fromEntries(Object.entries(byKind).map(([k,v])=>[k,v.length])),
    {'legal-move':6,'board-count':6,'mate-in-two':10,'line-calculation':6,'endgame-wdl':8});
  assert.deepEqual([...new Set(byKind['line-calculation'].map(e=>e.answer.plies))].sort(),[3,4,5]);
  for (const e of byKind['mate-in-two']) {
    assert.equal(exactMate({fen:e.normalizedFen,maxMoves:1,budget:80000}).status,'no-mate-within-limit');
    assert.ok(e.answer.accepted.length>0&&e.answer.accepted.length<e.legal.length);
  }
  for (const e of byKind['endgame-wdl']) assert.ok(e.answer.accepted.length>0&&e.answer.accepted.length<e.legal.length);
});

test('all 36 reference responses pass after sealing without leaking IDs, groups or answers',()=>{
  for(const format of ['fen','pgn','board-json']){
    const packet=sealedPacket(key,{mode:'unassisted',format});
    assert.equal(packet.prompts.length,36);
    assert.ok(packet.prompts.every(p=>!Object.hasOwn(p,'legalMoves')&&!Object.hasOwn(p,'answer')&&!Object.hasOwn(p,'group')));
    assert.ok(packet.prompts.every(p=>/^[a-f0-9]{32}$/.test(p.id)));
    const rows=key.entries.map(e=>({id:e.caseId,response:String(e.answer.value??e.answer.accepted[0])}));
    const report=gradeSealedResponses(key,packet,lockSealedResponses(packet,rows));
    assert.deepEqual(report.totals,{passed:36});
    assert.equal(report.independentGroups,false);
  }
  const assisted=sealedPacket(key,{mode:'legality-assisted',format:'fen'});
  assert.ok(assisted.prompts.every(p=>Array.isArray(p.legalMoves)));
});

test('near-miss legal moves, wrong counts, short lines and illegal notation retain separate failures',()=>{
  const packet=sealedPacket(key,{mode:'unassisted',format:'fen'});
  const cp=byKind['board-count'][3];
  const forced=byKind['mate-in-two'][0];
  const tb=byKind['endgame-wdl'][0];
  const calc=byKind['line-calculation'][0];
  const legal=byKind['legal-move'][0];
  const rows=[
    {id:cp.caseId,response:String(cp.answer.value===0?1:cp.answer.value-1)},
    {id:forced.caseId,response:forced.legal.find(m=>!forced.answer.accepted.includes(m))},
    {id:tb.caseId,response:tb.legal.find(m=>!tb.answer.accepted.includes(m))},
    {id:calc.caseId,response:calc.answer.accepted[0].split(' ')[0]},
    {id:legal.caseId,response:'a1a8'}
  ];
  const report=gradeSealedResponses(key,packet,lockSealedResponses(packet,rows));
  assert.deepEqual(report.totals,{illegal:1,missing:31,incorrect:3,'invalid-format':1});
});
