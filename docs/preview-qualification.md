# Anonymous preview qualification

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
