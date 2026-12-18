# Chess.com official PubAPI partial multi-month transport and recovery

Scope: API protocol and durable SQLite transport validation using the
`erik` account used as an example in Chess.com's
[official Published Data API documentation](https://www.chess.com/news/view/published-data-api)
and [PubAPI usage guide](https://support.chess.com/en/articles/9650547-what-is-the-pubapi-and-how-do-i-use-it).
No login, private game access, site scraping, model training, individual
coaching output or raw dataset retention.

A real provider archive list showed 234 listed months. The experiment
intentionally used only the three newest listed months, paused after the
first real completed month commit, closed and reopened the SQLite store
with the same private token, and resumed at the exact next month. No
traversal request was made for September or the remaining 231 months.

| Actual API observation | Returned | Eligible |
| --- | ---: | ---: |
| December 2026 | 8 | 7 |
| November 2026 | 24 | 24 |
| October 2026 | 16 | 15 |
| Total | 48 | 46 |

All 46 eligible IDs reconciled exactly through three private evidence pages.
The independent monitor separately counted raw JSON fields, normalized
source identity and completed-game eligibility before archive ingestion,
then matched every page's source ID, timestamp, time class and rated status.
It shares the product's legal PGN parser, not a second independent rules
engine. The overall and three period statistics matched the separate
aggregator exactly: 26 wins, 4 draws, 16 losses, 1,530 subject half-moves.
Zero eligible cross-month duplicates and zero source identity mismatches.
The final archive correctly remained paused/incomplete, 3/234 provider
months traversed (not an estimate of game coverage).

Actual serial requests: 5, maximum concurrency 1, decoded 177,560 response
bytes. Conditional October request via actual provider adapter sent both
ETag and Last-Modified validators and received HTTP 304, no body or batch.
This is a transport cache validation, not a claim that an actual complete
archive refresh ran. Total 5.436 s; local SQLite file 282,624 bytes. The
private temporary store, token, PGNs, IDs and source bodies were removed.
Only minimized aggregate receipt remains. A separate reviewer reconciled
request counts, bytes, saved/reopened cache state, month totals, exact
overall statistics, pagination and cleanup and found no actual defect.

Reproduce only where legitimate documented PubAPI use is permitted:
`node scripts/qualify-chesscom-multi-month.mjs --example-erik` in the installed
repository. Max 8 sequential requests, 8 MiB response budget, bounded
time and explicit 3-month scope; no redirects, credentials, retries to
bypass limits, or full career scan. Source data may change in a future
execution. This is not a real-player coaching evaluation, named consumer
client test, or qualification of 20,000 real provider games.
