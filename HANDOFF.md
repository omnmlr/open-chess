# OpenChess 1.0 deployment handoff for Mira

**Production is pending.** This is the engineering record for 19 December 2026.
Mira owns AWS authentication, deployment and live acceptance. Keep setup by
invitation until she confirms success. No public release, tag or announcement
has been issued.

## Deploy this source

| Item | Pin |
| --- | --- |
| [PR #40](https://github.com/omnmlr/open-chess/pull/40) merged to `main` | [5ff89f197a41df71ee8ab188f81ed388e5f53805](https://github.com/omnmlr/open-chess/commit/5ff89f197a41df71ee8ab188f81ed388e5f53805) |
| Reviewed PR head | `31a3e1a828b40e8791d0f6df88e891cbf64c178b` |
| Git tree, identical on head and merge | `7501438d952931dcf1ee9a0e7ea0227f682c623e` |
| Expected current release and rollback | `89d61c23d742f14223b5f8a5d43e2aefb17251fd` |
| Anonymous HTTPS connector | `https://openchess.omnmlr.me/mcp` |

Use the **merge commit**. This handoff follows it in a documentation commit.
Keep the pinned SHA even as `main` moves. The earlier `cee56bb` host stage
is obsolete. The previous Systems Manager inspection found both running
services on `89d61c2`. The latest external initialization returned **0.1.0**.
The new HTTPS version check rejected it before any engine work. The
[hostname receipt](docs/hostname-migration.md) covers that older service.
Reconfirm the live baseline before changing anything.

## Completed verification

- GitHub Actions passed for the [PR](https://github.com/omnmlr/open-chess/actions/runs/50443933979),
  [branch push](https://github.com/omnmlr/open-chess/actions/runs/50443928103)
  and [merge on main](https://github.com/omnmlr/open-chess/actions/runs/50444240996).
  The final PR ran 751 tests per lane with zero failures. Node 22 passed
  675 and skipped 76 including native and packaging checks. Node 24 passed
  748 with native Stockfish 19 and skipped three optional local Maia tests.
  It also passed ten integrated journeys, skipping the one requiring a
  separate captured public sample. A prior false positive matched chess
  notation inside a random practice continuation. The test now masks only
  that exact value and checks the exercise text and structured response.
- The [coaching qualification](research/game-review/coaching-qualification/README.md)
  passed **34/34** automated checks, including 15 comparisons, 12 targeted
  flag checks and seven practice and planning checks. The semantic gate
  replayed 11 board links. The main run at `24d35bb` made 32 local MCP
  calls with Stockfish 19 and zero provider calls. After sharing the plan
  logic with local tools, the affected suite and combined gate passed again.
  The original comparison was 8/15 on `faaa4b4` and 15/15 on `314bd21`.
- The packaged plugin started from its manifest via stdio, reported 1.0.0
  and 77 tools, applied the selected coaching scope to report and profile,
  measured 12 moves and respected a 30/15 play and review split. Offline
  package checks covered repeatable builds and checksums. Both setup states
  passed the onboarding tests. The current setup card passed light and dark
  checks at 320, 390 and 800 CSS pixels with the existing artwork and links.
- The isolated release rehearsal used the `8884c5b` runtime, unchanged in
  the merge, on Linux x86-64 with Node 24 and checksum-verified Stockfish 19.
  The new helper read a synthetic archive created by the old version.
  Loopback MCP and a private Unix socket carried the analysis requests.
  The helper stored three decisions and one final position. Schema,
  game digests and clocks matched. The previous code reopened the measured
  archive and wrote a second synthetic game. SQLite integrity and foreign
  keys passed with no provider traffic.
- On the same runtime the loopback operator probe passed both protocol versions,
  a legal Stockfish 19 mate, text fallback and an explicit replay with the
  correct resource domain. Compare the descriptor digest below. All 27
  earlier admission checks passed. Synthetic waves through 20 arrivals
  peaked at one provider and one engine. Bursts can require retries.
- PRs #33–36 and #39 are in the merge ancestry. #26 landed through #27.
  #15's local consent guidance and #28's hostname, evidence and bounded
  contention handling are reconciled. The newer onboarding and branding remain.
  Superseded PRs #15, #26, #28, #35 and #36 were closed after verification.

These results cover engineering behavior. They establish neither learner
gains nor a service capacity guarantee. No human coach graded this release.
The three original disputed turns were unavailable. A separate ten-flag
sample yielded seven unfavorable, one competitive and two favorable endings
at 50k nodes. Keep player records, diagnostics, raw PGNs, sessions, job
tokens and credentials out of GitHub and command logs.

## 1. Establish the production baseline

Use the existing authorized Systems Manager route to the OpenChess ARM64
host in `eu-north-1`. Coordinate a quiet window. Keep a second authorized
session for rollback. Stop on unexpected drift, low disk or memory headroom,
in-flight work, a renewal in progress or a failing baseline.

```sh
APP=openchess-consumer.service
HELPER=openchess-public-history.service
for unit in "$HELPER" "$APP" caddy.service; do
  systemctl is-active --quiet "$unit" || exit 1
  systemctl show "$unit" -p MainPID -p WorkingDirectory -p User -p Group \
    -p Slice -p MemoryMax -p CPUQuotaPerSecUSec -p TasksMax -p DropInPaths
done
systemctl list-timers 'openchess*'
df -h
free -m
```

For both OpenChess PIDs resolve `/proc/PID/cwd`, check the real entry
point and Node binary privately, and run `git -C DIR rev-parse HEAD`
and `git -C DIR diff --exit-code HEAD` as the checkout owner. Capture
the old paths, units, effective overrides, permissions and checksums in
protected operator storage. Do not dump environments or private arguments.

- Preserve the single t4g.micro, standard CPU credits, 12 GB encrypted gp3,
  256 Kbit/s egress shaping, public TCP 80/443 only, CPU and task quotas,
  384 MiB app and 450 MiB shared memory caps. Check the helper's own limits
  and baseline cgroup memory events, CPU throttling and restart counts.
  Confirm the `$15` gross budget and automatic `$12` gross and `$0.01` net stop
  actions. Billing can lag. Add no resources, services or spend.
- Keep Caddy, DNS, the existing IP compatibility route, Host and Origin
  restrictions, loopback `127.0.0.1:8787`, private helper socket (0660),
  users, sandboxing, archive paths and stable learning key. Check both
  `openchess-host-cert-renew.timer` and `openchess-cert-renew.timer`.
  Keep anonymous access and account settings unchanged.
- Preserve the configured search budgets, one concurrent engine, 50,000-node
  ceiling, 30 requests and five engine operations per minute. Retrieval
  has one worker, two starts per minute, 30-second spacing, four temporary
  results, ten-minute expiry and a two-minute exact lookup queue limit.
  Keep eight durable jobs, 512 MiB archive cap and seven-day public inactivity
  expiry. See [limits](docs/public-release.md) and [retention](PRIVACY.md).
  Do not replay historical DNS, certificate or preview migration procedures.

## 2. Stage and qualify the exact ARM build

Use the existing staging user and approved release directory. Set `NEW` to
an unused absolute directory there, `OLD` to a separate clean checkout of
the baseline with its locked dependencies, and `ENGINE` to the existing,
independently verified absolute ARM64 Stockfish 19 binary. Use the approved
Node runtime (at least 22.16) and a short private temporary path. Run under
the existing isolated test limits without production credentials, database
paths or sockets. A Git mirror and trusted npm cache may supply the same
objects if host outbound access is restricted. Never install into a live tree.

```sh
set -eu
RELEASE=5ff89f197a41df71ee8ab188f81ed388e5f53805
BASE=89d61c23d742f14223b5f8a5d43e2aefb17251fd
TREE=7501438d952931dcf1ee9a0e7ea0227f682c623e
test -n "$NEW"
test -n "$OLD"
test -n "$ENGINE"
test ! -e "$NEW"
test "$(git -C "$OLD" rev-parse HEAD)" = "$BASE"
test -x "$ENGINE"
git clone --no-checkout --single-branch --branch main --no-tags \
  https://github.com/omnmlr/open-chess.git "$NEW"
cd "$NEW"
git checkout --detach "$RELEASE"
test "$(git rev-parse HEAD)" = "$RELEASE"
test "$(git rev-parse 'HEAD^{tree}')" = "$TREE"
git diff --exit-code HEAD
sha256sum -c - <<'DIGESTS'
5da1c9c0d6db2941c20d6a8dc0713097f6cccfe5cfc3d8a7efaf2480a83d49a0  package-lock.json
b574b5c11fad9a2aaea8f237dfa120bcd351093f6649de97ceb92abc37fa4c35  package.json
bbcc5d56b1fd85442defc2c268de45cf644bb76d43dd80f35f1831a222baddfb  bin/openchess-consumer.mjs
f6cc4c60dad18bd4d4b63678b875caf04cceac1c9ce94a7c35b39c54c1be4195  bin/openchess-public-history.mjs
032f3ecec728c5bd4e784861fd12375e31d072b9e821da0d9b9650de0e637cab  src/consumer-http.mjs
6b08a07514c3925ff85f6519a82cb92451ef6ea970e04430e4d04f8280abecdf  src/consumer-public-history.mjs
d1aa63936f221ad327880e2436f4b7f73851a1db6bc34b05befc72ab717a0122  src/consumer-overnight.mjs
ace99081edb0282af978117cf0a232e2f193dd316157c9be4dd52d8471c64033  src/career-archive.mjs
DIGESTS
node --version
npm ci --ignore-scripts --omit=dev --no-audit --no-fund
npm ls --depth=0
git diff --exit-code HEAD
OPENCHESS_TEST_STOCKFISH="$ENGINE" timeout 90s \
  node scripts/qualify-release-archive.mjs "$OLD" "$RELEASE"
```

Expect `@modelcontextprotocol/sdk` 1.32.2, `chess.js` 1.4.0, `jpeg-js`
0.4.4 and `zod` 4.6.7. Require exit zero, the pinned SHAs, 65 tools,
Stockfish 19, measured decisions and one final position, successful integrity
and rollback checks and zero provider calls. The [rehearsal](scripts/qualify-release-archive.mjs)
creates its own disposable database. Never supply a player database. Check
resource headroom again before switching.

## 3. Promote the pair in a quiet window

1. Prepare two reversible, narrowly scoped systemd overrides outside the
   active configuration. Set `WorkingDirectory` to the absolute new release
   path. If `ExecStart` has an absolute script path, clear it once with
   `ExecStart=` and reinstate the existing command with **only** the script
   path changed. Preserve the Node path, flags, service identities, all
   existing overrides and environment files. The helper runs
   `bin/openchess-public-history.mjs` and the app runs
   `bin/openchess-consumer.mjs`. Validate read access as each service user.
   Keep configuration out of the checkout. Never install example units or
   example environment files over the live ones.
2. Gate new work using the established maintenance procedure for OpenChess.
   Leave unrelated services and certificate renewal available. Let requests,
   reviews, engine work, provider streams and queued lookups drain. Check
   aggregate activity and allow temporary results to expire naturally. If
   idle state is uncertain, defer the switch. Never cancel a player's job.
3. Run `systemctl stop "$APP"` then `systemctl stop "$HELPER"`. Confirm
   both are inactive and no writer remains. Keep both existing databases,
   their permissions, journal and lock files in place. Check the exact active
   `OPENCHESS_PUBLIC_HISTORY_ARCHIVE_DB` path privately. Guard against an
   absent file creating an empty database. A `.writer-lock.sqlite` file
   is a lock, never a substitute archive. Use the existing protected backup
   process for a validated, owner-only quiescent recovery point. Keep
   retention and deletion obligations. No application schema migration,
   database replacement, repair or manual checkpoint is part of this release.
4. On the quiescent active archive, run read-only integrity and foreign key
   checks and capture aggregate counts securely. Require `ok` and zero FK
   violations, no running jobs and no unexplained count differences. Check
   expected expiry before restart. With `DB` privately resolved to the
   existing archive, run as the authorized archive owner. Repeat the same
   read-only check after startup before releasing the gate.

```sh
test -s "$DB" || exit 1
node --input-type=module - "$DB" <<'NODE'
import { DatabaseSync } from 'node:sqlite'
import assert from 'node:assert/strict'
const db = new DatabaseSync(process.argv[2], {readOnly: true})
try {
  db.exec('PRAGMA query_only=ON; BEGIN')
  const one = sql => db.prepare(sql).get()
  assert.ok(one('PRAGMA integrity_check').integrity_check === 'ok')
  assert.equal(one('SELECT count(*) n FROM pragma_foreign_key_check').n, 0)
  const counts = one(`SELECT count(*) jobs,
    count(*) FILTER (WHERE status='running') running,
    count(*) FILTER (WHERE platform!='pgn' AND touched < (unixepoch()-604800)*1000) expired
    FROM career_archive_jobs`)
  for (const t of ['games','clocks','engine_positions','engine_checkpoints'])
    counts[t] = one('SELECT count(*) n FROM career_archive_' + t).n
  console.log(counts)
  assert.equal(counts.running, 0)
} finally { db.close() }
NODE
```

5. Install only the two prepared overrides atomically in their respective
   drop-in directories under new unused names. Keep the originals. Run
   `systemctl daemon-reload` and verify the effective units and paths before
   either start. Run `systemctl start "$HELPER"`, check active state and
   socket ownership and mode, then `systemctl start "$APP"`. Check both
   PIDs, resolved checkouts, commit, hashes, effective limits, loopback
   listener and stable secret reference. Never run mixed versions.
6. Before admitting users, compare counts using a read-only transaction,
   account for normal expiry, confirm permissions, timers, cgroup events
   and restart counts. Verify local origin TLS and MCP via the existing
   proxy route. Release the maintenance gate for controlled external
   acceptance. Keep the previous release and rollback configuration intact.

## 4. Live verification still required from Mira

1. Check public DNS against the existing static address. Verify the origin
   certificate with SNI, name, trust chain and expiry from the instance.
   Compare the served SHA-256 fingerprint to the active certificate.
   Repeat the trust check for the retained IP route. A managed external
   proxy can present its own certificate. Do not disable TLS verification.

```bash
set -eo pipefail
HOST=openchess.omnmlr.me
timeout 12 openssl s_client -connect 127.0.0.1:443 -servername "$HOST" \
  -verify_hostname "$HOST" -verify_return_error -CApath /etc/ssl/certs \
  -showcerts </dev/null | openssl x509 -noout -subject -dates -fingerprint -sha256
```

2. From an independent authorized network, in a clean checkout of the
   **same merge** with pinned dependencies, run each command once. Use
   Node 24's `--use-env-proxy --use-system-ca` where required. Leave at
   least 65 seconds between batches. Stop on HTTP 429, honor Retry-After
   and provider cooldowns. No load tests on production.

```sh
URL=https://openchess.omnmlr.me/mcp
node scripts/probe-consumer-connection.mjs --authorized-test "$URL" || exit 1
sleep 65
node scripts/check-consumer-https.mjs --authorized-test "$URL" || exit 1
```

   Require both receipts to say `passed`. For `2025-11-25` and
   `2025-03-26` expect OpenChess **1.0.0**, 65 tools and
   `descriptorSha256` equal to
   `d4691e126a2e717e2236f24c77af1a6165aa7af678f4ac234309f624582c212e`.
   Check anonymous no-store responses, POST-only MCP, hidden health
   route, forbidden unapproved origin, authorization refusal, Stockfish
   19 legal mate, text fallback, legal replay, hostname-bound board,
   completed review and four reconstructed plies after reconnect. At
   least one concurrent mate must verify. The other may verify or report
   an explicit engine-busy or engine-limit response. Unexpected errors,
   missing receipts or the previous version fail acceptance.

3. In an authorized MCP client connected to that URL, verify the following
   through the discovered tools. Space batches as above. Keep returned
   tokens private and in memory. Use [authored fixtures](research/game-review/coaching-qualification/fixtures)
   for analysis and practice.

   | Check | Request and pass condition |
   | --- | --- |
   | Exact public retrieval | Choose a known completed, permitted public Lichess game. Call `find_completed_chess_game` with `platform: "lichess"`, `game` set to its eight-character ID and `permitted: true`. Poll `get_completed_chess_game_status` using the same `jobToken` after `pollAfterSeconds` or longer. Require `complete` and matching `game.sourceId`, result and ply count. Release just this test copy with `cancel_completed_chess_game_lookup`. |
   | Recent public sample | With an authorized public test handle that has recent games, use `analyze_public_chess_history` with `platform`, `username`, `latestLimit: 4`, `purpose: "current-coaching"`, `engineSample: true` and `permitted: true`. Poll `get_public_chess_history` on the same token. Check actual dates and coverage. Call `analyze_public_history_positions` with that token and verify measured evidence. Release this temporary sample with `cancel_public_chess_history`. Avoid durable synchronization or any other player's continuation. |
   | Coaching | Pass the complete `BenchTempo.pgn` text to `analyze_history_with_stockfish` as `pgn` with `player: "BenchTempo"` and `permitted: true`. In `overall.engine.reviewPoints` confirm the same ply-six position gives `g6` credit at 159 seconds and `Nf6` an avoidable mate with actual reply `Qxf7#` at 160 seconds. Verify the board link reconstructs the FEN. Check bounded coverage of at most four games and twelve positions per measurement. |
   | Personal practice | Call `start_personal_practice` with `M01.pgn` text, `player: "BenchMate"`, `permitted: true` and `minutes: 5`. Expect `7k/5Q2/6K1/8/8/8/8/8 w - - 0 1` with the answer hidden. Pass the returned `session` to `advance_learning` with `action: "move"` and `move: "f7g7"`. Require `feedback.correct` to be true. |
   | Plan | `plan_chess_training` with `minutes: 45`, `playMinutes: 30` and `playAndReview: true` must leave 15 minutes with at most three actions. |

   If a provider returns `waiting`, observe the stated delay. Poll existing
   jobs instead of starting duplicates. A provider outage leaves that check
   pending. A generic MCP probe cannot certify a named assistant. For an
   approved client account, follow [Verify with Stockfish](INSTALL.md#verify-with-stockfish)
   and record actual tool discovery and invocation separately from rendering.

4. Check for new memory-limit or OOM events, crashes, stuck queues,
   unexplained latency, persistent error responses, archive drift and
   changes to routing, permissions, spending controls or renewals. Confirm
   both service commits again. Return an operator record with UTC start/end,
   old and new SHA, hash matches, TLS expiry and fingerprint, protocol and
   tool digests, engine, bounded concurrency outcomes, measured coverage,
   privacy-safe pass/fail results, resource deltas and rollback status.
   Keep account details, host identifiers and raw receipts private.
   Explicitly confirm success only after all release-critical checks pass.

## 5. Rollback

- Before switch, abort on a failed gate and keep the original pair running.
  After switch, gate traffic again on wrong identity, broken TLS or tools,
  meaningful regressions, repeated errors, OOM, data or safeguard anomalies.
  Drain safely. Stop consumer first, then helper. Preserve current data and
  protected diagnostics. Do not run a second helper against the same files.
- For a service regression with intact data, withdraw only the two release
  drop-ins to private storage, restore any saved configuration exactly,
  compare checksums and confirm both paths resolve to `89d61c2`. Run
  `systemctl daemon-reload`. Use the **current** archive and stable learning
  key. Start the original helper, verify the socket, then start the original
  consumer. Recheck PIDs, hashes, integrity, aggregate counts, limits,
  certificates and both timers. Verify the old version with the protocol
  probe and a legal mate before reopening the previous invitation-only
  route. The 1.0 HTTPS acceptance script deliberately rejects 0.1.0.
- For integrity, writer-lock, changed-schema or data-loss concerns, keep
  writes gated, preserve all versions and investigate with the data owner.
  Never restore an older snapshot over accepted games, expired records
  or deletions. Record the reason, last good state and actual recovery
  result. Keep publication on hold.

## 6. Publication hold

Only after Mira confirms successful production acceptance, the release
maintainer can lift the invitation notice on a fresh branch from `main`.
Use `git revert --no-edit 593e84f24418f89410894d596fbac2995ae25fe8`,
inspect the four setup files, run `node test/onboarding-docs.test.mjs` and
merge through the normal checks. This restores the tested public wording
and manifest state. Confirm the live [setup links](INSTALL.md) still work.
An unpublished `v1.0.0` draft is saved in GitHub Releases. Recheck its
target against the **verified deployment SHA** above and review the
[release notes](docs/public-release.md) before publishing. If the deployment
SHA changes, reconcile the pin and evidence first. Keep publication on hold
until the operator confirms.
