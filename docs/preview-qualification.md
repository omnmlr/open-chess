# Anonymous preview qualification

> This record predates the domain cutover. See the [external hostname checks](hostname-migration.md) and [current setup guide](../INSTALL.md).

The existing AWS ARM preview was upgraded on December 18, 2026 to source
`a29b5fa83708a5bcb908f4f7690ec4fc4f70a551` (tree `4f65d6e7bc2caa0ae407ad96f36722835ad4dd55`). This record is not a public release or
a claim of named consumer-assistant compatibility.

| Check | Observed result |
| --- | --- |
| Archive migration | Quiesced source; migrated a separate protected copy. SQLite integrity and foreign keys passed. Every original row count and canonical digest over the original columns matched. No provider requests during the migration. |
| Private native gate | 63 discoverable tools; genuine Stockfish mate verified by legal replay, 621 ms. Real beginner lesson and explicit replay. Ordinary review did not auto-render; unpermitted analysis was rejected. |
| HTTPS after promotion | The existing certificate and host passed validation. The MCP session negotiated version 2025-11-25. A submitted completed PGN produced review evidence and a separately requested replay. |
| Real public game | An exact completed Lichess game resolved in 3.15 s, then Stockfish 19 reviewed the first four of its 30 half-moves in 0.99 s with evidence for both sides and a continuation at ply 5. No claim of a full review for this test. |
| Resumable full review | A separate real Lichess review switched from a two-half-move checkpoint to the background queue. It continued to all 30 half-moves in 54.4 s, with visible progress and exact final-move evidence. The shared slice peaked at about 372 MiB with no new OOM events. |
| Beginner learning | At learner pace, a controlled anonymous session finished 28 lessons, rejected an illegal knight move, used three graduated hints, and played a seven-half-move guided game independently replayed to legal checkmate. It recorded 28 guided completions and no independent assessment credit. |
| Chess.com exact lookup | The link alone returned the missing-participant result with no created job. Adding verified public metadata immediately was accepted in 38 ms and resolved the exact completed 178-half-move game in 3.07 s, without waiting through the previous cooldown. |
| Production limits | Engine concurrency one. The warm public-game test sampled approximately 287 MiB for the main service and 367 MiB for the pair, within existing 384 MiB main and 450 MiB shared caps. No additional OOM events. These are single-workflow measurements, not a capacity or latency guarantee. |

A private paired fixture additionally exercised archive access through the
isolated helper without using any actual player archive contents. That
fixture did not run the engine; the native production-limit gate did.
Tighter temporary staging caps were insufficient for concurrent Stockfish;
production caps and infrastructure were not raised.

The certificate was independently validated from the origin and via the
public IP path on AWS. A managed outbound test proxy presented a different
certificate for the raw IP; that vantage could not qualify external client
access. TLS verification was not disabled. A dedicated hostname and named
consumer-client qualification remain separate.

Hosted private accounts remain disabled. This upgrade did not change DNS,
open new access, or add AWS resources. The migration and fail-forward
boundary are documented in [Safe preview schema promotion](preview-schema-promotion.md).

## Second promotion: engine-first analysis and measured job progress

The same existing anonymous preview was subsequently promoted to exact source
`c9be331d09978b842d6f87e03fedb553075c986f` (tree
`94b37d05ffdde3becb7851e54d9c882d1d37d7ea`). The active archive schema and
canonical aggregate counters were unchanged before and after startup; no
retired archive was restored or recopied. The private loopback gate verified
65 tools, screenshot transcription with consequential uncertainty handling,
actual exhaustive mate-in-two proof and real native Stockfish 19 searches.
Existing memory, CPU, request rate and single-engine limits were retained.

| Controlled offline root | Requested nodes | Actual reported nodes | Ranking depth | Elapsed |
| --- | ---: | ---: | ---: | ---: |
| Sacrifice mate, quick | 4,000 | 4,000 | 10 | 621 ms |
| Sacrifice mate, maximum | 50,000 | 50,049 | 13 | 837 ms |
| Quiet rook endgame, quick | 4,000 | 4,002 | 7 | 635 ms |
| Quiet rook endgame, maximum | 50,000 | 50,016 | 13 | 713 ms |

Three PVs per search. The engine may report slightly more nodes than the
requested stopping limit. These are two finite controlled positions, not
latency or strength guarantees for difficult positions. The private gate's
sampled aggregate peak was about 357 MiB under the existing 450 MiB shared
cap, with no additional OOM events. After this check the explicit optional
deep cap of 50,000 requested nodes was retained; normal review settings
and admission limits remained unchanged. The existing trusted TLS endpoint
reopened without changing its certificate or DNS.

A separate actual hosted full review of a completed 30-half-move Lichess
game produced progress as follows:

| Verified half-moves | Actual state | Reported remaining-time estimate |
| ---: | --- | --- |
| 0 / 30 | Queued, no comparable commits | Unknown |
| 8 / 30 | Next page queued; partial review available | Unknown |
| 12 / 30 | Next page queued; partial review available | Unknown |
| 16 / 30 | Normal self-queue, recent measured throughput | About 14 seconds if that pace held |
| 20, 24 and 28 / 30 | Waiting for shared engine capacity; partial review available | Unknown, prior estimate withdrawn |
| 30 / 30 | Verified complete | 0 |

The elapsed background review was approximately 55 seconds in this run;
its initial prediction was correctly withheld, its later conditional
estimate was withdrawn when measured conditions changed, and no progress
was manufactured while waiting. Zero additional OOM events; sampled
combined peak about 372 MiB. A separate deterministic clock-controlled
suite verifies that estimates appear on qualifying stable intervals, are
withheld under shared contention, and cannot treat partial-start reviews as
full-game completion. Unstable real-time CI runs may legitimately abstain.

Reviewed real screenshots and captured tool-use receipts are documented in
[the independent screenshot evaluation](../research/host-qualification/engine-first-screenshot-results.md).
No official public release, new account route, access expansion, domain
registration or additional AWS resources were part of this update.
