/*
 * Controlled contrasting profiles, not a trial of educational benefit.
 * Expected first actions are explicit profile design requirements; this checks
 * that selection honors them, not that the selected activities improve chess.
 */
import {planCurriculum} from '../src/curriculum-plan.mjs';
const now=Date.parse('2026-12-17T12:00:00Z'), day=86400000;
const item=(id,skill,kind,difficulty,minutes)=>({id,skill,family:id,kind,difficulty,minutes});
const items=[
 item('01-legal','legal-move','diagnostic',1,3),item('02-mate','mate','diagnostic',1,4),
 item('03-guide','mate','guided-practice',1,5),item('04-calc','calculation','independent-practice',3,5),
 item('05-rook','endgame','independent-practice',2,5),item('06-repertoire','repertoire','independent-practice',3,5),
 item('07-old-a','mate','independent-practice',2,5),item('08-old-b','mate','independent-practice',2,5)
];
const row=(skill,misses,evaluated,candidates=evaluated)=>({skill,detectorVersion:'fixture',settingsHash:'frozen',condition:'uncued',
 firstEligible:{misses,evaluated,candidates,interval:{lower:misses / evaluated * .65}}});
const profiles=[
 {name:'novice with no usable history',level:'novice',goal:'beginner',expected:'01-legal'},
 {name:'repeated hints on independent work',goal:'tactics',expected:'03-guide',attempts:['07-old-a','08-old-b'].map(itemId=>({itemId,occurredAt:now-day/2,result:'correct',hintsUsed:2}))},
 {name:'advanced repertoire research request',goal:'opening',level:'advanced',expected:'06-repertoire'},
 {name:'audited endgame signal, ambiguous mate sample',goal:'balanced',strata:[row('mate',7,9,20),row('endgame',6,14,17)],expected:'05-rook'}
];
const methods=['fixed','miss-frequency','adaptive'];
const results=profiles.map(({name,expected,strata=[],...input})=>({name,expected,firstItems:Object.fromEntries(methods.map(strategy=>{
 const p=planCurriculum({items,minutes:5,now,strategy,assessment:{modelVersion:'evidence-v1',scopeId:null,strata},...input});
 return [strategy,p.activities[0]?.itemId??null];
}))}));
console.log(JSON.stringify({what:'Requirements behavioral checks; not validation of learning outcomes or suitability in a real population.',
 results, matches:Object.fromEntries(methods.map(strategy=>[strategy,results.filter(r=>r.firstItems[strategy]===r.expected).length]))},null,2));
