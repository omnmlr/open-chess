import {careerClockRows} from './career-clocks.mjs';

// Preserve a neutral interior decision. Use another slot to investigate a
// forcing sequence, including the move BEFORE an actual forcing reply. This
// is retrospective sampling only. Never put that reply in the engine root.
export function selectDecisions(game,turn,own,n,{flag=false,focused=false}={}){
  if(n<=0)return [];
  if(n>=own.length)return own.slice();
  if(focused)return n===1?[own[Math.floor(own.length/2)]]:
    Array.from({length:n},(_,i)=>own[Math.round(i*(own.length-1)/(n-1))]);
  const picked=new Set();
  const add=move=>{if(move&&picked.size<n)picked.add(move);};
  const clocks=new Map(careerClockRows(game,turn).map(c=>[c.ply,c.elapsed]));
  const longest=own.reduce((a,b)=>(clocks.get(b.ply)??0)>(clocks.get(a?.ply)??0)?b:a,null);
  const weight=m=>{
    const prior=game.plies[m.ply-2]?.san??'',reply=game.plies[m.ply]?.san??'';
    return 10*Number(reply.endsWith('#'))+5*Number(/[+=]/.test(reply))+
      4*Number(prior.endsWith('+'))+3*Number(reply.includes('x'))+
      2*Number(prior.includes('x'))+Number(/[+=#]/.test(m.san));
  };
  if(flag)add(own.at(-1));
  if(n>=3)add(own[Math.floor(own.length/2)]);
  if(n>=2)add(longest);
  // Prefer the earlier of equally salient events, including a refutation
  // that the opponent actually played. No engine judgment is implied.
  let candidate=null,best=0;
  for(const move of own){
    if(picked.has(move))continue;
    const score=weight(move);
    if(score>best){candidate=move;best=score;}
  }
  add(candidate);
  // In quiet games cover the timeline, avoiding an automatic first-ply
  // sample and not crowding out a later decision.
  for(let i=0;i<n;i++)add(own[Math.floor((i+.5)*own.length/n)]);
  return [...picked].sort((a,b)=>a.ply-b.ply);
}
