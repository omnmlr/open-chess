import { Chess } from 'chess.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const INTERVALS = [1, 3, 7, 14, 30];
const MODES = new Set(['practice', 'review', 'assessment']);
const CUES = new Set(['hint', 'answer']);
const UCI = /^[a-h][1-8][a-h][1-8][qrbn]?$/u;
const NEUTRAL_INSTRUCTION = 'Choose one legal move for the stated goal.';

const string = (value, name, max = 256) => {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    throw new TypeError(name + ' must be a nonempty string of at most ' + max + ' characters.');
  }
  return value;
};
const optional = (value, name) => value == null ? null : string(value, name);
function instant(value) {
  if (!(value instanceof Date) && typeof value !== 'number' && typeof value !== 'string') {
    throw new TypeError('Expected a timestamp.');
  }
  // Prevent locale-specific interpretation of a date or offset-less clock.
  if (typeof value === 'string' && !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/u.test(value)) {
    throw new TypeError('Timestamp strings require an ISO date, time, and offset.');
  }
  const time = new Date(value).getTime();
  if (!Number.isFinite(time)) throw new TypeError('Invalid timestamp.');
  return time;
}
const iso = value => new Date(value).toISOString();
const uci = move => move.from + move.to + (move.promotion ?? '');

function boardEvidence(fen) {
  if (typeof fen !== 'string' || fen.length > 160 || fen.split(' ').length !== 6) {
    throw new TypeError('Expected a complete standard FEN.');
  }
  const board = new Chess(fen);
  const canonical = board.fen();
  const legal = new Set(board.moves({verbose:true}).map(uci));
  return {fen:canonical, positionKey:canonical.split(' ').slice(0, 4).join(' '), legal};
}

// A valid set here has legal moves, not proven quality. The catalog producer is
// responsible for proof, equivalence, context, alternatives, and licensing.
function normalizeItem(item) {
  if (!item || typeof item !== 'object') throw new TypeError('Missing exercise item.');
  const board = boardEvidence(item.fen);
  if (!Array.isArray(item.solutions) || !item.solutions.length ||
      item.solutions.some(move => typeof move !== 'string' || !UCI.test(move) || !board.legal.has(move))) {
    throw new TypeError('All catalog solutions must be legal canonical UCI.');
  }
  const goal = item.goal ?? 'best-move';
  if (!['best-move', 'mate', 'avoid-mate', 'convert', 'hold-draw', 'castle-kingside', 'capture-en-passant', 'promote-to-knight', 'mate-within-two'].includes(goal)) {
    throw new TypeError('Unknown neutral goal.');
  }
  return {
    id:string(item.id, 'item.id'), version:string(item.version ?? '1', 'item.version'),
    fen:board.fen, positionKey:board.positionKey, solutions:[...new Set(item.solutions)].sort(),
    motif:optional(item.motif, 'item.motif'), familyId:optional(item.familyId, 'item.familyId'),
    sourceGroup:optional(item.sourceGroup, 'item.sourceGroup'),
    goal,
  };
}

function noveltyFor(item, exposures) {
  if (exposures.some(x => x.positionKey === item.positionKey)) return 'seen-position';
  if (exposures.some(x => (item.familyId != null && x.familyId === item.familyId) ||
                           (item.sourceGroup != null && x.sourceGroup === item.sourceGroup))) return 'seen-related';
  // Unknown coding on either side must not create a clean transfer label.
  if (!item.familyId || !item.sourceGroup || exposures.some(x => !x.familyId || !x.sourceGroup)) return 'unknown';
  return 'unseen-in-record';
}

function earlier(rows, scope, cutoff, name) {
  if (!Array.isArray(rows)) throw new TypeError(name + ' must be an array.');
  return rows.filter(x => x?.playerScope === scope && instant(x.occurredAt) <= cutoff);
}

/**
 * Fold one player's, one exact position's recorded attempts. The first attempt
 * schedules a review; only a due uncued review advances it. Early retries and
 * duplicate assignment deliveries do not move the due date. A failed or cued
 * due review resets to the initial interval; a failure doesn't establish mastery.
 * Assessment carries no scheduling credit. These are product defaults, not
 * an empirically fitted memory curve.
 */
export function getTrainingReview({attempts = [], positionKey, playerScope, now = Date.now()} = {}) {
  string(positionKey, 'positionKey');
  string(playerScope, 'playerScope');
  const cutoff = instant(now);
  const rows = earlier(attempts, playerScope, cutoff, 'attempts')
    .filter(x => x.positionKey === positionKey && x.mode !== 'assessment')
    .slice().sort((a, b) => instant(a.occurredAt) - instant(b.occurredAt));
  const seen = new Set();
  let stage = 0, due = null, credited = 0;
  for (const row of rows) {
    const id = string(row.assignmentId, 'assignmentId');
    if (seen.has(id)) continue;
    seen.add(id);
    const time = instant(row.occurredAt);
    if (due == null) {
      due = time + DAY_MS * INTERVALS[stage];
      continue;
    }
    if (time < due || row.mode !== 'review' || row.reviewDueAt == null ||
        instant(row.reviewDueAt) !== due || instant(row.assignedAt) < due) continue;
    if (row.result === 'correct' && row.evidence === 'delayed-uncued-retrieval') {
      stage = Math.min(stage + 1, INTERVALS.length - 1);
      credited++;
    } else {
      stage = 0;
    }
    due = time + DAY_MS * INTERVALS[stage];
  }
  return {stage, credited, dueAt:due == null ? null : iso(due), due:due != null && cutoff >= due};
}

const objectives={
  mate:'Find a move that checkmates immediately.',
  'mate-within-two':'Find a first move that forces mate within two moves, against every legal defense.',
  'avoid-mate':'Escape check without allowing immediate mate on the next move.',
  convert:'Find a first move that preserves the verified win.',
  'hold-draw':'Find a first move that preserves the verified draw.',
  'castle-kingside':'Make a legal kingside castle.',
  'capture-en-passant':'Make a legal en passant capture.',
  'promote-to-knight':'Make a legal move that promotes to a knight.',
};
export function viewTrainingAssignment(assignment) {
  const {id, mode, item, assignedAt} = assignment;
  return {
    id, mode, assignedAt, fen:item.fen, goal:item.goal, objective:objectives[item.goal]??NEUTRAL_INSTRUCTION, instruction:NEUTRAL_INSTRUCTION,
    ...(mode === 'practice' && item.motif && assignment.hideMotif!==true ? {motif:item.motif} : {}),
  };
}

/**
 * Persist record and exposure together at issue time, including for abandoned
 * exercises. Re-render only the view. A durable store must reserve unique IDs,
 * serialize reveal+submit, and read attempt/exposure rows from the same scope.
 */
export function createTrainingAssignment({
  id, playerScope, mode = 'practice', item, now = Date.now(), priorExposures = [], priorAttempts = [], hideMotif=false,
} = {}) {
  string(id, 'assignment ID'); string(playerScope, 'playerScope');
  if (!MODES.has(mode)) throw new TypeError('Unknown assignment mode.');
  const normalized = normalizeItem(item);
  const time = instant(now), assignedAt = iso(time);
  const history = earlier(priorExposures, playerScope, time, 'priorExposures');
  const novelty = noveltyFor(normalized, history);
  const due = getTrainingReview({attempts:priorAttempts,positionKey:normalized.positionKey,playerScope,now:time});
  const record = {
    id, playerScope, mode, assignedAt, item:normalized, novelty, reviewDueAt:due.dueAt,
    cueAt:null, answerAt:null, hideMotif:hideMotif===true,
  };
  const exposure = {
    assignmentId:id, playerScope, positionKey:normalized.positionKey,
    sourceGroup:normalized.sourceGroup, familyId:normalized.familyId, occurredAt:assignedAt,
  };
  return {record, exposure, view:viewTrainingAssignment(record)};
}

/** Call this before disclosing anything; an assessment refuses disclosure. */
export function revealTrainingCue({assignment, cue, now = Date.now(), existingAttempt = null} = {}) {
  if (!CUES.has(cue)) throw new TypeError('Unknown cue type.');
  if (assignment.mode === 'assessment') throw new Error('Cues are disabled for assessment.');
  if (existingAttempt) throw new Error('Close assessment and use a separate teaching workflow after submission.');
  const at = instant(now);
  if (at < instant(assignment.assignedAt)) throw new Error('A cue cannot predate its assignment.');
  const key = cue === 'hint' ? 'cueAt' : 'answerAt';
  const prior = assignment[key];
  return prior == null || at < instant(prior) ? {...assignment, [key]:iso(at)} : {...assignment};
}

/**
 * Grade the fixed assignment snapshot, never a mutable caller-provided key.
 * existingAttempt enables idempotent exact retries from the policy; callers
 * must enforce one durable attempt with a unique key/transaction.
 */
export function submitTrainingAttempt({assignment, move, now = Date.now(), existingAttempt = null} = {}) {
  if (typeof move !== 'string' || !UCI.test(move)) throw new TypeError('Move must be canonical UCI.');
  if (existingAttempt) {
    if (existingAttempt.assignmentId !== assignment.id ||
        existingAttempt.playerScope !== assignment.playerScope || existingAttempt.move !== move) {
      throw new Error('A different attempt was already recorded for this assignment.');
    }
    return {attempt:existingAttempt,replayed:true};
  }
  const time = instant(now);
  if (time < instant(assignment.assignedAt)) throw new Error('An attempt cannot predate its assignment.');
  if (!boardEvidence(assignment.item.fen).legal.has(move)) throw new TypeError('Move is illegal in this position.');
  const cued = assignment.cueAt !== null || assignment.answerAt !== null;
  // An explicit motif is itself scaffolding and never makes an assessment.
  const motifVisible = assignment.mode === 'practice' && assignment.item.motif != null && assignment.hideMotif!==true;
  if (cued && [assignment.cueAt,assignment.answerAt].some(x => x != null && instant(x)>time)) {
    throw new Error('An attempt cannot predate a recorded cue.');
  }
  let evidence;
  if (cued || motifVisible) evidence = 'cued-practice';
  else if (assignment.mode === 'assessment') evidence = assignment.novelty === 'unseen-in-record' ?
    'unseen-assessment' : 'assessment-not-novel';
  else if (assignment.mode === 'review' && assignment.reviewDueAt != null &&
           instant(assignment.assignedAt) >= instant(assignment.reviewDueAt)) evidence = 'delayed-uncued-retrieval';
  else if (assignment.novelty === 'seen-position') evidence = 'rehearsal';
  else evidence = 'uncued-practice';
  const attempt = {
    assignmentId:assignment.id, playerScope:assignment.playerScope, itemId:assignment.item.id, itemVersion:assignment.item.version,
    mode:assignment.mode, move, result:assignment.item.solutions.includes(move) ? 'correct' : 'incorrect',
    evidence, novelty:assignment.novelty, positionKey:assignment.item.positionKey,
    familyId:assignment.item.familyId, sourceGroup:assignment.item.sourceGroup,
    cueVisible:cued || motifVisible, answerVisible:assignment.answerAt !== null,
    assignedAt:assignment.assignedAt, reviewDueAt:assignment.reviewDueAt, occurredAt:iso(time),
  };
  return {attempt,replayed:false};
}
