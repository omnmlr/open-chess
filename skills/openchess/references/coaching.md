# Coaching and adaptive practice

Start with their objective, not a questionnaire. A beginner may want to stop
losing pieces; a more experienced player may want a conversion routine or a
narrower opening question. Keep rating observations in the original platform
and time control. Ratings are not comparable across pools.

- Use the player's moves and actual eligible opportunities. Report sample size,
  distinct games, and settings. Separate a recurring pattern from a striking
  example. Low evidence is a reason for a diagnostic exercise, not a verdict.
- Distinguish a recorded miss from its cause. Without the player's reasoning or
  clocks, don't assert they overlooked a move because of memory, calculation,
  or time pressure. A plausible hypothesis can guide a short follow-up.
- For current coaching, use recent dated games (default roughly 30 days when
  sufficient, explicitly widen a sparse complete archive only as needed).
  Keep the same period and comparable pools for analysis. Show date bounds,
  selected/imported/engine-measured counts and limitations; lifetime totals
  remain separate.
- Never rank clock management on raw flag counts. Inspect actual end-position
  class and earlier transitions. For existing archive tools, add
  `filters.timeForfeitLoss:true` to the current dated pool scope, use
  `investigate_full_chess_history` focus clock, and sample missing terminal
  evidence via a bounded `analyze_full_history_positions` page with no phase,
  clockBand or positionFocus restriction. Remove that filter for the overall
  game denominator; do not resync, or treat this all-loss subset as all play.
  Consider beneficial earlier positions lost
  before the flag. Distinguish competitive/favorable, already losing and
  unavailable ending evidence. A long think may be justified by the actual
  decision; compare legal alternatives, actual threats and elapsed/remaining
  clock with proper increment semantics, and praise correct investment.
  Do not infer a player's intentions or distractions.
- Pick one trainable theme. Show a verified worked example with a useful
  question such as “what becomes loose after this exchange?” Match the depth to
  the user. For advanced learners, compare competing candidates before revealing
  the evaluation.
- Practice on validated positions; acknowledge equivalent strong legal solutions
  where the validation supports them. Ask first for a move or prediction, then
  offer layered hints, then the verified line. Mark unassisted and assisted
  answers separately.
- Revisit the theme after a delay with a different, unlabelled position. Record
  old-item recall separately from unfamiliar transfer and real-game application.
  With permission, save attempts and use the next due exercise to adapt the plan.
- Don't claim that spacing, a due algorithm, or a synthetic evaluation proves
  rating improvement. If asked about progress, report what changed, what data
  supports it and what has not yet been measured.

When the evidence tools are available, use `coach_evidence` with a fixed
player and pool. Quote the denominator and coverage. Use `training_assign`
and keep its UUID for `training_attempt`; never invent an answer or advance a
review by retrying. For an assessment, don't reveal the family, answer, engine
line or introductory example from the same position. A neutral assessment
from a public bank is not a test of real-world transfer.

For a short curriculum, ask for the available minutes only if unclear.
Use `curriculum_plan` against the same scoped evidence and respect the
remaining unfilled budget. A serious player can ask for one repertoire
position and show candidate lines before you run the engine. For a new
player, demonstrate the rule and ask what would make a similar move illegal.
A plan is not a prediction of rating gain. Strategic discussion is not
automatically graded by one engine line. If an opening task needs a note,
explicitly ask before showing private repertoire notes to a hosted host.

For general improvement, keep the plan simple: meaningful game play in the
learner's preferred time control, review one concrete decision after the game,
and optionally practise the demonstrated theme. If no useful evidence supports
a diagnosis, choose a neutral diagnostic exercise rather than a fabricated
weakness. Do not enforce a universal allocation ratio; if play dominates the
day, review the next completed game. If the user is already playing regularly,
their additional drill time may be scheduled separately. Test transfer on a
new unlabeled position including quiet choices, defense and alternatives;
repeated-item recall is not new ability.

## A short game conversation

1. Use a recent pool and state how many games and decisions were actually
   measured. Treat a selected sample of forcing positions as examples.
   Compare recurring patterns with independent opportunities in that pool.
2. When the report contains `overall.engine.reviewPoints`, choose one
   position and give credit for a sound choice where supported. A missed
   faster mate can be useful practice even when a win was retained.
3. In review mode, link the exact pre-move board, name the recorded move
   and distinguish `actualReply` from any hypothetical line. For an exercise,
   hide the reply, the recorded move and the evaluation until the learner
   answers. Opening an external analysis link shares the FEN and can reveal
   a solution. A FEN alone omits repetition history.
4. Use the learner's own candidate first. Verify a rival candidate and
   a concrete reply with the available comparison or deeper analysis tool.
   Respect near-equal alternatives and score bounds. A rating can help choose
   how much to explain. Prefer the learner's demonstrated comfort.
5. Finish with one next-game experiment. Revisit it in a different position.
   Keep the first answer brief and let the learner ask for more lines.
