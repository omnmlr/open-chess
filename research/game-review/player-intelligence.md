# Career questions with measurable evidence

Status: implemented and locally tested, 18 December 2026. This is an
evidence-only capability, not an embedded dashboard, player diagnosis or
claim of calibrated chess skill. The existing core tools remain available.

## Product interface

After a user explicitly starts a public completed-game archive, preserve its
opaque continuation privately and reuse that archive for later questions.
Check status while it synchronizes. The status includes committed game count,
records observed (including replays and overlap), rejection and duplicate
observations, the current work stage, and whether partial statistics exist.
Chess.com provides a count of archive months processed. Lichess provides an
oldest-date cursor boundary, not a known total of eligible historical games;
do not invent a percentage or ETA. Report source throttling and resume from
the committed cursor. During incomplete synchronization, return useful
results on the selected committed games, never label them a complete career.

New local CLI and MCP schema: `investigate_full_chess_history`.
The remote consumer uses the existing private data-helper transport and the
same SQLite queries. This operation does not fetch external data, start an
engine search, execute arbitrary SQL or associate a UI resource. Local PGN
history stays local. Examples of natural questions and resulting scoped
arguments:

| User's question | Suggested focus and selection |
| --- | --- |
| "What mistakes do I make with less than a minute left?" | `focus: clock, clockThresholdSeconds: 60`, same pool/phase when possible. Compare known below vs at-or-above clock samples; unobserved clocks are a third category. |
| "Which opening is hurting my results?" | `focus: openings, sort: low-score, minimumGames: 5` and optionally `filters.color`, `filters.timeClasses`. Review weak descriptive groups, not a command to abandon an opening. |
| "How have I done over the last six months?" | `focus: progress, filters.from/through` using UTC milliseconds, month groups, separate rating pools. |
| "Am I improving in endgames?" | `focus: endgame`, compare an earlier and recent period within comparable time/pool groups. Endgame phase scopes clock and measured move evidence; overall score is a whole-game result. |
| "Why do I lose winning games?" | `focus: mistakes`, inspect measured favorable-root outcomes and example positions. This identifies observed cases, not the player's internal reasoning or a proven cause. |
| "How do I fare against stronger opponents?" | `focus: opponents`, relative opponent-rating groups and same rated provider pool. |
| "What kind of chess player am I?" | `focus: style`, optionally scope time control, color, opposition, phase and clock band. Describe sampled legal-optional capture/check/castle choices with coverage; no latent personality or skill rating. See [opportunity study](style-opportunities.md). |
| "Which lesson should I watch?" | Use the observed topic and suggested search query; search and verify a few actually relevant learning resources with the host's web capability. No invented URLs or extra paid API. |

`groupBy` selects `timeClass`, `month`, `opening`, `color`, or
`opponentBand`. The grouped results are partitioned by source, time class and
rated status, with opening results separated by player color. Filter by
arbitrary ordered UTC period, exact opening/ECO, color, source, rated
status, or absolute/relative opponent rating. The phase filter is about
measured move/clock observations only. The model can ask follow-up questions
or compare two cohorts using the existing comparison tool.

`limit` and `offset` page group rows (1–30 per result), not individual-game
coverage; show exact population game counts and the number of groups below
a requested minimum. Stable group IDs refer to a fixed grouping of the
committed archive, not a user identity. If synchronization changes the
population between pages, complete or pause it before a consistent comparison.
An oversized result may trim example positions or per-profile group subsets
with explicit `detailTrimmed`, never the exact displayed group results; use
a narrower cohort or shorter group page for more details.

## Statistical and tactical boundaries

- Score is (wins + half draws) / eligible games. Wilson win and conservative
  Hoeffding score intervals are descriptive nominal intervals assuming
  independent observations. Repeated sessions and opponent/context selection
  may break that assumption; a ranked table is not causal evidence.
- The opponent-relative expected-score reference is the logistic
  \(1/(1+10^{(R_{opp}-R_{player})/400})\), computed only over rated
  provider-pool records with known ratings; compare actual score on exactly
  those same records. This is not the provider's official algorithm, human
  win probability, latent skill or proof of an opening advantage. Generic PGN
  headers can provide descriptive values but never a provider rating claim.
- Clock condition is **strictly less than** a specified number of seconds
  before a move, reconstructed from adjacent same-color source clocks. A
  60-second value does not count as below a minute, and a missing interval
  cannot count as either below or above. Time-control-specific relative
  trouble exists separately in the older career reports. Absolute thresholds
  are not equivalent difficulty across bullet and classical.
- Native Stockfish measurements remain separated by engine name and requested
  nodes. Report exact measured game, move and comparable-score denominators;
  a large loss >=100cp is a descriptive same-root search estimate, not a
  human error category. Expected-score loss >= .10 is a separate observation,
  reported as 10 percentage points, not centipawns, game accuracy or Elo.
- The durable ledger now retains exact known mover-relative root estimates
  and optional candidate geometry, rather than only a loss delta. An earlier
  sampled root >= +200cp or positive mate associated with a subsequent loss
  supports a **favorable-position review**, not proof of a mathematically
  forced win or an explanation of how it was lost. Return a few actual
  replayable positions; never reconstruct a missed move from a score alone.
- First sampled legal mate-in-one per game is determined by legal move
  generation, even if Stockfish is uncertain. An exact selectively triggered
  defensive enumeration can prove that the chosen move permitted opponent
  mate in one despite at least one safe legal alternative. It is not a
  denominator of every defensive opportunity.
- A fork, absolute pin, king-skewer, discovered/double check or checkmate
  tag is only recorded if a different better engine candidate after a measured
  large loss has replay-verified geometry. These are candidate line facts
  with distinct game counts, **not** validated frequencies of all actual
  motif opportunities or proof of forced material gain. Host should inspect
  legal reference lines and concrete targets before interpreting. Poor
  exchanges and general positional skill still require stronger evidence.
- Practice suggestions derive from the actual denominators above. Selected
  familiar positions hide solutions, carry exact board FEN, and are not new
  independent exercises. An assistant can invoke the existing live practice
  tools or explore the position separately. A measured change after training
  is not proof that the training caused the change. Host chooses natural
  explanation and resource links; only use graphics when requested or
  contextually useful.

## Durability and data safety

Every provider batch, admitted record and cursor update remain transactional.
A restart resumes a saved cursor. No provider account credentials are used;
the same named-source, request, rate-limit, storage quota and retention
policies apply. The enriched engine ledger migrates existing databases
in place, preserving older rows. Missing historical root estimates and motif
fields remain unknown; a later actual measurement may replace a same-budget
legacy row atomically. Refresh invalidates cursor checkpoints while keeping
unchanged measured rows; same-millisecond refresh cannot accidentally reuse
a stale engine cursor. No-op local-store sync preserves its checkpoint.

Complementary generic PGN metadata on an identical canonical replay can
enrich formerly missing clocks/ratings/header fields without adding a second
game. Incompatible annotations still permanently withdraw optional evidence
for that replay. Source-labeled records must continue to originate from the
trusted provider/import path.

The private data helper's engine feature gate applies to this investigation
too: if disabled, it returns statistics only, no stored engine metrics or
sample FENs. The tool exposes no raw PGN text, filesystem path, archive
capability token or private score-write path. Local synthetic fixture tests
which directly populate the internal ledger are identified as fixtures only.

## Reproducible evaluation

Run:

```sh
npm ci --ignore-scripts
OPENCHESS_TEST_STOCKFISH=/path/to/stockfish node --test test/career-investigation.test.mjs test/archive-engine-progress.test.mjs test/career-archive.test.mjs
node scripts/benchmark-career-investigation.mjs
# Optional bounded public source check; uses the known small test account,
# refuses more than two provider requests and deletes the temporary archive.
OPENCHESS_TEST_STOCKFISH=/path/to/stockfish node scripts/benchmark-career-investigation.mjs --public
```

Actual local run (Node 24.24.0, Stockfish 19, Linux x86_64 cloud, Dec 18):
- Controlled synthetic provider: 20,500 games (legal short replays and
  deliberately generated metadata, not a real player's history), paused in
  request seven at 595 committed games, reopened and resumed exactly; 209
  total provider-fixture requests, 207 duplicate observations. Import
  including restart took 12.820 seconds. Independent ledger checks
  verified all selected wins/draws/losses, own moves, pre-move clock counts,
  strict threshold and explicit time-forfeit counts.
- Four targeted query checks returned exact totals: all games 20,500 in 310 ms
  (11,257 B response), blitz 5,125 in 126 ms (6,551 B), exact opening and
  color 1,709 in 178 ms (11,986 B), arbitrary time/opposition 4,800 in 68 ms
  (23,580 B). Opening grouping across 13 paginated group views returned all
  20,500 games in 64 groups. Incremental refresh added exactly 17 games in
  two requests. Database 45,555,712 bytes; process RSS at end 93,614,080 bytes.
  These are one-run managed-machine measurements before later transport
  deduplication, not a production service throughput promise.
- Separately, actual public Lichess import of the previously small public
  test account `lichessbot`: one real official provider request, seven
  eligible completed games, three wins/four losses, 263 player moves and
  **zero known clock intervals**; no inferred clock statistics. Native
  Stockfish 19 measured 12 actual decisions across four of those games. The
  temporary archive was deleted, not published, and did not affect
  the player's source account.
- Focused real-engine test on controlled completed games independently
  verified exact mate-in-one miss, immediate-mate defense failure, favorable
  final flag position, clock joins, two separate engine budgets, old-ledger
  migration, reopening and explicit deletion. Seven focused investigation
  tests pass. Existing 44 focused career/learning/engine tests passed 43,
  one managed Unix-domain-listener skip. Local CLI and real loopback private
  HTTP route acceptance passed; the actual hosted helper's Unix socket and
  named consumer assistant behavior require integrated qualification.
- A deliberately wide synthetic stress response with 30 long opening groups,
  four separate fixture-only engine profiles and maximal selected examples
  now passes the 85 KiB reply cap without dropping any group or exact game
  total. Fixture scores validate transport behavior, not chess quality.

No public deployment, external announcement, real private user data,
new spend or account changes occurred for this workstream.

### Targeted engine sampling

A large archive may have thousands of recent games that do not contain the
specific kind of decision the player wants to understand. The optional
`positionFocus` of the engine scan addresses this without silently substituting
whole-career samples:

- `{clockBand:"below",clockThresholdSeconds:60}`: sample player decisions with
  an observed strictly less-than-one-minute pre-move clock;
- `{clockBand:"at-or-above",clockThresholdSeconds:60}`: the matched observed
  complement (60 seconds itself belongs here);
- `{clockBand:"unknown"}`: positions with no defensible pre-move clock;
- `{phase:"endgame"}` or an intersection with a clock band: concentrate the
  search budget on decisions in the chosen material-based phase.

Use the same focused scope for `get_full_history_engine_progress` and
`analyze_full_history_positions`; each distinct focus has its own durable
cursor while compatible measured decisions remain deduplicated. The progress
reports scanned games, games containing eligible decisions, encountered
eligible decisions and decisions sampled in the scan. Old checkpoints without
these counters report unknown, not zero. A focus with no matching positions on
a page advances without launching Stockfish. Completion means the game-page
scan has finished, not that every eligible move has been evaluated.

Actual acceptance: native Stockfish test (five deliberately controlled legal
short completed games). Four games had only 60s-or-more observations.
Below-60 sampling advanced over these without launching an engine, recovered
the saved cursor after restart, and measured the one remaining 55s decision.
The independently selected >=60s page measured eight decisions; the unknown
clock page measured four. An endgame-only scan traversed all five short games
with zero engine launches, correctly reporting no matching positions.
Incorrect cursor/focus combinations were rejected. Real local CLI measured
no-match behavior separately, with progress preserved across invocations.
The combined focused career, analysis, learning, archive and helper suite
passed 51 of 52 tests, with one environment-specific Unix listener skip.

### Use measured evidence in the player profile and career comparisons

The earlier full-history profile used only simple engine totals despite the
durable position ledger. It now surfaces exact, compatible sampled evidence
from that ledger: median loss by phase, observed clock-trouble versus
non-trouble loss, first exact immediate-mate opportunity per sampled game,
results after sampled favorable/modest-deficit positions and flagged final
position evaluations. The report skill indicators, separate diagnostic-based
skill profile, and Chess Wrapped engine highlights are aligned. Individual
examples and verified learning suggestions are available through the focused
career investigation. They are not generalized ability scores, and sampled
engine findings never imply exhaustive game analysis.

Selections with multiple engine/search-budget profiles report the unique game
and decision coverage and keep each profile's results separate. Comparisons
can display a measure on both sides, but do not calculate a delta between
different engine/search-budget profiles. Matching profiles allow descriptive
comparisons only; the sampled positions, skill levels, opposition and clock
availability are not necessarily matched. Whole-game statistics remain
independently comparable. If the archive refreshes between the report and
engine-progress reads, the engine measurements are not attached to that
report snapshot.

Actual native verification: 4,000-node White and 8,000-node Black samples
from four controlled completed games returned genuine per-side CP measures
but withheld an unlike-budget delta; the matched-budget comparison returned
zero when comparing the same cohort. Earlier real engine sample tests also
verified the exact missed immediate-mate profile observation, measured
advantage-conversion evidence, Wrapped sample label, pedagogical suggestion
and profile/ledger migration. The combined focused suite now passes 52 of 53
tests; the one managed Unix-domain-listener skip is unchanged. The migration
and stale report-attachment assertions were rerun separately (8/8).

### Recurring mistakes, clock-sensitive conversion and longitudinal evidence

Subsequent implementation on the integrated candidate extends the private
position ledger to evidence version 3. All sampled legal decisions can now
record the actual short, same-square capture/recapture sequence initiated by
the player's move. The ledger preserves the nominal before/after material
change and marks chains truncated at six plies. Separately, when a bounded
measured loss or mate error justifies inspection, it records geometry in the
actual opponent reply, such as a fork, pin or discovered check. A geometric
pattern is not a forced tactic, and a loss coincident with an exchange does
not prove the exchange caused it. The helper replays the archived completed
game before accepting a v3 exchange/reply fact. Earlier v1/v2 rows retain
their legitimate observations; played-pattern coverage is unknown until
a compatible measurement enriches the row, rather than zero opportunities.

The investigation distinguishes:

- Distinct completed games with an observed capture/recapture start and
  a measured loss or mate error at that sampled starting decision; whether
  the short executed chain also had negative nominal material change.
- Distinct games with opponent-reply geometry after selectively checked
  errors; separately from geometry in better hypothetical engine lines.
- Below, equal-or-above, and unknown pre-move clocks. For each category,
  favorable exact bounded root estimates (+200cp or positive mate),
  corresponding actual played root estimates, moves crossing to nonpositive
  (<=0cp or negative mate), eventual completed-game losses, and explicit
  flags. A favorable root is not a mathematically forced win, and clock
  associations do not identify the player's internal reasoning or prove a
  causal time-pressure effect. A game can contain positions in multiple
  clock bands.
- Specific reviewed-position references for each prioritized pattern.
  The assistant can inspect the actual FEN, played legal move, observed
  replay facts and bounded scores; if using the position for training, hide
  those review facts until the player attempts the goal. Public source
  links are constructed only from recognized public provider IDs, never
  from arbitrary PGN URLs.
- Opening results compared with other named openings in the same selected
  color/source/time/rated pool, with no inferred causal opening ranking.
  Opening group engine evidence can include its sampled opening phase.
- Earliest three versus latest three observed calendar months within the
  selected pool and date scope, independent of visible group pagination.
  At least six distinct months are needed; month gaps and filtered partial
  months remain possible. Score trends, mean reported pre-game ratings and
  rated opponent-relative baseline differences are descriptive, not
  causal skill progression. Matching engine/search-budget samples in each
  window can be compared in the selected phase; mismatched or absent
  profiles abstain from a delta. These are not matched position sets.

Actual native controlled verification, Stockfish 19 (Dec 18):
- Two legal completed controls selected Qxd5+ followed by Rxd5; actual
  nominal mover balance dropped 800cp in that observed exchange. Their
  measured root and played comparisons lost a favorable estimate. One
  pre-move clock was 30s, the other exactly 60s, correctly in different
  buckets. A balanced queen exchange has zero nominal change, and the
  analogous black control is mover-relative, not White-relative.
- Two separate legal completed controls yielded an Nf3+ opponent fork
  following a measured error. The 16,000-node genuine samples yielded
  recurring observed fork and exchange game counts, exact position review
  references and grounded practice suggestions. Deliberate alteration of
  exchange material sign or opponent geometry was rejected by the helper.
- Six chronological controlled games (three Qxd5+ loss decisions, three
  Qf4+ best decisions in the same low-material position). At 16,000 nodes
  the selected earlier window had 100% and recent window 0% large sampled
  loss, a descriptive -100pp. A separate 8,000-node earlier-only profile
  correctly has no delta. This proves the pipeline on controls, not that
  arbitrary human players will improve by this amount.
- One independent bounded real public Lichess API request, four completed
  games from a publicly accessible test username, 136 player moves and
  132 observable pre-move clocks. Real Stockfish 19 at 4,000 nodes
  measured 12 decisions across four games. All 12 have v3 replay-pattern
  coverage. This particular sampled set had no capture/recapture starts
  and zero replies selected for error-based motif inspection. Therefore it
  supplies no positive recurring weakness claim. Favorable paired
  decisions: one below 60s, five at-or-above; zero crossed to nonpositive.
  The temporary selected public-game cache was erased. The username and
  aggregate evidence are for qualification only, not a personal diagnosis.

Independent dense query-scale test (synthetic measurement values, **not**
engine output): 20,000 legal controlled completed-game PGNs, one deliberately
generated storage fixture decision per game. A temporary archive was
populated without provider requests; separate native tests above establish
chess correctness. The independent ledger oracle confirmed 10,000 exchange
error games, 5,000 actual-fork fixture games and 5,000 favorable-to-nonpositive
fixture moves in each clock category. Actual run: 48.876s local ingestion,
86ms synthetic ledger write, all-pattern query 748ms/24,876 bytes, endgame
query 495ms/24,536 bytes (15,000 measured games; 20,000 whole-game denominator),
initial monthly progress view 574ms/26,140 bytes, single-profile aggregate
294ms, DB 33,718,272 bytes, process RSS 279,199,744 bytes including the
benchmark fixture array. The later phase-specific window join was qualified
on real native controls, not timed in that initial scale run. The benchmark
script now exercises the integrated query path if repeated. No claim of
production capacity, actual tactical rates or player performance.

Reproduce:

```sh
OPENCHESS_TEST_STOCKFISH=/path/to/stockfish node --test test/career-patterns.test.mjs
node scripts/benchmark-career-patterns.mjs
# Optional explicitly bounded real public-source check (results change):
OPENCHESS_TEST_STOCKFISH=/path/to/stockfish node scripts/qualify-career-pattern-public.mjs DrNykterstein
```

Focused combined regression on the integrated candidate: 58 of 59 tests
passed; the single managed Unix-domain-listener qualification remained
skipped. Native v3 migration, replay facts and calendar acceptance were
also run separately. No deployment, private-account access or spend.

#### Resource-query trust boundary

A PGN Opening or ECO header can contain arbitrary source text, including
private or misleading content. The local statistical report preserves the
source label as display data, but the coaching recommendation never emits
that raw label as an external search query. An opening-specific query may use
only an exact name from the checksum-verified bundled opening reference,
corroborated by up to two selected representative standard-start legal
replays (a recognized named family is also acceptable). Ambiguous
ECO-only labels, mismatches, custom-FEN positions, and unverified names
fall back to a fixed generic opening-preparation query without the raw
label. This is representative corroboration, not proof that all source
labels in the group are correct. Search guidance explicitly excludes raw
PGN metadata, usernames, game IDs and arbitrary private text. Controlled
tests verified a malicious private-string header and a false Sicilian
label both use the generic fallback, while the correct Italian Game
replay obtains the pinned canonical name.

### Assessment estimates and meaningful next practice

Independent check of the integrated consumer assessment bank: 44 authored
rows (15 introductory, 29 focused) correspond to **43 distinct replay-family
groups over 23 known topic/difficulty bands**. Only six bands have at least
three distinct families: rules/special at difficulty 1 (3), endgame at
difficulty 2 (3), calculation at difficulty 3 (3), endgame at difficulty 3
(6), positional at difficulty 2 (5), and opening at difficulty 2 (4).
The other 17 bands have only one or two families. Therefore even completing
the current catalogue cannot establish a prospective estimate for many
individual skills. This is a real assessment-bank gap, not an excuse to
assign synthetic ratings.

The profile now separates:

1. Aggregate observed correct/attempt counts (possibly a heterogeneous
   diagnostic item mix). No pooled prospective prediction or Wilson interval
   if topic or difficulty is mixed, unknown, or only legacy totals exist.
2. First distinct independent attempts within the same exact authored
   topic/difficulty band. A nominal Jeffreys-smoothed Bernoulli next-item
   estimate, \\( (k+1/2)/(n+1) \\), is output after at least three observations
   in that band. A Wilson interval describes the **observed** success
   proportion under simplifying assumptions; it is not a predictive
   interval or uncertainty about latent chess strength. Authored difficulty
   labels are not empirically equated. Three is a conservative software
   threshold, not population calibration.
3. Related-practice and no-recorded-related-practice observations within the
   band, separate descriptive counts; no assumption that practicing caused
   a difference. Unknown-difficulty historical progression has no
   comparable-band prediction or interval.
4. The actual unencountered known catalogue families for the current
   continuation, without revealing question IDs, answer keys, private
   families or boards. An assistant can recommend an available diagnostic
   focus to gather genuinely useful comparable observations, preferably
   completing a sparse band before combining multiple different kinds of
   exercises. Existing focused diagnostics may include familiar and other
   difficulty items; honest guidance does not promise exact item selection.
   Account merges conservatively subtract older retained first-family
   observations from continuation-local availability. Earlier practice
   familiarity and outside help remain uncertain, particularly across
   account session resets. Unproven novelty is never described as guaranteed.
   Real fresh-continuation availability metadata was 3,778 bytes, and the
   ordinary 15-minute opening plan scheduled 12 minutes.

Coaching practice prioritizes repeated exact-band misses using the lower
Wilson miss bound rather than raw mistake volume. A single observed miss can
justify exploratory practice of that concrete goal but not a generalized
weakness. The practice difficulty strategy preserves the explicitly chosen
starting authored category until comparable **same skill / same category**
receipts support an adjacent change: recent six first distinct unhinted
attempts, repeated misses or repeated actual hint needs suggest scaffolding;
at least three attempts with >=80% observed success may justify a one-step
challenge unless the adjacent band demonstrably needs support. When the
anchor is sparse, direct adjacent-band evidence permits only a one-step
change; easy wins or hard misses alone do not elevate/demote untested skills.
These thresholds are coaching heuristics. Hints after a genuine uncued
first attempt are kept as assistance signals, not a replacement assessment
grade. Trusted diagnostic historical catalogue descriptors influence the
plan but are not selectable private practice content. Due reviews and
beginner lessons remain prioritized; planned items are distinct families
and no future outcomes are written.

#### Synthetic methods comparison, not human calibration

Reproduce with `node scripts/benchmark-assessment-strata.mjs`; the full
result is `research/game-review/evidence/assessment-strata-simulation.json`
(seed 20261218, held-out synthetic seed after initial exploratory design).
There were 1,200 generated learners per scenario (363,600 generated
outcomes total). Chronological prediction uses earlier distinct known
topic/difficulty observations only; same-time receipts do not train each
other. All Brier comparisons below use the **same** eligible outcome set,
rather than comparing selectively predicted outcomes with all outcomes.

| Synthetic response regime | Comparable prediction coverage | Exact-band Jeffreys Brier | Pooled dimension Brier | Pooled topic Brier |
| --- | ---: | ---: | ---: | ---: |
| Homogeneous | 62.68% | 0.241163 | 0.215820 | 0.224614 |
| Heterogeneous | 62.68% | 0.185208 | 0.233273 | 0.211353 |
| Curriculum mix shift | 67.53% | 0.169948 | 0.227824 | 0.210896 |
| Sparse bands | 6.03% | 0.183712 | 0.218009 | 0.194022 |
| Ability drift | 62.64% | 0.188370 | 0.219417 | 0.203670 |

Smaller Brier is better. The homogeneous negative result is important:
pooling genuinely exchangeable observations borrows information, but our
authored bank does not establish exchangeability across bands. Sparse
stratification abstains for most selected cases; an attractive score on
its small eligible subset is not blanket calibration. No real learner
ability or population outcome was measured.

A second simulation generated 5,000 fixed first-attempt histories per
scenario (20,000 total). All policies choose from the same three synthetic
practice categories; default category 2. Compare absolute distance from
a synthetic target success probability 0.70, and fraction within the
arbitrary [0.55, 0.85] band. This is a test of scheduling behavior under
known simulated probabilities, **not an educational optimization proof**.

| History regime | Same-band policy distance | Previous mixed last-four distance | Same-band acceptable share | Previous acceptable share |
| --- | ---: | ---: | ---: | ---: |
| Balanced mixed history | 0.131613 | 0.145250 | 63.36% | 56.58% |
| Adversarial recent mix | 0.134260 | 0.141686 | 61.54% | 56.44% |
| Sparse | 0.181235 | 0.145793 | 45.60% | 55.78% |
| Nonmonotone labels | 0.151947 | 0.168034 | 50.90% | 48.48% |

The script also measures an explicit fixed policy and a posterior-risk
alternative; the latter overfits sparse bands and is not the chosen
policy. The previous mixed heuristic is better by these synthetic
criteria in sparse histories. We deliberately prefer an honest default
category and gathering comparable evidence over interpreting unrelated
difficulty responses as a skill level. These results do not establish
learning transfer, real difficulty, or that the new policy is universally
better.

Real application-path verification:
- Actual mixed-band opening diagnostic withheld grading during its
  interactive questions. Controlled correct difficulty-1 and incorrect
  higher-band answers produced the expected recorded strata, no pooled
  forecast, and no remaining independently claimable family in that
  exhausted opening diagnostic catalogue. The practice plan selected a
  distinct relevant exercise after observed higher-band errors and did not
  leak or schedule private assessment questions.
- Actual 28-step complete beginner lesson/game, consumer guided/hinted/
  repeat/spacing behavior, private account learning and account HTTP
  isolation and restart, career regression, and native position-pattern
  tests ran together: 70/70 passed. Focused controls verify easy successes
  do not promote an untested harder band, hard mistakes do not demote an
  untested easier/intermediate band, and later hints preserve the earlier
  independent first observation while enabling guidance.
- No new public model ratings, calibration claims, paid inference, or
  deployment. The encrypted learner session format and existing diagnostic
  and beginner queues are unchanged.

### Actionable time-pressure practice

The actual consumer time-pressure plan now supplies a distinct soft timer
and reserved review interval for each suitable practice activity. It uses
the authored exercise category, not a measured player-speed estimate:
45s beginner, 60s intermediate, 90s advanced; a verified play-through
mate-in-two adds 30s to the starter. The timer is bounded by the 10–300s
supported interface, the selected exercise slot and its minimum review
reserve (30–60s). The remainder of that slot is reserved for reviewing
the observed legal decision and opponent threats, not extra puzzle
activity. These are adjustable coaching defaults, not empirically
calibrated speed or guaranteed completion times. A late answer is still
gradable; service-observed elapsed time includes interaction/network
latency, so it cannot estimate actual human thinking speed.

Guided/ worked exercises retain their untimed learning role rather than
being forced against the clock. The plan includes exact existing
`start_learning` arguments for each chosen item, using the time-pressure
focus with its explicit timer or a balanced, untimed focus for a guided
item. Reuse the latest learning continuation separately. A saved-learning
client can use the same options with its current saved-session version.
A subsequent independent consumer QA identified disagreement with the old
batch-start 60s default. New automatic time-pressure practice sessions now
use the exact same authored per-item defaults as the plan. An automatic
guided/worked row has no timer; the next timed row starts a fresh target,
and the mate-in-two timer remains stable through both moves and resume.
Explicit user-provided timers remain fixed; existing signed continuations
without the new optional automatic-policy marker keep their original timer
because an old 60s value may have been explicitly selected. No assessment
or beginner queue, signed token format version, or packed history record
changes. A library curriculum check is labelled a practice-check, not an
independent diagnostic.

Actual prepublication service acceptance at the current candidate:
a 15-minute fresh plan chose five activities totalling 14 minutes:
four 60s decisions and one 90s play-through challenge (330s target time,
510s review time, 60s unallocated). Tests called the real learning
start/action interface using the emitted arguments with a controlled
service clock. A late legal mate remained correct and did not count as
assessment; repeat of the familiar item with an adjusted 10s target
remained familiar. A guided remediation item started without the default
time-pressure timer. The two-move exercise kept the same timer across
the defender's legal reply and the final mate. The complete consumer,
curriculum, account learning/HTTP and player-intelligence test selection
passed 60/60. No human reaction-time or learning-effect benchmark is
claimed.

Independent continuation follow-up: a real signed pre-change 4745ae0
automatic-focus test continuation resumed using the same test-only key
and clock. All five retained 60s targets—including its old mate-in-two
target—were preserved intentionally. New direct automatic queues were
checked against the emitted plan after a real missed/hinted beginner
exercise and guided remediation: all row targets matched, guided rows
were untimed, and explicit overrides were preserved. A new automatic
mate-in-two retained its row-specific target through a signed service
restart, opponent reply and late legal mate. Actual service execution
used a controlled clock; this tests timer behavior, not human speed.

Follow-up consumer/curriculum/profile/account regression: 62/62 passed.

### Narrowing a career question to observed clock pressure

A targeted engine sample was already able to select moves by phase and
pre-move clock, but later investigations previously combined that evidence
with unrelated previously saved samples. This made a question such as
“What mistakes do I make in blitz endgames with less than one minute?”
ambiguous: example ranking favored low-clock moves but did not filter the
actual motif or exchange statistics. The candidate now accepts the same
optional `clockBand` selection (`below`, `at-or-above`, `unknown`) in
`investigate_full_chess_history`, plus its existing phase, threshold and
combinable completed-game cohort filters. Omit `clockBand` to obtain the
comparison across all three pre-move clock buckets as before.

For a completed career archive, use the current opaque token and arguments
`{filters:{timeClasses:["blitz"]},focus:"mistakes",phase:"endgame",clockBand:"below",clockThresholdSeconds:60}`.
The default threshold is 60 seconds; exactly 60 is at-or-above. When the
archive contains no matching engine samples but does contain matching
recorded moves, request `analyze_full_history_positions` with the same game
filters and `positionFocus:{phase:"endgame",clockBand:"below",clockThresholdSeconds:60}`.
This can collect bounded actual engine evidence; it is not an exhaustive
search. Then repeat the investigation, without rendering a graphic. If no
matching moves are recorded at all, broaden the requested scope or examine
missing clocks separately.

All stored decision metrics, actual reply geometry, exchange chains,
position examples, and longitudinal engine comparisons now use the same
clock-band predicate that selects the sampled moves. Terminal position-only
engine searches, even those with a favorable final evaluation, cannot
qualify as played decisions. Unselected clock buckets are omitted rather
than displaying a misleading zero. Whole-game results, openings and clock
summary totals remain the surrounding cohort, not standalone “endgame
wins” or causally attributable time-pressure losses. The response reports
matching archived decisions and distinct measured decisions (deduplicated
across search budgets); compatible per-profile sample and comparison counts
remain separate. These are sampled measurements, not comprehensive chess
skill estimates. Known-clock bands have exact denominators, even by phase.
If unsupported time controls were never indexed by move phase, an unknown
clock + phase denominator is reported as a lower/upper bound rather than
an invented exact count. Unknown clocks are not zero seconds.

**Qualification:** The actual MCP SDK client invoked the production tool
registration and text/structured paths through the real local consumer HTTP
server and real private archive HTTP helper (isolated loopback, not hosted
Unix-socket or consumer-client qualification). Stockfish 19 had actually
measured all eight decisions in four synthetic legal endgame controls
(two capture/recapture losses and two observed opponent forks). An
independent oracle from the PGN comments expected one 30-second decision,
one exactly-60-second decision, and six unknown-clock decisions. All three
scoped requests also combined a period, player color, opening, time class,
source, rated status, absolute opponent Elo and relative opponent Elo filter.
Returned denominators and measured decisions were exactly 1/1, 1/1 and 6/6;
exchange errors occurred once in each known band, both actual fork replies
were observed only in the unknown band. Every returned example had its
matching pre-move clock, while the surrounding four losses were retained
as whole-game context. An empty strict <30s request found zero matching
decisions, not zero mistakes among unmeasured decisions, and there was no
new network or engine call.

Separate six-month controlled samples qualified compatible window
comparisons: six distinct unknown-clock measured decisions across two
budgets with nine total measurement rows, out of twelve matching archived
decisions (50%). The unmeasured low-clock band yielded no comparison. A
checked-in, anonymized actual Lichess CC0 game with stripped clock headers
contained 32 White decisions; the unknown-clock total was exactly 32, but
its unindexed endgame-specific unknown-clock count correctly remained a
0–32 range rather than claiming a known phase denominator. No additional
public-data download, account access or deployment was required.

Focused regression and qualification: 37/37 passed, including the actual
MCP/Stockfish path, native CLI, archive persistence and account-independent
consumer extension. A deliberately wide 30-group/four-profile scoped
response stayed within 85 KiB after compacting repeated per-group scope
metadata without dropping group result counts or denominator bounds.

For bounded paired elapsed-clock evidence with legal choice and prior-opening-record context, see [decision-time research](decision-time-evidence.md).
