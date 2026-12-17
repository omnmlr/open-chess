import {test} from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
const entry=fileURLToPath(new URL('../bin/openchess.mjs',import.meta.url));
const FEN0='rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
function cli(t,extra={}){
 const dir=mkdtempSync(join(tmpdir(),'oc research '));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const env={...process.env,OPENCHESS_DB:join(dir,'research.sqlite'),...extra};
 return {dir,args:(args,ok=true)=>{
   const r=spawnSync(process.execPath,[entry,...args],{env,encoding:'utf8',timeout:33_000});
   if(!ok){assert.notEqual(r.status,0);return r.stderr;}
   assert.equal(r.status,0,r.stderr);return JSON.parse(r.stdout);
 }};
}
test('an expert retrieves a private line after a move-order transposition, without a network request',t=>{
 const {dir,args}=cli(t);
 const lookup=['d2d4','d7d5','g1f3','g8f6'];
 const lookupTransposed=['g1f3','d7d5','d2d4','g8f6'];
 const allowed={permitted:true};
 const fromQuery=(tool,x)=>args([tool,JSON.stringify(x)]);
 const opened=fromQuery('opening_lookup',{...allowed,moves:lookupTransposed});
 assert.ok(opened.latestNamed);assert.ok(opened.source.commit);
 const saved=fromQuery('repertoire_remember',{side:'white',name:'Queen’s Pawn research',moves:[...lookup,'c2c4'],note:'Private prep fixture',confirmLocal:true});
 assert.ok(!('note' in saved));
 const back=fromQuery('repertoire_list',{...allowed,side:'white',moves:lookupTransposed});
 assert.ok(back.alternatives.some(x=>x.move==='c2c4'));assert.equal(back.matches[0].id,saved.id);assert.ok(!('note' in back.matches[0]));
 assert.equal(fromQuery('repertoire_list',{...allowed,includeNotes:true}).lines[0].note,'Private prep fixture');
 const compared=fromQuery('variation_facts',{...allowed,moves:lookupTransposed,variations:[{id:'queen gambit',uci:['c2c4','e7e6']},{id:'London',uci:['c1f4','c7c5']}]});
 assert.equal(compared.variations.length,2);
 const out=join(dir,'backup.json');args(['export',out]);
 assert.equal(JSON.parse(readFileSync(out,'utf8')).repertoire[0].note,'Private prep fixture');
 args(['erase','--confirm']);
 assert.equal(fromQuery('repertoire_list',allowed).lines.length,0);
});
test('analysis entry points reject a line after automatic termination and hide continuations',t=>{
 const {args}=cli(t), fen='6k1/8/8/8/8/8/2K5/R7 w - - 149 1';
 const call=(name,x,ok=true)=>args([name,JSON.stringify(x)],ok);
 assert.match(call('opening_lookup',{fen,moves:['a1a2','g8f7'],permitted:true},false),/termination/);
 assert.match(call('repertoire_remember',{fen,moves:['a1a2','g8f7'],name:'Terminal',side:'white',confirmLocal:true},false),/termination/);
 const facts=call('position_facts',{fen,moves:['a1a2'],permitted:true});assert.equal(facts.terminal,'seventy-five-moves');assert.equal(facts.legalMobility.moves,0);
});
test('ordinary lookup cannot send the position without consent; trivial endgame resolves locally',t=>{
 const {args}=cli(t);
 const refusal=args(['endgame_probe','{"fen":"7k/8/8/8/8/8/R7/6K1 w - - 0 1","permitted":true}'],false);
 assert.match(refusal,/consent is required/);
 const terminal=args(['endgame_probe','{"fen":"7k/8/8/8/8/8/8/6K1 w - - 0 1","permitted":true}']);
 assert.equal(terminal.sentExternal,false);assert.equal(terminal.category,'draw');
});
test('real Stockfish delivers matched candidate evidence through the public entry point',{
 skip:!process.env.OPENCHESS_TEST_STOCKFISH
},t=>{
 const {args}=cli(t,{OPENCHESS_STOCKFISH:process.env.OPENCHESS_TEST_STOCKFISH});
 const c=args(['analyze_candidates',JSON.stringify({fen:FEN0,candidates:['e2e4','d2d4'],nodes:8000,permitted:true})]);
 assert.equal(c.candidates.length,2);assert.deepEqual(c.candidates.map(x=>x.move),['e2e4','d2d4']);
 assert.ok(c.resources);
});
