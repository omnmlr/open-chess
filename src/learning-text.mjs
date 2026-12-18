import {Chess} from 'chess.js';

function textBoard(fen){
 try{
  const board=new Chess(fen);
  const ranks=board.board().map((row,i)=>String(8-i)+' '+row.map(p=>p?(p.color==='w'?p.type.toUpperCase():p.type):'.').join(' '));
  return ['Text board for a host without custom UI (show when it helps; white uppercase, black lowercase; K king, Q queen, R rook, B bishop, N knight, P pawn):',...ranks,'  a b c d e f g h'].join('\n');
 }catch{return null;}
}

// The same answer-hidden, service-validated step is available to hosts that
// cannot render MCP Apps or consume structuredContent.
export function learningStepText(r,{includeContinuation=false}={}){
 const lines=[r.title,r.goal,r.summary,r.feedback?.message,r.hint?.text].filter(x=>typeof x==='string'&&x.length);
 const position=r.positions?.at(-1);
 if(typeof position?.fen==='string'){
   lines.push('Current legal board FEN: '+position.fen+' · '+position.turn+' to move.');
   const diagram=textBoard(position.fen);if(diagram)lines.push(diagram);
 }
 const played=(r.positions??[]).slice(1).filter(x=>typeof x.san==='string').map(x=>x.san);
 if(played.length)lines.push('Moves already played in this exercise: '+played.join(' ')+'.');
 const interaction=r.interaction;
 if(interaction?.type==='choice'){
   lines.push('Ask the learner to choose; do not select the answer for them.');
   for(const c of interaction.choices??[])lines.push('Choice '+c.id+': '+c.label);
   lines.push('Submit their chosen ID using action:answer.');
 }else if(interaction?.type==='move')lines.push('Ask the learner for their move, then submit it using action:move and the exact UCI coordinate move. Translate ordinary notation from the supplied legal board; do not play for them.');
 else if(interaction?.type==='next')lines.push('Advance with action:next only when the learner is ready.');
 if(interaction?.canHint)lines.push('A hint may be requested using action:hint; do not expose an answer.');
 if(interaction?.canSkip)lines.push('The learner may skip using action:skip.');
 if(r.evidence?.withheld)lines.push('Do not reveal grading or give unsolicited hints during this diagnostic.');
 if(interaction?.type==='complete')lines.push(...(r.nextSteps??[]));
 if(includeContinuation&&r.session)lines.push('For the assistant only: preserve this opaque learning continuation exactly for the next tool call; do not display it to the learner.\n'+r.session);
 return [...new Set(lines.filter(Boolean))].join('\n');
}
