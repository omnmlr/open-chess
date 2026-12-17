import {DEFAULT_POSITION} from 'chess.js';
import {identifyOpening} from './openings.mjs';
import {archivePlayedTime} from './archive-index.mjs';
import {filteredGames} from './store.mjs';

const playerKey=s=>typeof s==='string'?s.trim().toLowerCase():null;
const norm=s=>s?.normalize('NFKD').replace(/\p{M}/gu,'').trim().toLowerCase();
const outcomes=()=>({wins:0,draws:0,losses:0});
const sort=(a,b)=>b.games-a.games||a.name.localeCompare(b.name,'en');
const rangeMs=(d,end)=>d===undefined?undefined:Date.parse(d+(end?'T23:59:59.999Z':'T00:00:00.000Z'));
export function openingReview(db,{player,source,timeControl,rated,query,fromDate,throughDate,color='both',limit=60,examples=10}){
  const who=playerKey(player);
  if(!who||!['pgn','lichess','chess.com'].includes(source)||!norm(timeControl)||
    ![true,false,null].includes(rated)||!['both','white','black'].includes(color)||
    !Number.isInteger(limit)||limit<1||limit>150||!Number.isInteger(examples)||examples<0||examples>15)
    throw new TypeError('Select one player, platform, time control, rated state and bounded completed-game sample.');
  const needle=norm(query);
  if(query!==undefined&&(!needle||query.length>120||/[\p{Cc}\p{Cf}]/u.test(query)))throw new TypeError('Enter a plain opening name or ECO code.');
  const lo=rangeMs(fromDate,false),hi=rangeMs(throughDate,true);
  if(lo!==undefined&&!Number.isFinite(lo)||hi!==undefined&&!Number.isFinite(hi)||lo!==undefined&&hi!==undefined&&hi<lo)
    throw new TypeError('Provide an ordered, valid UTC date range.');
  const games=filteredGames(db,{player,source,timeControl,rated,complete:true,playerColor:color==='both'?undefined:color,limit:limit+1,fromEpoch:lo,throughEpoch:hi});
  const all={white:outcomes(),black:outcomes()}, matched={white:outcomes(),black:outcomes()};
  const groups=new Map(), examplesOut=[];
  const coverage={scanned:0,classified:0,unclassified:0,nonStandardStart:0,ambiguousPlayer:0,
    cappedAt:limit,moreGamesInScope:games.length>limit,pliesPerGame:32};
  let corpus;
  for(const g of games.slice(0,limit)){
    coverage.scanned++;
    const w=playerKey(g.headers.White)===who, b=playerKey(g.headers.Black)===who;
    if(w===b){coverage.ambiguousPlayer++;continue;}
    const side=w?'white':'black';
    const result=g.result==='1/2-1/2'?'draws':g.result===(w?'1-0':'0-1')?'wins':'losses';
    all[side][result]++;
    if(g.startFen!==DEFAULT_POSITION){coverage.nonStandardStart++;continue;}
    const row=identifyOpening({moves:g.plies.slice(0,32).map(x=>x.uci),fen:g.startFen});
    corpus??=row.source;
    const latest=row.latest;
    if(!latest){coverage.unclassified++;continue;}
    coverage.classified++;
    const hits=[latest.primary,...latest.aliases].filter(x=>!needle||norm(x.name).includes(needle)||norm(x.eco)===needle);
    if(!hits.length)continue;
    const primary=hits[0];
    matched[side][result]++;
    const key=JSON.stringify([primary.eco,primary.name]);
    if(!groups.has(key))groups.set(key,{eco:primary.eco,name:primary.name,games:0,white:outcomes(),black:outcomes()});
    const acc=groups.get(key);acc.games++;acc[side][result]++;
    if(examplesOut.length<examples)examplesOut.push({gameId:g.id,playedAt:archivePlayedTime(g),side,result,
      opening:{eco:primary.eco,name:primary.name,recognizedPly:latest.ply},lastReviewedPly:Math.min(g.plies.length,32)});
  }
  return {pool:{source,timeControl,rated},query:query??null,color,coverage,allResultsByColor:all,matchingResultsByColor:matched,
    openings:[...groups.values()].sort(sort).slice(0,20),hiddenOpeningGroups:Math.max(0,groups.size-20),games:examplesOut,
    corpus:corpus??null,boundary:'Latest named position found in an initial legal game prefix, after taking a capped sample of the selected pool and color. Labels can depend on transpositions and corpus coverage. Losses do not establish that the opening caused them; no behavioral or rating inference.'};
}
