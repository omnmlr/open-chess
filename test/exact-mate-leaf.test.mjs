import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {cp,mkdtemp,rm,symlink,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {checkedPosition,pushUci,toUci} from '../src/engine.mjs';
import {exactMate} from '../src/puzzles.mjs';

// A deliberately slower independent traversal: every terminal leaf really
// plays/undoes the move and calls isCheckmate. This is the previous solver's
// ddaa84a node-budget semantics, retained in the test rather than production.
function replayEveryLeaf(fen,maxMoves=2,budget=50_000){
  const {board}=checkedPosition(fen),solver=board.turn(),origin=board.fen(),exhausted=Symbol();
  const common={fen:origin,maxMoves,solver:solver==='w'?'white':'black'};let visited=0;
  const visit=()=>{if(visited===budget)throw exhausted;visited++};
  const half=()=>Number(board.fen().split(' ')[4]);
  const advance=(move,fn)=>{pushUci(board,toUci(move));try{return fn();}finally{board.undo();}};
  function wins(remaining){
    visit();
    if(!remaining)return board.turn()!==solver&&board.isCheckmate();
    const legal=board.moves({verbose:true});
    if(!legal.length)return board.turn()!==solver&&board.isCheck();
    if(board.isInsufficientMaterial()||half()>=150)return false;
    if(board.turn()===solver)return legal.some(m=>advance(m,()=>wins(remaining-1)));
    if(half()>=100||half()===99&&legal.some(m=>m.piece!=='p'&&!m.captured))return false;
    return legal.every(m=>advance(m,()=>wins(remaining-1)));
  }
  try{
    visit();
    if(half()>=150||board.isInsufficientMaterial())return {...common,status:'no-mate-within-limit',visited,solutions:[]};
    const solutions=[];
    for(const m of board.moves({verbose:true}))for(let d=1;d<=maxMoves;d++)if(advance(m,()=>wins(2*d-2))){
      solutions.push({uci:toUci(m),san:m.san,mateIn:d});break;
    }
    return {...common,status:solutions.length?'proven':'no-mate-within-limit',visited,
      solutions:solutions.sort((a,b)=>a.mateIn-b.mateIn||a.uci.localeCompare(b.uci,'en'))};
  }catch(e){if(e!==exhausted)throw e;return {...common,status:'budget-exhausted',visited,solutions:[]};}
}

const sample=JSON.parse(readFileSync(new URL('../data/learning/lichess-mates-v1.json',import.meta.url),'utf8'));
test('every pinned CC0 mate proof retains exact accepted moves, shortest mate, SAN, and visited-node receipt',()=>{
  assert.equal(sample.rows.length,24);
  for(const r of sample.rows){
    const old=replayEveryLeaf(r.displayFen,r.depth),now=exactMate({fen:r.displayFen,maxMoves:r.depth});
    assert.deepEqual(now,old,r.puzzleId);assert.equal(now.status,'proven',r.puzzleId);
    assert.deepEqual(now.solutions.map(m=>m.uci).sort(),r.solutions,r.puzzleId);
    assert.ok(now.solutions.every(m=>m.mateIn===r.depth),r.puzzleId);
  }
});

test('fast legal mate leaves preserve budget cutoffs, draw claims, special moves and mate precedence',()=>{
  const multiple='7k/5Q2/6K1/8/8/8/8/8 w - - 0 1';
  const fixtures=[multiple,...[98,99,100,149,150].map(h=>multiple.replace('0 1',h+' 1')),
    '7k/5K2/6Q1/8/8/8/8/8 b - - 0 1', // stalemate
    '7k/8/8/8/8/8/8/K7 w - - 0 1', // insufficient material
    '7k/P7/8/8/8/8/8/6K1 w - - 0 1', // promotion choices
    'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1', // legal castling
    '6k1/8/8/3pP3/8/8/8/6K1 w - d6 0 2', // en passant
    sample.rows.find(r=>r.depth===2).displayFen];
  for(const fen of fixtures){
    const full=replayEveryLeaf(fen,2);
    for(const budget of new Set([1,3,Math.max(1,full.visited-1),full.visited,50_000]))
      assert.deepEqual(exactMate({fen,maxMoves:2,budget}),replayEveryLeaf(fen,2,budget),`${fen} budget ${budget}`);
  }
  const at149=exactMate({fen:multiple.replace('0 1','149 1'),maxMoves:2});
  assert.ok(at149.solutions.length&&at149.solutions.every(m=>m.mateIn===1));
});

test('cold learning startup still refuses a legal-looking but incorrect pinned answer key',async t=>{
  // Isolate the fixture: never alter the actual product data or another
  // worker's tree. A tampered key cannot be accepted by a fresh process map.
  const dir=await mkdtemp(join(tmpdir(),'openchess-proof-tamper-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const root=fileURLToPath(new URL('../',import.meta.url));
  await cp(join(root,'src'),join(dir,'src'),{recursive:true});
  await cp(join(root,'data'),join(dir,'data'),{recursive:true});
  await symlink(join(root,'node_modules'),join(dir,'node_modules'),'junction');
  const path=join(dir,'data/learning/lichess-mates-v1.json');
  const altered=JSON.parse(await readFile(path,'utf8')),row=altered.rows.find(r=>r.depth===2);
  const legal=checkedPosition(row.displayFen).board.moves({verbose:true}).map(toUci);
  row.solutions=[legal.find(x=>!row.solutions.includes(x))];
  await writeFile(path,JSON.stringify(altered));
  const {learningBank}=await import(pathToFileURL(join(dir,'src/learning-bank.mjs')).href);
  assert.throws(()=>learningBank(),/Pinned Lichess proof no longer holds/);
});
