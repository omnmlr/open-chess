import assert from 'node:assert/strict';
import test from 'node:test';
import { assess, nextExercise, submitAttempt } from '../src/coach.mjs';

const DAY = 86_400_000;
const T = Date.UTC(2026, 0, 1);
const item = {
  id: 'mate-own', motif: 'mate', fen: '7k/5Q2/6K1/8/8/8/8/8 w - - 0 1',
  solutions: ['f7g7', 'f7f8'], gameId: 'own-game',
};
const unseen = {
  id: 'mate-fresh', motif: 'mate', fen: 'k7/2Q5/1K6/8/8/8/8/8 w - - 0 1',
  solutions: ['c7b7', 'c7c8'],
};
const observation = (motif, i, missed, severity = 0.8) => ({ motif, gameId: 'g' + i, missed, severity });
const samples = (motif, total, misses) => Array.from({ length: total }, (_, i) => observation(motif, i, i < misses));
const play = (exercise, move, hintsUsed, attempts, now = T) =>
  submitAttempt({ item: exercise, move, hintsUsed, attempts, now });

test('assessment caps same-game duplicates, estimates rates and downranks sparse evidence', () => {
  const out = assess([...samples('mate', 6, 3), ...samples('fork', 6, 2), ...samples('opening', 3, 3),
    observation('mate', 0, true, 1), observation('mate', 0, false, 1)]);
  const [mate, fork, opening] = out.motifs;
  assert.equal(mate.motif, 'mate');
  assert.equal(mate.games, 6); assert.equal(mate.misses, 3);
  assert.equal(mate.estimatedMissRate, 0.5); assert.equal(mate.evidence, 'repeated');
  assert.equal(fork.motif, 'fork'); assert.equal(opening.evidence, 'limited');
  assert.equal(opening.priority, 0);
  assert.equal(assess([observation('__proto__', 0, true)]).motifs[0].motif, '__proto__');
  assert.throws(() => assess([observation('mate', 0, true, 10)]), /severity/);
});

test('next exercise prioritizes repeated evidence and does not reveal the answer', () => {
  const start = { ...item, id: 'fork', motif: 'fork' };
  const out = nextExercise({
    items: [start, item], assessment: assess([...samples('mate', 8, 6), ...samples('fork', 8, 2)]), now: T,
  });
  assert.equal(out.item.id, item.id); assert.equal(out.mode, 'practice');
  assert.match(out.reason, /6 misses across 8 eligible games/);
  assert.equal(Object.hasOwn(out.item, 'solutions'), false);
  assert.equal(nextExercise({ items: [item], now: T }).mode, 'diagnostic');
  assert.equal(nextExercise({ items: [], now: T }), null);
});

test('accepts alternative listed legal solutions, rejects illegal/promotion-incomplete moves', () => {
  assert.equal(play(item, 'f7f8', 0, []).result, 'correct');
  assert.throws(() => play(item, 'f7g8q', 0, []), /legal UCI/);
  assert.throws(() => play({ ...item, solutions: ['a1b1'] }, 'f7f8', 0, []), /legal UCI solution/);
  const promotion = { id:'promote', motif:'endgame', fen:'7k/P7/8/8/8/8/8/K7 w - - 0 1', solutions:['a7a8q'] };
  assert.throws(() => play(promotion, 'a7a8', 0, []), /legal UCI/);
  assert.equal(play(promotion, 'a7a8q', 0, []).result, 'correct');
});

test('tracks distinct fresh transfer, but not repeats, hints, or game-derived exercises', () => {
  const initial = play(item, 'f7g7', 0, []);
  assert.equal(initial.mode, 'practice');
  assert.equal(play(unseen, 'c7b7', 0, [initial], T + 1).mode, 'transfer');
  assert.equal(play(unseen, 'c7b7', 1, [initial], T + 1).mode, 'practice');
  assert.equal(play({ ...unseen, gameId: 'own-game2' }, 'c7b7', 0, [initial], T + 1).mode, 'practice');
  const renamed = { ...item, id:'alternate', gameId:undefined, fen:item.fen.replace(' 0 1',' 37 4') };
  assert.equal(play(renamed, 'f7g7', 0, [initial], T + 1).mode, 'review');
  const hinted = play(item, 'f7g7', 1, []);
  assert.equal(play(unseen, 'c7b7', 0, [hinted], T + 1).mode, 'practice');
  const failed = play(unseen, 'c7c6', 0, [initial], T + 1);
  assert.equal(failed.mode, 'transfer'); assert.equal(failed.result, 'incorrect');
  assert.equal(play(unseen, 'c7b7', 0, [initial, failed], T + 2).mode, 'review');
});

test('spaced review, correction and fresh assessment interleave', () => {
  const first = play(item, 'f7g7', 0, []);
  assert.equal(first.dueAt, new Date(T + DAY).toISOString());
  assert.equal(nextExercise({items:[item], attempts:[first], now:T + DAY - 1}), null);
  assert.equal(nextExercise({items:[item, unseen], attempts:[first], now:T + DAY}).mode, 'review');
  const second = play(item, 'f7f8', 0, [first], T + DAY);
  assert.equal(second.dueAt, new Date(T + DAY * 4).toISOString());
  assert.equal(nextExercise({items:[item, unseen], attempts:[first, second], now:T + DAY * 4}).mode, 'transfer');
  const third = play(item, 'f7e7', 0, [first, second], T + DAY * 4);
  assert.equal(third.result, 'incorrect');
  assert.equal(third.dueAt, new Date(T + DAY * 5).toISOString());
  assert.throws(() => nextExercise({items:[item, item], now:T}), /Duplicate/);
});
