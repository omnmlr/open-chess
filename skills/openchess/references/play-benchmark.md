# Play, matches and benchmarks

## Play
- Check each participant is authorized to play. Use controller state for turn,
  seat, legal move, revision and result. Submit one move for the stated
  revision; after failure or a dropped reply, inspect state before retrying.
- Share only session-scoped participant invitations through a suitable private
  channel. Do not print seat secrets in a public result or send them to other
  third parties. Separate agents need access to the same controller. Without it,
  explicitly exchange the agreed PGN or moves as manual state and validate.
- Offer post-game analysis and export the completed validated PGN. Use Lichess
  only through permitted workflows with informed authorization; never use a
  human account to automate moves or give live aid outside platform policy.
- Local annotated PGN is a portable way to begin a private study. An upload
  reveals data to the receiving platform. Explain this and obtain permission;
  don't imply automatic tracking of private training attempts.

## Benchmark
- Declare how the model receives the position, prompts, move notation,
  legal-move information, tools, and time/attempt budget. Keep position-only,
  legal-moves-provided, engine-assisted, and full-tool runs separate.
- For unassisted runs, don't put the test label, solution or opposing adapter's
  feedback in the participant context before submission. Don't use coaching
  history, analysis tools, or an engine. Keep objective grading independent.
- Save evaluation suite/version, participant model and environment if known,
  color/opening assignment, conditions, failures and validated game records.
  Use matched settings for comparisons and label manual transfers accordingly.
- Report uncertainty, sample size, retries and illegal moves. Scripted runs
  qualify the harness, not a live model. Do not publish a claimed Elo that the
  sample and opponent pool cannot support.
