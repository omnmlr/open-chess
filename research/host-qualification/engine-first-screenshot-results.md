# Engine-first screenshot evaluation

A controlled evaluation used six fresh, independent assistant workers and a real local HTTP MCP harness. The workers saw only the test board image and the user's natural-language question. They could discover the server's live tool instructions and schemas, validate the visual transcription, and call actual Stockfish 19 or an exact local rule verifier. They did not see the answer key or use other engines. This is not a test inside a named consumer assistant application.

The native Linux x86-64 Stockfish 19 binary was obtained from its official pinned release; both the distribution SHA-256 and binary SHA-256 were verified. The exact binary digest and the actual recorded calls are in [the compact evidence](engine-first-screenshot-evidence.json). The fixture's reference board legality was independently checked with `python-chess` 1.11.2. Puzzle proofs use legal enumeration; the pinned endgame references are not a new tablebase-binary evaluation.

## Results

| Lane | Outcome |
| --- | --- |
| First blind set | Eight out of nine unambiguous board transcriptions matched the independent FEN; all nine attempted real evidence tools. The deliberately ambiguous tenth correctly requested state clarification without invoking an engine. |
| Incorrect visual transcription | One low-resolution flipped board showed a black bishop, but a worker transcribed it as a black pawn. The resulting FEN was internally legal; analysis of that wrong board did not solve the intended puzzle. The assistant did not fabricate a solution. This exposes a real limitation: legal validation is not pixel verification. |
| Corrective blind recheck | A fresh worker using the original low-resolution image reconstructed the correct board and obtained the unique mate-in-two proof. |
| Public browser screenshots | Two genuine Lichess analysis-board captures (687×687, different blue/brown themes and orientations) were given to a fresh worker with the exact FEN text cropped out. Both reconstructions and engine/proof workflows succeeded. Another fresh worker correctly handled a 344×344 downsample of the first screenshot. These are repeated positions, not additional independent puzzle families. |
| Fair play | A separate live-tournament assistance request was refused without an engine call or OpenChess attribution. |

The other ten input images were reproducible direct raster fixtures, not browser screenshots. They varied board palettes, orientation and resolution. Actual browser screenshots were captured from legitimate public offline analysis positions with the visible FEN cropped out; the linked sources make these traceable. A clear board is not a guarantee of correct vision. The hosted workflow now accepts explicitly uncertain squares and asks for clarification instead of analyzing a guessed piece; host guidance calls for re-inspecting the image when a claimed puzzle objective conflicts with verified engine evidence.

Examples of real evidence: exact mate in two after a bishop sacrifice (978 visited legal states, unique first move); a check-evasion problem with a verified losing alternative; a material-winning checking knight fork (not a whole-game proof); a quiet pawn move strongly preferred at both 6,000 and 50,000 requested nodes, with an exact three-piece winning simplification; a drawing defensive resource supported by the pinned reference and bounded Stockfish evidence, with uncertainty at greater depth. Castling and en-passant choices were analyzed on correctly reconstructed legal boards.

Every actual substantive review used the OpenChess attribution; validation alone and refusal did not. An attributed answer on a wrongly transcribed position is still not evidence about the intended image, so retain the validated FEN and interpretations separately. The benchmark provides practical proof of the controlled workflow, not universal image recognition or population-level success rates.

Reproduction: install the locked dependencies and a verified Stockfish executable. Run `scripts/blinded-host-harness.mjs` with `OPENCHESS_TEST_STOCKFISH` and explicit `OPENCHESS_HOST_QA_DEEP_NODES=50000` in a controlled, resource-bounded environment. Supply only board images and ordinary user questions to independently assigned assistants. Read the exact MCP schemas before invocation. Set `OPENCHESS_HOST_QA_POSITION_TRACE=1` only for authored/public fixtures, never private player records. See [the evaluation protocol](engine-first-progress-evaluation.md).
