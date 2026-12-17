import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { summarizeEvidence } from './evidence-model.mjs';
import * as ledger from './evidence-storage.mjs';
import * as policy from './training-evidence.mjs';
import {curriculumOptions,loadCurriculum,personalize} from './curriculum-tools.mjs';
import {curriculumSupports} from './curriculum-plan.mjs';
import {curriculumCatalog} from './curriculum-bank.mjs';
import { PublicMcpError } from './mcp.mjs';

const poolFields={player:z.string().trim().min(1).max(80),source:z.enum(['pgn','lichess','chess.com']),timeControl:z.string().max(80).min(1),rated:z.boolean().nullable()};
const utc=z.number().int().min(0).max(8_640_000_000_000_000);
const range=z.strictObject({from:utc,to:utc});
const id=z.uuid();
const move=z.string().regex(/^[a-h][1-8][a-h][1-8][qrbn]?$/);
const stop=message=>{throw new PublicMcpError(message);};
function keyOf(fen){return fen.split(' ').slice(0,4).join(' ');}
function asCatalogItem(item){
  return {...item,version:item.version??'direct-tactics-v1',goal:item.goal??(item.motif==='check-evasion-concedes-mate'?'avoid-mate':'mate'),
    // Relatedness is curator-supplied. Game positions have known game provenance
    // but unclassified family, so they cannot create positive novelty claims.
    familyId:item.familyId??null,sourceGroup:item.gameId??item.sourceGroup??null};
}
function exposure(a){
  return {assignmentId:a.id,playerScope:a.playerScope,positionKey:a.item.positionKey,
    familyId:a.item.familyId,sourceGroup:a.item.sourceGroup,occurredAt:a.assignedAt};
}
const dated=rows=>rows.map(a=>({...a,occurredAt:a.submittedAt??a.occurredAt}));
function publicAttempt(record,replayed){
  return {id:record.assignmentId,result:record.result,evidence:record.evidence,novelty:record.novelty,
    occurredAt:record.submittedAt??record.occurredAt,replayed};
}

export function evidenceTools({op,read,profile,scopeFor,starters,now=()=>Date.now()}){
 const scope=x=>scopeFor(x.player,x.source,x.timeControl,x.rated);
 const auditSchema={...poolFields,limit:z.number().int().min(1).max(30).optional(),windows:z.strictObject({earlier:range,recent:range}).optional()};
 function lookup(db,x){
   const s=scope(x), assignment=ledger.getAssignment(db,x.id,s);
   if(!assignment)stop('No assignment in this player and rating pool.');
   return {s,assignment};
 }
 return {
  coach_evidence:op('Audit a single named rating pool, with separate coverage, position and game metrics.',auditSchema,read((db,x)=>{
    if(x.windows){
      try{summarizeEvidence({observations:[],windows:x.windows});}catch(e){stop(e.message);}
    }
    const result=profile(db,x.player,x.source,x.timeControl,x.limit??10,x.rated);
    let report;
    try{report=summarizeEvidence({observations:result.evidence,windows:x.windows});}catch(e){stop(e.message);}
    const coverage={sampling:'latest-matching-completed-games',gameLimit:x.limit??10,games:result.games,examinedPlies:result.consideredPlies,skippedPlies:result.skippedPlies,abstainedChecks:result.abstainedChecks};
    const id=randomUUID(),createdAt=now();
    ledger.saveAudit(db,{id,scopeId:scope(x),createdAt,condition:result.pool,coverage,observations:result.evidence,...(x.windows?{windows:x.windows}:{})});
    return {id,conditions:result.pool,coverage,report};
  })),
  coach_evidence_latest:op('Retrieve the latest saved audit for the same player and pool.',poolFields,read((db,x)=>{
    const a=ledger.recentAudit(db,scope(x));
    return a?{id:a.id,createdAt:a.createdAt,conditions:a.condition,coverage:a.coverage,report:summarizeEvidence({observations:a.observations,windows:a.windows})}:null;
  })),
  training_assign:op('Issue a durable local exercise. Assessment hides the motif and solutions; ask for a practice or review if assistance is desired.',{...poolFields,mode:z.enum(['practice','review','assessment']).optional(),...curriculumOptions},read((db,x)=>{
    const s=scope(x), at=now(), mode=x.mode??'practice', prior=ledger.loadScopedEvidence(db,s);
    if(prior.pending){
      if(prior.pending.mode!==mode)stop('An unfinished assignment exists in this pool. Finish it or skip it first.');
      return {...policy.viewTrainingAssignment(prior.pending),resumed:true};
    }
    if(prior.omitted.assignments||prior.omitted.attempts)stop('History exceeds the bounded training selector; no novelty or schedule was inferred.');
    const planned=x.goal!==undefined||x.level!==undefined||x.minutes!==undefined;
    const recent=mode==='assessment'?null:profile(db,x.player,x.source,x.timeControl,10,x.rated);
    const gameItems=(recent?.catalog??[]).map(asCatalogItem), bank=starters.map(asCatalogItem);
    const seen=new Set(prior.assignments.map(a=>a.item.positionKey));
    let choices, hideMotif=false;
    if(mode==='review'){
      const unique=new Map(prior.assignments.map(a=>[a.item.positionKey,a.item]));
      choices=[...unique.values()].map(item=>({item,review:policy.getTrainingReview({attempts:dated(prior.attempts),positionKey:item.positionKey,playerScope:s,now:at})}))
        .filter(x=>x.review.due).sort((a,b)=>a.review.dueAt.localeCompare(b.review.dueAt)).map(x=>x.item);
    }else if(planned&&mode==='practice'){
      const personalItems=ledger.recentAudit(db,s)?personalize(gameItems):[];
      const {plan,items}=loadCurriculum(db,s,{...x,now:at,personalItems});
      const eligible=plan.activities.filter(a=>a.activity!=='delayed-review');
      choices=eligible.map(a=>items.find(item=>item.id===a.itemId)).filter(Boolean).map(asCatalogItem);
      hideMotif=!!eligible[0]&&['diagnostic','independent-practice','familiar-practice','transfer'].includes(eligible[0].activity);
    }else if(planned&&mode==='assessment'){
      const audience=x.level==='novice'?'beginner':x.level;
      choices=curriculumCatalog({track:'assessment',audience}).map(asCatalogItem)
        .filter(a=>curriculumSupports(x.goal??'balanced',a.skill??a.motif)&&(x.minutes===undefined||(a.minutes??3)<=x.minutes))
        .filter(a=>!seen.has(keyOf(a.fen)) && !prior.assignments.some(p=>p.item.familyId&&p.item.familyId===a.familyId));
    }else{
      // Assessment is kept separate from game-derived practice. The tiny public
      // bank is a workflow fixture, not independent evidence of transfer.
      const candidates=mode==='assessment'?bank:[...gameItems,...bank];
      choices=[...candidates.filter(a=>!seen.has(keyOf(a.fen))),...candidates.filter(a=>seen.has(keyOf(a.fen)))];
    }
    if(!choices.length)return null;
    const prepared=policy.createTrainingAssignment({id:randomUUID(),playerScope:s,mode,item:choices[0],now:at,hideMotif,
      priorExposures:prior.assignments.map(exposure),priorAttempts:dated(prior.attempts)});
    const saved=ledger.saveAssignment(db,{...prepared.record,scopeId:s,createdAt:at},{onePending:true});
    if(saved.assignment.mode!==mode)stop('An unfinished assignment exists in this pool. Finish it or skip it first.');
    return {...policy.viewTrainingAssignment(saved.assignment),resumed:!saved.inserted};
  })),
  training_cue:op('Record a cue before disclosing it; cannot reveal answers in an assessment.',{...poolFields,id,cue:z.enum(['hint','answer'])},read((db,x)=>{
    const {s,assignment}=lookup(db,x);
    let next;
    try{
      next=policy.revealTrainingCue({assignment,cue:x.cue,now:now()});
      ledger.updateAssignment(db,{id:x.id,scopeId:s,expected:assignment,record:next});
    }catch(e){stop(e.message);}
    return {id:x.id,cue:x.cue,...(x.cue==='answer'?{solutions:next.item.solutions}:{hint:next.item.motif??next.item.goal})};
  })),
  training_skip:op('Skip an exercise, retaining the exposure without recording a graded attempt.',{...poolFields,id},read((db,x)=>{
    const {s,assignment}=lookup(db,x);
    try {ledger.abandonAssignment(db,{id:x.id,scopeId:s,abandonedAt:now(),expected:assignment});}
    catch(e){stop(e.message);}
    return {id:x.id,skipped:true};
  })),
  training_attempt:op('Grade exactly one unmodified legal UCI move against a stored assignment.',{...poolFields,id,move},read((db,x)=>{
    const {s,assignment}=lookup(db,x), at=now();
    const existingAttempt=ledger.getAttempt(db,x.id,s);
    try{
      const {attempt,replayed}=policy.submitTrainingAttempt({assignment,move:x.move,now:at,existingAttempt});
      if(replayed)return publicAttempt(attempt,true);
      const {occurredAt,...grade}=attempt;
      const result=ledger.submitAssignmentOnce(db,{id:x.id,scopeId:s,submittedAt:occurredAt,attempt:grade,expected:assignment});
      return publicAttempt(result.attempt,!result.inserted);
    }catch(e){stop(e.message);}
  })),
  training_progress:op('Report new training evidence without promoting practice or same-day repeats to skill mastery.',poolFields,read((db,x)=>{
    const {attempts,omitted}=ledger.loadScopedEvidence(db,scope(x));
    const byEvidence={};for(const a of attempts)byEvidence[a.evidence]=(byEvidence[a.evidence]??0)+1;
    return {attempts:attempts.length,byEvidence,omitted,learningClaim:'None; public practice items and learner evidence are not a controlled transfer study.'};
  })),
 };
}
