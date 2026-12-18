# OpenChess final refinement — engineering candidate

This development candidate integrates the overnight baseline and the approved
pure-black design from PR #26. The prior live pilot was not changed, and this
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

## Personal review and release gates

Do not use the current transport pilot as proof that this candidate is deployed.
The final development source is in draft PR #27; the stable public pilot is
unchanged. Before promoting the candidate, verify access to the **original**
isolated AWS account, existing instance, budget actions and TLS renewal. In
this session the reconnected AWS credential resolved to another account;
no changes were made there. The management credential must select the account
that owns the original pilot. The prior stable endpoint is documented in the
overnight handoff; its current external TLS/health and deployed revision need
reverification. No new infrastructure is authorized by this documentation.

Upon authorized deployment of the verified candidate, use its exact HTTPS MCP
endpoint in the supported assistant's custom connector flow, choose the
connector in chat, and exercise these prompts without technical commands:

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
dependent; directory waitlist is pending. Keep accounts off until an actual
compatible issuer, owned domain, production client registration, privacy and
retention, protected reverse proxy, and real connector OAuth are verified.
The existing pilot is the rollback route. No official release, package, or
announcement is authorized merely by passing these private tests.
