/** Evidence-specific descriptive assessment; intentionally not a latent chess rating. */
export const EVIDENCE_MODEL_VERSION = 'evidence-v1';
const MAX_ROWS = 100_000;
const MAX_TIME = 8_640_000_000_000_000;
const Z = 1.959963984540054;
const VERDICTS = new Set(['handled', 'missed', 'abstain']);
const textFields = ['scopeId', 'gameId', 'skill', 'detectorVersion', 'settingsHash', 'condition', 'positionGroup'];
const cmp = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const ratio = (a, b) => b === 0 ? null : a / b;
const isTime = value => Number.isSafeInteger(value) && Math.abs(value) <= MAX_TIME;

function normalize(row, index) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) throw new TypeError('Observation ' + index + ' must be an object');
  const out = {};
  for (const field of textFields) {
    const value = row[field];
    if (typeof value !== 'string' || !value || value.length > 256 || value.trim() !== value || /[\u0000-\u001f\u007f]/u.test(value)) {
      throw new TypeError('Invalid observation ' + field + ' at input index ' + index);
    }
    out[field] = value;
  }
  if (!Number.isSafeInteger(row.ply) || row.ply < 1 || row.ply > 10_000) throw new RangeError('Invalid observation ply at input index ' + index);
  if (row.playedAt !== null && !isTime(row.playedAt)) throw new TypeError('playedAt must be UTC epoch milliseconds or null');
  if (!VERDICTS.has(row.verdict)) throw new TypeError('Unknown observation verdict');
  return {...out, ply: row.ply, playedAt: row.playedAt, verdict: row.verdict};
}

function conditionsOf(row) { return [row.skill, row.detectorVersion, row.settingsHash, row.condition]; }

function readWindows(input) {
  if (input === undefined) return null;
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('windows must provide earlier and recent ranges');
  function range(r) {
    if (!r || !isTime(r.from) || !isTime(r.to) || r.from >= r.to) throw new RangeError('Window must have increasing UTC millisecond bounds');
    return {from: r.from, to: r.to};
  }
  const earlier = range(input.earlier), recent = range(input.recent);
  if (earlier.to > recent.from) throw new RangeError('Comparison windows must be disjoint and chronological');
  return {earlier, recent};
}

export function wilson95(misses, evaluated) {
  if (!Number.isSafeInteger(misses) || !Number.isSafeInteger(evaluated) || misses < 0 || evaluated < misses) throw new RangeError('Invalid binomial counts');
  if (!evaluated) return null;
  const p = misses / evaluated, z2 = Z * Z;
  const d = 1 + z2 / evaluated;
  const center = (p + z2 / (2 * evaluated)) / d;
  const margin = Z * Math.sqrt(p * (1 - p) / evaluated + z2 / (4 * evaluated ** 2)) / d;
  return {level: 0.95, lower: misses === 0 ? 0 : Math.max(0, center - margin), upper: misses === evaluated ? 1 : Math.min(1, center + margin)};
}

function selectedStats(rows) {
  let misses = 0, handled = 0, abstained = 0;
  for (const r of rows) {
    if (r.verdict === 'missed') misses++;
    else if (r.verdict === 'handled') handled++;
    else abstained++;
  }
  const evaluated = handled + misses;
  return {
    candidates: rows.length, evaluated, misses, handled, abstained,
    observedMissRate: ratio(misses, evaluated),
    evaluationCoverage: ratio(evaluated, rows.length),
    interval: wilson95(misses, evaluated),
    abstentionBounds: rows.length ? {lower: misses / rows.length, upper: (misses + abstained) / rows.length} : null
  };
}

function compare(first, windows) {
  const dated = first.filter(r => r.playedAt !== null);
  const inside = ({from, to}) => dated.filter(r => from <= r.playedAt && r.playedAt < to);
  const earlier = selectedStats(inside(windows.earlier));
  const recent = selectedStats(inside(windows.recent));
  const difference = recent.observedMissRate === null || earlier.observedMissRate === null
    ? null : recent.observedMissRate - earlier.observedMissRate;
  let interpretation = 'inconclusive';
  // Conservative descriptive gate, not a significance test or causal diagnosis.
  if (earlier.evaluated < 10 || recent.evaluated < 10) interpretation = 'insufficient-sample';
  else if (earlier.abstained || recent.abstained) interpretation = 'abstention-limits-comparison';
  else if (recent.interval.upper < earlier.interval.lower) interpretation = 'lower-observed-miss-rate';
  else if (earlier.interval.upper < recent.interval.lower) interpretation = 'higher-observed-miss-rate';
  return {
    ...windows, earlier: {...windows.earlier, ...earlier}, recent: {...windows.recent, ...recent},
    unknownDateGames: first.length - dated.length,
    datedOutsideWindows: dated.length - earlier.candidates - recent.candidates,
    observedDifference: difference, interpretation,
    caveat: 'Descriptive comparison only. Position difficulty, opposition and game/session dependence may change across windows.'
  };
}

/**
 * Each row is one identified candidate opportunity, not an arbitrary scanned position.
 * If no candidate could be located, report those unclassified scans upstream instead
 * of inserting made-up candidates. A known earliest candidate with an unknown
 * outcome must be supplied as abstain; never replace it with a later labeled row.
 */
export function summarizeEvidence({observations, windows} = {}) {
  if (!Array.isArray(observations) || observations.length > MAX_ROWS) throw new TypeError('Provide at most 100,000 normalized evidence rows');
  const ranges = readWindows(windows);
  const strata = new Map(), byGame = new Map(), unique = new Map();
  let scopeId = null, duplicates = 0;
  for (let index = 0; index < observations.length; index++) {
    const row = normalize(observations[index], index);
    scopeId ??= row.scopeId;
    if (scopeId !== row.scopeId) throw new Error('Evidence from multiple player/pool scopes cannot be combined');
    if (byGame.has(row.gameId) && byGame.get(row.gameId) !== row.playedAt) throw new Error('Conflicting playedAt for game');
    byGame.set(row.gameId, row.playedAt);

    const key = JSON.stringify(conditionsOf(row));
    const id = JSON.stringify([key, row.gameId, row.ply]);
    const previous = unique.get(id);
    if (previous) {
      if (previous.positionGroup !== row.positionGroup || previous.verdict !== row.verdict) throw new Error('Conflicting observations for one evidence key');
      duplicates++;
      continue;
    }
    unique.set(id, row);
    if (!strata.has(key)) strata.set(key, []);
    strata.get(key).push(row);
  }

  return {
    modelVersion: EVIDENCE_MODEL_VERSION, scopeId,
    coverage: {
      inputRows: observations.length, distinctRows: unique.size, duplicateRows: duplicates, games: byGame.size,
      gamesWithoutDate: [...byGame.values()].filter(v => v === null).length,
      candidateDefinition: 'Only supplied identified opportunities; unseen, unaudited or unclassified scans are outside these denominators.'
    },
    strata: [...strata.entries()].sort(([a], [b]) => cmp(a, b)).map(([, rows]) => {
      const {skill, detectorVersion, settingsHash, condition} = rows[0];
      const games = new Map();
      for (const r of rows) {
        const g = games.get(r.gameId);
        if (!g) {
          games.set(r.gameId, {first: r, missed: r.verdict === 'missed', unresolved: r.verdict === 'abstain'});
        } else {
          if (r.ply < g.first.ply) g.first = r;
          g.missed ||= r.verdict === 'missed';
          g.unresolved ||= r.verdict === 'abstain';
        }
      }
      const values = [...games.values()];
      const first = values.map(g => g.first);
      const position = selectedStats(rows);
      // No binomial interval for positions: within-game dependence is expected.
      const {interval: ignored, ...positions} = position;
      const knownAnyMiss = values.filter(g => g.missed).length;
      const unknownAnyMiss = values.filter(g => !g.missed && g.unresolved).length;
      const knownNoneMiss = values.length - knownAnyMiss - unknownAnyMiss;
      return {
        skill, detectorVersion, settingsHash, condition,
        distinctPositionGroups: new Set(rows.map(r => r.positionGroup)).size, positions,
        games: {
          withCandidate: values.length, knownAnyMiss, knownNoneMiss, unknownAnyMiss,
          observedAnyMissRate: ratio(knownAnyMiss, knownAnyMiss + knownNoneMiss),
          possibleAnyMissRate: {lower: knownAnyMiss / values.length, upper: (knownAnyMiss + unknownAnyMiss) / values.length}
        },
        firstEligible: selectedStats(first),
        evidenceStatus: first.filter(r => r.verdict !== 'abstain').length < 10 ? 'limited-sample' : 'descriptive-sample',
        ...(ranges ? {comparison: compare(first, ranges)} : {})
      };
    }),
    interpretation: {
      interval: 'Wilson 95% descriptive interval on evaluated earliest opportunities; nominal coverage assumes independent comparable games and does not account for abstention bias.',
      scope: 'Evidence about observed play under these conditions, not latent ability, a rating, or a causal explanation.'
    }
  };
}
