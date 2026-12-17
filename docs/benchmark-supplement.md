# Public benchmark supplement

The 36-case [supplement](../examples/sealed-public-supplement.json) extends
the small starter suite. Use it as a reproducible checkout and diagnostic,
not a hidden competition dataset. All fixture positions and sequences were
constructed for OpenChess (seed 867531 plus authored rules and replay cases);
no game usernames, quoted annotations, or licensed puzzle datasets are
included.

| Domain | Cases | Scoring |
| --- | ---: | --- |
| Legal moves | 6 | Any legal UCI move, including explicit suffix when promoting. Includes en passant, restricted castling rights and three only-move check evasions. |
| Board state | 6 | Count non-pawn pieces for the side to move after replay. Prefixes include captures, castling, en passant and promotion. |
| Forced tactics | 10 | First moves that force a mate on the second move against all legal replies. Immediate mate is absent by independent enumeration. |
| Cooperative calculation | 6 | Any legal mating line of exactly 3, 4 or 5 plies, not a claim that the defender is obliged to cooperate. The grade accepts valid alternatives to the reference line. |
| Endgame decision | 8 | Any move preserving the best five-valued root WDL category in a fresh KQvKR or KRPvKR position. Every legal move is probed; weaker alternatives exist in each case. |

An expert can solve some legal/board questions quickly. The value of this
supplement is covering distinct failure modes, not demanding elite
performance on every case. WDL does not grade speed, an entire endgame
conversion, or treatment of repetition and rule-50 history. Cooperative
line scoring cannot stand in for a forced tactical proof. The suite does
not score subjective positional judgments, strategic plans or explanation
quality as unique outputs; see [assistant skill checks](skill-evaluation.md)
for a separate human-reviewed rubric.

## Repeat locally

From the repository root, in a private work directory:

```sh
node --test test/sealed-supplement.test.mjs
node bin/openchess.mjs benchmark-key examples/sealed-public-supplement.json supplement-key.json
node bin/openchess.mjs benchmark-packet supplement-key.json supplement-prompts.json --mode unassisted --format fen
```

Change the example output paths if they already exist. Keep the grader
key away from the participant. Sending only the sealed prompt strips
answer keys, labels and legal moves (unless legality assistance is
selected). The source fixture is public and known answers can be
reconstructed; prompt sealing does **not** make a public fixture
uncontaminated or enforce model/tool isolation. Salts and packet IDs
change for fresh key creation; to compare separate arms, reuse the same
key and preserve the prompt and locked response digests.

The default tests use only the toolkit and verify reference responses
and negative controls across FEN, PGN and board JSON. For **separate**
legal-replay and tablebase verification, install the external optional
python-chess 1.11.2 verifier in an isolated environment and provide a
trusted local Syzygy directory. Files, hashes and exact checks are
listed in the [verification script](../examples/verify-sealed-public-supplement.py).
It downloads nothing, validates all table digests first, independently
replays legal moves and cooperative lines, enumerates every mate-in-two
defense and probes the WDL of every candidate. With `--key` it also
compares the toolkit-generated legal sets, answer sets, and count answers.

```sh
python3 examples/verify-sealed-public-supplement.py --tables /path/to/pinned-syzygy --key supplement-key.json
```

These tests and generated reference responses are **not model runs**.
No assistant score, confidence interval, Elo, or efficacy statement can
be inferred. The suite marks `provenance: public` and
`independentGroups: false`; group IDs track this fixture set, not
statistical independence. For comparisons with inference, preregister
prospectively sampled, independently grouped positions, use separately
locked responses, and report the named differing condition.

## A small actual assistant pilot

In one fresh session, a real assistant received restated, answer-free FEN
prompts on eight deliberately selected public cases and instructions not to
use tools or lookup. The supplied responses passed **7 of 8** (two forced
tactics, two cooperative lines, two decisions preserving exact endgame WDL,
one legal-move case). In the remaining case it counted eight non-pawn pieces
when the legal position has seven. Both cooperative lines were different from
the checked-in fixtures and accepted on legal replay. The other 28 cases were
not presented and are not part of the denominator.

[Exact positions, answers, verdicts, and grading fingerprints](../examples/observed-public-supplement-pilot.json)
are available for reproduction. This is a real task sample, not an
attestation of tool isolation, a named model score, or an estimate of model
strength. The cases and rules are public and the sample was selected, not
preregistered or representative. No claim about inference budgets or rating
can be made from this pilot.

The fingerprints in the pilot record identify the historical grading run.
Fresh keys intentionally use different salts and prompt IDs. To reproduce the
grades, map the supplied replies by public case and run a new packet; do not
expect the historical fingerprints to repeat.
