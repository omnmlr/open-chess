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

Follow-up integration: export of the preceding completed-game position now
includes the exact legal starting FEN and chronological UCI prefix,
`selectedPosition.history`, in structured and text fallback evidence. This
lets a host compare a hypothetical candidate without guessing UCI from SAN
or flattening known history. The same actual MCP repetition control now
obtains its history from the real completed-game export, then invokes
`compare_offline_move` directly. No additional engine search on export, no
external upload and no original identifying headers. Targeted candidate/
premium review tests passed 13/13 at 12.61 s, including real native special
move verification, both-player review and the historical draw case.

Independent host-discovery check: a separately instructed assistant was
given the authored completed PGN and the natural request to compare Nf5+
with the actual h3 while preserving previous repetitions. Without matching
expected outputs or reading implementation, the evaluator discovered and
invoked the real local export and two actual native Stockfish candidate
calls. It retrieved the 15-half-move prefix, then correctly explained the
fifth occurrence and automatic draw on Nf5+, contrasted actual h3 with the
bounded -5.37 White estimate, and stated unknown pre-start history. All
three calls succeeded with no custom UI advertised, no network or account
access. This is controlled assistant tool-discovery evidence, not named
consumer host qualification.
