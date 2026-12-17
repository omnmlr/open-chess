import {test} from 'node:test';
import assert from 'node:assert/strict';
import {describePosition,traceVariations} from '../src/position-evidence.mjs';
const start='rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const geometry='4k3/p2b1p2/3p4/4Pb2/2P5/8/2P4P/2B1KB2 w - - 0 1';

test('counts material, file status and pawn feature geometry from a handmade position',()=>{
  const a=describePosition({fen:geometry});
  assert.deepEqual(a.sides.white.material,{p:4,n:0,b:2,r:0,q:0,k:1});
  assert.deepEqual(a.sides.black.material,{p:3,n:0,b:2,r:0,q:0,k:1});
  assert.equal(a.nominalMaterialDifference.p,1);
  assert.equal(a.files.b.status,'open');
  assert.equal(a.files.c.status,'semi-open-black');
  assert.equal(a.files.d.status,'semi-open-white');
  assert.deepEqual(a.sides.white.pawns.find(p=>p.square==='c4'),{square:'c4',isolated:true,doubled:true,passed:false,pawnSupport:[]});
  assert.equal(a.sides.white.pawns.find(p=>p.square==='h2').passed,true);
  assert.equal(a.sides.white.pawns.find(p=>p.square==='e5').passed,false);
  assert.equal(a.sides.white.oppositeColorBishopPair,true);
  assert.equal(a.sides.black.oppositeColorBishopPair,false);
});

test('rank/color mirroring reverses pawn progress, side material, pin and file semantics',()=>{
  const [board]=geometry.split(' ');
  const mirrored=board.split('/').reverse().join('/').replace(/[a-z]/gi,x=>x===x.toUpperCase()?x.toLowerCase():x.toUpperCase())+' b - - 0 1';
  const a=describePosition({fen:geometry}), b=describePosition({fen:mirrored});
  assert.deepEqual(a.sides.white.material,b.sides.black.material);
  assert.deepEqual(a.sides.black.material,b.sides.white.material);
  assert.equal(b.nominalMaterialDifference.p,-1);
  assert.equal(a.files.c.status,'semi-open-black');
  assert.equal(b.files.c.status,'semi-open-white');
  assert.equal(b.sides.black.pawns.find(p=>p.square==='h7').passed,true);
  assert.equal(b.sides.black.pawns.find(p=>p.square==='c5').passed,false);
  assert.equal(b.legalMobility.side,'black');
});

test('reports exact own king/slider ray while preserving legal movement along it',()=>{
  const fen='4r1k1/8/8/8/8/8/4R3/4K3 w - - 0 1';
  const a=describePosition({fen});
  assert.deepEqual(a.sides.white.absolutePinGeometry,[{king:'e1',piece:'r',pinned:'e2',pinner:'e8',slider:'r'}]);
  assert.equal(a.legalMobility.uci.includes('e2e8'),true);
  assert.equal(a.legalMobility.uci.includes('e2f2'),false);
  const b=describePosition({fen:'4r1k1/8/8/8/4N3/8/4R3/4K3 w - - 0 1'});
  assert.deepEqual(b.sides.white.absolutePinGeometry,[]);
});

test('support distinguishes friendly pawn diagonal geometry from neighboring file only',()=>{
  const a=describePosition({fen:'6k1/8/8/2P5/1P1P4/8/8/6K1 w - - 0 1'});
  assert.deepEqual(a.sides.white.pawns.find(p=>p.square==='c5').pawnSupport,['b4','d4']);
  assert.equal(a.sides.white.pawns.find(p=>p.square==='b4').isolated,false);
});

test('candidate trajectories root at the same full prefix and show factual material and file changes',()=>{
  const a=traceVariations({fen:start,moves:['e2e4','d7d5'],variations:[
    {id:'capture',uci:['e4d5','d8d5','b1c3']},{id:'defend',uci:['b1c3','d5e4']},
  ]});
  assert.equal(a.root.turn,'white');
  assert.equal(a.root.legalMobility.uci.includes('e4d5'),true);
  assert.equal(a.variations[0].plies[0].before,a.variations[1].plies[0].before);
  assert.deepEqual(a.variations[0].plies.map(x=>x.san),['exd5','Qxd5','Nc3']);
  assert.equal(a.variations[0].plies[1].captured,'p');
  assert.deepEqual(a.variations[0].changes.sides.white.material,{p:-1});
  assert.deepEqual(a.variations[0].changes.sides.black.material,{p:-1});
  assert.deepEqual(a.variations[0].changes.files,[
    {file:'d',from:'pawn-occupied',to:'semi-open-black'},
    {file:'e',from:'pawn-occupied',to:'semi-open-white'},
  ]);
  assert.equal(a.variations[1].changes.rootSide,'white');
  assert.equal(a.variations[1].end.turn,'white');
});

test('tracks legal en passant, promotion, and required promotion suffix through the shared rules',()=>{
  const a=traceVariations({fen:start,moves:['e2e4','a7a6','e4e5','d7d5'],variations:[{id:'ep',uci:['e5d6']}]});
  assert.equal(a.variations[0].plies[0].enPassant,true);
  assert.equal(a.variations[0].plies[0].captured,'p');
  const fen='7k/P7/8/8/8/8/8/6K1 w - - 0 1';
  const b=traceVariations({fen,variations:[{id:'promote',uci:['a7a8n']}]});
  assert.equal(b.variations[0].plies[0].promotion,'n');
  assert.deepEqual(b.variations[0].changes.sides.white.material,{p:-1,n:1});
  assert.throws(()=>traceVariations({fen,variations:[{id:'bad',uci:['a7a8']}]}),/bad at ply 1/);
});

test('continues after claimable threefold but not after the known fivefold from full history',()=>{
  const cycle=['g1f3','g8f6','f3g1','f6g8'];
  assert.doesNotThrow(()=>describePosition({fen:start,moves:[...cycle,...cycle,'e2e4']}));
  const five=Array.from({length:4},()=>cycle).flat();
  assert.throws(()=>traceVariations({fen:start,moves:five,variations:[{id:'after-stop',uci:['e2e4']}]}),/automatic game termination/);
});

test('does not partially accept illegal second ply or oversized search inputs',()=>{
  assert.throws(()=>traceVariations({fen:start,variations:[{id:'line-a',uci:['e2e4','e7e5q']}]}),/line-a at ply 2/);
  assert.throws(()=>traceVariations({fen:start,variations:[{id:'x',uci:Array(25).fill('e2e4')}]}),/24 UCI moves/);
  assert.throws(()=>describePosition({fen:start,moves:Array(513).fill('e2e4')}),/512/);
});
