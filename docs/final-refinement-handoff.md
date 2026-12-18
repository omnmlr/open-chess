# OpenChess final refinement — engineering candidate

> Historical handoff: use the [current setup manifest](setup-manifest.json)
> for the approved connector address. The address below records this earlier
> qualification and is not the authoritative setup instruction.

This development candidate integrates the overnight baseline and the approved
pure-black design from PR #26. On 18 December 2026 the exact independently
verified code was promoted to the existing limited anonymous AWS pilot. This
is not a public launch or production identity configuration.

## User-facing workflow

- **Learn:** 28 beginner steps, a seven-ply guided game, 55 verified practice
  items, and a comprehensive 43-item diagnostic. Hinted/repeated practice
  does not inflate independent assessment results. Real mate-in-two drills
  require the actual finishing move; verified mistakes become familiar drills.
- **Play:** Stockfish training, responsive boards with local clocks, legal
  replay, and exact local KQK/KRK/KPK endgame sparring backed by Syzygy.
  Optional Maia-3 remains locally configured and experimental, with prior
  real CPU move-agreement evidence, not a hosted feature or calibrated rating.
- **Analyze:** resumable full eligible public history from Lichess and Chess.com;
  also stream local PGN files. Exact statistics use all committed matching
  records, not an arbitrary 100-game cap. Generalize comparisons across
  periods, openings, sources, colors, ratings, time pools and phases. The
  progressive Stockfish lane persists actually measured samples and the next
  cursor; it does not claim exhaustive engine analysis of the entire library.
- **Improve:** evidence-bound skill profiles, uncertainty, recurring observed
  mistakes, training priorities and a shareable Chess Wrapped. Diagnostic
  estimates predict comparable-item performance, not unvalidated Elo or
  population-level mastery. Missing evidence stays unscored.
- **Keep progress:** staged private account storage, exact saved-archive
  statistics, independent learning evidence, cross-client same-subject
  continuity, and owner-only OAuth management/export/erasure. Anonymous
  basic tools remain independent. Hosted identity is not yet enabled.

## Independent and native verification

The independently exercised code tree was `5b55bc8bae51814bb4d40dd49953c68654fb8f6b`
(development commit `3d079845bd0a7acb3598027c6bdb503ba5e203c3`), followed by a
tool discoverability correction and expanded acceptance assertions. The
exact approved UI assets passed 27 actual Chromium scenarios at mobile and
desktop widths and both themes, including interactive board actions; 28
screens were captured. This is a host-protocol harness, not a named consumer
chat app or physical handset.

| Evidence | Result |
| --- | --- |
| Native suite | 444/448 passed locally, four environment/optional-model skips, no failures. Hosted Node 22 and 24 unit suites ran successfully; the additional hosted acceptance assertion expected the old rapid/blitz description and was repaired with more discoverable wording and genuine comparison/profile assertions. Corrected local journey suite 10 passed, one optional capture skip. |
| Full history scale | Independently generated 20,000 legal completed games; interrupted at 100, reopened, resumed to exact 20,000. 60,000 own moves, 40,000 clock observations, 203 duplicate observations. About 43 MiB archive, 11.1 s local simulated transport, 1.30 s aggregate; refreshed to 20,001 in one replay request. This is not a live 20,000-game latency claim. |
| Real public source | Complete seven-game public Lichess account imported through actual HTTP; two real 100-record pages exactly matched a separate 200-record response. Chess.com actual archive index (234 month links) and one month returned seven eligible games and a real ETag. Independent captured 250 public Lichess games replayed legally, 118/18/114 W/D/L and 8,495 clock intervals. Not the user's personal games. |
| Durable engine | Actual Stockfish 19, four games/12 measured player decisions, shut down app/helper/database, then eight games/24 decisions after restart with saved cursor. Duplicate/stale cursor and model-supplied rows rejected; raw game pages stay on the private helper boundary. |
| Learning and skill | Independent exhaustive chess-rule solution of eight mate-in-two exercises; actual legal KQK/KRK/KPK conversions. 43 service-graded independent diagnostic item families. Sample controlled positional assessment: 2/5, nominal 95% interval 11.8–76.9%, shrinkage estimate 41.7% for comparable items; not population-calibrated skill. |
| Account | Exact 20,000 synthetic completed games / 80,000 half-moves stored in 16.2 MB, full saved-history totals about 119 ms, two-cohort comparison about 395 ms. Independently verified v3→v4 migration, private ownership, byte counts, duplicate handling, backups and deletion. Nine real Better Auth local trusted HTTPS OAuth phases, including PKCE, refresh, revocation, same-user distinct client continuity, unrelated user isolation and owner management. |
| Client | Actual OpenCode v2.5.1 discovered and dispatched four stdio tools via a scripted local provider; not live LLM inference. HTTP MCP SDK exercised 43 discovered tools and 37 actual calls via private loopback helper adapter. Cloud environment denied Unix socket bind; hosted Node 24 unit lane exercised it. |

Methodology: [Full career](full-career-history.md), [player intelligence](player-intelligence.md), [learning](consumer-learning.md), [account staging](account-staging.md), and [consumer integration](consumer-chat.md).

## Native hosted pilot qualification (18 December 2026)

The deployed code is pinned to `3b80cffe0b07e04b50e60dfa27c5a42fd751dec0` (tree `5cdf8048eddf6a22f21cbe04e1bb38fd6cd0a933`). [Both Node 22 and 24 candidate checks](https://github.com/omnmlr/open-chess/actions/runs/50218612768) passed; 444 local tests passed, four skips. The spacing and scrollbar pass independently passed 26 actual Chromium checks. A later change updates the privacy notice only.

- On the existing ARM64 Stockholm pilot, an isolated loopback test ran the real full-history helper via Unix socket: 45 tools, all seven eligible games from the public Lichess test account, actual Stockfish measurements of 12 decisions across four games, complete restart of both processes, preserved archive/engine progress, skill profile, and explicit test-archive deletion. Combined staging peak 400 MiB, at its test ceiling. This does not qualify a live 20,000-game provider scan.
- After the privacy notice was updated, promoted exact code into a separate release directory, preserving the previous release and base service config for rollback. No new AWS resource or increased recurring allocation: existing t4g.micro and 12 GB encrypted gp3, $15 gross budget and automatic $12 gross / $0.01 actual net instance stop safeguards verified. Credit expiration is still unverified.
- Separate unprivileged helper, private 0660 Unix socket, 0700 owned state directory, 0600 SQLite file and root-only learning secret. Explicit archive quota 512 MiB, seven-day public inactivity retention, eight stored jobs and one active scan. Backend and helper share a 450 MiB memory cap and one CPU; helper has its own 192 MiB/40% quota, main 384 MiB. Only HTTP/HTTPS are publicly exposed, main binds loopback, no SSH or public health route. Existing certificate renewal timer and egress cap active.
- Real Caddy TLS loopback acceptance passed: 45 tools, actual lesson, Stockfish 19. Direct public-IP HTTPS request from the instance used normal certificate validation (`verify=0`), and the standard acceptance script passed: known mate 560 ms, concurrent request limited in 49 ms, legal completed review and fresh connection reconstructed four plies. Combined service peak 359,415,808 bytes (~343 MiB), zero cgroup OOM/kill/limit events. This is a bounded acceptance, not an SLA or independent remote client login.
- Hosted accounts, optional Maia-3 deployment and named consumer sign-ins remain disabled/unqualified where applicable. No official release, package or public announcement.

## Personal review and release gates

For authorized personal testing, use `https://16.170.51.127/mcp` in a supported
assistant's custom connector flow, choose the connector in chat, and exercise
these prompts without technical commands. The managed independent egress proxy
failed IP certificate-name validation; the direct check ran from the actual
AWS host. Named external clients are not qualified.

1. “Teach me chess from the start.” Make a legal move or answer, request a hint,
   then continue a guided game.
2. “Analyze my full public career on Lichess/Chess.com, username ….” Observe
   sync progress and later full filtered report; compare two selected cohorts.
3. “Continue analyzing important decisions and give me a 15-minute training
   plan.” Verify measured coverage and progression rather than invented scores.
4. “Give me my skill profile and Chess Wrapped.” Check real sample sizes, name
   masking and that missing evidence remains unknown.
5. “Let me practice an endgame.” Confirm legal movements and correct reference.

Actual Gemini, ChatGPT consumer, Claude and Grok named sign-ins and native app
rendering remain unqualified. The Gemini custom app flow is account/region
dependent; directory waitlist is pending. Accounts are off until an actual
compatible issuer, owned domain, production client registration, privacy and
retention, protected reverse proxy, and real connector OAuth are verified.
The previous service code and configuration remain preserved on the same host for rollback. No official release, package, or
announcement is authorized merely by passing these private tests.
