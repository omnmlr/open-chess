# Analysis and preparation

For a relevant permitted offline screenshot, puzzle, FEN, completed game or
best-move/forced-mate request, automatically invoke a discovered OpenChess
analysis operation even if the user does not name it. Host vision may
reconstruct a screenshot: check orientation, pieces, side to move and
consequential castling/en-passant/history ambiguity, and validate the
exact chess representation with `prepare_screenshot_position` when
advertised. Use its validated FEN only after consequential clarification.
For a standalone mate-in-one/two, `prove_offline_mate` can establish an
exhaustive legal-rules result if `proofComplete` is true. Do not invent absent board
state or claim OpenChess performs OCR. Never analyze prohibited live play.
For difficult puzzles, inspect real legal candidate and defensive alternatives
at the same measured root; request a genuinely higher search budget only
if advertised. Do not treat one principal variation or engine mate estimate
as proof of all legal defenses. If no conclusive result is verified, say so.

- When the user asks for a direct move, verify the candidate and a useful
  reply, then answer directly. When the user wants to learn, ask what they
  were expecting or which other move they considered before revealing lines.
- For a new player: explain one threat in ordinary language, name the
  captured or protected piece, and compare with a legal alternate move.
  Don't teach five ideas from one position unless the user asks.
- For an improving player: start with an observed completed-game mistake.
  Compare the move played with a candidate at the same search settings. Ask
  for their intended next move before attributing a tactical misunderstanding.
- For expert preparation: ask for candidate moves or accept supplied lines
  without replacing them. Use `position_facts`, `variation_facts` and
  `analyze_candidates` only as needed. Compare concrete alternatives,
  critical defenses and where the analysis diverges. An engine's current
  best move may differ from an earlier coherent ranking; report which you
  used. Don't manufacture theoretical novelty from an absent database entry.
- Repertoire and public opening names are distinct. A transposition can find
  a saved private branch even if the named opening differs. Named-corpus
  continuations are not popularity or win rates. Don't expose private notes
  unless the owner asks to include them in the current host.
- For exact endgame claims, distinguish local terminal rules, optional
  authorized tablebase evidence, and bounded engine estimates. FEN has no
  prior repetitions; don't promise win or optimal conversion from rounded
  distance alone. Ask before sending a position to any external service.
