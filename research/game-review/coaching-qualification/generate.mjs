/* All game sequences, names and timing traces were authored for controlled
 * validation on 2026-12-19, independent of Dzyu, books and repository fixtures.
 * They aren't actual human games. No provider or opening rating evidence. */
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const req=createRequire(process.env.CHECKOUT?new URL('file://'+process.env.CHECKOUT.replace(/\/$/,'')+'/package.json'):new URL('../../../package.json',import.meta.url));
const {Chess,DEFAULT_POSITION}=req('chess.js');
const specs=JSON.parse(readFileSync(new URL('./fixtures/specs.json',import.meta.url),'utf8'));
const fmt=s=>Math.floor(s/3600)+':'+String(Math.floor(s/60)%60).padStart(2,'0')+':'+String(s%60).padStart(2,'0');
const bundle={};
const records=[];
for(const [i,s] of specs.entries()){
 const target=s.target==='w',white=target?s.cohort:'SyntheticOpponent'+s.id,black=target?'SyntheticOpponent'+s.id:s.cohort;
 const b=new Chess(s.fen??DEFAULT_POSITION),initial=b.fen(),tokens=[],roots=[];let own=0,other=0;
 for(const san of s.moves){
   if(b.isGameOver())throw Error(s.id+': move after terminal position');
   const before=b.fen(),turn=b.turn(),number=Number(before.split(' ').at(-1));
   const legal=b.moves(),m=b.move(san,{strict:true});
   const clock=turn===s.target?s.ownClock[own++]:Math.max(0,s.control[0]-5*(++other));
   if(typeof clock!=='number'&&clock!==null)throw Error(s.id+': missing clock specification');
   tokens.push(number+(turn==='w'?'.':'...'),m.san,...(clock!==null?['{[%clk '+fmt(clock)+']}']:[]));
   roots.push({ply:roots.length+1,turn,san:m.san,fen:before,legalCount:legal.length,immediateMates:legal.filter(x=>x.endsWith('#')),after:b.fen(),clock});
 }
 if(own!==s.ownClock.length)throw Error(s.id+': wrong clock count');
 if(s.termination==='time-forfeit'&&(b.turn()!==s.target||b.isGameOver()))throw Error(s.id+': invalid controlled flag');
 if(s.termination==='checkmate'&&!b.isCheckmate())throw Error(s.id+': missing checkmate');
 const headers={Event:'Independent authored coaching fixture '+s.id,Site:'Offline synthetic',Date:s.date,UTCDate:s.date,UTCTime:'12:00:00',Round:String(i+1),White:white,Black:black,WhiteElo:'1500',BlackElo:'1500',Result:s.result,TimeControl:s.control.join('+'),Termination:s.termination==='time-forfeit'?'Time forfeit':s.termination==='checkmate'?'Normal':'Adjudication',...(s.fen?{SetUp:'1',FEN:initial}:{})};
 const pgn=Object.entries(headers).map(([k,v])=>'['+k+' "'+v+'"]').join('\n')+'\n\n'+tokens.join(' ')+' '+s.result+'\n';
 records.push({...s,white,black,startFen:initial,endFen:b.fen(),roots,sha256:createHash('sha256').update(pgn).digest('hex')});
 bundle[s.cohort]??=[];bundle[s.cohort].push(pgn);writeFileSync(new URL('./fixtures/'+s.id+'.pgn',import.meta.url),pgn);
}
for(const [key,gs] of Object.entries(bundle))writeFileSync(new URL('./fixtures/'+key+'.pgn',import.meta.url),gs.join('\n'));
writeFileSync(new URL('./fixtures/manifest.json',import.meta.url),JSON.stringify({provenance:'Original authored offline synthetic positions and legal continuations with fabricated timing specifically for controlled tests. Not real human data, rating claims, or population evidence. No external source or book.',count:records.length,records},null,2)+'\n');
console.log('Authored '+records.length+' completed games, '+Object.keys(bundle).length+' distinct synthetic player cohorts; verified move legality and flags.');
