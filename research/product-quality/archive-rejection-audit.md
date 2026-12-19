# Public archive rejection-counter audit

This audit exercises the archive implementation at `ce5a8e85646249a8b7d399913d07180bfb55815a` with an in-memory SQLite database and synthetic Chess.com monthly responses. It makes no network calls, contains no personal data, and makes no claim about the reason for an earlier real-world import's omissions.

```sh
node research/product-quality/archive-rejection-fixture.mjs | diff - research/product-quality/archive-rejection-receipt.json
```

## What the counters measure

- Provider intake checks standard rules, a valid provider game locator and timestamp, and bounded PGN with a completed result marker. The downstream archive parses and replays the PGN, then requires exactly one eligible game involving the intended player. Failures across those stages can all add to the same rejection counter. Bad monthly JSON or an unexpected envelope can fail the scan instead of counting as one rejected record. Optional time class or rated metadata is not by itself an eligibility gate.
- An exact repeat of a normalized provider game with unchanged digest increments the duplicate counter, not rejection. A record with the same provider key but changed metadata can replace the stored record without incrementing either counter. The fixture verifies both cases separately.
- The rejection and duplicate counters are cumulative observations, not distinct games or counts for a filtered career report. Refreshes and repeated records can affect their relation to the number currently stored; a successful full rescan can remove records not present in the new generation. The arithmetic alone cannot identify rejected reasons, distinguish legitimate exclusions from parser misses, or determine completeness beyond the observed provider scope.
- Relevant implementation: `src/career-sync-provider.mjs` (provider parsing), `src/career-history.mjs` (normalization and eligibility), and `src/career-archive.mjs` (durable observation counts and reconciliation).

A future diagnostic could report bounded counters by stage and scan generation for unsupported variants, missing or invalid required metadata, unfinished results, parser or eligibility failures, and repeats versus replacements. Keep provider response or stream faults distinct from committed per-record observations. Do not retain or expose raw PGN, provider URLs/IDs, usernames, or provider error bodies in these counters. There is no runtime change in this audit.
