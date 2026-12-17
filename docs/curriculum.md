# Adaptive training sessions

The curriculum planner budgets time across justified activities. It weighs
the stated goal, local audit coverage, recent recorded answers, cue exposure,
prerequisite evidence and challenge level. When the sample is sparse it
recommends diagnosis, not a confident weakness. When there are not enough
appropriate activities, it reports unfilled minutes.

Ask your assistant for a short session, for example:

- “I’m new to chess. Plan a ten-minute rules session, then give me one exercise
  at a time without revealing the answer.”
- “Use my rapid games to plan defense practice. If the evidence is thin, give
  me a diagnostic, not a diagnosis.”
- “Use my current repertoire to plan an advanced opening research session.
  Verify the transposition and let me analyze my candidate lines before
  showing Stockfish.”

The `curriculum_plan` and `training_assign` operations use one explicit
rating pool. To draw from the curriculum bank, pass `goal`, `level` or
`minutes` into `training_assign`. Use `mode:"assessment"` for an answer-hidden
assessment bank exercise; practice and assessment groups are distinct. Mode
`review` checks whether an actual uncued retrieval is due. If an older
assignment is pending, finish or skip it first rather than opening several.

Plans are recommendations. Some activities are verified move exercises;
opening and strategic research are not machine-graded as right or wrong.
The current public exercise bank and repeat/delay rules do not establish
causal effectiveness or rating gains. Compare fixed and adaptive policies
on separately labeled positions; to test learning, randomize equal practice
time and measure delayed novel positions and future game opportunities.

Run `node examples/curriculum-contrasts.mjs` for four predefined behavior
contrasts. Adaptive selection matched all four expected choices; fixed
ordering and raw misses each matched two. The scenarios were written to
test routing and are not an independently validated learning sample.
The integrated planner and durable review assignment both use the assignment's actual due date.
