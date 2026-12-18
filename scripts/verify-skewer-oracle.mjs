import assert from 'node:assert/strict';
import {Chess} from 'chess.js';
import {checkedBoard} from '../src/rules.mjs';
import {proveCheckingKingSkewers} from '../src/review-tactical-geometry.mjs';
const S=Array.from({length:64},(_,i)=>'abcdefgh'[i%8]+((i>>3)+1));
const V={p:1,n:3,b:3,r:5,q:9,k:0}, U=m=>m.from+m.to+(m.promotion??''), opp=c=>c==='w'?'b':'w';
const f=s=>'abcdefgh'.indexOf(s[0]),r=s=>+s[1]-1;
const sq=(a,b)=>a>=0&&a<8&&b>=0&&b<8?'abcdefgh'[a]+(b+1):null;
const key=b=>b.fen().split(' ').slice(0,4).join(' ');
function end(b,ledger){return b.isCheckmate()?'mate':(b.isStalemate()||b.isInsufficientMaterial()||+b.fen().split(' ')[4]>=150||(ledger.get(key(b))??0)>=5)?'draw':null}
function branch(b,ledger,m){const n=new Chess(b.fen());n.move({from:m.from,to:m.to,promotion:m.promotion});const l=new Map(ledger);l.set(key(n),(ledger.get(key(n))??0)+1);return [n,l]}
function value(b,c){return S.reduce((a,x)=>{const p=b.get(x);return a+(p?(p.color===c?1:-1)*V[p.type]:0)},0)}
function uniqueTarget(b,from,color,type){
 const k=S.find(s=>b.get(s)?.type==='k'&&b.get(s).color===opp(color));const dx=f(k)-f(from),dy=r(k)-r(from);
 const ortho=dx===0||dy===0,diagonal=Math.abs(dx)===Math.abs(dy)&&dx!==0;
 if(!((type==='r'&&ortho)||(type==='b'&&diagonal)||(type==='q'&&(ortho||diagonal))))return null;
 const x=Math.sign(dx),y=Math.sign(dy);
 for(let i=1;i<Math.max(Math.abs(dx),Math.abs(dy));i++)if(b.get(sq(f(from)+i*x,r(from)+i*y)))return null;
 for(let i=1;i<8;i++){const t=sq(f(k)+i*x,r(k)+i*y);if(!t)return null;const p=b.get(t);if(p)return p.color===opp(color)&&'nbrq'.includes(p.type)?{square:t,type:p.type}:null}
}
function oracle(fen){
 const root=new Chess(fen),led=new Map([[key(root),1]]),side=root.turn(),base=value(root,side),all=root.moves({verbose:true}),valid=[];
 if(all.length>80)return {status:'abstained',valid:[]};
 let branches=0;
 for(const m of all){
  if(!'brq'.includes(m.piece)||!m.san.endsWith('+'))continue;
  const [b,l]=branch(root,led,m);if(end(b,l))continue;
  const t=uniqueTarget(b,m.to,side,m.piece);if(!t)continue;
  const replies=b.moves({verbose:true});let ok=replies.length>0,minimum=Infinity;
  for(const reply of replies){
   if(++branches>768)return {status:'abstained',valid:[]};
   const [a,al]=branch(b,l,reply);const slider=a.get(m.to);
   if(end(a,al)||reply.from===t.square||slider?.color!==side||slider?.type!==m.piece){ok=false;break}
   const hit=a.moves({verbose:true}).find(q=>q.from===m.to&&q.to===t.square&&q.captured===t.type);
   if(!hit){ok=false;break}
   const [g,gl]=branch(a,al,hit);let gain=value(g,side)-base;
   if(gain<1||end(g,gl)==='draw'){ok=false;break}
   const oppMoves=end(g,gl)?[]:g.moves({verbose:true});
   if(oppMoves.some(q=>q.san.endsWith('#'))){ok=false;break}
   for(const q of oppMoves.filter(q=>q.to===t.square&&q.captured===m.piece)){
    if(++branches>768)return {status:'abstained',valid:[]};
    const [h,hl]=branch(g,gl,q);gain=Math.min(gain,value(h,side)-base);
    if(gain<1||end(h,hl)){ok=false;break}
   }
   if(!ok)break;minimum=Math.min(minimum,gain*100);
  }
  if(ok)valid.push([U(m),minimum]);
 }
 return {status:'exact-enumeration',valid:valid.sort((a,b)=>a[0].localeCompare(b[0]))};
}
const fixtures={
 bishopQueen:'8/8/5q2/4k3/8/2P1B3/7P/7K w - - 0 1',
 bishopRook:'8/8/5r2/4k3/8/2P1B3/7P/7K w - - 0 1',
 bishopMinor:'8/8/5n2/4k3/8/2P1B3/7P/7K w - - 0 1',
 rookQueen:'8/8/4q3/4k3/3R4/3P4/7P/7K w - - 0 1',
 queenFar:'4q3/8/8/4k3/8/3Q1P2/7P/7K w - - 0 1',
 queenRookFar:'4r3/8/8/4k3/8/3Q1P2/7P/7K w - - 0 1',
 queenLoss:'8/8/5q2/4k3/8/2P5/3Q3P/7K w - - 0 1',
 cap:'8/7k/8/Q1Q1Q1Q1/8/Q1Q1Q1Q1/8/K7 w - - 0 1',
 repeated:'8/8/5q2/4k3/8/2P1B3/7P/7K w - - 149 1'
};
const seen=new Set(),positives=[],negatives=[];let abstained=0,maxBranches=0,compared=0;
function check(fen,label){
 const a=proveCheckingKingSkewers({fen}),b=oracle(fen);const actual=a.solutions.map(q=>[q.uci,q.minimumNominalGainCp]).sort((x,y)=>x[0].localeCompare(y[0]));
 assert.equal(a.status,b.status,fen);assert.deepEqual(actual,b.valid,fen);
 seen.add(fen);compared++;maxBranches=Math.max(maxBranches,a.checkedBranches);
 if(a.status==='abstained')abstained++;else if(actual.length)positives.push({label,actual});else negatives.push(label);
}
for(const [name,fen] of Object.entries(fixtures))check(fen,name);
let seed=8675309;const rand=n=>{seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;return (seed>>>0)%n;};
function makeFen(pieces,side,half){
 const rows=[];for(let y=7;y>=0;y--){let row='',e=0;for(let x=0;x<8;x++){const p=pieces.get(sq(x,y));if(p){if(e)row+=e;e=0;row+=p;}else e++;}if(e)row+=e;rows.push(row)}
 return rows.join('/')+' '+side+' - - '+half+' 1'
}
let randomCount=0,attempts=0;
while(randomCount<240&&attempts++<3000){
 const c=rand(2)?'w':'b',pieces=new Map();
 function place(p){let x;do{x=S[rand(64)]}while(pieces.has(x)||p.toLowerCase()==='p'&&/[18]$/.test(x));pieces.set(x,p);}
 const color=(t,c)=>c==='w'?t.toUpperCase():t;
 place('K');place('k');place(color('brq'[rand(3)],c));place(color('nbrq'[rand(4)],opp(c)));
 for(let j=0,n=rand(4);j<n;j++)place(color('pnbrq'[rand(5)],rand(2)?c:opp(c)));
 const fen=makeFen(pieces,c,rand(12)===0?149:0);
 if(seen.has(fen))continue;
 try{const b=checkedBoard(fen);if(end(b,new Map([[key(b),1]])))continue;}catch{continue;}
 check(fen,'seeded-random-'+randomCount);randomCount++;
}
assert.equal(randomCount,240);assert.equal(seen.size,compared);
console.log(JSON.stringify({independentBoardOracleDistinctCases:compared,seededDistinct:randomCount,positiveCount:positives.length,negativeCount:negatives.length,abstained,maxBranches,positiveAuthored:positives.filter(x=>!x.label.startsWith('seeded')),randomPositives:positives.filter(x=>x.label.startsWith('seeded')).length,disagreements:0,engineCalls:0},null,2))

