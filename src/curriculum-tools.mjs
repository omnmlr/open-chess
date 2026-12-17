import {z} from 'zod';
import {summarizeEvidence} from './evidence-model.mjs';
import * as ledger from './evidence-storage.mjs';
import {curriculumCatalog} from './curriculum-bank.mjs';
import {planCurriculum} from './curriculum-plan.mjs';
import {getTrainingReview} from './training-evidence.mjs';
import {PublicMcpError} from './mcp.mjs';

const skillKeys={mate:['immediate-mate'],defense:['safe-check-evasion'],'legal-move':[],endgame:[]};
const poolFields={player:z.string().trim().min(1).max(80),source:z.enum(['pgn','lichess','chess.com']),timeControl:z.string().max(80).min(1),rated:z.boolean().nullable()};
export const curriculumOptions={
  level:z.enum(['beginner','novice','intermediate','advanced']).optional(),
  goal:z.enum(['balanced','beginner','tactics','calculation','opening','strategy','endgame','defense','tournament']).optional(),
  minutes:z.number().int().min(1).max(120).optional(),
};

export function loadCurriculum(db,scope,opts={}){
  const level=opts.level==='beginner'?'novice':opts.level??'intermediate';
  const history=ledger.loadScopedEvidence(db,scope);
  if(history.omitted.assignments||history.omitted.attempts)throw new PublicMcpError('Training history exceeds the bounded planner; no progression claim was inferred.');
  const audit=ledger.recentAudit(db,scope);
  const assessment=audit?{...summarizeEvidence({observations:audit.observations}),asOf:audit.createdAt}:undefined;
  const items=[...curriculumCatalog({track:'practice'}),...(opts.personalItems??[])];
  const planning=items.map(item=>({...item,
    skill:item.skill??item.motif,family:item.family??item.familyId,kind:item.kind??'independent-practice',
    difficulty:item.difficulty??({beginner:1,intermediate:2,advanced:3}[item.audience]??2),
    minutes:item.minutes??3,
    evidenceSkills:item.evidenceSkills??skillKeys[item.skill??item.motif]??[],
  }));
  const asOf=opts.now??Date.now();
  const attempts=history.attempts.map(a=>({...a,occurredAt:a.submittedAt??a.occurredAt,hintsUsed:a.cueVisible?1:0}));
  const eligibleIds=new Set(items.map(x=>x.id)),dueByItem=new Map();
  for(const a of history.assignments){
    if(!eligibleIds.has(a.item.id)||dueByItem.has(a.item.id))continue;
    dueByItem.set(a.item.id,getTrainingReview({attempts,positionKey:a.item.positionKey,playerScope:scope,now:asOf}).due);
  }
  let plan;
  try{
    plan=planCurriculum({items:planning,assessment,
      attempts,dueByItem,
      exposures:history.assignments.flatMap(a=>{
        const exposure={itemId:a.item.id,family:a.item.familyId,scopeId:scope};
        return [{...exposure,occurredAt:a.assignedAt,answerSeen:false},
          ...(a.answerAt?[{...exposure,occurredAt:a.answerAt,answerSeen:true}]:[]),
          ...(a.cueAt?[{...exposure,occurredAt:a.cueAt,cueSeen:true}]:[])];
      }),
      level,scopeId:scope,goal:opts.goal??'balanced',minutes:opts.minutes??20,now:asOf,
    });
  }catch(e){
    if(e instanceof TypeError||e instanceof RangeError)throw new PublicMcpError(e.message);
    throw e;
  }
  return {plan,history,items,auditId:audit?.id??null,auditCoverage:audit?.coverage??null};
}
export const personalize=items=>items.map(item=>({...item,skill:item.motif==='check-evasion-concedes-mate'?'defense':'mate',
        family:item.familyId??'personal-'+item.id,kind:'independent-practice',difficulty:2,minutes:3}));
export function curriculumTools({op,read,scopeFor,profile}){
 return {
  curriculum_plan:op('Plan a bounded local practice session from scoped evidence and explicit goals; does not reveal an assessment answer or promise improvement.',{...poolFields,...curriculumOptions},read((db,input)=>{
    const s=scopeFor(input.player,input.source,input.timeControl,input.rated);
    const audited=ledger.recentAudit(db,s);
    const personalItems=audited?personalize(profile(db,input.player,input.source,input.timeControl,10,input.rated,{persist:false}).catalog):[];
    const {plan,auditId,auditCoverage}=loadCurriculum(db,s,{...input,personalItems});
    const researchOptions=[];
    if(!plan.notices.goalAvailable&&input.goal==='opening')researchOptions.push({
      type:'ungraded',tool:'repertoire_list',then:'opening_lookup',
      purpose:'Check a known line by a different move order, then compare one alternative against the public named corpus.'
    });
    if(!plan.notices.goalAvailable&&input.goal==='strategy')researchOptions.push({
      type:'ungraded',tool:'positional_study_list',then:'positional_study_compare',
      purpose:'Compare two plausible candidate plans and check counterplay without claiming a unique strategic answer.'
    });
    const learnerPlan={...plan,activities:plan.activities.map(a=>['diagnostic','transfer','independent-practice','familiar-practice','delayed-review'].includes(a.activity)
      ? {activity:a.activity,difficulty:a.difficulty,plannedMinutes:a.plannedMinutes,reason:'Use one neutral position without revealing its theme.'}
      : a)};
    return {plan:learnerPlan,auditId,auditCoverage,researchOptions,scope:{source:input.source,timeControl:input.timeControl,rated:input.rated}};
  })),
 };
}
