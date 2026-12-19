/**
 * OpenChess move-quality metrics, v1.
 *
 * Inputs are INTERNAL receipts from legal, same-root Stockfish searches, not
 * arbitrary user-supplied scores or claims of independent verification. WDL
 * means Stockfish self-play (win/draw/loss per mille), NOT a calibrated human
 * outcome probability or official Chess.com/Lichess accuracy.
 */
export const REVIEW_METRICS_VERSION = 'openchess-wdl-rms-v1.1';
export const MOVE_QUALITY_CATEGORIES = Object.freeze([
  'brilliant', 'great', 'best', 'excellent', 'good', 'inaccuracy', 'mistake',
  'blunder', 'miss', 'forced', 'unclassified'
]);
const CATEGORY_SET = new Set(MOVE_QUALITY_CATEGORIES);
const SIDES = ['white', 'black'];
const COMPARABLE = new Set(['same-returned-move', 'exact-estimates', 'different-score-kinds']);
const ABSTENTION_REASONS = new Set(['unstable-search-order','bounded-search','missing-exact-wdl',
  'mismatched-same-returned-receipt','invalid-receipt','unresolved-search']);
const BASIS = 'Same-root Stockfish self-play expected score; not human win probability or official platform metric.';
const MAX_PLIES = 1_000;
const isUci = v => typeof v === 'string' && /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(v);
const round = (n, digits = 2) => Math.round(n * 10 ** digits) / 10 ** digits;
const nonempty = s => typeof s === 'string' && s.trim().length > 0;
const isLegalCount = n => Number.isSafeInteger(n) && n >= 1 && n <= 256;
const isLoss = n => Number.isFinite(n) && n >= 0 && n <= 1;

function validScore(score, side) {
  return score != null && ['exact', 'lowerbound', 'upperbound'].includes(score.bound)
    && score.perspective === side && ['cp', 'mate'].includes(score.kind)
    && Number.isSafeInteger(score.value);
}
const validExactScore = (score, side) => validScore(score, side) && score.bound === 'exact';

function validWdl(wdl, side) {
  if (!wdl || wdl.perspective !== side || wdl.units !== 'per-mille') return false;
  const {win, draw, loss} = wdl;
  return [win, draw, loss].every(n => Number.isSafeInteger(n) && n >= 0 && n <= 1000)
    && win + draw + loss === 1000;
}

// Only an authenticated, single-returned-choice receipt may establish zero
// relative loss without an exact absolute WDL. An independently forced
// search of the same UCI is not the same receipt. Compare fields explicitly;
// malformed non-null WDL is not silently treated as absent.
function sameReturnedChoice(row) {
  const a = row.best, b = row.played;
  if (row.comparison?.status !== 'same-returned-move' || a?.uci !== row.uci || b?.uci !== row.uci
      || !validScore(a.score, row.side) || !validScore(b.score, row.side)) return false;
  if (!['kind','value','bound','perspective'].every(k => a.score[k] === b.score[k])) return false;
  if (a.depth != null || b.depth != null) {
    if (!Number.isSafeInteger(a.depth) || a.depth !== b.depth) return false;
  }
  if (a.nodes != null || b.nodes != null) {
    if (!Number.isSafeInteger(a.nodes) || a.nodes !== b.nodes) return false;
  }
  if (a.wdl == null && b.wdl == null) return true;
  return validWdl(a.wdl, row.side) && validWdl(b.wdl, row.side)
    && ['win','draw','loss','units','perspective'].every(k => a.wdl[k] === b.wdl[k]);
}

/** Twice the expected points in integer per-mille WDL units (0..2000).
 * Using half-per-mille integers prevents binary floating threshold errors.
 */
function exactPoints(line, side) {
  if (!line || !isUci(line.uci) || !validExactScore(line.score, side)) return null;
  const {wdl} = line;
  if (!validWdl(wdl, side)) return null;
  return 2 * wdl.win + wdl.draw;
}

function invalid(reason, flags = [], legalMoveCount = null) {
  return {category: 'unclassified', status: reason, expectedScoreLoss: null,
    expectedScore: {best: null, played: null}, moveAccuracy: null,
    accuracyEligible: false, legalMoveCount, basis: BASIS, flags, evidence: null};
}

function baselineCategory(deltaHalfPermille, preferred) {
  if (preferred) return 'best';
  if (deltaHalfPermille <= 40) return 'excellent';  // 0.02
  if (deltaHalfPermille <= 100) return 'good';     // 0.05
  if (deltaHalfPermille <= 200) return 'inaccuracy'; // 0.10
  if (deltaHalfPermille <= 400) return 'mistake';  // 0.20
  return 'blunder';
}

function isProvenTacticalFlag(tactical) {
  // The standard reviewer independently enumerates legal mate-in-one moves.
  // This is never proof of a deeper forced mate or a player-independent
  // psychological difficulty score.
  if (tactical?.kind === 'missed-mate-in-one' && Array.isArray(tactical.legalMates)
      && tactical.legalMates.length > 0 && tactical.legalMates.every(x => isUci(x?.uci))) {
    return 'missed-mate-in-one';
  }
  if (tactical?.kind === 'played-move-allows-immediate-mate'
      && Array.isArray(tactical.opponentMates) && tactical.opponentMates.length > 0
      && tactical.opponentMates.every(x => isUci(x?.uci))
      && isUci(tactical.alternative?.uci) && Array.isArray(tactical.alternative.opponentMates)
      && tactical.alternative.opponentMates.length === 0) {
    return 'played-move-allows-immediate-mate';
  }
  return null;
}

function uniqueAlternativeEvidence(row, options, legalMoveCount, bestPoints) {
  if (!isLegalCount(legalMoveCount) || legalMoveCount < 2 || bestPoints < 900) return null;
  // Exact enumerated legal list anchors every candidate to this actual root.
  // Count alone cannot detect a duplicate/foreign legal-looking UCI.
  const legal = options.legalMoves;
  if (!Array.isArray(legal) || legal.length !== legalMoveCount
      || !legal.every(isUci) || new Set(legal).size !== legalMoveCount
      || !legal.includes(row.uci)) return null;
  const legalSet = new Set(legal);
  const tactical = options.forcedTacticalProof;
  if (tactical?.kind === 'unique-avoid-mate-in-one'
      && tactical.uniqueMove === row.uci && tactical.alternativesCount === legalMoveCount - 1
      && nonempty(tactical.proof) && options.independentConfirmation === true) {
    return {kind: 'unique-immediate-defense', proof: tactical.proof.slice(0, 400),
      alternativesExamined: tactical.alternativesCount};
  }

  if (options.alternativesComplete !== true || options.independentConfirmation !== true
      || !Array.isArray(options.alternatives)) return null;
  const candidates = new Map([[row.best.uci, bestPoints]]);
  const seenAlternatives = new Set();
  for (const line of options.alternatives) {
    if (!legalSet.has(line?.uci) || seenAlternatives.has(line.uci)) return null;
    seenAlternatives.add(line.uci);
    const points = exactPoints(line, row.side);
    if (points === null || candidates.has(line.uci)) {
      // A repeated best from a multipv frame is not an extra legal choice.
      // Accept it only if its WDL exactly agrees with the primary receipt.
      if (line?.uci === row.best.uci && points === bestPoints) continue;
      return null;
    }
    // A score exceeding the nominated best is an unresolved search ordering.
    if (points > bestPoints) return null;
    candidates.set(line.uci, points);
  }
  if (candidates.size !== legalMoveCount) return null;
  const remaining = [...candidates].filter(([uci]) => uci !== row.best.uci);
  const runnerUp = Math.max(...remaining.map(([, points]) => points));
  const gap = bestPoints - runnerUp;
  if (gap < 360) return null; // .18 absolute expected points
  return {kind: 'unique-strong-engine-choice', alternativesExamined: remaining.length,
    runnerUpExpectedScore: runnerUp / 2000, gap: gap / 2000,
    proof: 'Every legal alternative has comparable exact same-root engine evidence; the preferred move was independently confirmed.'};
}

/** Classify an internally produced, legal same-root position/move receipt.
 * Missing WDL, bounds, reversed ordering and unknown forced status are kept
 * explicit. A single engine PV cannot earn a great or brilliant designation.
 */
export function scoreMoveQuality(row, options = {}) {
  if (!row || !SIDES.includes(row.side) || !isUci(row.uci)) return invalid('invalid-receipt');
  const count = options.legalMoveCount ?? row.legalMoveCount;
  const legalMoveCount = isLegalCount(count) ? count : null;
  const proven = row.tactical?.kind === 'missed-mate-in-one' && Array.isArray(row.tactical.legalMates)
    && row.tactical.legalMates.some(x => x?.uci === row.uci)
    ? null : isProvenTacticalFlag(row.tactical);
  const flags = proven ? [proven] : [];
  if (legalMoveCount === 1) {
    return {category: 'forced', status: 'one-legal-move', expectedScoreLoss: null,
      expectedScore: {best: null, played: null}, moveAccuracy: null,
      accuracyEligible: false, legalMoveCount, basis: 'Exactly one legal move; no choice to assess.',
      flags, evidence: null};
  }
  const comparisonStatus = row.comparison?.status;
  if (!COMPARABLE.has(comparisonStatus)) {
    const reason = comparisonStatus === 'unstable-search-order' ? comparisonStatus
      : comparisonStatus === 'bounded' ? 'bounded-search' : 'unresolved-search';
    return invalid(reason, flags, legalMoveCount);
  }
  const bestPoints = exactPoints(row.best, row.side);
  const playedPoints = exactPoints(row.played, row.side);
  if (row.comparison.status === 'same-returned-move' && !sameReturnedChoice(row)) {
    return invalid('mismatched-same-returned-receipt', flags, legalMoveCount);
  }
  if (bestPoints === null || playedPoints === null) {
    if (sameReturnedChoice(row)) {
      return {category: 'best', status: 'same-returned-choice-no-exact-wdl',
        expectedScoreLoss: 0, expectedScore: {best:null, played:null}, moveAccuracy: 100,
        accuracyEligible: legalMoveCount !== null, legalMoveCount,
        basis: 'The played move is the identical returned engine choice: zero relative deviation, without a point estimate of absolute expected score or proof of optimal play.',
        flags: [...flags,'absolute-wdl-unavailable'], evidence: null};
    }
    return invalid('missing-exact-wdl', flags, legalMoveCount);
  }
  if (row.played.uci !== row.uci) return invalid('missing-exact-wdl', flags, legalMoveCount);
  const preferred = row.best.uci === row.uci;
  if (row.comparison.status === 'same-returned-move' && !preferred
      || preferred && bestPoints !== playedPoints
      || bestPoints < playedPoints
      || (row.best.score.kind === 'cp' && row.played.score.kind === 'cp'
          && row.best.score.value < row.played.score.value)) {
    return invalid('unstable-search-order', flags, legalMoveCount);
  }
  const delta = bestPoints - playedPoints;
  const expectedScoreLoss = delta / 2000;
  const base = baselineCategory(delta, preferred);
  let category = base;
  let evidence = null;
  // An immediate mate that was simply postponed without losing expected score
  // is a useful tactical note, not a severe outcome-changing miss.
  if (!preferred && proven === 'missed-mate-in-one'
      && bestPoints >= 1300 && delta >= 200) {
    category = 'miss';
    evidence = {kind: proven,
      underlyingCategory: base,
      proof: 'A legal immediate mating move was available but not played, and same-root expected score decreased meaningfully.'};
  }
  if (preferred && legalMoveCount !== null) {
    const unique = uniqueAlternativeEvidence(row, options, legalMoveCount, bestPoints);
    if (unique) {
      category = 'great';
      evidence = unique;
      // This is an operational definition, not a proof of objective novelty
      // or difficulty. Caller must verify the opponent's actual acceptance
      // of voluntarily offered material in a legal researched line.
      const sacrifice = options.sacrificeEvidence;
      if (sacrifice?.voluntary === true && sacrifice.opponentAcceptsInVerifiedLine === true
          && Number.isFinite(sacrifice.materialOfferedCp) && sacrifice.materialOfferedCp >= 200
          && nonempty(sacrifice.reference) && options.independentConfirmation === true) {
        category = 'brilliant';
        evidence = {...unique, sacrifice: {materialOfferedCp: sacrifice.materialOfferedCp,
          reference: sacrifice.reference.slice(0, 400)},
          proof: 'Independently confirmed unique strong choice with an observed voluntary material sacrifice in a legal line.'};
      }
    }
  }
  return {category, status: legalMoveCount === null ? 'classified-choice-count-unknown' : 'classified',
    expectedScoreLoss, expectedScore: {best: bestPoints / 2000, played: playedPoints / 2000},
    moveAccuracy: round(100 * (1 - expectedScoreLoss)),
    accuracyEligible: legalMoveCount !== null, legalMoveCount, basis: BASIS, flags, evidence};
}

const freshRating = () => ({
  status: 'unavailable', estimate: null, interval: null,
  reason: 'No sufficiently validated pool-specific single-game strength model. Engine score preservation is not Elo.'
});

/** Summarize authenticated compact per-ply receipts. The caller owns exact
 * game fingerprint/engine/search-budget integrity across pages. No missing
 * moves, forced moves, unavailable WDL, or duplicate plies are imputed as 100%.
 * startTurn is needed for composed positions that begin with Black to move.
 */
export function summarizeMoveQuality(rows, {totalPlies, startTurn = 'white'} = {}) {
  if (!Array.isArray(rows) || rows.length > MAX_PLIES ||
      !Number.isSafeInteger(totalPlies) || totalPlies < 0 || totalPlies > MAX_PLIES
      || !SIDES.includes(startTurn)) throw new TypeError('Invalid review coverage context.');
  const counters = Object.fromEntries(SIDES.map(side => {
    const total = side === startTurn ? Math.ceil(totalPlies / 2) : Math.floor(totalPlies / 2);
    return [side, {totalPlies: total, analyzedPlies: 0, classifiedPlies: 0,
      eligibleScoredPlies: 0, exactAbsoluteWdlScoredPlies: 0,
      sameReturnedChoiceWithoutExactWdlPlies: 0, forcedPlies: 0, unclassifiedPlies: 0, unclassifiedReasons: {},
      categories: Object.fromEntries(MOVE_QUALITY_CATEGORIES.map(c => [c, 0])),
      sum: 0, squares: 0}];
  }));
  const seen = new Set();
  for (const row of rows) {
    const q = row?.quality ?? row;
    const ply = row?.ply;
    const side = row?.side;
    const expectedSide = ply % 2 === 1 ? startTurn : startTurn === 'white' ? 'black' : 'white';
    if (!Number.isSafeInteger(ply) || ply < 1 || ply > totalPlies || seen.has(ply)
      || side !== expectedSide || !CATEGORY_SET.has(q?.category)
      || typeof q.accuracyEligible !== 'boolean'
      || !(q.expectedScoreLoss === null || isLoss(q.expectedScoreLoss))
      || (q.accuracyEligible && (!isLoss(q.expectedScoreLoss) || ['forced', 'unclassified'].includes(q.category)
          || !['classified','same-returned-choice-no-exact-wdl'].includes(q.status)))
      || (['forced', 'unclassified'].includes(q.category) && q.expectedScoreLoss !== null)
      || (['best','great','brilliant'].includes(q.category) && q.expectedScoreLoss !== 0)
      || (q.status === 'same-returned-choice-no-exact-wdl' && (q.category !== 'best' || q.expectedScoreLoss !== 0))) {
      throw new TypeError('Invalid, repeated, or wrong-side review receipt.');
    }
    seen.add(ply);
    const c = counters[side];
    c.analyzedPlies += 1;
    c.categories[q.category] += 1;
    if (q.category === 'forced') c.forcedPlies++;
    else if (q.category === 'unclassified') {
      c.unclassifiedPlies++;
      // Continuations from earlier builds may already contain the generic
      // unresolved-search status. Do not invent a more specific reason.
      const reason = ABSTENTION_REASONS.has(q.status) ? q.status : 'other';
      c.unclassifiedReasons[reason] = (c.unclassifiedReasons[reason] ?? 0) + 1;
    }
    else c.classifiedPlies++;
    if (q.accuracyEligible) {
      c.eligibleScoredPlies++;
      if (q.status === 'same-returned-choice-no-exact-wdl') c.sameReturnedChoiceWithoutExactWdlPlies++;
      else c.exactAbsoluteWdlScoredPlies++;
      c.sum += q.expectedScoreLoss;
      c.squares += q.expectedScoreLoss ** 2;
    }
  }
  const sides = {};
  for (const side of SIDES) {
    const {sum, squares, ...c} = counters[side];
    const n = c.eligibleScoredPlies;
    const potentialChoices = c.totalPlies - c.forcedPlies;
    const complete = c.analyzedPlies === c.totalPlies;
    sides[side] = {...c,
      notAnalyzedPlies: c.totalPlies - c.analyzedPlies,
      unscoredAnalyzedPlies: c.analyzedPlies - c.forcedPlies - n,
      accuracyRms: n ? round(100 * (1 - Math.sqrt(squares / n))) : null,
      meanExpectedScorePreserved: n ? round(100 * (1 - sum / n)) : null,
      expectedScoreLossSum: round(sum, 6),
      expectedScoreLossSquaresSum: round(squares, 9),
      accuracyCoverage: {scoredChoices: n, potentiallyEligibleChoices: potentialChoices,
        fraction: potentialChoices ? round(n / potentialChoices, 4) : null,
        complete: complete && n === potentialChoices,
        note: 'Potential choices includes unanalyzed moves whose forced status is not known.'},
      sampleBased: !complete || n !== potentialChoices,
      reliability: n === 0 ? 'no-scored-decisions' : n < 5 ? 'very-few-scored-decisions' : 'descriptive-engine-estimate',
      gameRating: freshRating()};
  }
  return {metric: REVIEW_METRICS_VERSION, sides,
    coverage: {totalPlies, analyzedPlies: seen.size, missingPlies: totalPlies - seen.size,
      complete: seen.size === totalPlies},
    interpretation: 'Accuracy is 100 × (1 − RMS absolute expected-point loss) across scored nonforced decisions; the linear preservation figure is also reported. Lower penalties for already decided positions are intentional. A verified identical returned choice has zero relative loss without claiming an absolute WDL point. This is a bounded engine estimate, not Chess.com/Lichess accuracy, human playing strength, or a cheating assessment.'};
}
