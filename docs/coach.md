# Coaching: observe, practice, reassess

OpenChess uses actual opportunities, not a generic rating band, to suggest what to practice. An opportunity is a confirmed position in which a recognition or decision skill was relevant. Counting misses alone biases the result toward motifs the player encountered more often. Pass successful as well as missed opportunities when available; if your analysis has only detected mistakes, say so, and do not interpret these rates as calibrated across all positions.

`assess(observations)` groups observations by motif and distinct game. Multiple rows from one game contribute one opportunity and at most one missed game to that motif. The highest missed-row severity is retained; severity is an upstream, versioned value in [0, 1], not estimated from wins/losses. The reported smoothed miss rate is `(misses + 1) / (games + 2)`. A repeated weakness requires at least five eligible games and two separate misses. Among repeated weaknesses, priority is smoothed miss rate times average missed-game severity. Both thresholds and ranking are transparent V1 heuristics. They are not causal diagnoses. No time-pressure diagnosis is made without clock evidence; even with clocks the mechanism is uncertain.

Rate, counts, and evidence status travel together. Scope input to one player, comparable platform/variant/time-control, analysis version and time window before calling `assess`. A Chess.com rapid rating and Lichess rapid rating are separate measurements, and even platform puzzle ratings and playing ratings are not interchangeable. See [Lichess's rating systems](https://lichess.org/page/rating-systems), [FIDE rating regulations](https://handbook.fide.com/chapter/B022024), and [Glickman's Glicko-2 worked example](https://www.glicko.net/glicko/glicko2.pdf). No latent Elo or exact long-term improvement is inferred.

## Run a small exercise journey

From the repository with dependencies installed:

```js
import { assess, nextExercise, submitAttempt } from './src/coach.mjs';

const assessment = assess(Array.from({length: 7}, (_, i) => ({
  gameId: 'sample-' + i, motif: 'mate', missed: i < 5, severity: 0.8
})));
const catalog = [{
  id: 'example-1', motif: 'mate', gameId: 'sample-0',
  fen: '7k/5Q2/6K1/8/8/8/8/8 w - - 0 1', solutions: ['f7g7', 'f7f8']
}, {
  id: 'example-2', motif: 'mate',
  fen: 'k7/2Q5/1K6/8/8/8/8/8 w - - 0 1', solutions: ['c7b7', 'c7c8']
}];
const now = new Date('2026-01-01T12:00:00Z');
const attempts = [];
const chosen = nextExercise({items: catalog, attempts, assessment, now});
console.log(chosen); // practice, with five misses in seven distinct games
attempts.push(submitAttempt({
  item: catalog.find(i => i.id === chosen.item.id),
  attempts, move: 'f7g7', hintsUsed: 0, now
}));
console.log(nextExercise({items: catalog, attempts, assessment, now}));
// An unfamiliar position from the same motif is a transfer candidate.
// It counts as a transfer attempt only if attempted without a hint.
```

The caller persists returned events and passes validated catalog entries, never accepts a caller-supplied answer key. A legal but unlisted move is not an accepted exercise answer; an illegal move causes an error and creates no result (do not count notation mistakes as incorrect chess). Upstream validation determines chess correctness and acceptable alternatives, not merely legality. The toy catalog above lists example accepted moves, not every mate. The result does not reveal the answer key. Keep grading and teaching roles separate where possible.

Game-derived items are practice, not transfer controls. A position already tried under another ID is still review: the canonical key consists of board, turn, castling and en passant state, ignoring move counters. A new position outside the player's source game is a *candidate* for transfer after a prior unassisted solve, not proof of familiarity or long-term transfer. In assessment mode, select held-back positions with independent source groups, not mirrored versions of training items. Use trustworthy hint and prior-exposure bookkeeping; the engine cannot know what the learner saw outside this record.

Spaced review uses a fixed 1/3/7/14/30-day ladder for unassisted successes and falls back to one day after an error or a hinted attempt. Due reviews alternate with fresh positions when available to prevent backlog starvation. Fresh position ranking considers repeated evidence and avoids always choosing the most-exposed skill on ties. For advanced exercise selection, collect first-attempt outcomes within known difficulty bands rather than deriving item difficulty from a user's playing Elo. These are practical starting policies, not validated retention estimates. [Corbett and Anderson's knowledge tracing](https://doi.org/10.1007/BF01099821) models skill acquisition from observed practice, and [Settles and Meeder's half-life regression](https://aclanthology.org/P16-1174/) is evidence from language learning; neither validates a chess interval schedule. [Maia's individualized move prediction](https://arxiv.org/abs/2008.10086) is a chess-specific result about prediction, not a diagnosis of why someone made a move.

## Qualification plan

- Freeze motif definitions and split chronologically by game with position/source-group deduplication. Keep future games and an independent exercise bank completely out of tuning. Compare top-1/3 future missed-motif retrieval and probability calibration against raw frequency and severity-weighted raw-rate baselines. Grade against independently annotated samples, not the same heuristic used to manufacture its target.
- Log unfamiliar first attempts and repeat recall separately; stratify by difficulty, time control and evidence volume. To estimate learning rather than forecast accuracy, compare equally long adaptive and fixed mixed-curriculum sessions, then grade novel positions and actual later games with the assessment conditions held constant. Include an uncertainty interval and show missing/dropout results.
- The local tests cover rules and boundaries; no rating gain or transfer benefit has been established. A seeded 30,000-synthetic-player comparison favored smoothing modestly over a severity-weighted raw rate under uneven exposure (mean regret 0.0292 vs 0.0305). The simulation predicts a deliberately specified latent rate/severity target; it is not a human study and cannot prove the policy improves training.


Reproduce the simulation from the repository root: `node examples/coach-ranking-simulation.mjs`. The simulation's minimum-five-games variant and the final rule requiring two misses are not identical; the simulation tests ranking robustness, not the whole exercise workflow.

## Use it from an assistant or the CLI

After importing completed games, ask the assistant for a diagnosis from the
player's actual pool, not a presumed rating. For example:

```sh
openchess coach_assess '{"player":"YourName","source":"lichess","timeControl":"rapid","rated":true}'
openchess coach_next '{"player":"YourName","source":"lichess","timeControl":"rapid","rated":true}'
openchess coach_attempt '{"player":"YourName","source":"lichess","timeControl":"rapid","rated":true,"id":"COPY_EXERCISE_ID","move":"a1a8","hintsUsed":0}'
openchess coach_progress '{"player":"YourName","source":"lichess","timeControl":"rapid","rated":true}'
```

Substitute the real exercise ID and your chosen UCI move. If you omit a pool,
OpenChess selects one from the recent matching games and returns it. Carry that
same pool into the attempt. `rated:null` explicitly means unknown, not casual.
The audit currently covers model-independent, bounded **mate in one, strict
back-rank mate, and escaping check without allowing a next-move mate**. It
reports what was actually audited and abstains at the search budget. Good play
outside these patterns remains unmeasured. Use an engine review for strategic
discussion, and a separate `prove_mate` request for a mate-in-two proof.
