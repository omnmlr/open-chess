#!/usr/bin/env node
// Independent native verification of authored goal predicates. Stockfish
// enumerates every legal root and necessary child via `go perft 1`; its `d`
// command supplies legal resulting FEN/checkers. A separate tiny board-grid
// evaluator checks geometry and nominal material. Finite engine searches are
// recorded as sanity checks, NOT the answer key for non-best-move tasks.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {assessmentExpansion} from '../src/learning-assessment-expansion.mjs';
import {probeThreePieceEndgame} from '../src/local-three-piece-tablebase.mjs';
const engine=process.argv[2]??process.env.OPENCHESS_TEST_STOCKFISH;
if(!engine?.startsWith('/'))throw Error('Supply an absolute verified Stockfish executable path.');
const sha=createHash('sha256').update(readFileSync(engine)).digest('hex');
const p=spawn(engine,[],{stdio:['pipe','pipe','pipe']});const output=createInterface({input:p.stdout})[Symbol.asyncIterator]();
const timeout=setTimeout(()=>p.kill('SIGKILL'),120_000);timeout.unref();
let commands=0;const send=s=>p.stdin.write(s+'\n');
async function until(matches){const lines=[];for(;;){const {value,done}=await output.next();if(done)throw Error('Stockfish ended while waiting for command');lines.push(value);if(matches(value))return lines;}}
const files='abcdefgh',values={p:1,n:3,b:3,r:5,q:9,k:0};
const color=x=>x===x.toUpperCase()?'w':'b',other=c=>c==='w'?'b':'w';
const coords=s=>[files.indexOf(s[0]),Number(s[1])-1],sq=(x,y)=>x>=0&&x<8&&y>=0&&y<8?files[x]+(y+1):null;
function grid(fen){const out=new Map();const ranks=fen.split(' ')[0].split('/');assert.equal(ranks.length,8);for(let i=0;i<8;i++){let x=0;for(const c of ranks[i]){if(/^[1-8]$/.test(c))x+=+c;else out.set(sq(x++,7-i),c);}assert.equal(x,8);}return out;}
const balance=(s,c)=>[...s.grid.values()].reduce((n,p)=>n+(color(p)===c?1:-1)*values[p.toLowerCase()],0);
const enemy=(s,c,x)=>s.grid.has(x)&&color(s.grid.get(x))!==c;
function attacks(s,from,to){
  const piece=s.grid.get(from);if(!piece)return false;const [x,y]=coords(from),[u,v]=coords(to),a=u-x,b=v-y;
  switch(piece.toLowerCase()){
    case 'n':return Math.abs(a)*Math.abs(b)===2;
    case 'k':return Math.max(Math.abs(a),Math.abs(b))===1;
    case 'p':return Math.abs(a)===1&&b===(color(piece)==='w'?1:-1);
    case 'q':case 'b':case 'r':{
      if(!a&&!b)return false;const diag=Math.abs(a)===Math.abs(b),orth=a===0||b===0;
      if(piece.toLowerCase()==='b'&&!diag||piece.toLowerCase()==='r'&&!orth||!diag&&!orth)return false;
      const dx=Math.sign(a),dy=Math.sign(b);for(let i=x+dx,j=y+dy;i!==u||j!==v;i+=dx,j+=dy)if(s.grid.has(sq(i,j)))return false;
      return true;
    }default:throw Error('Bad piece');
  }
}
const king=(s,c)=>[...s.grid.entries()].find(([,p])=>p.toLowerCase()==='k'&&color(p)===c)[0];
const moveFrom=u=>u.slice(0,2),moveTo=u=>u.slice(2,4);
const capture=(s,u)=>enemy(s,s.turn,moveTo(u));
const dead=s=>[...s.grid.values()].every(p=>p.toLowerCase()==='k')||s.grid.size===3&&[...s.grid.values()].some(p=>/[bn]/i.test(p));
const recaptures=(s,target)=>dead(s)?[]:s.legal.filter(u=>moveTo(u)===target&&capture(s,u));
const stateCache=new Map();
async function state(fen,moves=[]){
  const key=fen+'|'+moves.join(' ');if(stateCache.has(key))return stateCache.get(key);
  send('position fen '+fen+(moves.length?' moves '+moves.join(' '):''));send('d');send('go perft 1');commands++;
  const lines=await until(s=>/^Nodes searched: /.test(s));
  const actual=lines.find(l=>l.startsWith('Fen: '))?.slice(5);const checkers=lines.find(l=>l.startsWith('Checkers:'))?.slice(9).trim().split(/\s+/).filter(Boolean);
  const legal=lines.flatMap(x=>{const m=/^([a-h][1-8][a-h][1-8][qrbn]?): 1$/.exec(x);return m?[m[1]]:[];}).sort();
  assert.ok(actual);assert.ok(checkers);assert.equal(legal.length,Number(lines.at(-1).split(': ')[1]));
  const s={fen:actual,turn:actual.split(' ')[1],grid:grid(actual),checkers,legal,root:fen,prefix:moves};stateCache.set(key,s);return s;
}
async function after(s,u){assert.ok(s.legal.includes(u),'Native move is not legal: '+u);return state(s.root,[...s.prefix,u]);}
const mate=s=>s.legal.length===0&&s.checkers.length>0;
async function immediateMate(s){if(dead(s))return false;for(const u of s.legal)if(mate(await after(s,u)))return true;return false;}
async function search(s){
  send('ucinewgame');send('isready');await until(l=>l==='readyok');send('position fen '+s.root+(s.prefix.length?' moves '+s.prefix.join(' '):''));send('go nodes 12000');
  const lines=await until(l=>l.startsWith('bestmove ')),best=lines.at(-1).split(' ')[1];const info=lines.filter(l=>l.startsWith('info depth ')&&l.includes(' score ')).at(-1);assert.ok(s.legal.includes(best));
  return {bestMove:best,score:info?.match(/ score (cp|mate) (-?\d+)/)?.slice(1)??null,depth:Number(info?.match(/depth (\d+)/)?.[1]??0),requestedNodes:12000};
}
function rookLineBeyond(s,from,first){
  const [x,y]=coords(from),[u,v]=coords(first);if(x!==u&&y!==v)return null;
  const dx=Math.sign(u-x),dy=Math.sign(v-y);for(let i=u+dx,j=v+dy;sq(i,j);i+=dx,j+=dy){const q=sq(i,j);if(s.grid.has(q))return {square:q,piece:s.grid.get(q)};}return null;
}
async function gradeMoves(row,s){
  const accept=[],details=[],c=s.turn,criterion=row.proof.criterion,before=balance(s,c);
  for(const u of s.legal){
    const from=moveFrom(u),dest=moveTo(u),piece=s.grid.get(from)?.toLowerCase(),target=s.grid.get(dest)?.toLowerCase();let ok=false;
    switch(criterion){
      case 'avoid-mate':ok=!await immediateMate(await after(s,u));break;
      case 'queen-safe':case 'queen-capture-safe':
        if(criterion==='queen-safe'?piece==='q':target==='q'&&capture(s,u))ok=recaptures(await after(s,u),dest).length===0;
        break;
      case 'bishop-profit':case 'three-ply-gain':
        if(target==='b'&&capture(s,u)){
          const first=await after(s,u),replies=recaptures(first,dest),branches=[];
          for(const r of replies){const second=await after(first,r);const secondGain=balance(second,c)-before,follow=[];
            if(criterion==='three-ply-gain')for(const t of recaptures(second,dest)){const third=await after(second,t);follow.push({uci:t,gain:balance(third,c)-before});}
            branches.push({reply:r,secondGain,follow});}
          ok=criterion==='bishop-profit'?balance(first,c)>before&&branches.every(b=>b.secondGain>0):branches.length>0&&branches.every(b=>b.follow.some(f=>f.gain>=4));
          details.push({root:u,firstGain:balance(first,c)-before,branches,accepted:ok});
        }break;
      case 'rook-king-skewer':
        if(piece==='r'){const a=await after(s,u),k=king(a,other(c)),behind=rookLineBeyond(a,dest,k);ok=a.checkers.includes(dest)&&behind?.piece.toLowerCase()==='q'&&color(behind.piece)!==c;}break;
      case 'discovered-double-check':if(piece==='n'){const a=await after(s,u);ok=a.checkers.includes('b1')&&a.checkers.includes(dest);}break;
      case 'rook-pin-knight':if(piece==='r'){const a=await after(s,u),k=king(a,other(c)); // find between pieces on rook→king ray independently
        const [x,y]=coords(dest),[u2,v2]=coords(k),dx=Math.sign(u2-x),dy=Math.sign(v2-y);if(x===u2||y===v2){const between=[];for(let i=x+dx,j=y+dy;i!==u2||j!==v2;i+=dx,j+=dy){const z=sq(i,j);if(a.grid.has(z))between.push(z);}ok=between.length===1&&between[0]==='g3'&&a.grid.get('g3')==='N';}}break;
      case 'bishop-attacks-knight':if(from==='f1'&&!capture(s,u)){const a=await after(s,u);ok=attacks(a,dest,'c6')&&a.grid.get('c6')==='n';}break;
      case 'castle-queenside':if(u==='e1c1'){const a=await after(s,u);ok=a.grid.get('c1')==='K'&&a.grid.get('d1')==='R'&&!a.grid.has('e1')&&!a.grid.has('a1');}break;
      case 'kqk-draw':{
        const a=await after(s,u);ok=dead(a)||(!a.legal.length&&!a.checkers.length);break;
      }
      default:throw Error('Unknown independent criterion: '+criterion);
    }
    if(ok)accept.push(u);
  }
  assert.deepEqual(accept.sort(),[...row.solutions].sort(),row.id);
  return {accept,details};
}
async function gradeChoice(row,s){
  const criterion=row.proof.criterion;
  if(criterion==='material-line'){
    let a=s;for(const u of row.proof.line)a=await after(a,u);
    const net=balance(a,s.turn)-balance(s,s.turn),answers=row.proof.numbers.map((n,i)=>n===net?String(i):null).filter(x=>x!==null);
    assert.deepEqual(answers,row.solutions);return {accept:answers,after:a.fen,net};
  }
  const a=await after(s,row.proof.proposed),accepted=[];
  for(const u of a.legal){const b=await after(a,u);if(criterion==='reply-mate'?mate(b):b.checkers.includes(moveTo(u))&&b.grid.get(moveTo(u))==='n'&&attacks(b,moveTo(u),'c2'))accepted.push(u);}
  assert.equal(accepted.length,1);assert.ok(row.proof.options.every(u=>a.legal.includes(u)));
  const answers=row.proof.options.map((u,i)=>accepted.includes(u)?String(i):null).filter(x=>x!==null);
  assert.deepEqual(answers,row.solutions);assert.ok(row.choices.every(c=>!/[+#]/.test(c.label)));
  return {accept:answers,acceptedUci:accepted,afterProposed:a.fen,legalReplies:a.legal.length};
}
try{
  send('uci');const hello=await until(x=>x==='uciok');send('setoption name Threads value 1');send('setoption name Hash value 16');send('isready');await until(x=>x==='readyok');
  const records=[],start=performance.now();
  for(const row of assessmentExpansion()){
    const root=await state(row.fen);
    if(row.proof.prefix){
      let position=await state('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
      for(const u of row.proof.prefix)position=await after(position,u);
      assert.equal(position.fen,root.fen,'Native opening prefix differs: '+row.id);
    }
    const proof=row.type==='choice'?await gradeChoice(row,root):await gradeMoves(row,root);
    let localTablebase=null;
    if(row.proof.criterion==='kqk-draw'){
      const tb=probeThreePieceEndgame({fen:row.fen,permitted:true});assert.equal(tb.wdl5,0);assert.deepEqual([...tb.referencePreservingMoves].sort(),proof.accept);
      assert.deepEqual(tb.moves.map(m=>m.uci).sort(),root.legal);localTablebase={rootWdl:tb.wdl5,legalMoves:tb.moves.map(m=>({uci:m.uci,wdl:m.rootPerspectiveWdl5AtZero})),source:tb.provenance.source};
    }
    const engineSearch=await search(root);
    const hypotheticalReplySearch=proof.acceptedUci?await search(await after(root,row.proof.proposed)):null;
    records.push({key:row.id,topic:row.topic,authoredDifficulty:row.difficulty,fen:row.fen,criterion:row.proof.criterion,legalRootChoices:root.legal.length,
      verifiedSolutions:proof.accept,details:proof.details??null,...(row.proof.prefix?{nativeOpeningPrefixVerified:true,prefix:row.proof.prefix}:{}),...(proof.acceptedUci?{acceptedReplyUci:proof.acceptedUci,legalReplies:proof.legalReplies}:{}),...(proof.net!==undefined?{materialNet:proof.net}:{}),localTablebase,
      engineSearch,nativeBestMeetsSpecifiedGoal:row.type==='move'?proof.accept.includes(engineSearch.bestMove):null,
      ...(hypotheticalReplySearch?{hypotheticalReplySearch,nativeBestReplyMeetsCriterion:proof.acceptedUci.includes(hypotheticalReplySearch.bestMove)}:{})});
  }
  console.log(JSON.stringify({kind:'authored-assessment-expansion-native-verification-v1',engine:hello.find(x=>x.startsWith('id name '))?.slice(8),engineSha256:sha,threads:1,hashMiB:16,
    families:records.length,independentlyEnumeratedWithNativePerft:commands,wallMs:Math.round(performance.now()-start),
    basis:'Native legal move enumeration and independent grid/material checks, exact local tablebase for KQK, finite native root search only as a cross-check. Authored difficulty, not empirical item calibration.',records},null,2));
}finally{clearTimeout(timeout);send('quit');p.stdin.end();}
