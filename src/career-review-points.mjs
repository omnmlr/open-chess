import {Chess} from 'chess.js';
import {careerClockRows,careerTimeControl} from './career-clocks.mjs';
import {longThinkContext,practicalDeterioration} from './career-coaching-evidence.mjs';
import {lichessPositionUrl} from './premium-game-review.mjs';

// Only canonical identifiers supplied by the public adapters. Never follow
// URLs in PGN headers, even if the source tags look authoritative.
export function sourceGameUrl(source,id){
  if(source==='lichess'&&typeof id==='string'&&/^[A-Za-z0-9]{8}$/.test(id))return 'https://lichess.org/'+id;
  if(source==='chess.com'&&typeof id==='string'&&/^(live|daily)\/[0-9]{1,20}$/.test(id))return 'https://www.chess.com/game/'+id;
  return null;
}
const names={p:'pawn',r:'rook',b:'bishop',n:'knight',q:'queen',k:'king'};

// Describe a verifiable change, without treating a structural feature as a
// rule, a candidate as unique, or the game continuation as an engine line.
export function decisionFacts(game,ply){
  const m=game.plies[ply-1],board=new Chess(m.before);
  const before=board.inCheck(),move=board.move(m.uci);
  const actualReply=game.plies[ply]?.san??null;
  let observation;
  if(board.isCheckmate())observation=move.san+' delivers checkmate.';
  else if(before)observation=move.san+' answers the check from '+(game.plies[ply-2]?.san??'the starting position')+'.';
  else if(move.promotion)observation='The pawn promotes to a '+names[move.promotion]+' on '+move.to+'.';
  else if(move.captured)observation=move.san+' takes a '+names[move.captured]+(move.isEnPassant()?' en passant.':' on '+move.to+'.');
  else if(move.isKingsideCastle()||move.isQueensideCastle())observation='Castling moves the king to '+move.to+' and brings the rook to '+(move.isKingsideCastle()?'f':'d')+move.to[1]+'.';
  else if(board.inCheck())observation=move.san+' gives check. The reply must get the king out of check.';
  else{
    const piece=names[move.piece];
    // Geometric attacks need not be legal captures, e.g. a pinned piece.
    const targets=board.board().flat().filter(p=>p&&p.color!==move.color&&board.attackers(p.square,move.color).includes(move.to));
    const target=targets.find(p=>p.type==='q')??targets[0];
    observation=target?'From '+move.to+' the '+piece+' attacks the '+names[target.type]+' on '+target.square+'. Check pins and recaptures before counting material.':
      'Moving the '+piece+' from '+move.from+' to '+move.to+' changes which squares it covers. Compare the replies from this board.';
  }
  const clock=careerClockRows(game,move.color).find(x=>x.ply===ply);
  const control=careerTimeControl(game.headers.TimeControl);
  return {previous:game.plies[ply-2]?.san??null,actualReply,observation,
    clock:clock?{elapsedSeconds:clock.elapsed,remainingBefore:clock.remainingBefore,incrementSeconds:control.increment,
      remainingAfter:clock.elapsed===null?null:m.clockSeconds}:null};
}

// Adjust the invitation to calculate, never the evidence standard. This
// optional starting prompt is not an Elo conversion or a difficulty model.
function prompt(rating){
  if(rating!=null&&rating<1200)return 'Try one move. What check or capture would you worry about in reply?';
  if(rating!=null&&rating>=1800)return 'Compare two candidates against the strongest defense. Which resulting position would you prefer and why?';
  return 'Choose a move and predict a reply. What would you try if that reply works?';
}

export function reviewPoints(rows,evidence,games){
  const opportunities=[],strengths=[];
  for(const row of rows){
    // One early, consequential decision per game. Later problems after
    // an already large disadvantage do not crowd out a real turning point.
    const moves=(evidence.get(row.id)??[]).filter(m=>!m.finalPosition).sort((a,b)=>a.ply-b.ply);
    const loss=m=>practicalDeterioration(m)||m.immediateDefenseFailure;
    const change=moves.find(loss);
    const mate=moves.find(m=>m.mateInOneOpportunity&&!m.mateInOneHandled);
    if(change||mate)opportunities.push({row,m:change??mate,kind:change?'review':'optional-mating-exercise'});
    for(const m of moves){
      if(loss(m)||m.legalMoves===1||m.mateInOneOpportunity&&!m.mateInOneHandled)continue;
      const context=longThinkContext(m);
      if(context.demonstratedStrength){
        const elapsed=row.clocks.find(c=>c.ply===m.ply)?.elapsed;
        strengths.push({row,m,kind:'credit',elapsed,context});
      }
    }
  }
  opportunities.sort((a,b)=>Number(!practicalDeterioration(a.m))-Number(!practicalDeterioration(b.m))||(b.row.at??0)-(a.row.at??0));
  strengths.sort((a,b)=>(b.elapsed??-1)-(a.elapsed??-1));
  return [...opportunities.slice(0,2),...strengths.slice(0,1)].map(({row,m,kind,context})=>{
    const game=games.get(row.id);
    const facts=decisionFacts(game,m.ply);
    return {kind,gameId:row.id,ply:m.ply,positionFen:m.fen,exactPositionLichessUrl:lichessPositionUrl(m.fen),
      completedSourceGameUrl:sourceGameUrl(game.source,game.sourceId),played:m.playedSan,playedUci:m.playedUci,
      source:row.source,timeClass:row.timeClass,ratingSnapshot:row.rating,prompt:prompt(row.rating),...facts,
      estimates:{perspective:'player',bestCp:m.bestCp,bestMate:m.bestMate,playedCp:m.playedCp,playedMate:m.playedMate},
      finding:kind==='credit'?context.outcome:kind==='optional-mating-exercise'?'immediate-mate-available':
        m.immediateDefenseFailure?'avoidable-mate-in-one':'sampled-deterioration'};
  });
}
