import { Chess } from 'chess.js';
import { toUci } from './rules.mjs';
import { prepareOpeningFromGames } from './consumer-opening-preparation.mjs';

// This small catalogue compares two White starting plans, not all openings.
const PLANS = [
  { id:'scotch-game', name:'Scotch Game', fit:'open-tactical', root:['e4','e5','Nf3','Nc6'], choice:'d2d4',
    why:'Challenge the centre immediately with 3.d4 when Black allows the Scotch.',
    lines:[
      ['Main example',['e4','e5','Nf3','Nc6','d4','exd4','Nxd4','Nf6','Nc3']],
      ['Petrov: the Scotch is not available',['e4','e5','Nf3','Nf6','Nxe5','d6','Nf3']],
      ['Sicilian: an Open Sicilian route',['e4','c5','Nf3','d6','d4','cxd4','Nxd4']],
      ['French: a classical development route',['e4','e6','d4','d5','Nc3','Nf6']],
      ['Caro-Kann: a classical development route',['e4','c6','d4','d5','Nc3','dxe4','Nxe4']],
      ['Scandinavian: a central exchange route',['e4','d5','exd5','Qxd5','Nc3']],
    ] },
  { id:'london-system', name:'London System', fit:'repeatable-setup', root:['d4','d5','Nf3','Nf6'], choice:'c1f4',
    why:'Develop the dark-squared bishop early into a familiar setup; the actual position still depends on Black.',
    lines:[
      ['Main example',['d4','d5','Nf3','Nf6','Bf4','e6','e3','c5']],
      ['Early central challenge',['d4','d5','Nf3','c5','e3','Nc6']],
    ] },
];
function verifiedLine([label,moves]) {
  const r=new Chess();
  return {label,moves:moves.map(move=>{const m=r.move(move);return {san:m.san,uci:toUci(m)};}),
    role:'illustrative legal continuation; not forced or engine-ranked'};
}
function compareEvidence(plan, sample) {
  if(!sample)return {state:'unmeasured',canonicalNodeOpportunities:null,observedCanonicalChoice:null};
  if(typeof sample.player!=='string'||!sample.player.trim())throw TypeError('A sample must identify the same selected PGN player for both plans.');
  const prep=prepareOpeningFromGames({permitted:true,pgn:sample.pgn,player:sample.player,playerColor:'white',
    onTurn:'player',moves:verifiedLine(['Decision',plan.root]).moves.map(m=>m.uci),limit:12});
  const branch=prep.observedContinuations.find(m=>m.uci===plan.choice);
  const n=prep.coverage.withContinuation;
  const count=branch?.games??(!n||prep.omittedObservedContinuations?null:0);
  const {eligibleGames,matchedWithoutContinuation,duplicateRecords,unfinishedRecords,invalidRecords,excludedByPlayer,nonstandardStarts}=prep.coverage;
  return {state:!n?'no-canonical-opportunity':count===null?'truncated':count>0?'observed':'not-observed',
    eligibleWhiteGames:eligibleGames,canonicalNodeOpportunities:n,observedCanonicalChoice:count,
    matchesWithoutRecordedNextMove:matchedWithoutContinuation,duplicateRecords,unfinishedRecords,invalidRecords,excludedByPlayer,nonstandardStarts,
    basis:'Choice at this exact canonical decision node in the supplied completed White PGNs. Transpositions reaching the node count; earlier or different move orders can bypass it. This does not establish whether the opening was played overall.'};
}
export function compareOpeningPreferences({goal, sample, permitted}={}) {
  if(permitted!==true)throw TypeError('Use only offline study or permitted completed games.');
  if(goal!=null&&!['open-tactical','repeatable-setup'].includes(goal))throw TypeError('Resolve the explicit playing-style goal first.');
  const candidates=PLANS.map(p=>({id:p.id,name:p.name,fit:goal==null?'not-requested':p.fit===goal?'direct':'alternative',
    why:p.why,history:compareEvidence(p,sample),lines:p.lines.map(verifiedLine)}));
  const best=goal==null?null:candidates.find(c=>c.fit==='direct');
  if(best)candidates.sort((a,b)=>Number(b.fit==='direct')-Number(a.fit==='direct'));
  return {kind:'opening-preference-comparison',color:'white',styleGoal:goal??null,
    recommendation:best?{id:best.id,basis:'explicit-style-fit',strength:'starting candidate; test it in practice'}:null,
    scope:sample?'supplied completed White PGN sample only; dates, time controls and completeness are not independently established':'no personal game evidence',
    candidates,limitations:'This compares two authored starting plans. It does not rank all openings, infer preferences from Elo, measure mastery, or guarantee a position type. Study opposing replies before adopting a repertoire.'};
}
