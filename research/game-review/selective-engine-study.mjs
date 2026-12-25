#!/usr/bin/env node
// Research-only, no network or user positions.
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {Chess} from 'chess.js';
const engine=process.env.OPENCHESS_TEST_STOCKFISH;
if(!engine) throw Error('Set OPENCHESS_TEST_STOCKFISH');
const source=readFileSync(process.env.OPENCHESS_PROOF_FIXTURE ?? new URL('../../data/learning/lichess-mates-v1.json',import.meta.url));
const sha=x=>createHash('sha256').update(x).digest('hex');
const rows=JSON.parse(source).rows.map(r=>({id:'cc0-'+r.puzzleId,fen:r.displayFen,proof:r.solutions}));
for(const line of [[],['e4','e5','Nf3','Nc6','Bc4','Bc5','c3','Nf6'],['e4','c5','Nf3','d6','d4','cxd4','Nxd4','Nf6','Nc3','a6'],['d4','d5','c4','e6','Nc3','Nf6','Bg5','Be7'],['e4','c6','d4','d5','e5','Bf5','Nf3'],['d4','Nf6','c4','g6','Nc3','Bg7','e4','d6'],['c4','e5','Nc3','Nf6','g3','d5'],['e4','e6','d4','d5','Nc3','Bb4','e5']]){
 const b=new Chess(); for(const m of line)b.move(m);
 rows.push({id:'composed-'+rows.length,fen:b.fen()});
}
if(rows.length!==32) throw Error('Expected 32 fixed fixtures for equal budget design');
function search(fen,nodes,multi,candidate=[]){
 const cmd=['uci','setoption name Threads value 1','setoption name Hash value 16','setoption name UCI_ShowWDL value true','setoption name MultiPV value '+multi,'position fen '+fen,'go nodes '+nodes+(candidate.length?' searchmoves '+candidate.join(' '):'')].join('\n');
 const out=execFileSync('python3',['-c',PY,engine,cmd],{encoding:'utf8',timeout:30000,maxBuffer:2*1024*1024});
 const lines=out.trim().split('\n');
 const best=lines.at(-1)?.split(' ')[1];
 if(!best)throw Error(out);
 const entries=lines.flatMap(l=>{
  const d=l.match(/ depth (\d+).* multipv (\d+) score (cp|mate) (-?\d+)( lowerbound| upperbound)?(?: wdl (\d+) (\d+) (\d+))? nodes (\d+).* pv (\S+)/);
  return d?[{depth:+d[1],rank:+d[2],type:d[3],score:+d[4],bound:!!d[5],ep:d[6]===undefined?null:(+d[6]+.5*d[7])/1000,nodes:+d[9],move:d[10]}]:[];
 });
 let coh=[];
 for(const depth of [...new Set(entries.map(e=>e.depth))].reverse()){
   const a=entries.filter(e=>e.depth===depth).slice(-multi);
   if(a.length===multi&&a.every((e,i)=>e.rank===i+1&&!e.bound)&&new Set(a.map(e=>e.move)).size===multi){coh=a;break}
 }
 return {best,nodes:entries.at(-1)?.nodes??null,coh};
}
const PY=`import subprocess,sys
p=subprocess.Popen([sys.argv[1]],encoding='utf8',stdin=subprocess.PIPE,stdout=subprocess.PIPE)
try:
 p.stdin.write(sys.argv[2]+'\\n');p.stdin.flush()
 for x in p.stdout:
  if x.startswith(('info depth','bestmove')):
   print(x,end='')
  if x.startswith('bestmove'): break
finally:
 p.stdin.write('quit\\n');p.stdin.flush();p.wait(timeout=5)
`;
const batch=rows.map(r=>{
 const legal=new Chess(r.fen).moves().length;
 const a=search(r.fen,8000,Math.min(3,legal));
 const candidates=[...new Set([a.best,...a.coh.map(x=>x.move)])];
 const [x,y]=a.coh;
 const gap=x?.ep!=null&&y?.ep!=null?x.ep-y.ep:null;
 // Failed comparable evidence outranks small WDL gap; stable deterministic fixture tie break.
 return {...r,a,candidates,gap,priority:x?.move!==a.best||gap===null||gap<0?-1:gap};
});
const chosen=new Set(batch.slice().sort((a,b)=>a.priority-b.priority||a.id.localeCompare(b.id,'en')).slice(0,8).map(r=>r.id));
function arm(row,restrictedNodes,confirmationNodes){
 const r=search(row.fen,restrictedNodes,row.candidates.length,row.candidates);
 const c=search(row.fen,confirmationNodes,1);
 const agree=r.coh[0]?.move===r.best&&c.coh[0]?.move===c.best&&r.best===c.best&&
  r.coh[0]?.type===c.coh[0]?.type&&(!(c.coh[0]?.type==='mate')||r.coh[0].score===c.coh[0].score);
 return {r,c,claim:agree?c.best:null};
}
const result=batch.map(row=>{
 const uniform=arm(row,10000,6000);
 const selected=chosen.has(row.id);
 const selective=selected?arm(row,27000,13000):arm(row,4000,4000);
 // Both arms independently confirm unrestricted over every root.
 const referee=search(row.fen,120000,1);
 return {...row,selected,uniform,selective,referee};
});
console.log(JSON.stringify({engineSha:sha(readFileSync(engine)),fixtureSha:sha(source),requestedPerArm:32*(8000+10000+6000),result}));
