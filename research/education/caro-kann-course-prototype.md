# Caro-Kann starter: isolated education prototype

Status: research prototype only. No MCP tool, catalog change, UI, diagnostic, provider fetch, main merge, or deployment. Existing references and assessments are untouched.

## Reproduced failure on `ce5a8e8`

`exploreConsumerOpening('Caro-Kann')` returns a named B10 reference with legal `e4 c6` and named continuations. `createConsumerLearning().library({focus:'opening',query:'Caro-Kann'})` and the unhyphenated query return no objects. The former reads a verified Lichess opening index; the latter filters a different authored exercise library by title/topic/goal/motif. The private training assessment bank contains a Caro-Kann recognition prompt, but turning it into a public item would expose unseen assessment content. The opening reference tool is read-only and does not by itself request native board rendering. A host's instruction to play the Black pieces while the next step is White's demonstrates a mode/turn mismatch, not a defect in chess legality.

## Deliberately small teaching scope

- Advance after `1.e4 c6 2.d4 d5 3.e5`: demonstrate `...Bf5 4.Nf3 e6`. Teach the alternate `...c5 4.dxc5 e6` as a separate challenge to the pawn chain, not as a globally superior move. The opening catalog pins the recognizable `...c5` prefix as B12 Botvinnik–Carls. Black does not instantly regain c5; it opens the bishop line.
- A Classical deviation after `1.e4 c6 2.d4 d5 3.Nc3`: practice `...dxe4 4.Nxe4`, then allow `...Bf5` or `...Nd7` for different legal development plans. Each reply is authored and deliberately bounded, not an asserted forced or engine-best sequence.
- Every authored demo, allowed learner move and scripted White reply is replayed by chess.js. Finishing two decisions is evidence of those decisions only. A repeat due after a simple 24-hour pilot interval is a guided familiar review: the decision still has a strategy prompt and the learner may take either valid branch. It is not uncued recall, transfer, or mastery. The interval is a product choice, not a measured chess-learning result. Delayed retrieval is motivated by Karpicke & Roediger (2008, [study](https://pubmed.ncbi.nlm.nih.gov/18276894/)) on vocabulary, not evidence of transfer or mastery in chess.

## Contract

`createCaroKannStarterCourse()` is an injectable-clock, isolated in-process exerciser. Hold the opaque `session` server-side and send only `view` to a UI. The prototype does not have a deployable persistence/transport layer. Integrate later with the existing protected, versioned learning continuation and per-action stale replay rules (retain exact returned continuation, never send hidden exercise definitions). Changes before review: no new player data or external requests.

The view uses a distinct instructional role and board side: demo `watch` accepts Next only, practice `your-move` requires Black to move; White’s scripted response is included atomically with the accepted move and always leaves Black to act again or displays completion when the objective is done. A valid move outside the chosen commitments does not change the board or become a blunder. Wrong side, empty square, illegal, out-of-syllabus and malformed UCI are separate responses. Revision checks reject repeats; exact last board is available on resume. An uncued attempt does not expose answers or future opponent choices. History and the approved native Board design require no remote assets. The widget integration must show explicit role, color/orientation and next-action text; a text-only host should consume the same public view without pretending it rendered a native board.

## Next gate

Run `node --test test/opening-course-caro-kann.test.mjs` after package setup. For integration, test signed resume across processes, backward revision compatibility, assistant natural notation routing, privacy of answer/reply material, a 320/390/800 viewport browser lane with both themes, and ordinary-user completion in each supported host. Separately evaluate delayed recall and an uncued **different** opening position to assess transfer. Add mainlines, Exchange, Panov, Two Knights, Fantasy, deviations and source-backed concepts through authored coverage, not by relabeling an encyclopaedic reference as a course.
