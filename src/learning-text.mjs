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
   lines.push('Submit their actual choice text or exact choice ID using action:answer. Do not replace an unlisted answer with a listed one.');
 }else if(interaction?.type==='move')lines.push('Ask the learner for their move. Submit a board move as exact UCI using action:move, or submit the learner’s typed move notation using action:answer. Do not choose the move for them.');
 else if(interaction?.type==='next')lines.push('A response has been recorded. Use the latest returned continuation (or saved-session version) with action:next to retrieve the next step when the learner is ready.');
 if(interaction?.canHint)lines.push('A hint may be requested using action:hint; do not expose an answer.');
 if(interaction?.canSkip)lines.push('The learner may skip using action:skip.');
 if(r.timing)lines.push(`Practice target ${r.timing.targetSeconds}s; service-observed elapsed ${r.timing.elapsedSeconds}s${r.timing.expired?' (target elapsed)':''}. ${r.timing.interpretation??'Includes tool/network time; not a player-speed measure.'} Late correct answers remain legal and graded by the same rules.`);
 if(r.evidence?.withheld)lines.push('Do not reveal grading or give unsolicited hints during this diagnostic.');
 if(interaction?.type==='complete')lines.push(...(r.nextSteps??[]));
 if(includeContinuation&&r.session)lines.push('For the assistant only: preserve this opaque learning continuation exactly for the next tool call; do not display it to the learner.\n'+r.session);
 return [...new Set(lines.filter(Boolean))].join('\n');
}

export function trainingPlanText(r){
 const days=Array.isArray(r.week)&&r.week.length?r.week:null;
 const build=compact=>{
  const out=[r.summary,'Start an exercise with its exact options, reusing the valid learning continuation or current saved-session version where applicable. Time targets are adjustable and include no claim of player-speed calibration.'];
  const activity=a=>[a.title+' · '+a.plannedMinutes+' min.'+(compact?'':' '+a.reason),
   a.practiceTiming?.mode==='timed'?`Target ${a.practiceTiming.targetSeconds}s; reserve ${a.practiceTiming.reviewSeconds}s for review.`:
     a.practiceTiming?.mode==='untimed'?'Guided, untimed.':null,
   a.startArguments?'Start: '+JSON.stringify(a.startArguments):null].filter(Boolean).join(' ');
  const timing=p=>p?`Timed targets ${p.attemptTargetSeconds}s; review reserve ${p.reservedReviewSeconds}s; untimed instruction/review ${p.untimedInstructionAndReviewSeconds}s; unallocated ${p.unallocatedSeconds}s.`:null;
  if(days){
   for(const day of days){
    out.push(`${day.date}: ${day.plannedMinutes} minutes planned; ${day.unfilledMinutes??0} minutes unfilled.`,timing(day.timePressureSummary));
    for(const a of day.activities??[])out.push(activity(a));
   }
  }else{
   out.push(timing(r.timePressureSummary));
   for(const a of r.activities??[])out.push(activity(a));
  }
  if(compact)out.push('Detailed activity reasons are omitted in the compact weekly text; request an individual day for details.');
  out.push(r.limitations);
  return out.filter(Boolean).join('\n');
 };
 const full=build(false);
 return full.length<=23_500?full:build(true);
}
