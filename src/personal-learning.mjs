// Internal bridge from the current-process verified career-analysis receipt
// to familiar practice. No public caller can supply a reference move or
// arbitrary grading key. Exact immediate-mate attacks, defenses and narrowly
// proven checking knight forks and king skewers are gradable.
import {createHash} from 'node:crypto';
import {extractCareerDrills,readCareerEngineEvidence} from './career-engine.mjs';
import {careerGameKey} from './career-history.mjs';
import {checkedBoard,toUci,pushUci,automaticTermination} from './rules.mjs';
import {readReviewPracticeReceipt} from './premium-game-review.mjs';
import {proveCheckingKnightForks,proveCheckingKingSkewers} from './review-tactical-geometry.mjs';

export const PERSONAL_LEARNING_LIMIT=6;
const PERSONAL_TACTIC_PROOF_LIMIT=12;
const ID=/^[0-9a-f]{32}$/;
const UCI=/^[a-h][1-8][a-h][1-8][qrbn]?$/;
export function personalPositionKey(fen){
  return createHash('sha256').update('openchess-personal-mate-v1:'+fen.split(' ').slice(0,4).join(' ')).digest('hex').slice(0,32);
}
// Existing personal mate/defense IDs are durable. The new fork task gets its
// own stable drill key, but exposure/familiarity remains keyed to the board.
// Thus a second drill on the same board cannot reinterpret old completions.
const tacticalProof=kind=>kind==='checking-knight-fork'?proveCheckingKnightForks:kind==='checking-king-skewer'?proveCheckingKingSkewers:null;
const personalDrillKey=(fen,kind)=>tacticalProof(kind)
  ?createHash('sha256').update('openchess-personal-'+kind+'-v1:'+personalPositionKey(fen)).digest('hex').slice(0,32)
  :personalPositionKey(fen);
function exactImmediateMates(fen){
  const b=checkedBoard(fen),accepted=[];
  for(const m of b.moves({verbose:true})){
    if(!m.san.endsWith('#'))continue;
    pushUci(b,toUci(m));if(b.isCheckmate())accepted.push(toUci(m));b.undo();
  }
  return accepted.sort();
}

// A legal move avoids an immediate mate iff no legal opponent reply
// checkmates. This does not imply the position is winning/drawing, nor is it
// restricted to Stockfish's returned best move. Root came from completed play.
function exactDefenses(fen,played){
  const board=checkedBoard(fen);
  const legal=board.moves({verbose:true});if(legal.length<2||legal.length>80)return [];
  const givesMate=()=>!automaticTermination(board)&&board.moves().some(san=>san.endsWith('#'));
  pushUci(board,played);const allowedMate=givesMate();board.undo();
  if(!allowedMate)return [];
  const safe=[];
  for(const m of legal){pushUci(board,toUci(m));if(!givesMate())safe.push(toUci(m));board.undo();}
  // Skip unwieldy result keys rather than accepting only some valid choices.
  return safe.length<=32?safe.sort():[];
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
  // Reconstruct these decisions from the actual current-process receipt AND
  // the original completed game. Do not trust a client-proposed solution key.
  const measured=readCareerEngineEvidence(engineEvidence,{games,player});
  for(const game of games){
    if(rows.length>=limit)break;
    for(const decision of measured.get(careerGameKey(game))??[]){
      if(decision.finalPosition)continue;
      const played=game.plies.find(x=>x.ply===decision.ply);
      if(!played||played.before!==decision.fen)continue;
      const fen=checkedBoard(decision.fen).fen(),id=personalPositionKey(fen);
      if(seen.has(id))continue;
      const solutions=exactDefenses(fen,played.uci);
      if(!solutions.length)continue;
      seen.add(id);rows.push({id,fen,ply:decision.ply,solutions,kind:'defend-mate-one'});
      if(rows.length>=limit)break;
    }
  }
  // The measured better candidate and its verified geometry only select roots
  // for the same exact all-reply proof used by individual reviewed games.
  // Keep established mate/defense priority and bound additional proof work.
  let tacticCandidates=0;
  tacticSearch: for(const game of games){
    if(rows.length>=limit)break;
    for(const d of measured.get(careerGameKey(game))??[]){
      const kind=d.motifCandidates?.includes('fork-geometry')&&/^N.*\+$/.test(d.bestSan??'')?'checking-knight-fork':
        d.motifCandidates?.includes('king-skewer-geometry')&&/^[BRQ].*\+$/.test(d.bestSan??'')?'checking-king-skewer':null;
      const proof=tacticalProof(kind);
      if(d.finalPosition||!(d.cpLoss>=100||d.expectedScoreLoss>=0.1)||
        !proof||typeof d.bestUci!=='string'||!UCI.test(d.bestUci)||
        d.legalMoves<2||d.legalMoves>80||
        !Number.isSafeInteger(d.ply)||d.ply<1||d.ply>game.plies.length)continue;
      const played=game.plies[d.ply-1];
      if(!played||played.ply!==d.ply||played.before!==d.fen||played.uci===d.bestUci)continue;
      const fen=checkedBoard(d.fen).fen(),positionKey=personalPositionKey(fen);
      if(seen.has(positionKey))continue;
      if(tacticCandidates>=PERSONAL_TACTIC_PROOF_LIMIT)break tacticSearch;
      tacticCandidates++;
      try{
        // Cheap standalone gate first; ordinary or capturable geometry never
        // needs a second replay. The full actual historical root is essential
        // because a valid-looking standalone fork could instead draw by repetition.
        const standalone=proof({fen}),keys=p=>p.solutions.map(x=>x.uci).sort();
        const solutions=keys(standalone);
        if(standalone.status!=='exact-enumeration'||!solutions.length||solutions.length>32||
          !solutions.includes(d.bestUci)||solutions.includes(played.uci))continue;
        const history=proof({fen:game.startFen,moves:game.plies.slice(0,d.ply-1).map(x=>x.uci)});
        if(history.status!=='exact-enumeration'||JSON.stringify(keys(history))!==JSON.stringify(solutions))continue;
        seen.add(positionKey);rows.push({id:personalDrillKey(fen,kind),fen,ply:d.ply,solutions,kind});
        if(rows.length>=limit)break tacticSearch;
      }catch{/* Unproved or incompletely replayable candidate remains comparison evidence. */}
    }
  }
  return {rows,comparisonOnly:extracted.filter(x=>x.kind==='candidate-comparison'&&!seen.has(personalPositionKey(x.fen))).length};
}

/** Operator-internal: require an opaque capability minted only by the
 * authenticated premium reviewer. Recheck the full standalone legal answer
 * set before adding a familiar practice descriptor. Serialized receipts,
 * arbitrary UCI solutions and diagnostic claims are not accepted. */
export function verifiedReviewPracticeDrills(receipt){
  const item=readReviewPracticeReceipt(receipt),fen=checkedBoard(item.fen).fen();
  const solver=tacticalProof(item.kind),proof=solver?.({fen});
  const solutions=item.kind==='defend-mate-one'?exactDefenses(fen,item.played):solver
    ?proof.status==='exact-enumeration'?proof.solutions.map(x=>x.uci).sort():[]:exactImmediateMates(fen);
  if(!solutions.length||solutions.length>32||solutions.includes(item.played)||
    JSON.stringify(solutions)!==JSON.stringify(item.solutions)||
    !Number.isSafeInteger(item.ply)||item.ply<1||item.ply>1000)
    throw Error('The authenticated review exercise no longer matches the legal standalone position.');
  return {rows:[{id:personalDrillKey(fen,item.kind),fen,ply:item.ply,solutions,...(item.kind?{kind:item.kind}:{})}],comparisonOnly:0};
}

/** Expand a previously encrypted/authenticated descriptor to the shared
 * lesson contract. Revalidate its bounded shape and identity. The exact
 * answers were independently enumerated before the service sealed it. */
export function personalLesson(x){
  if(!x||typeof x!=='object'||(Object.keys(x).some(k=>!['id','fen','ply','solutions','kind'].includes(k))||x.kind!==undefined&&!['defend-mate-one','checking-knight-fork','checking-king-skewer'].includes(x.kind))||!ID.test(x.id)||typeof x.fen!=='string'||x.fen.length>160||
    personalDrillKey(x.fen,x.kind)!==x.id||!Number.isSafeInteger(x.ply)||x.ply<1||x.ply>1000||
    !Array.isArray(x.solutions)||!x.solutions.length||x.solutions.length>32||
    !x.solutions.every(u=>typeof u==='string'&&UCI.test(u))||new Set(x.solutions).size!==x.solutions.length)
    throw TypeError('Invalid sealed personal learning descriptor.');
  if(x.kind==='defend-mate-one')return {id:x.id,key:x.id,fen:x.fen,solutions:x.solutions,family:'personal-'+x.id,
    type:'move',topic:'defense',skill:'defense',personal:true,sourcePly:x.ply,
    title:'A defensive opportunity from your completed game',
    goal:'Find any legal move after which the opponent has no immediate checkmate.',
    hints:['Before choosing a move, imagine what forcing checks your opponent could play next.',
      'Check possible attacks on your king, open lines and vulnerable escape squares. A good defense may move the king, block a line, remove an attacker or create a counterthreat.'],
    explanation:'Verified: the opponent has no checkmate in one after your move. The recorded game move allowed one. This demonstrates an immediately safe alternative, not proof of a winning or drawing position. You are rehearsing a familiar completed-game position.',
    difficulty:2,minutes:2,kind:'independent-practice',proof:{status:'exhaustive-avoid-mate-in-one'},
    source:{type:'verified-completed-game-derived'}};
  if(x.kind==='checking-knight-fork')return {id:x.id,key:x.id,fen:x.fen,solutions:x.solutions,family:'personal-'+x.id,
    type:'move',topic:'tactics',skill:'tactics',personal:true,sourcePly:x.ply,
    title:'A missed knight fork from your completed game',
    goal:'Find a checking knight move that also attacks a rook or queen you can capture next, with a net material gain even after an immediate recapture.',
    hints:['Start with possible knight checks. See whether a knight could attack the king and a valuable second piece at once.',
      'For each candidate, test every way the opponent can answer the check. Can the knight still capture its other target? Count any immediate recapture.'],
    explanation:'Verified: after every legal answer to the check, the same forked rook or queen remains legally capturable by the knight. A positive nominal material gain survives any immediate recapture; automatic draws and immediate opposing mates are excluded within the checked sequence. Further play and the best move are not proved. The original completed-game move missed this exact tactical opportunity.',
    difficulty:2,minutes:2,kind:'independent-practice',proof:{status:'exhaustive-checking-knight-fork'},
    source:{type:'verified-completed-game-derived'}};
  if(x.kind==='checking-king-skewer')return {id:x.id,key:x.id,fen:x.fen,solutions:x.solutions,family:'personal-'+x.id,
    type:'move',topic:'tactics',skill:'tactics',personal:true,sourcePly:x.ply,
    title:'A missed king skewer from your completed game',
    goal:'Find any checking bishop, rook or queen move that skewers a piece behind the opposing king, so you can capture it next with a net material gain even after an immediate recapture.',
    hints:['Look for a check along a rank, file or diagonal where the opposing king and a valuable piece line up.',
      'Check every possible reply. Can the checking piece still legally capture its original target? Count the material remaining after any immediate recapture.'],
    explanation:'Verified: after every legal answer to the check, the same piece behind the king remains legally capturable by your checking slider. A positive nominal material gain survives any immediate recapture; automatic draws and immediate opposing mates are excluded within the checked sequence. Further play, claimable draws and engine-best play are not proved. The original completed-game move missed this exact tactical opportunity. You are rehearsing a familiar completed-game position.',
    difficulty:2,minutes:2,kind:'independent-practice',proof:{status:'exhaustive-checking-king-skewer'},
    source:{type:'verified-completed-game-derived'}};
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
