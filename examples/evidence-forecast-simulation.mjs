// Generated Bernoulli labels, not human data or coaching effectiveness evidence.
// Reproduce: node examples/evidence-forecast-simulation.mjs
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';

const METHODS = ['prior-only','cumulative-smoothed','recent-20'];
const WORLDS = ['stationary', 'improving', 'harder-positions', 'correlated-sessions', 'missing-preferentially'];
const round = x => Number(x.toFixed(4));
const mean = xs => xs.reduce((a,b) => a + b, 0) / xs.length;
const brier = (p,y) => (p - y) ** 2;
const logloss = (p,y) => -Math.log(y ? p : 1 - p);
const smooth = (hits, count) => (hits + 1) / (count + 2);
function rng(seed) {
  let x = seed >>> 0 || 1;
  return () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return (x >>> 0) / 2 ** 32; };
}

export function runSimulation({seed = 6841, samplePlayers = 250, steps = 120} = {}) {
  if (![seed, samplePlayers, steps].every(Number.isSafeInteger) || samplePlayers < 2 || samplePlayers > 10_000 || steps < 80 || steps > 1000) throw new RangeError('Invalid simulation arguments');
  const firstTestStep = Math.floor(steps / 3);
  return {
    seed, samplePlayers, steps, firstTestStep,
    limitations: 'Synthetic future predictions only, no human data, learned policy, fitted chess skill, or causal training result. Earlier outcomes only; hyperparameters fixed across all worlds. Paired normal intervals use independent synthetic player means.',
    worlds: WORLDS.map((name, index) => {
      const rand = rng(seed + index * 2654435761);
      const all = Object.fromEntries(METHODS.map(m => [m, {brier: 0, logloss: 0, allBrier: 0}]));
      let eligible = 0, observed = 0;
      const diffs = [];
      for (let player = 0; player < samplePlayers; player++) {
        const baseline = 0.18 + 0.40 * rand();
        let sessionEffect = 0;
        let failures = 0, count = 0, recentFailures = 0, playerDiff = 0, playerObserved = 0;
        const recent = [];
        for (let step = 0; step < steps; step++) {
          if (step % 8 === 0) sessionEffect = rand() < 0.5 ? -0.15 : 0.15;
          let probability = baseline;
          if (name === 'improving') probability -= 0.17 * step / (steps - 1);
          if (name === 'harder-positions' && step >= steps / 2) probability += 0.23; // constant learner, changed item mix
          if (name === 'correlated-sessions') probability += sessionEffect;
          const y = Number(rand() < probability);
          const labeled = rand() >= (name === 'missing-preferentially' ? (y ? 0.55 : 0.05) : 0.08);
          const preds = [0.5, smooth(failures, count), smooth(recentFailures, recent.length)];
          if (step >= firstTestStep) {
            eligible++;
            if (labeled) {
              observed++;
              playerObserved++;
              playerDiff += brier(preds[2], y) - brier(preds[1], y);
            }
            METHODS.forEach((m, i) => {
              if (labeled) {
                all[m].brier += brier(preds[i], y);
                all[m].logloss += logloss(preds[i], y);
              }
              all[m].allBrier += brier(preds[i], y);
            });
          }
          if (labeled) {
            count++; failures += y;
            recent.push(y); recentFailures += y;
            if (recent.length > 20) recentFailures -= recent.shift();
          }
        }
        if (playerObserved > 0) diffs.push(playerDiff / playerObserved);
      }
      const pairedDifference = mean(diffs);
      const se = Math.sqrt(diffs.reduce((a,b) => a + (b - pairedDifference) ** 2, 0) / (diffs.length * (diffs.length - 1)));
      return {
        name, eligible, observed, coverage: round(observed / eligible),
        metrics: Object.fromEntries(METHODS.map(m => [m, {
          brierObserved: round(all[m].brier / observed), logLossObserved: round(all[m].logloss / observed),
          brierIncludingSyntheticHiddenLabels: round(all[m].allBrier / eligible)
        }])),
        pairedRecentMinusCumulativeBrier: {difference: round(pairedDifference), lower95: round(pairedDifference - 1.96 * se),
          upper95: round(pairedDifference + 1.96 * se), players: diffs.length}
      };
    })
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(runSimulation(), null, 2));
}
