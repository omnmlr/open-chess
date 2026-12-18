# History-aware offline candidate comparison

A conversation follow-up asking "What if I played this instead?" previously
compared the current FEN in isolation. That discarded earlier repetitions
even if the completed-game chronology was available, which could change the
actual result of a legal candidate.

The existing evidence-only MCP `compare_offline_move` now accepts optional
up to 1,000 legal chronological UCI moves from the supplied starting FEN,
before the hypothetical candidate. Engine and candidate are compared at the
identical historical root. Each returned variation is independently replayed
from the historical fork and truncated at a verified automatic ending.
Rule-based immediate outcomes are separate from engine estimates and take
precedence. History before the supplied start is unknown; the FEN-only
legacy mode remains available with an explicit limitation. No extra tool,
engine allocation, provider requests, automatic visuals, or diagnostic score.

Independent actual Stockfish 19 control on an authored legal 15-half-move
cycle: the exact same root FEN and candidate Nf5+ ended in an automatic
fivefold draw with the supplied history, reported 0cp and one-ply line.
Without history the native bounded estimate was +559cp with a longer legal
variation and no established draw. An inferior historical h3 used two
searches and showed the alternative's exact draw; a separate 149-half-move
clock fixture gave an exact automatic 75-move-rule draw after the candidate.
These are targeted rule controls, not an accuracy or playing-strength
benchmark. Illegal, overlong and already-terminated histories were rejected
before launching Stockfish.

Actual native MCP test used ordinary completed-game prefix (Fool's Mate
alternative), historical repeated position, same standalone FEN, clock
termination and permitted-use gate. Focused and existing HTTP tests:
11/11 passing, no skips, 6.72 seconds; historical MCP case 2.83 seconds.
Model-driven host should preserve the real supplied game prefix rather than
guessing or flattening it into a FEN. No source-game identity or private data.
