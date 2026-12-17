// Internal bridge from the current-process verified career-analysis receipt
// to familiar practice. No public caller can supply a reference move or
// arbitrary grading key. Only exact immediate-mate drills are gradable.
import {createHash} from 'node:crypto';
import {extractCareerDrills} from './career-engine.mjs';
import {checkedBoard,toUci,pushUci} from './rules.mjs';

export const PERSONAL_LEARNING_LIMIT=6;
const ID=/^[0-9a-f]{32}$/;
const UCI=/^[a-h][1-8][a-h][1-8][qrbn]?$/;
export function personalPositionKey(fen){
  return createHash('sha256').update('openchess-personal-mate-v1:'+fen.split(' ').slice(0,4).join(' ')).digest('hex').slice(0,32);
}
function exactImmediateMates(fen){
  const b=checkedBoard(fen),accepted=[];
  for(const m of b.moves({verbose:true})){
    if(!m.san.endsWith('#'))continue;
    pushUci(b,toUci(m));if(b.isCheckmate())accepted.push(toUci(m));b.undo();
  }
  return accepted.sort();
}

/** Operator-internal. The extractor rejects fabricated/serialized receipts. */
export function verifiedPersonalMates({games,player,engineEvidence,limit=PERSONAL_LEARNING_LIMIT}={}){
  if(engineEvidence===undefined)throw TypeError('An actual current career-analysis receipt is required.');
  if(!Number.isSafeInteger(limit)||limit<1||limit>PERSONAL_LEARNING_LIMIT)throw RangeError('Invalid personal drill cap.');
  const extracted=extractCareerDrills({games,player,engineEvidence,includePrivateSolutions:true,limit:12});
  const rows=[],seen=new Set();
  for(const item of extracted){
    if(item.kind!=='mate-in-one')continue;
    const board=checkedBoard(item.fen),fen=board.fen(),solutions=exactImmediateMates(fen),id=personalPositionKey(fen);
    if(!solutions.length||solutions.length>32||JSON.stringify(solutions)!==JSON.stringify([...new Set(item.solutions)].sort())||
      !Number.isSafeInteger(item.ply)||item.ply<1||item.ply>1000)throw Error('The verified career tactic no longer matches the board.');
    if(seen.has(id))continue;
    seen.add(id);rows.push({id,fen,ply:item.ply,solutions});
    if(rows.length>=limit)break;
  }
  return {rows,comparisonOnly:extracted.filter(x=>x.kind==='candidate-comparison').length};
}

/** Expand a previously encrypted/authenticated descriptor to the shared
 * lesson contract. Revalidate its bounded shape and identity. The exact
 * answers were independently enumerated before the service sealed it. */
export function personalLesson(x){
  if(!x||typeof x!=='object'||Object.keys(x).length!==4||!ID.test(x.id)||typeof x.fen!=='string'||x.fen.length>160||
    personalPositionKey(x.fen)!==x.id||!Number.isSafeInteger(x.ply)||x.ply<1||x.ply>1000||
    !Array.isArray(x.solutions)||!x.solutions.length||x.solutions.length>32||
    !x.solutions.every(u=>typeof u==='string'&&UCI.test(u))||new Set(x.solutions).size!==x.solutions.length)
    throw TypeError('Invalid sealed personal learning descriptor.');
  return {id:x.id,key:x.id,fen:x.fen,solutions:x.solutions,family:'personal-'+x.id,
    type:'move',topic:'mate',skill:'mate',personal:true,sourcePly:x.ply,
    title:'A missed mating opportunity from the selected completed game',
    goal:'Find any legal move that immediately checkmates the opponent.',
    hints:['Look for a forcing check. Compare the opponent’s escape squares.',
      'After every candidate check, ask whether the king can move, the checking piece can be captured, or the check can be blocked.'],
    explanation:'Verified: this move checkmates. This was an immediate mating opportunity missed in the selected completed game at half-move '+x.ply+'. You are rehearsing a familiar game position, not taking a new assessment.',
    difficulty:1,minutes:2,kind:'independent-practice',proof:{status:'exhaustive-legal-mate-in-one'},
    source:{type:'verified-completed-game-derived'}};
}
