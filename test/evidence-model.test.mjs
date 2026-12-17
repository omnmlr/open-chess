import test from 'node:test';
import assert from 'node:assert/strict';
import {summarizeEvidence, wilson95} from '../src/evidence-model.mjs';
const row = (gameId, ply, verdict, extra = {}) => ({
  scopeId: 'local-player-pool', gameId, ply, verdict, playedAt: 100, skill: 'fork',
  detectorVersion: 'f1', settingsHash: 'preset-1', condition: 'uncued', positionGroup: gameId + ':' + ply, ...extra
});
const section = observations => summarizeEvidence({observations}).strata[0];

test('opportunity, any-miss-game, and first-opportunity estimands are distinct', () => {
  const g = Array.from({length: 10}, (_, i) => row('long-game', i + 1, i === 9 ? 'missed' : 'handled'));
  const s = section([...g, ...Array.from({length: 5}, (_, i) => row('ordinary-' + i, 1, 'handled'))]);
  assert.equal(s.positions.observedMissRate, 1 / 15);
  assert.equal(s.games.observedAnyMissRate, 1 / 6);
  assert.equal(s.firstEligible.observedMissRate, 0);
  assert.equal(s.firstEligible.evaluated, 6);
  assert.equal(s.positions.interval, undefined);
});

test('earliest abstention cannot be replaced; aggregate game state may remain unknown', () => {
  const s = section([row('g1', 3, 'handled'), row('g1', 1, 'abstain'), row('g2', 1, 'missed'),
    row('g3', 1, 'handled'), row('g3', 4, 'abstain')]);
  assert.deepEqual(s.firstEligible.abstentionBounds, {lower: 1 / 3, upper: 2 / 3});
  assert.equal(s.firstEligible.observedMissRate, 0.5);
  assert.equal(s.firstEligible.evaluationCoverage, 2 / 3);
  assert.deepEqual(s.games, {withCandidate: 3, knownAnyMiss: 1, knownNoneMiss: 0, unknownAnyMiss: 2,
    observedAnyMissRate: 1, possibleAnyMissRate: {lower: 1 / 3, upper: 1}});
});

test('one pool only; stratification, duplicates, and conflicting events stay explicit', () => {
  const a = row('g', 1, 'abstain');
  const r = summarizeEvidence({observations: [a, a, row('g', 1, 'missed', {detectorVersion: 'f2'}),
    row('g', 1, 'handled', {settingsHash: 'preset-2'}), row('g', 1, 'handled', {condition: 'guided'})]});
  assert.equal(r.strata.length, 4);
  assert.equal(r.coverage.duplicateRows, 1);
  assert.equal(r.coverage.distinctRows, 4);
  assert.throws(() => section([a, {...a, scopeId: 'different'}]), /multiple/);
  assert.throws(() => section([a, {...a, positionGroup: 'other'}]), /Conflicting observations/);
  assert.throws(() => section([a, {...a, verdict: 'missed'}]), /Conflicting observations/);
  assert.throws(() => section([a, {...a, playedAt: null}]), /Conflicting playedAt/);
  assert.throws(() => section([row('g', 1, 'unknown')]), /verdict/);
});

test('disjoint chronological windows use half-open bounds; unknown dates counted, not relabeled', () => {
  const observations = [
    ...Array.from({length: 20}, (_, i) => row('old' + i, 1, 'missed', {playedAt: 100})),
    ...Array.from({length: 20}, (_, i) => row('new' + i, 1, 'handled', {playedAt: 200})),
    row('later', 1, 'handled', {playedAt: 300}),
    row('unknown', 1, 'missed', {playedAt: null})
  ];
  const windows = {earlier: {from: 100, to: 200}, recent: {from: 200, to: 300}};
  const {comparison} = summarizeEvidence({observations, windows}).strata[0];
  assert.equal(comparison.earlier.candidates, 20);
  assert.equal(comparison.recent.candidates, 20);
  assert.equal(comparison.unknownDateGames, 1);
  assert.equal(comparison.datedOutsideWindows, 1);
  assert.equal(comparison.observedDifference, -1);
  assert.equal(comparison.interpretation, 'lower-observed-miss-rate');
  assert.throws(() => summarizeEvidence({observations, windows: {...windows, recent: {from: 199, to: 300}}}), /disjoint/);
  const aa = [...observations, row('known-gap', 1, 'abstain', {playedAt: 200})];
  assert.equal(summarizeEvidence({observations: aa, windows}).strata[0].comparison.interpretation, 'abstention-limits-comparison');
  assert.equal(summarizeEvidence({observations: observations.slice(0, 1), windows}).strata[0].comparison.interpretation, 'insufficient-sample');
});

test('all abstentions and empty dataset have no fabricated interval or estimate', () => {
  const s = section([row('g1', 1, 'abstain')]);
  assert.equal(s.firstEligible.interval, null);
  assert.equal(s.firstEligible.observedMissRate, null);
  assert.deepEqual(s.firstEligible.abstentionBounds, {lower: 0, upper: 1});
  assert.equal(s.games.observedAnyMissRate, null);
  const r = summarizeEvidence({observations: []});
  assert.equal(r.scopeId, null);
  assert.deepEqual(r.strata, []);
});

test('Wilson endpoints match standard worked values', () => {
  const {lower, upper} = wilson95(4, 10);
  assert.ok(Math.abs(lower - 0.1681803297) < 1e-8);
  assert.ok(Math.abs(upper - 0.6873262303) < 1e-8);
  assert.equal(wilson95(0, 8).lower, 0);
  assert.equal(wilson95(8, 8).upper, 1);
  assert.throws(() => wilson95(10, 5), /counts/);
});
