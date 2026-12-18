# Game review: clean-room comparative research and REA qualification

**Status:** comparative investigation, independent local experiments, not a replication of Chess.com's proprietary service. Observed on 2026-12-18. Workstream base: OpenChess candidate `3c0e83696e987412ee40cb25316ac0c1844dbe11`.

## Research boundaries

- We deliberately limited the Chess.com comparison to indexed publisher help/documentation and its published platform policy. We did **not** analyze Chess.com JavaScript or WASM using REA, load/decompile any bundled proprietary program, capture its traffic, scrape pages, use authenticated/premium accounts, collect games for training, discover undocumented endpoints, or obtain review outputs by trying to evade a membership limit.
- This is a material constraint, not lack of tooling. [Chess.com User Agreement, prohibited conduct and AI restrictions](https://www.chess.com/legal/user-agreement) forbids reverse engineering and unauthorized automated/AI collection for model or competing-product development. Public accessibility of a JavaScript file is not permission to reverse engineer it for this task. No written Chess.com permission is available.
- Its [October 27, 2026 PubAPI FAQ](https://support.chess.com/en/articles/9650547-what-is-the-pubapi-and-how-do-i-use-it) distinguishes independent clients using the documented public API from browser extensions operating on its pages. For independent Published-Data API clients, the FAQ permits API use (even commercial) with no disruption or abuse, no copied IP/features, and a clear non-affiliation disclosure. The adjacent tighter noncommercial/noncompetitive wording concerns browser extensions. A personal completed-game retrieval requested by a user, through authorized documented endpoints, is distinct from a bulk research/training corpus. Do not expand such retrieval to collection or model fitting; preserve rate limits, and seek publisher clarification if scope is disputed. No account auth, live game coaching, private or undocumented endpoints in this workstream.
- Keep OpenChess names, board treatment, icons, card layouts and explanations distinct; do not mimic Chess.com's glyph assets, palette or protected product identity. OpenChess is not affiliated with Chess.com.
- For research and model evaluation, prefer [Lichess CC0 database exports](https://database.lichess.org/), our own generated legal fixtures, and open-source engine analyses. Source-code licensing is separate from data licensing; study documented algorithms, not copy GPL implementation code wholesale into this MIT repository.

## Product comparison (from official public help, not proprietary source)

| Capability | Chess.com publicly documented | OpenChess independent direction / uncertainty |
|---|---|---|
| Conversation / feedback | Guided game postmortem with decisive positions, descriptive coaching and reattempts; separate interactive analysis board. [1] | Return compact evidence and discuss one or several decisive moments in chat. Offer replay or practice only when valuable. |
| Primary move labels | Expected-points loss: comparison with potential outcome estimates conditional on position and player rating. [2] | Engine expected-score loss using same-root, matched search evidence; human-rating conditional calibration only if held-out data justifies it. Not the same model. |
| Great moves | Crucial result-preserving or opportunity-realizing moves, including a uniquely strong move. [2] | Compare a verified candidate with meaningful legal alternatives at comparable root/depth/settings. One-legal-move positions are forced, not demonstrated uniqueness. Require stable large separation and avoid calling every top choice great. |
| Brilliant moves | Strong piece sacrifices that leave a viable position and matter even without an already decisive advantage. The criteria are adapted for player skill. [2] | Strictly evidenced material investment, viability, and alternative counterfactual; distinguish temporary hanging from verified sacrifice and ordinary recapture. Deeper verification or abstention. Exact mate logic is separate. |
| Miss | Failure to convert a chance given by the previous player's error. [2] | Same-root played-vs-best evidence plus prior swing, legal continuations and a defined opportunity; not every inferior move in a winning position. |
| Tricky | Difficult-to-find practical threats with a skill-dependent human move-likelihood component. [2] | Optional later human-likelihood model only if licensed, fitted, validated and calibrated (Maia-like data); a Stockfish alternative does not prove human rarity. |
| Opening Book | Conventional opening line. [1] | Optional explicit independent opening-source membership and opening provenance; avoid awarding free best moves just for phase count. |
| Accuracy | CAPS2 non-linear transform of engine preferences. Public help says ordinary scores tend to be 50–95; exact formula not published. [3] | Transparent OpenChess metric with version, bounded coverage, instability and forced/trivial move treatment; do not present as CAPS2 or absolute playing skill. |
| Game rating | Individual-game performance compared with expected move quality for the player's known rating; can fluctuate substantially. [4] | A conditional retrospective proxy, if independently calibrated, with prediction interval and evidence count; not FIDE Elo, identity, or definitive strength. Abstain for insufficient data/unsupported pools. |
| Engine / latency | Quick device-side analysis can differ from deeper server review. Chess.com discloses server Stockfish 18/full NNUE, desktop basic HCE-lite fallback and mobile/desktop setting dependence. [5][6] | Fast first page, resumable deep queue; show actual nodes, depth and engine receipt and upgrade provisional labels only when needed. Avoid claiming equal review quality, parity or latency without comparable authorized measurement. |
| Phase / graph | Evaluation chart, navigable moments and opening/middlegame/endgame evaluation in documented feature overview. [7] | Maintain white-relative eval series distinctly from mover-relative quality, legal ply positions, optional graph, and separate phase classification basis. |

### Numerical meaning

Chess.com's official expected-points cutoffs [2] as of the date above are:

| Loss in estimated points | ordinary classification |
|--:|---|
| 0 | best |
| up to .02 | excellent |
| .02–.05 | good |
| .05–.10 | inaccuracy |
| .10–.20 | mistake |
| .20–1.00 | blunder |

The publisher describes a model linked to player rating, but does not disclose the fitted function or boundary precedence at exactly shared interval endpoints. These are reference observations, not a target to reproduce. In particular, our own policy should distinguish exact engine's selected move from search-equivalent alternatives, handle null/bounded/disagreeing estimates explicitly, and document its own cutoffs, rounding, equality and label priority. Special labels need positive evidence independent of an interval. A shallow zero-loss approximation cannot certify best. Stockfish UCI WDL is not Chess.com's human outcome model.

### Lichess: transparent public comparator

[Lichess's Accuracy metric page](https://lichess.org/page/accuracy) describes a logistic transform of centipawn scores to a 0–100 position quantity, a decaying exponential of the pre/post difference to move accuracy, then averaging the volatility-weighted arithmetic and harmonic means for a game. The documentation explicitly recognizes position saturation and difficulty, and calibrates on a particular human rating population. Its published coefficients are reproducible mathematical facts; [Lila implementation](https://github.com/lichess-org/lila/blob/master/modules/analyse/src/main/AccuracyPercent.scala) and [Scalachess scores](https://github.com/lichess-org/scalachess/blob/master/core/src/main/scala/eval.scala) show version-dependent details. We did not copy their implementation. Lichess's own docs warn that high accuracy alone does not establish exceptional ability or cheating and can occur against an opponent who makes the position easy.

Independent sanity example using Lichess's documented sigmoid (rate .00368208): a nominal 300 cp loss from 0 to -300 shifts the position quantity by about 25.1 percentage points, whereas +800 to +500 shifts it about 8.7 points. Equal raw cp loss has dramatically different consequence. A separate WDL example: best W/D/L = 600/360/40 per thousand, played = 190/710/100 gives expected-score loss (0.600 + 0.360/2) − (0.190 + 0.710/2) = 0.235; the difference in win proportions alone is .410. Do not silently conflate the two.

[Stockfish's FAQ](https://official-stockfish.github.io/docs/stockfish-wiki/Stockfish-FAQ.html) and [empirical data](https://official-stockfish.github.io/docs/stockfish-wiki/Useful-data.html) explain UCI normalized evaluations and WDL, which derives from engine self-play at specified test conditions, not human opponents or time pressures. MultiPV costs search strength at fixed budget (same docs). Prefer equal-settings same-root comparable lines, guard bounds and score ordering, use exact mate enumeration where feasible, and repeat at a higher budget for major events. Never interpret a mate score as an arbitrary large cp number or rating. Report actual root side and depth, separate played-move score from after-move white graph, and never assume a late incomplete MultiPV iteration is the actual best.

### Human skill and difficulty

- Regan and Haworth, *Intrinsic Chess Ratings* (AAAI 2011), [paper](https://cdn.aaai.org/ojs/7951/7951-13-11479-1-2-20201228.pdf), studies regressions over evaluations of available moves, sensitivity to move utility and consistency across positions. A model observing the choice set is a better scientific reference than a monotone `rating = f(accuracy)` shortcut. This is not known to generalize to individual online games or current Stockfish depths without new tests.
- McIlroy-Young et al., *Aligning Superhuman AI with Human Behavior: Chess as a Model System*, [paper](https://arxiv.org/abs/2006.01855), [Maia repository](https://github.com/CSSLab/maia-chess): human move prediction is distinct from optimal-play search, with rating-dependent patterns. [Maia-3](https://github.com/CSSLab/maia3) has compact skill-conditioned models. A model's agreement with a player's move may help estimate practical difficulty; it does not establish that move's objective quality. A later release should compare specifically calibrated human rarity for Tricky or Brilliant candidates against simple legal choice-count and engine-gap baselines; use independent held-out completed games. No deployment or new model download was carried out in this lane.
- Treat player rating pool, time control, game length, material imbalance, clock pressure, forced moves, opening familiarity and difficulty as covariates. Match cohorts; compare a prior-rating-only baseline and loss-only baseline against difficulty models. Use group/time-held-out validation, report MAE, error quantiles, calibration and abstention/coverage. Do not train against the same person/game that serves as test evidence, or label inferred performance as the account's actual historical rating.
- [Lichess dataset](https://database.lichess.org/) has CC0 game exports, evaluations with PV and node/depth details, openings, and rated/tagged puzzle rows. The puzzle data provides targeted tactic fixtures and explicitly excludes arbitrary non-unique solutions except multiple valid immediate mates. Puzzle-set validation is useful but cannot calibrate prevalence or player strength in real games.

### Actionable UI and analysis requirements

1. **Text-first:** evidence contract should expose compact per-side coverage/classification counts, explicitly qualified accuracy/estimated strength, losses and decisive moment IDs, not a mandatory resource association. For follow-up, return targeted alternatives and legal continuations only.
2. **Critical events:** preserve separate evidence facets for engine consequence, geometry, mate status, data coverage, decision complexity and uncertainty. Do not infer player beliefs, intent or tactics from a score delta. A move that hangs a piece but is tactically sound is not proved brilliant until the line shows the sacrifice, opponent options and compensation; immediate exact mate can be proved with legal moves regardless of shallow eval.
3. **Repeated weakness:** count denominators/opportunities and avoid attributing repeated evaluation drops to unsupported patterns. For forks, pins, discoveries, skewers and mating threats, derive concrete legal-square evidence in alternative lines; a mere piece attack is not necessarily a winning tactic. Distinguish initial opportunity detection from correctness under deeper analysis.
4. **Learning actions:** after user asks to review a finished game, offer to explain the decisive ply, choose a validated missed-tactic exercise, review an opening, or share a small artifact. [Lichess import page](https://lichess.org/paste) explicitly makes imported game replay shareable; never silently upload private PGNs. [Lichess API docs](https://lichess.org/api) distinguish import and authenticated study write operations. A local validated FEN/PGN or analysis link is less invasive; ask before publishing a PGN or creating study and use documented authorization.
5. **Qualifying evidence:** new engine policy should be tested for sign symmetry, mate transition, all legal alternatives, partial sampling, forced/trivial move inflation, stale/unstable searches, depth/latency, long history coverage and unsupported ratings. Compare actual held-out output against existing baseline; not against an unauthorized scraped Chess.com label set. No fake benchmark or claims of Chess.com parity.

## Actual worker REA verification

Installed from the official npm package only, pinned to `rea-agents@7.2.0`; registry repository points to [morluto/rea](https://github.com/morluto/rea), distribution integrity `sha512-cI5q3PhNHIhvpKtY3tqkIDcdfo79S2gcM3xtzzkkz1YYqEyfk7uvu20niLCqvMqyS4Eel03cEfxzg3xj8Ku4pg==`. Linux x86_64, Node 24.24.0, npm 11.21.3. `npm pack --ignore-scripts` and installation with `--ignore-scripts --omit=optional`, no third-party live target or package lifecycle scripts. The tar archive was 51,118,834 bytes.

An actual setup dry run targeted only the isolated-home Codex config and skill directory. Applied local setup, which reported ready, `configured_codex`, `installed_skill` and healthy doctor. No real agent configuration changes were made by this task. No Hopper, Ghidra, IDA, JADX, or other external provider installation. A restarted ordinary Codex session was not needed: the worker launched the exact configured stdio MCP command directly and independently performed tool discovery and a real tool call.

The deterministic fixture created by `rea-fixture-check.py` is a tiny synthetic authored chess-review JavaScript app. It has two modules and a package manifest. REA recovered both module names and the imported function. `tools/call` with `analyze_javascript_application` and `detail:complete` succeeded. The measured receipt in `rea-fixture-receipt.json` records actual protocol 2025-11-25, REA 7.2.0, 288 tools, complete evidence bytes, fixture hashes and wall time. It demonstrates real worker tool use, not analysis of Chess.com.

Reproduce in a clean scratch directory. Use a supported Node release, and set a writable cache and isolated HOME; inspect the setup plan before applying it. The approval here covers only isolated registration and the self-authored fixture.

```sh
mkdir -p "$PWD/isolated-rea/home"
cd "$PWD/isolated-rea"
npm pack rea-agents@7.2.0 --ignore-scripts --cache "$PWD/npm-cache"
npm install --ignore-scripts --omit=optional --no-audit --no-fund --cache "$PWD/npm-cache" ./rea-agents-7.2.0.tgz
# Use a minimal env so package commands cannot read inherited credentials.
env -i HOME="$PWD/home" XDG_CONFIG_HOME="$PWD/home/config" XDG_CACHE_HOME="$PWD/home/cache" PATH="$(dirname "$(command -v node)"):/usr/bin:/bin" node node_modules/rea-agents/scripts/rea.mjs setup --client codex --dry-run --json
# Only apply after confirming the plan contains only your isolated-home paths.
env -i HOME="$PWD/home" XDG_CONFIG_HOME="$PWD/home/config" XDG_CACHE_HOME="$PWD/home/cache" PATH="$(dirname "$(command -v node)"):/usr/bin:/bin" node node_modules/rea-agents/scripts/rea.mjs setup --client codex --yes --json
python /path/to/open-chess/research/game-review/rea-fixture-check.py --config "$PWD/home/.codex/config.toml" --receipt "$PWD/mcp-receipt.json"
```

The installed skill explicitly says to use regular repository tooling for code whose full source is available. REA is supplemental for permitted packaged artifacts, not a necessary dependency for OpenChess itself. Its 288 advertised MCP tools are not all qualified; native/application providers are unconfigured and untested in this worker.

## Actual bounded engine sensitivity experiment

The independent script `review-budget-stability.mjs` calls the existing `analyzeDeepPosition` consumer service entrypoint with real Stockfish 19 (binary SHA-256 `0f83d24cc46d2c66c60f16001af5444873bc112b7d028594513426894c12da19`). It uses 24 previously proof-backed, CC0 mate-position fixtures from the repository's `data/learning/lichess-mates-v1.json` (16 mate-in-one, 8 mate-in-two; original source/provenance retained there) plus 7 self-authored legal positions: starting position, two opening branches, one forced-only legal move, queen advantage, pawn ending and rook ending. The mate subset is intentionally easy to score legally, not representative of full human games or their rating distribution. No new third-party data was collected. A same-position fresh-engine 3-line search at 8,000 and 50,000 requested nodes yields these measured results in `review-budget-stability-receipt.json`:

| Observation | 8k | 50k |
|---|---:|---:|
| Actual best belongs to independently proven mate solution set | 24/24 | 24/24 |
| Actual best matches coherent frame first line | 30/31 | 31/31 |
| First two exact same-depth WDL expected-score gaps available | 30/31 | 29/31 |
| Conservative full gate (gap + complete bound-free ranking + actual best agreement) | 27/31 | 26/31 |
| Median wall milliseconds incl. fresh startup and consumer evidence | 268 | 295 |
| Max wall milliseconds (one measurement per fixture) | 778 | 424 |

- One normal Italian-development position changed returned best from d2d4 to d2d3 although both small score gaps indicated meaningful alternatives. In the shallow composed rook ending, rank 1 was a2a4 but the separately returned best was a2a7. Neither is grounds for a high-confidence unique-move claim.
- Of 29 roots with non-null top-two gaps at both budgets, one crosses an **illustrative**, not calibrated, .15 cutoff for unique-move candidacy. Puzzle 001w5 (mate-in-two): best remains Qh7+, but at 8k Ra1 ranks second and the estimated gap is .0395 (best mate+2, Ra1 +1.47, 921/79/0); at 50k second becomes Qg6 and the gap is 1.0 (third Ra1 is −4.85). This vividly demonstrates instability even when actual best is unchanged. Only 24 root comparisons pass the stricter gate at both budgets; the need for rechecking does not disappear.
- Root puzzle 001KR has multiple proven mate-in-one solutions and zero gap. The constructed forced-only root has exactly one legal move and no second-line gap at either budget. The large material advantage position also has zero expected-score top-two gap, a useful saturation example. None should acquire a special label solely because the move matches Stockfish.
- Engine results at 50k are not independent gold truth except that pre-proven mate solutions were compared exactly. Values can change with engine settings, architecture, process startup and platform. Latency is local single-client measurement only. It does not qualify AWS capacity, human-comprehension benefits or Chess.com parity.

Reproduce with the repository dependencies and a trusted Stockfish binary:

```sh
OPENCHESS_TEST_STOCKFISH=/absolute/path/to/stockfish node research/game-review/review-budget-stability.mjs /tmp/openchess-budget-receipt.json
```

Use these exact fixture IDs for regression but retain separate naturally sampled neutral/midgame/endgame/rating and time-control cohorts for model fitting and final evaluation. The practical result is a recommendation to emit provisional evidence cheaply; promote high-consequence or unusual claims only on stable, adequately explored alternatives and independent legal evidence. Do not turn the .15 illustrative sensitivity threshold into a production cutoff without validation.

## Publisher references (retrieved 2026-12-18)

1. [Chess.com feature overview](https://support.chess.com/en/articles/8584089-how-does-game-review-work).
2. [Chess.com expected-point classifications](https://support.chess.com/en/articles/8572705-how-are-moves-classified-what-is-a-blunder-or-brilliant-etc).
3. [Chess.com CAPS2 explanation](https://support.chess.com/en/articles/8708970-how-is-accuracy-in-analysis-determined).
4. [Chess.com performance rating explanation](https://support.chess.com/en/articles/10773754-how-is-game-rating-calculated-in-game-review).
5. [Chess.com quick vs full analysis](https://support.chess.com/en/articles/11845102-why-did-my-move-classification-change-in-game-review).
6. [Chess.com engine details, Aug 3 2026](https://support.chess.com/en/articles/9462780-how-do-the-chess-engines-on-chess-com-work).
7. [Chess.com explanatory game-review feature article](https://www.chess.com/terms/game-review).
8. [Stockfish UCI documentation](https://official-stockfish.github.io/docs/stockfish-wiki/UCI-%26-Commands.html).
9. [Lichess Accuracy](https://lichess.org/page/accuracy).
10. [Lichess CC0 database](https://database.lichess.org/).

No external announcements, spending, hosted account activation, publisher correspondence or official release were part of this workstream.
