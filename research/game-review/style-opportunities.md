# Playing style as observable choices, not a personality test

## Research and scope

Existing full-career statistics count recorded captures/checks, early castling,
opening frequencies and low-material phases. Those are useful observations,
but their denominators are moves or completed games, not positions where a
player actually had the relevant type of choice. A profile should not call
someone passive merely because their opponents offered few captures, or
aggressive simply because their games reached tactical positions more often.

Relevant primary research points in a more sophisticated direction:

- [McIlroy-Young et al., *Aligning Superhuman AI with Human Behavior: Chess as
  a Model System* (2020)](https://arxiv.org/abs/2006.01855) studies predicting
  human moves rather than treating an optimal-play engine as a proxy for human
  decisions.
- [*Learning Models of Individual Behavior in Chess* (KDD 2022)](https://arxiv.org/abs/2008.10086)
  finds personalized Maia policies improve individual move prediction. Its
  target is behavior in context, not a named personality trait or unverified
  ability score.
- [*Detecting Individual Decision-Making Style: Exploring Behavioral
  Stylometry in Chess* (NeurIPS 2021)](https://arxiv.org/abs/2208.01366) shows
  trained embeddings of multiple games can discriminate players; that also
  motivates privacy restraint. OpenChess does not implement identification,
  deanonymization, player embeddings, or latent style classification.
- [*Emergent complexity in the decision-making process of chess players*
  (Scientific Reports, 2025)](https://www.nature.com/articles/s41598-025-06335-9)
  investigates engine-derived decisiveness and compares a legal-random null
  model. It illustrates why decisions differ by position, and why a uniform
  legal-move reference is not a model of skilled human play.

The practical change is small but meaningful: expose conditional **observed
choices** for a consciously selected, bounded, legally replayed sample. This
is not a replacement for the established engine-based conversion, defense,
opening, training and assessment evidence.

## Definition and product behavior

At observed decision `i`, enumerate all legal moves in the exact legally
replayed pre-move board. Let `n_i` be number of legal alternatives and
`k_i` the number meeting a defined category (`capture`, direct
`check`/mate, or opening `castle`). The observed move must match the legal
move's UCI and SAN. En passant counts as capture. Castling applies only to
standard-start games through absolute ply 20; kingside and queenside recorded
choices are counted separately. It is *not* scored merely because the game
eventually castled or ended before castling was legal.

- `k_i = 0`: category unavailable. Not evidence of avoiding it.
- `k_i = n_i`: category mandatory by legal alternatives. Not preference evidence.
- `0 < k_i < n_i`: category optional. Count the observed choice and denominator.
- Optional choice percentage: `100 * sum(optional choice) / optional positions`.
  Undefined when the denominator is zero.
- Mean qualifying legal alternative share: mean `k_i / n_i` across optional
  positions. This describes move-option geometry only; it is not a human
  behavioral baseline, expected score, calibrated likelihood or playing skill.

The category measures are separate because overlapping checks and captures can
otherwise conceal materially different patterns. They do not assert a move's
quality or why a player chose it. A check or capture can be defensive or
tactically compelled despite legal alternatives; a pawn move can be a central
break or an ordinary recapture. Similarly, actual queen exchanges in the
existing reviewed capture/recapture evidence and an advantaged-position choice
need appropriate line/value evidence; a simplification frequency alone is not
conversion or defensive skill. Use verified `focus: openings`, `mistakes`,
`endgame`, and assessment tools for those complementary questions.

`investigate_full_chess_history`, `focus: style`, now returns this evidence in
local CLI and remote MCP. It is explicit and text/structured-data first; no
automatic engine search, provider fetch, database migration or graphical
resource. The surrounding result groups still count every eligible committed
game. The style sample independently selects up to 24 evenly spaced game ranks
in chronological order under the user's game filters, with an aggregate
3,000-replayed-ply cap. If exceptionally long games exceed that cap, thin sample
ranks evenly and disclose the smaller sample. Each selected game is replayed,
then up to 12 evenly spaced own-move ranks matching the selected phase/clock
scope are inspected (using the archived observed pre-move clock, with missing
observations distinct). The summary reports selected games, sampled games, replay
failures, eligible roots in sampled games and inspected root count. It does not
claim that the sample is random, fully representative, or a full-history
enumeration. With no eligible roots or optional moves, report insufficient
evidence instead of zero preference. The product does not add work to normal
overview, opening, progress or clock inquiries.

The private hosted helper admits an explicit style sample at most once every
10 seconds across its archive jobs (no burst, synchronous single replay),
after confirming an existing opaque archive token. A request within the
interval returns a typed 429 cooldown and retry duration; the trusted socket
client converts that exact response into a visible waiting status, not a new
sample or successful analysis. Normal status/report and other investigative
queries do not consume the style slot. This process-local CPU safeguard is
separate from source provider/Stockfish admission; no change to their limits.
Local CLI remains an explicit direct operation with its same bounded sample.

Context rows separate source, actual recorded provider time class (or local PGN
bucket), rated status, color, heuristic phase and opponent-minus-player rating
band. Up to 12 sizeable strata (at least 3 distinct sampled games and 12 sampled
positions) are displayed with omission counts. A metric's additional optional
sample floor requires at least 3 distinct games and 12 optional decisions;
this is a minimum for a descriptive comparison, not a statistical significance
test. Unknown ratings remain unknown; PGN header values are not verified
provider ratings. Compare similarly scoped rows or request narrower filters.
Position difficulty, openings, time pressure, opposition, selection, play
strength, game length and repeated-player dependence still confound behavior;
no causal or psychometric claims. Do not attach confidence intervals assuming
independent moves, population percentiles, personality labels, or superiority
claims to these observations.

## Actual local experiment (no new download)

The previously completed [CC0 Lichess game study](mathematics.md) froze a
191-game **training** selection. We chose the first 24 hash-ordered games per
Blitz and Rapid pool from that training partition, 48 games with 96 game-sides
total, and enumerated up to 12 own-move roots per side using the same product
algorithm. No validation/test data from either rating study, no Chess.com
corpus, no live request. These are source-selected games from disjoint public
accounts, not one player or representative platform populations. The source
manifest, raw-prefix SHA-256, selected-game-key hash and aggregate output are
in the [receipt](style-opportunities-receipt.json); no game/player IDs, raw
PGNs or positions are reproduced here.

| Observed opening castling | Blitz (259 roots) | Rapid (289 roots) |
| --- | ---: | ---: |
| Recorded castling / all applicable roots | 7/259 = 2.70% | 12/289 = 4.15% |
| Recorded castling / legally optional roots | 7/38 = 18.42% | 12/65 = 18.46% |
| Category unavailable | 221 | 224 |

The raw rates look different. Conditioning on availability nearly eliminates
that difference in this particular sample. It does not prove the pools have
equal castling tendencies: color, ratings, specific positions and selection
remain unmatched. There is no inference about a specific player's preferences.

For example, Blitz opening captures were recorded in 49/259 roots, with 3
mandatory, 46/171 optional chosen (26.90%). Blitz middlegame captures were
96/289 recorded, 1 mandatory, 95/255 optional chosen (37.25%). The raw counts
blend position availability and phase with decision behavior. Endgame samples
were sparse (24 Blitz, 13 Rapid roots); small percentages there should not be
generalized. All six pool/phase groups and both direct checks and captures are
recorded in the receipt.

The same actual legal game records, disjoint source players deliberately renamed
into a transient composite PGN subject solely to measure the archive workload,
provided an independent local timing check: 24 games, 1,245 replayed plies,
286 sampled of 630 own decisions. Four alternating overview/style queries:
median wall **2.25 ms / 361.93 ms**, explicit style range 339.37–415.63 ms,
13,245-byte first style result. No Stockfish/provider requests. This is a local
development-machine workload, not real user history, a hosted latency guarantee,
or evidence of skill. The explicit calculation costs more than indexed counters;
retain opt-in bounded execution and no automatic repeated calculation.

## Reproduce

Use the existing frozen source manifest and its already downloaded permitted
CC0 raw prefixes, not a new download or active held-out rating selection:

```sh
node research/game-review/benchmark-style-opportunities.mjs \
  --selection=/private/path/to/prior-selection.json \
  --raw-dir=/private/path/to/prior-raw-prefixes
node --test test/career-style-evidence.test.mjs
```

The test suite independently checks forced-only and unavailable choices,
en passant/castling, clock/phase filters, selection caps, genuine local
JSON-RPC MCP invocation through the private helper, and local CLI discovery.
The focused native/history/style/helper regression run passed 26 of 28 tests;
both skipped tests require the managed environment's unavailable Unix-domain
listener. The private HTTP replay cooldown and default operations passed;
the exact Unix-client cooldown mapping remains to be verified on an eligible
hosted staging service, not advertised as production-qualified.
The observed metrics are a foundation rather than a claim to identify an
individual's latent playing style. Future validated, consented repeated-player
data with held-out games could support stronger context-matched modeling and
uncertainty, only after independent qualification and privacy review.

### Independent product and admission review

A separate reviewer on exact `8fda85b` constructed a two-legal-move
king response to double-rook check (both moves captures); mandatory count
was one, optional denominator zero/undefined. A distinct c7 promotion
position had 12 legal moves and two checking promotions; recorded c8=N
was nonchecking, so optional-check denominator one, chosen zero and
legal-option share 16.67%. No inferred preference was reported. A real
SQLite archive of 29 completed, dated legal fixtures matched all 24
independently computed chronological indices; context, phase, unknown-clock
and below-clock filters matched, no private names/PGN/FEN/continuations were
returned, and ordinary overview returned all 29 without style output.

The actual private helper rejected an invalid archive token without
consuming the style slot, admitted a valid one, refused a separate valid
archive with HTTP 429 and 10-second retry, returned ordinary report/overview
with 200 during the interval, returned retry one second at 9,999 ms and
admitted again at 10,000 ms. Three real focused integration controls passed,
including the 2,848-ply/192-root long-game thinning and actual SDK discovery
without UI, no provider calls. No material blocker; synchronous bounded
query can briefly delay a concurrent helper read, and normalized ingested
half-move metadata underlies the replay cap. The separately isolated
private database is not assumed resilient to an out-of-band corrupt writer.

An explicit `decision-time` investigation shares this ten-second private replay admission and the same bounded archive sampler; see [decision-time evidence](decision-time-evidence.md).
