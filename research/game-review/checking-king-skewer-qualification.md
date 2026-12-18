# Graded checking king-skewer practice

The new practice type is available from a completed game's measured missed
candidate, not just a shape recognized on a board. Existing mate,
immediate-defense and knight-fork practice are retained. The assistant
requests a practice exercise only after the player chooses it.

The solver independently tests every legal root checking slider, every
legal reply and all immediate legal recaptures of the same slider after
capturing the original target behind the opposing king. At least one
nominal material point must remain; automatic draws and immediate
opposing mates are rejected. A complete all-answer set must agree
between the actual chronological history and the standalone exercise,
contain the measured better candidate, and exclude the played move.
Geometry is only a prefilter. This finite criterion does not prove
deeper optimality, eventual outcome, or claimable draw adjudication.
Answer keys remain sealed and this is familiar practice, not new
independent assessment.

## Independent oracle

The exact offline oracle in the linked script was run in the release-candidate checkout. It independently derives a ray from the opposing king's location, replays legal UCI branches using fresh chess.js positions and its own copied repetition map, computes nominal material balance, and compares all accepted roots/minimum gains. It is not a chess-engine benchmark or proof of deeper consequences. It tests the specified finite exercise criterion. The generator uses xorshift32 (seed 8675309), checks valid FEN and nonterminal state, excludes duplicates, and stops after 240 distinct synthetic positions. These are not representative human games, and legal FENs are not necessarily reachable from a normal start.

Measured output:

- 249 distinct cases: 9 explicitly authored FENs and 240 distinct seeded synthetic positions.
- 12 positive positions (5 authored and 7 generated); 236 negative; 1 abstained; zero disagreements.
- Maximum observed checkedBranches 12. The authored 88-root case exercised root-cap abstention; the 768 branch-cap failure path was reviewed, not reached in this sample.
- Positive authored complete root sets and minimum nominal gains: bishopQueen e3d4 +600 cp; bishopRook e3d4 +200; rookQueen d4e4 +400; queenFar d3e2/d3e3/d3e4 each +900; queenRookFar d3e2/d3e3/d3e4 each +500.
- bishopMinor and queenLoss negative (possible recapture consumes the nominal gain); 149-halfmove fixture rejects draw; cap fixture is abstention.
- This sample does not establish recall across all skewer tactics; deliberately excludes promotion-created checking sliders, nonchecking skewers, deeper counterplay, and claimable draws. Root checkmate moves are a separate mate exercise.
- Earlier separate independent oracle run also tested known mirrored, multi-answer and historical-fivefold authored fixtures plus 240 generated cases using a different generator; zero disagreements. Some earlier generated positions may not have been distinct, so do not pool its count with the 249 distinct cases. Explicit historical replay had identical standalone root geometry but excluded the candidate when it triggered fivefold repetition.


Run [independent oracle](../../scripts/verify-skewer-oracle.mjs) from
the repository root with pinned dependencies:

```sh
node scripts/verify-skewer-oracle.mjs
```

## Native engine and actual MCP qualification

Candidate `b0e6aed7b842afc8922f4c7f88f3590fe141d855` (tree
`4993b588c9611e9a4f8733ff73b3d6c08018a3c7`) ran all five relevant
test files on the existing isolated ARM pilot under 400 MiB, 60% CPU
and 48-task cap. All **21/21** passed, zero failures or skips, 65.974
seconds of tests and 70.663 seconds complete SSM invocation
`2cad870a-a3a5-41f9-8739-5f408465ba8e`. Native Stockfish perft
independently reproduced the legal reply/recapture sets, and real
Stockfish career evidence selected the authored missed king-skewer
candidate and launched a familiar graded exercise. The actual MCP
review-to-practice route was also tested with an explicitly synthetic
authenticated engine fixture; not claimed as proof of a commercial
consumer chat. All existing fork, mate, defense, personal exposure and
career practice checks passed as well.

The actual multi-answer fixture accepted both e1c3 and e3d4; the exact
history-dependent fivefold control was rejected despite matching
standalone geometry. The test games/positions are authored controlled
fixtures, not actual user game histories or a learning transfer study.

No provider calls, new resources, endpoint upgrade, or public launch.
Stable Caddy, consumer and history helper stayed active before and after.

## Actual individual game review follow-up

After the synthetic authenticated-review control and real native career test,
we separately ran an individual game review over the actual MCP service with
native Stockfish 19 and the authored completed-game PGN. The evidence-only
review identified Bd4+ as the measured missed skewer, continued through both
plies to completion, then the separately requested practice returned an
answer-hidden board. The legal solution was accepted as familiar practice;
zero independent assessment attempts. No provider game or named consumer
assistant was used. Exact draft `3f583287e35d6190aa6358835641565c46e63854` (tree `4e60dd063cf91ec3336411fc8f0ed394b8dd455a`), command
`b2ee08f9-6783-4d4b-9dd9-72a63ef6d457`, targeted 1/1 passed with no skips,
10.169 s test, 15.804 s entire isolated invocation; stable services active
before/after. Same resource caps, no production upgrade or new spending.
