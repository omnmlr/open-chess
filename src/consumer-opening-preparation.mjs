import {DEFAULT_POSITION} from 'chess.js';
import {framePgn,parseFrame} from './history.mjs';
import {checkedPosition,boundedInteger} from './engine.mjs';
import {createReplay,repetitionKey} from './rules.mjs';
import {lookupOpening} from './openings.mjs';

export const OPENING_PREPARATION_LIMITS=Object.freeze({pgnBytes:64*1024,games:100,openingPlies:64,defaultOpeningPlies:32,
  branches:12,samplePlies:6});
export class OpeningPreparationError extends Error{
  constructor(code,message){super(message);this.name='OpeningPreparationError';this.code=code;}
}
const fail=(code,message)=>new OpeningPreparationError(code,message);
const normalizedPlayer=x=>typeof x==='string'?x.trim().toLowerCase():null;
const sideName=turn=>turn==='w'?'white':'black';
const epd=fen=>fen.split(' ').slice(0,4).join(' ');
const emptyOutcomes=()=>({wins:0,draws:0,losses:0});
const resultFor=(result,side)=>result==='1/2-1/2'?'draws':result===(side==='white'?'1-0':'0-1')?'wins':'losses';
const outcomeSummary=counts=>{
  const n=counts.wins+counts.draws+counts.losses;
  return {...counts,games:n,observedScore:n?(counts.wins+counts.draws/2)/n:null,perspective:'root-side-to-move'};
};
function replayLine(fen,prefix,source){
  const replay=createReplay(fen);for(const move of prefix)replay.play(move);
  const moves=[];
  for(const row of source.slice(0,OPENING_PREPARATION_LIMITS.samplePlies)){
    if(replay.terminal())break;
    const a=replay.play(row.uci);moves.push({uci:row.uci,san:a.san});
  }
  return moves;
}

/**
 * Analyze observed continuations in supplied completed games from one exact
 * opening position. Four FEN fields include turn, castling and legally
 * available en passant; game-clock counters are irrelevant to early opening
 * move-order matching. Historical move frequency and outcomes are descriptive.
 * No game identities, raw headers, private comments, or arbitrary URLs leave
 * this function; no database, provider/network calls or engine searches.
 */
export function prepareOpeningFromGames(input){
  if(input?.permitted!==true)throw fail('not_permitted','Opening preparation uses permitted completed games and offline study only.');
  const {pgn,fen=DEFAULT_POSITION,moves=[],player,playerColor='both',onTurn='any',
    maxOpeningPlies=OPENING_PREPARATION_LIMITS.defaultOpeningPlies,limit=8}=input;
  if(typeof pgn!=='string'||!pgn.trim()||Buffer.byteLength(pgn)>OPENING_PREPARATION_LIMITS.pgnBytes)
    throw fail('invalid_pgn','Provide up to 64 KiB of completed standard-chess PGN records.');
  boundedInteger(maxOpeningPlies,'maxOpeningPlies',1,OPENING_PREPARATION_LIMITS.openingPlies);
  boundedInteger(limit,'limit',1,OPENING_PREPARATION_LIMITS.branches);
  if(typeof player!=='undefined'&&(typeof player!=='string'||!player.trim()||player.length>128||/[\p{Cc}\p{Cf}]/u.test(player)))
    throw fail('invalid_player','Provide an exact PGN player name to filter historical games.');
  const who=normalizedPlayer(player);
  if(!['white','black','both'].includes(playerColor)||!['any','player','opponent'].includes(onTurn)||
    (!who&&(playerColor!=='both'||onTurn!=='any')))throw fail('invalid_filter','Player color and mover filters require a player name.');
  if(!Array.isArray(moves)||moves.length>OPENING_PREPARATION_LIMITS.openingPlies)
    throw fail('invalid_position','Provide a legal opening history of at most 64 moves.');
  let root;
  try{root=checkedPosition(fen,moves);}catch{throw fail('invalid_position','Provide a legal standard-chess starting board and chronological opening moves.');}
  if(root.terminal())throw fail('terminal_position','Choose an active opening position, not a finished game.');
  const target=repetitionKey(root.board),turn=sideName(root.board.turn());
  const named=lookupOpening({fen:root.start,moves,limit:12});
  let frames;
  try{frames=framePgn(pgn);}catch{throw fail('invalid_pgn','The supplied historical PGN could not be parsed.');}
  if(!frames.length||frames.length>OPENING_PREPARATION_LIMITS.games)
    throw fail('too_many_games','Provide one to one hundred completed-game PGN records per request.');
  const coverage={inputRecords:frames.length,invalidRecords:0,unfinishedRecords:0,nonstandardStarts:0,duplicateRecords:0,
    excludedByPlayer:0,eligibleGames:0,positionMatched:0,matchedWithoutContinuation:0,withContinuation:0,
    sameRecordedPath:0,differentRecordedPath:0,fenOnlyMatch:0,maxOpeningPlies,oneFirstVisitPerGame:true};
  const seen=new Set(),branches=new Map(),allOutcomes=emptyOutcomes();
  const knownPath=root.start===DEFAULT_POSITION;
  for(const frame of frames){
    let game;
    try{game=parseFrame(frame);}catch{coverage.invalidRecords++;continue;}
    if(!game.complete){coverage.unfinishedRecords++;continue;}
    if(game.startFen!==DEFAULT_POSITION){coverage.nonstandardStarts++;continue;}
    if(seen.has(game.id)){coverage.duplicateRecords++;continue;}
    seen.add(game.id);
    if(who){
      const w=normalizedPlayer(game.headers.White)===who,b=normalizedPlayer(game.headers.Black)===who;
      if(w===b){coverage.excludedByPlayer++;continue;}
      const selectedColor=w?'white':'black';
      if((playerColor!=='both'&&selectedColor!==playerColor)||
        (onTurn==='player'&&selectedColor!==turn)||(onTurn==='opponent'&&selectedColor===turn)){
        coverage.excludedByPlayer++;continue;
      }
    }
    coverage.eligibleGames++;
    const horizon=Math.min(maxOpeningPlies,game.plies.length);
    let first=null;
    // At the horizon we can match a board but cannot infer its next move.
    for(let ply=0;ply<=horizon;ply++){
      const at=ply===0?game.startFen:game.plies[ply-1].after;
      if(epd(at)===target){first=ply;break;}
    }
    if(first===null)continue;
    coverage.positionMatched++;
    const pathKind=!knownPath?'fen-only':first===moves.length&&game.plies.slice(0,first).every((m,i)=>m.uci===moves[i])?'same-path':'different-path';
    if(pathKind==='same-path')coverage.sameRecordedPath++;
    else if(pathKind==='different-path')coverage.differentRecordedPath++;
    else coverage.fenOnlyMatch++;
    if(first>=horizon){coverage.matchedWithoutContinuation++;continue;}
    const next=game.plies[first];
    // The exact query board includes its own repetition/clock history. Only
    // expose lines whose replay is legal in that history; historical outcomes
    // remain from the original completed record, never this hypothetical replay.
    let line;
    try{line=replayLine(root.start,moves,game.plies.slice(first));}
    catch{coverage.matchedWithoutContinuation++;continue;}
    if(!line.length){coverage.matchedWithoutContinuation++;continue;}
    coverage.withContinuation++;
    const result=resultFor(game.result,turn);allOutcomes[result]++;
    if(!branches.has(next.uci))branches.set(next.uci,{uci:next.uci,san:line[0].san,games:0,outcomes:emptyOutcomes(),
      pathCounts:{same:0,different:0,fenOnly:0},firstObservedPly:first,examples:[]});
    const branch=branches.get(next.uci);branch.games++;branch.outcomes[result]++;
    const flag=pathKind==='same-path'?'same':pathKind==='different-path'?'different':'fenOnly';branch.pathCounts[flag]++;
    branch.firstObservedPly=Math.min(branch.firstObservedPly,first);
    if(branch.examples.length<2)branch.examples.push({originalPositionPly:first,moves:line,observedGameOutcome:result==='losses'?'loss':result.slice(0,-1),
      path:pathKind,source:'supplied completed-game record (replayed legal prefix, not predicted outcome)'});
  }
  const ordered=[...branches.values()].sort((a,b)=>b.games-a.games||a.uci.localeCompare(b.uci,'en'));
  const corpusMoves=new Map(named.continuations.map(x=>[x.uci,x]));
  const observedContinuations=ordered.slice(0,limit).map(b=>({...b,frequency:b.games/coverage.withContinuation,
    outcomes:outcomeSummary(b.outcomes),namedReference:corpusMoves.get(b.uci)??null}));
  const unseenNamedContinuations=named.continuations.filter(x=>!branches.has(x.uci)).map(x=>({...x,
    evidence:'Named reference; not observed among these supplied matching records, not proof of novelty.'}));
  return {kind:'opening-preparation',position:{fen:root.board.fen(),epd:target,turn},
    filter:{playerSpecified:!!who,playerColor,onTurn},coverage,observedContinuations,distinctObservedContinuations:branches.size,
    omittedObservedContinuations:Math.max(0,branches.size-limit),allContinuationResults:outcomeSummary(allOutcomes),
    namedOpening:named.named?.primary??null,namedAliases:named.named?.aliases.slice(0,4)??[],namedSource:named.source,
    unseenNamedContinuations,namedContinuationCoverage:{displayed:named.continuations.length,omitted:named.omittedContinuations},summary:coverage.withContinuation?
      `Found ${coverage.withContinuation} eligible completed games with a recorded next move from this exact position (${coverage.differentRecordedPath} position ${coverage.differentRecordedPath===1?'match used':'matches used'} a different move order). The most frequent observed continuation is ${ordered[0].san} (${ordered[0].games}/${coverage.withContinuation}).`:
      'No eligible completed game supplied a recorded next move from this exact position within the opening horizon.',
    limitations:'Frequencies and outcomes describe only this supplied sample, with potentially mixed rating and time-control conditions. The original game result does not establish which opening move caused it. Same-position matches respect turn, castling and legal en passant; counters are ignored. Named lines are a separate reference, not frequencies or engine recommendations. Legal replay and a recorded result do not independently authenticate game identities or source provenance.'};
}
