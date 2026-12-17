import test from 'node:test';
import assert from 'node:assert/strict';
import {DEFAULT_POSITION} from 'chess.js';
import {createSealedKey,sealedPacket,lockSealedResponses,gradeSealedResponses} from '../src/sealed-benchmark.mjs';
const make=()=>createSealedKey({source:'authored synthetic grouping source',provenance:'synthetic',independentGroups:true,cases:[
 {id:'sensitive-id-legal',group:'hidden-family-1',domain:'legality',kind:'legal-move',fen:DEFAULT_POSITION},
 {id:'sensitive-id-mate',group:'hidden-family-2',domain:'tactics',kind:'mate-in-two',fen:'7k/8/5K2/4R3/8/8/8/8 w - - 0 1'},
 {id:'sensitive-id-line',group:'hidden-family-3',domain:'calculation',kind:'line-calculation',fen:DEFAULT_POSITION,plies:4,
 acceptedLines:[['f2f3','e7e5','g2g4','d8h4']]},
 {id:'sensitive-id-fact',group:'hidden-family-4',domain:'board-state',kind:'board-count',fen:DEFAULT_POSITION}
]});
test('public packets have opaque IDs, explicit representation and no key, source, motif or legal list by default',()=>{
 const key=make(),p=sealedPacket(key);
 const json=JSON.stringify(p);
 assert.ok(p.prompts.every(x=>!Object.hasOwn(x,'legalMoves')));
 assert.doesNotMatch(json,/hidden-family|sensitive-id|authored synthetic|"f6f7"|"accepted":|"proof":/);
 assert.ok(!json.includes(key.salt));
 assert.equal(sealedPacket(key,{mode:'legality-assisted'}).prompts[0].legalMoves.length,20);
 assert.deepEqual(sealedPacket(key,{format:'board-json'}).prompts.map(x=>x.id),p.prompts.map(x=>x.id));
});
test('locked replies record legal alternate and line proof from separate keys without silent correction',()=>{
 const key=make(),p=sealedPacket(key);
 const lock=lockSealedResponses(p,[
   {id:p.prompts[0].id,response:'e2e5'},
   {id:p.prompts[1].id,response:'f6g6',elapsedMs:800},
   {id:p.prompts[2].id,response:'f2f3 e7e6 g2g4 d8h4'},
 ]);
 const report=gradeSealedResponses(key,p,lock);
 assert.deepEqual(report.attempts.map(x=>x.status),['illegal','passed','passed','missing']);
 assert.equal(report.attempts[1].elapsedMs,800);
 assert.ok(!JSON.stringify(report).includes('f6g6'));
});
test('strict lock integrity rejects swapped packet, altered answers and duplicate or foreign IDs',()=>{
 const key=make(), p=sealedPacket(key);
 assert.throws(()=>lockSealedResponses(p,[{id:p.prompts[0].id,response:'e2e4'},{id:p.prompts[0].id,response:'d2d4'}]),/duplicated/);
 const locked=lockSealedResponses(p,[{id:p.prompts[0].id,response:'e2e4'}]);
 assert.throws(()=>gradeSealedResponses(key,p,{...locked,records:[{id:p.prompts[0].id,response:'d2d4'}]}),/locked/);
 assert.throws(()=>gradeSealedResponses(key,sealedPacket(key,{format:'pgn'}),locked),/locked/);
 assert.throws(()=>gradeSealedResponses({...key,source:'modified'},p,locked),/integrity/);
});

test('alternate representations do not hide rights, counters or known history',()=>{
 const key=createSealedKey({source:'legal state fixture',cases:[
  {id:'rights',group:'state',domain:'legality',kind:'legal-move',fen:DEFAULT_POSITION,moves:['g1f3','g8f6','f3g1','f6g8']},
 ]});
 const json=sealedPacket(key,{format:'board-json'}).prompts[0];
 assert.equal(json.position.castling,'KQkq');assert.equal(json.position.enPassant,'-');assert.equal(json.position.halfmoveClock,4);
 assert.deepEqual(json.history.moves,['g1f3','g8f6','f3g1','f6g8']);
 assert.equal(sealedPacket(key,{format:'fen'}).prompts[0].history.startFen,DEFAULT_POSITION);
 assert.match(sealedPacket(key,{format:'pgn'}).prompts[0].position,/Nf3/);
});
