// Seeded stress test of opportunity rankings. No human data or learning outcomes.
let seed = 123457;
const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
function wilsonLower(misses, games) {
  if (!games) return 0;
  const p = misses / games;
  const z = 1.28155;
  return (p + z * z / (2 * games) - z * Math.sqrt(p * (1 - p) / games + z * z / (4 * games * games)))
    / (1 + z * z / games);
}
const policies = [
  'count', 'rate', 'count_x_severity', 'rate_x_severity',
  'smoothed_x_severity', 'wilson_lower_x_severity', 'min_5_games_smoothed_x_severity'
];
const trials = 10_000;
for (const regime of ['equal', 'uneven', 'shifted']) {
  const losses = Array(policies.length).fill(0);
  for (let trial = 0; trial < trials; trial++) {
    const motifs = Array.from({ length: 6 }, () => {
      const p = 0.06 + 0.52 * random();
      const severity = 0.5 + 0.5 * random();
      const games = regime === 'equal' ? 24 : Math.floor(random() * 40) + (regime === 'uneven' ? 3 : 0);
      let misses = 0;
      for (let exposure = 0; exposure < games; exposure++) misses += Number(random() < p);
      const rate = games ? misses / games : 0;
      const smooth = (misses + 1) / (games + 2) * severity;
      return { utility: p * severity * (regime === 'shifted' ? 0.5 + random() : 1),
        scores: [misses, rate, misses * severity, rate * severity, smooth, wilsonLower(misses, games) * severity,
          games >= 5 ? smooth : 0] };
    });
    const best = Math.max(...motifs.map(m => m.utility));
    for (let i = 0; i < losses.length; i++) {
      const choice = motifs.reduce((a, b) => a.scores[i] > b.scores[i] ? a : b);
      losses[i] += best - choice.utility;
    }
  }
  console.log(JSON.stringify({
    regime, trials, meanRankingRegret: Object.fromEntries(policies.map((p, i) => [p, Number((losses[i] / trials).toFixed(4))])),
  }));
}
