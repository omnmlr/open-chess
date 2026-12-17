// Deterministic software acceptance trace; no live learner/account is used.
import {createConsumerLearning} from '../src/consumer-learning.mjs';
import {Chess} from 'chess.js';
let now=Date.UTC(2026,11,17);
const learning=createConsumerLearning({now:()=>now});
const reply=(step,action,extra={})=>learning.act({session:step.session,action,...extra});
const submit=(step,value)=>step.interaction.type==='choice'?reply(step,'answer',{answer:value}):reply(step,'move',{move:value});

let step=learning.start({mode:'beginner'});
const responses=['0','1','e2e4','e4d5','c3e4','d1h5','a1a6','a1e5','e1e2','e2e8','e1d1',
  '1','2','e1g1','a7a8q','e5d6','1','2','2','d4e5','g1f3','e4f6','g6g7','a6a7','e2e4','f1c4','d1h5','h5f7'];
const lessonTrace=[],game=new Chess();
for(const [i,move] of responses.entries()){
  const title=step.title;
  if(i===4){
    step=reply(step,'move',{move:'c3c4'});
    lessonTrace.push({title,attempt:'c3c4',feedback:step.feedback});
    step=reply(step,'hint');lessonTrace.push({title,hint:step.hint});
  }
  step=submit(step,move);
  lessonTrace.push({title,feedback:step.feedback});
  if(i>=24)for(const p of step.positions.slice(1))game.move(p.san);
  step=reply(step,'next');
}
const beginner={completed:step.progress.completed,evidence:step.evidence,
  guidedGame:{plies:game.history(),result:game.isCheckmate()?'checkmate':'incomplete',finalFen:game.fen(),scriptedBlack:true},lessonTrace};
const practiceId=learning.library({query:'Checkmate in one'}).items.find(x=>x.title==='Checkmate in one').exerciseId;
let practice=learning.start({mode:'practice',focus:'tactics',session:step.session,exerciseId:practiceId,timedSeconds:30});
now+=32_000;
practice=reply(practice,'move',{move:'b5c4'});
const firstMiss=practice.feedback;
practice=reply(practice,'hint');
const hint=practice.hint;
practice=reply(practice,'move',{move:'b5a6'});
const corrected=practice.feedback;
const finalEvidence=practice.evidence;
practice=reply(practice,'next');
const today=learning.plan({session:practice.session,minutes:15,focus:'tactics',days:7});
now+=86_400_001;
const tomorrow=learning.plan({session:practice.session,minutes:15,focus:'tactics'});
console.log(JSON.stringify({kind:'scripted-software-acceptance',beginner,
  practice:{firstMiss,hint,corrected,finalEvidence,today,tomorrow},
  limitation:'Scripted inputs and simulated clock: no actual learner, client UI, personal rating or learning efficacy claim.'},null,2));
