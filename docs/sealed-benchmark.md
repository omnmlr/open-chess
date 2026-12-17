# Run a sealed chess benchmark

Keep the operator grading key away from participants. A separate process or
host should receive only the prompt packet, not the entire repository or the
key directory. This matters for local MCP and CLI too: "unassisted" describes
the intended run configuration. Merely printing fewer fields does not prove
that an assistant could not read an answer file. A public packet is not an
unseen test, even if IDs are opaque.

```sh
node bin/openchess.mjs benchmark-key examples/sealed-public-suite.json private-key.json
node bin/openchess.mjs benchmark-packet private-key.json prompts.json --mode unassisted --format fen
node bin/openchess.mjs benchmark-lock prompts.json replies.json locked.json
node bin/openchess.mjs benchmark-score private-key.json prompts.json locked.json report.json
```

Give participants the **prompts only**. Record one UCI response or an explicit
failure per ID as a JSON array, for example
`[{"id":"COPY_PROMPT_ID","response":"e2e4"}]`. Responses are locked against the
exact packet before grading. Absent answers count as missing, not as correct.
A legal but incorrect answer is distinct from an illegal move, invalid
format, timeout or provider error. No retries or corrected answers silently
replace the recorded result. Do not store transcripts with private data in
repository fixtures.

The public example has 11 cases across rules, board-state understanding,
legal multi-move calculation, exact short mates and pinned endgame categories.
For calculation, producing a cooperative line ending with checkmate of either side does **not** prove that the
line forces the result against every defense. Forced-mate tasks prove the
root move separately. Endgame tasks use all root moves with the best verified
WDL category, not DTZ or engine scores. For explanation quality, use separate
human review and the [skill evaluation rubric](skill-evaluation.md); the
move grader cannot infer instruction quality from a legal variation.

For a paired comparison, supply known conditions to
`benchmark-evaluate KEY PROMPTS LOCK CONDITIONS NEW_ARM`, then run
`benchmark-compare ARM_A ARM_B --vary model`. Follow
[paired-benchmark.md](paired-benchmark.md) for exact conditions. Prospectively
chosen independent groups and complete outcomes are necessary for inference;
public, dependent or tiny samples remain descriptive. Supported packet forms
are FEN, PGN and structured board JSON (castling, en passant and counters included).
If a move prefix is known, non-PGN prompts include it explicitly as well. Keep the same case IDs across arms,
change only a recorded factor, and never pool distinct assistance conditions.

## Observed runs

- Actual CLI tests lock two fixture arms, preserve illegal and missing
  responses, and refuse inferential p-values on the public suite.
- One fresh available assistant worker received four prompt-only,
  authored cases (legality, forced mate in two, four-ply calculation, and
  piece counting), with an instruction not to use tools. The scorer accepted
  all four replies. This was a small descriptive integration check with
  an unverified model revision and no externally attested tool isolation,
  not a model ranking or an Elo estimate.

The [recorded sample](../examples/observed-assistant-sample.json) contains its
exact prompt packet, replies, response-lock digest and outcomes, with no
grading key or account material. An eligible prospective pair also requires
known attempt timing; a response exceeding the declared budget cannot be
reported as a pass. A missing timing receipt keeps comparisons descriptive.
