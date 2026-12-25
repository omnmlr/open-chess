# Licensed benchmark acquisition: bounded offline PGN selector

**Scope:** data plumbing and synthetic verification only. No archives downloaded, no external service called, no model fit, no tests against proprietary categories, no claim of 10,000-game capacity or Chess.com permission.

## Why this exists

The existing `accuracy-reference/select-accuracy-reference.mjs` is deliberately frozen to three prior compressed/decoded range prefixes, requires per-ply archived annotations, and loads those retained inputs as complete buffers. It also excludes the old named pilot via a fixed prior manifest. Preserve that comparator. This independent acquisition lane applies to new independently sourced, locally retained bounded subsets of the [Lichess open database](https://database.lichess.org/) (CC0): it does not need archival engine annotations and consumes the local decoded input forward as bytes.

## Input and reproducibility

Supply 3–6 unique calendar windows, with each month entirely assigned to one phase, chronological train then calibration then heldout. Each input is a decoded bounded PGN file in the Lichess archive convention of one line-initial, top-level `[Event ...]` start per game. Header tags occupy complete single lines. An Event-looking line inside a brace comment or recursive analysis variation is not a record boundary. PGN semicolon/percent line comments do not change nesting. A malformed but unambiguously framed record can be rejected and the next true frame recovered; a missing brace/variation terminator that makes later boundaries ambiguous fails the entire window. This is not a general arbitrary PGN framer or a decompressor. Maintain a private source acquisition ledger recording official archive URL/checksum where independently available, the method and boundaries used to obtain the decoded subset, immutable retention and its SHA-256. The selector validates this declared decoded SHA and date window, not Lichess upstream authenticity. Supply only locally authorized licensed source files. Use a neutral reproducible seed, not personal data.

Manifest shape (values are examples, not real hashes):

```json
{
  "source": "https://database.lichess.org/",
  "license": "CC0-1.0",
  "seed": "qualified-study-v1",
  "perCell": 3,
  "windows": [
    {"month":"2025-01","split":"train","path":"local-jan.pgn","sha256":"<64 lowercase hex characters>"},
    {"month":"2025-04","split":"calibration","path":"local-apr.pgn","sha256":"<64 lowercase hex characters>"},
    {"month":"2025-08","split":"heldout","path":"local-aug.pgn","sha256":"<64 lowercase hex characters>"}
  ]
}
```

`node research/game-review/acquire-licensed-benchmark.mjs /path/to/private-manifest.json` emits aggregate JSON only. Add `--private-locators NEW_FILE` only for a private downstream evaluation reader; mode 0600 and no overwrite. Local frame ordinals can be re-identified from source bytes and must not be published. Default stdout does not contain source paths, frame ordinals, names, IDs, FENs, SAN, exact ratings, or per-game digests. The batch digest is over the chosen private locator list. The optional sidecar contains no player label but still must be treated as private source linkage. The CLI does not emit a receipt until every bounded file has been read and all expected digests verified.

## Eligibility and balance

Separate cells by source month, archive rated blitz/rapid (validated against the existing local duration class; accepts exact Rated Blitz/Rapid game and tournament headers, including optional Lichess tournament or Swiss URL with an eight-character ID; other event labels are excluded), and mean two-player source-rating band (600–1199, 1200–1599, 1600–1999, 2000–2600). Both source ratings must be inside 600–2600. Require legal standard-start games with 8–160 plies and completed agreeing result. Count excluded malformed frames, illegal moves, unrated/other pools, time-control mismatches, invalid dates, missing player identities/ratings, nonstandard starts, explicit BOT headers, abandonment, rules infractions, duplicate provider IDs, unsupported lengths and budgets. Source annotation presence is not required, and hidden/unidentified bots cannot be ruled out.

Rank eligible candidates inside each cell by the pinned seed, immutable source month and provider ID. Keep at most min(128, quota × 8) live candidates per cell. Select heldout first, then calibration, then training; months ascending and fixed cell order within each split. Never select the same game or same case-normalized PGN account label twice anywhere (stronger than split disjointness). This identifies account strings, not personally linked accounts, aliases, or people. Leave vacancies rather than silently backfilling with another split, cell or beyond the bounded shortlist. Multi-account, opening-position, historical-pilot and full-population disjointness are not implied. Report source counts, shortlists and examined overlap, accepted counts and empty cells; only overlaps examined before meeting quota are counted. This is a deterministic, stratified convenience sample, not a representative survey.

Bounds: 6 windows; 16 MiB decoded/window, 64 MiB all input, 12,000 encountered frame starts across the run, 64 KiB raw line/frame, quota at most 25 per cell. Oversized or unexpected framing and mismatched hashes fail the entire receipt; no quiet truncation. Today maximum design capacity is 1,200 selected games, often far less; the 10k roadmap needs a separately approved acquisition plan, scalable persistent dedup/selection and qualification. Do not naively concatenate batches because global player separation would be lost. When preparing a model, freeze all selected locators and splits before scoring; do not train on heldout or on provider judgments without explicit rights.

Verification: `node --test test/licensed-benchmark-acquisition.test.mjs` uses synthetic CRLF streams split at two sizes, legally replayable games, duplicate/case-insensitive leakage controls, coarse strata, public receipt redaction, wrong-hash/license/boundary rejection, oversized bytes, true rated-tournament framing despite multiline apparent Event tags inside comments/variations, malformed-record recovery and fail-closed unterminated contexts. Real archives, timing, real-player leakage beyond labels, and scalability are unverified.
