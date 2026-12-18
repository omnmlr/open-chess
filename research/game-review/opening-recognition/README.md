# Offline opening recognition audit

Audit of checkout commit `7464c90c7d5aeedc1184ac21c3b8a7adeefb84ad` using three already-local decompressed prefixes of the July, September and November 2026 Lichess rated standard public dumps. The existing retrieval headers show HTTP 206 and 1,048,576 compressed bytes per month; these are partial archive inputs, not complete months. See report.json for actual decompressed prefix hashes, candidate counts and pinned opening dataset provenance. The opening dataset is a different artifact: Lichess chess-openings CC0, commit 48a8c0e733facfdc9a3723fe882e51ec28014074, 3,865 named reference records. The source game corpus is the public Lichess database, published under CC0-1.0 (license reference https://database.lichess.org/). The audit uses the existing local prefix data and provenance, not an independent fresh license retrieval. Provider ECO and Opening labels are comparison metadata, not truth. The script refuses mismatched prefix SHA-256 hashes.

Reproduce offline (Node.js, checkout's installed dependencies):
```sh
timeout 120s node --max-old-space-size=256 benchmark.mjs /path/to/open-chess /tmp/oc-rating-benchmark/2026-{07,09,11}.raw.pgn > report.json
```

The deterministic selector takes at most 48 completed records per month/pool, cycling through available ECO groups before a second record per ECO. A SHA-256 ordering of record ordinals breaks ties. Complete termination marker and standard start are required; player and game tags are discarded. Clock comments are stripped before Chess.js parsing and legal UCI replay. It is an opening-diverse, nonrandom sample, not an estimate for all Lichess games. This benchmark does not use ratings, outcomes beyond the completion condition, engine evaluation or player identity. It does not fit or tune the frozen rating cohort. No new downloads. Wall-clock measurements include application replay; timings are environment-specific.

530 sampled and legally parsed games, 141 provider ECO groups. July 176, September 183, November 171. Blitz 144, bullet 144, rapid 144, classical 47, ultrabullet 51. At 32 plies, 530 recognized, 525 ECO matches (99.06%), 521 exact ECO+name matches (98.30%). 128 recognized positions had a different move sequence from the recorded canonical line. No label changed from the 30- to 32- to 64-ply caps. 32-ply median 2.645 ms/p95 5.292 ms. Native opening tests 6/6 pass.

Nine disagreements deserve interpretation, not tuning:
* Three records lack the provider's exact ECO+name row in the pinned dataset, including two spelling variants of Mieses-Kotrč and one Budapest Adler naming variant.
* Six have the exact provider row in the pinned dataset but the local reference picks a later recognized position. A45 Accelerated London becomes D02 London after ...d5 and ...c5, A04 Black Mustang becomes D07 Chigorin after ...d5, D30 QGD becomes A13 Agincourt after the fianchetto and castling. The report provides legal short prefixes and corresponding canonical lines for each mismatch, without names or complete games.
* Other examples show specific labels (A20 King's English to A25 Reversed Closed Sicilian; C55 Two Knights to C50 Giuoco Pianissimo; D05 Rubinstein Opening to D05 Colle). These are paired labels of legal positions rather than verified provider inaccuracies.

No production change justified. Existing archive/career integration preserves provider opening name and eco rather than overwrite them. Individual review says the derived label is the latest recognized legal position in a bounded 32-ply prefix. Longer cap yielded no additional names in this sample and was slower. Do not claim this establishes universal opening classification accuracy or equivalence to Lichess.
