import {DEFAULT_POSITION} from 'chess.js';
import {findOpenings,lookupOpening} from './openings.mjs';
import {createReplay} from './rules.mjs';

export function exploreConsumerOpening(query){
  const {matches,source}=findOpenings({query,limit:5});
  if(!matches.length)throw new Error('No matching opening');
  const [selected,...others]=matches;
  const {eco,name,moves}=selected;
  const replay=createReplay(DEFAULT_POSITION);
  const positions=[{ply:0,fen:DEFAULT_POSITION,turn:'white'}];
  for(const move of moves){
    const played=replay.play(move);
    positions.push({ply:positions.length,fen:replay.board.fen(),san:played.san,
      turn:replay.board.turn()==='w'?'white':'black'});
  }
  const {continuations}=lookupOpening({moves,limit:5});
  const suggestions=others.map(({eco,name})=>({eco,name}));
  return {mode:'opening-reference',opening:{eco,name},positions,alternatives:continuations,suggestions,source,
    summary:`${name} (${eco}). Step through this verified legal opening reference. These are named lines, not Stockfish recommendations or move popularity.`};
}
