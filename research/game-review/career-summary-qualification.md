# Conversation-first career response qualification

December 18, 2026. The consumer `analyze_full_chess_history` default now returns
a compact projection of the same full archive result; `detail:"full"` requests
the original bounded detail. The archive computation is unchanged. This is
response-size reduction, not a claim that projection makes database work or
engine analysis faster.

## Controlled actual MCP comparison

Reopened the independent engineer's existing authored 20,000-game local
SQLite QA archive after its writer was closed, used the actual history helper
on loopback and the actual consumer MCP SDK (external provider callbacks
disabled; no engine run). No reimport or raw record export. The baseline
configuration had optional visuals enabled and archive engine evidence
attachment disabled, matching the prior payload measurement. Both calls
returned all 20,000 games, 106,656 own moves and 86,656 measured elapsed-clock
intervals, with identical four broad pool groups, exact pool clock phases,
rating summaries, archive coverage and game outcome aggregates. All seven
optional visual options were preserved. Two actual requested visuals (rating
history and Chess Wrapped) were resolved using the default/full receipts and
compared for equality.

| Actual SDK result bytes, JSON UTF-8 | Full explicit | Summary default | Reduction |
| --- | ---: | ---: | ---: |
| Structured content | 71,312 | 25,396 | 64.4% |
| Entire result, including text and private visual capability | 81,454 | 37,151 | 54.4% |

The table is the one observed run before the final minor guidance wording
edit; the wording is not an attempt to claim exactly the same byte count
afterward. The full baseline reproduced the earlier independent measurement
exactly. Each independently issued visual receipt was approximately 7.8 kB and is also
included whole in the assistant-only text block for text-only hosts. We did
not shorten or alter that capability. Observed wall time was 2.39 versus
2.75 seconds on this local run, not a latency improvement benchmark.

The summary pool evidence totaled about 6.2 kB; training recommendations were
only 220 bytes, so they were retained rather than suppressing useful advice.
The default explicitly names omitted detail fields, retains coverage and
uncertainty, and instructs the assistant to obtain the bounded full report
or a focused investigation instead of treating missing display arrays as
empty evidence. Overall opening highlights are capped at three entries
from the full view's already bounded list.

A focused automated actual-MCP test using the committed authored twenty-game
timing fixture verifies default vs explicit summary, explicit full parity,
the actual helper query with no presentation parameter forwarded, exact
optional visual data, and unchanged internal comparison, skill and explicit
comprehensive overview paths. The engine-progress receipt and incomplete
archive status are preserved verbatim by projection. No named consumer UI,
provider fetch or real-human learning claim follows from this test.

Reproduce the small controlled qualification with
`node --test test/career-summary.test.mjs`. The large authored archive was
temporary and belongs to the separate 20k scale experiment; this repository
does not contain its raw PGNs, private continuation, or generated database.

## Independent integrated review

At exact integrated checkpoint `f167f918c76ffc253c51ffea92306c3d9b2b8fbe`,
a separate reviewer examined the projection against the actual 20,000-game
archive contract and reran the two focused `test/career-summary.test.mjs`
tests through actual SDK/localhost transport (2/2, no skips). Exact cohort,
observations, denominators, scope, uncertainty, rating qualifiers and engine
progress remain intact. Omitted fields are expressly not zero values.
Optional receipt issuance precedes projection, with rating and Wrapped
visual data parity, and explicit full detail is unchanged. Comparison, skill
and comprehensive rendering paths remain unaffected. Existing oversized
visual-receipt guard can still omit a receipt on unusually wide evidence;
summary guidance correctly qualifies optional receipts. No material finding.
The private authored 20,000-game scratch DB, PGNs and test token were removed
after all test handles closed, leaving only durable aggregate evidence.
