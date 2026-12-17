# Consumer learning journey

OpenChess supplies verified chess exercises, staged guidance, and compact
observations for a host assistant to explain in its own words. No engine or
paid inference service is needed to grade these bounded positions. The
consumer-facing workflow is not a chess-rating product.

## A natural conversation

1. “I've never played. Teach me chess.” Start **beginner** mode. Work from
   board orientation and piece recognition through all six kinds of piece,
   captures, check, checkmate, stalemate, special moves, common draws,
   material, opening principles, tactics and a basic pawn ending.
2. The learner plays or selects their own answer. The same board is retained
   for incorrect or illegal moves. Request another hint only if needed:
   first a general principle, then a more specific cue, then a suggested
   answer with square highlights/arrows for moves. The learner must still
   submit and verify the move.
3. Four connected guided moves finish a legal seven-ply mini-game. Black's
   replies are **scripted deliberately imperfect teaching moves**, not
   Stockfish or a realistic opponent. The queen-and-bishop mating pattern
   illustrates vulnerability rather than a universal opening strategy.
   Next, the existing Stockfish training board can provide independent play.
4. “I already know the basics.” Start **diagnostic** mode. Separate positions
   test individual beginner lessons rather than asking the learner to
   self-report proficiency. No hints or results are shown while active.
   Each checkpoint accepts one response. The completed diagnostic recommends
   skipping only those particular demonstrated lessons; untested concepts
   and the guided example remain.
5. “I have 15 minutes; what should I practice?” The plan recommends bounded,
   selectable exercises, guided remediation after relevant missed items, and
   due recall checks. A targeted opening, tactical, defensive, material,
   endgame or time-pressure focus is also available. Estimated exercise
   durations are coaching targets, not measured completion times.
6. “Test whether I've learned endgames.” Start a **focused diagnostic**.
   Additional assessment positions reuse the existing held-out curriculum
   catalog (including exhaustive mating proofs and pinned Syzygy win/draw
   outcomes). This records new-family observations separately from practice.
   A correct new-family attempt following related training is encouraging,
   but does not establish causal learning transfer.
7. “I lose too many blitz games on the clock.” Once the completed-game
   analytics supports that inference, the assistant can choose the
   time-pressure focus with a 60-second default practice target or a
   10–300-second target. The service reports wall time between presentation
   and response, including assistant/network latency, **not** a measurement
   of player thinking speed. The host can show a local countdown but should
   not infer a speed rating from these observations.

## Shared backend contract

The anonymous service is `createConsumerLearning({secret?, now?})` in
`src/consumer-learning.mjs`. It exposes:

- `start({mode?, focus?, minutes?, exerciseId?, session?, timedSeconds?})`.
  Mode is beginner, diagnostic or practice. A balanced/beginner diagnostic
  transitions into the remaining beginner lessons; other diagnostic foci
  finish a targeted independent assessment. Practice can select a concrete
  exercise ID from the library or plan. Providing a prior continuation
  carries its history into a new session and closes its active exercise
  as abandoned; use resume to continue without changing progress.
- `act({session, action, move?, answer?})`. Actions are move, answer, hint,
  next, skip and resume. The user need not enter coordinate notation; a
  host can translate plain speech or submit from the board. Choice-only
  steps can lack a board. Feedback includes whether a submitted move is
  legal and meets the selected teaching objective. Diagnostics withhold
  this until their conclusion.
- `plan({session?, minutes?, focus?})`. Returns a prioritized, bounded
  time-budget plan and dates of upcoming same-item reviews. The planner
  reuses the existing curriculum scheduling work. Refresh the plan after
  actual results rather than treating the recommendations as achievements.
- `library({focus?, difficulty?, query?, limit?, offset?})`. Lists verified
  practice metadata and evidence sources. Never returns answer keys or
  assessment card IDs.
- `getEvidence({session})`. Verifies the continuation before returning
  recorded observations; withholds results during active diagnostics.

A `learning-step` includes its opaque continuation, title, goal, current
position(s), permitted interaction, estimated remaining minutes, progress,
feedback or hint, and evidence. Every successful action returns the old
exercise ID and action in an action receipt. Guided replies are legal and
separate positions with UCI and SAN. Interactive clients can animate the
reply; text-capable clients can explain it without exposing internal FEN
notation. A completion screen contains no active board.

## Learning evidence

Separate counts are exposed for:

- first unhinted attempts on fresh items in this record;
- the subset that were diagnostic versus ordinary practice;
- distinct assessment attempts following previously recorded related
  practice;
- guided lesson completions, hinted corrections, familiar-item practice;
- due, unaided recalls and skipped steps.

A wrong first unhinted response remains a recorded miss even if a later
hint produces success. No assisted, repeated or guided success becomes a
fresh independent assessment. The record contains at most 80 recent
observations plus a bounded seen-item ledger; truncation is disclosed and
old seen items do not become novel. Recalls are tracked by exact library
item, not inferred ability. A first practice schedules review after one
day; only a newly assigned due unaided recall can advance through default
intervals of 1, 3, 7, 14 and 30 days. Early and same-day retries cannot
advance or postpone the schedule. A failed/cued due recall resets it.
These are explicit defaults, not fitted or optimized memory curves.

The curriculum is public, so outside exposure, external assistance and
learner identity cannot be established from these observations. A score
on a small exercise bank is not a validated skill rating or evidence of
mastery. The service cannot observe an individual's thoughts; a host may
contextualize evidence but should not invent confidence or attribution.

## Continuation and privacy

Anonymous state is authenticated and encrypted with AES-256-GCM, bound to
the curriculum revision, with a 31-day rolling lifetime and an encoded
16 KiB upper bound. The compact state contains only exercise IDs,
observations, due dates and progression, not names, credentials, game
archives or chat text. With a configured operator secret of at least
32 bytes it survives process restart while the same revision is deployed.
The default process-local key deliberately does not. Save the latest
continuation privately to resume it; sharing/copying a token permits
branching that anonymous record. It is not an identity credential and
cannot be merged into a different user's authenticated player history as
proof of identity. Do not log or expose these continuations. A future
curriculum revision needs a migration if old progress must be retained.

## Educational and chess references

- [FIDE Laws of Chess](https://handbook.fide.com/chapter/E012023), sections
  2–5 and 9. The beginner content is original, rules checked with chess.js;
  claimable draws (threefold and fifty moves) are distinguished from
  automatic outcomes (fivefold and seventy-five moves, with mate
  precedence).
- Roediger & Karpicke, 2006, [Test-enhanced
  learning](https://pubmed.ncbi.nlm.nih.gov/16507066/), reports improved
  delayed retention after retrieval practice in prose-learning experiments.
- Cepeda et al., 2008, [Spacing effects in
  learning](https://pubmed.ncbi.nlm.nih.gov/19076480/), supports revisiting
  information over time; the study does not validate our chosen discrete
  intervals for chess.
- [Existing curriculum bank](curriculum-bank.md), [engine
  evidence](engine.md), and [Lichess open database](https://database.lichess.org/#puzzles)
  document proof and licensing for original and imported exercises. The
  education principles inform the design; chess-specific efficacy still
  needs a held-out real-player study.

## Reproduce

```sh
node --test test/consumer-learning.test.mjs
node examples/consumer-learning-demo.mjs
```

The example uses scripted learner responses and a deterministic clock; it
proves the software workflow and legal game replay, not that a real
beginner learned chess or a particular consumer AI client can render it.
