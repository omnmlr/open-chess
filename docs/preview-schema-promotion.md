# Safe preview schema promotion

The existing anonymous pilot and the new candidate are not
backward-writable on the same archive database. The old helper performs
positional INSERTs into the 11-column engine ledger and 6-column
checkpoint table. The candidate expands those tables to 25 and 10
columns. It also reconciles unverified legacy Lichess cursor generations,
which can pause an import and remove stale checkpoints while retaining
its games. Opening a migrated database with old code is not a rollback.

## Verified exact compatibility fixture

The two pinned code checkouts in
[`scripts/qualify-preview-schema-migration.mjs`](../scripts/qualify-preview-schema-migration.mjs)
are the existing baseline `3b80cffe0b07e04b50e60dfa27c5a42fd751dec0` and
candidate `c4d107f45e40090ae13d118c42b79d59d1bef3f5`. With pinned dependencies installed separately,
run the script with those two checkout paths. **Do not supply live data.**

```sh
timeout 90s node scripts/qualify-preview-schema-migration.mjs \
  /path/to/old-checkout /path/to/candidate-checkout
```

The actual isolated ARM test passed (SSM `b574ba39-9e9c-44a4-8e74-590ac960b5f4`,
35.167 seconds) under existing 400 MiB, 60% CPU and 48-task test caps.
All three synthetic completed archives, games, clocks and legacy measured
ledger rows were preserved. New schema writes passed; the legacy Lichess
cursor was intentionally paused/reconciled, removing only its stale
checkpoint. The old learning continuation generated with an ephemeral
test secret resumed and advanced on the candidate. Actual old-code write
against a **disposable migrated copy** failed as expected; old code wrote
successfully on a separate untouched backup copy. SQLite quick check,
foreign key checks, original and backup integrity checks passed.
Injected provider calls: 3; external calls: 0. Synthetic ledger values
are not engine output. Both stable services and Caddy remained active.

An initial fixture invocation failed before work because its clean-Git
assertion used the explanatory message as its expected value. The
corrected fixture was rerun and passed; no production state was involved.

## Promotion boundary and go/no-go

1. Verify exact running baseline and reviewed candidate hashes, effective
   service identities, private Unix socket, TLS/renewal, CPU/memory/task
   limits, archive TTL and disk capacity. Do not print environment files,
   archive content, tokens or private keys. Preserve stable secret and
   all existing deployment safeguards.
2. On a private isolated stage, qualify the exact old-to-new synthetic
   migration above and native paired Unix/loopback MCP tools, including
   negative fair-play checks and optional learning UI. If a stable
   archive copy rehearsal is authorized, use a read-only source and
   protected same-host temporary copy only; report aggregate integrity,
   remove the copy, and abort if writer contention appears.
3. Before cutover, gate the existing preview ingress only, drain/stop
   consumer then helper, and create a validated owner-only quiescent
   SQLite backup. Check integrity and aggregate counts, ensure no
   writer/lock ambiguity, and preserve old code, data, service config
   and learning key. Never open the actual old database with new code
   as an investigative preflight.
4. Migrate a separate protected copy. Switch helper and consumer together;
   never mix generations. With ingress still gated, verify actual
   service configuration, private permissions, expected migration
   and deletion/TTL behavior, native engine/MCP smoke tests and TLS.
   Restore exactly the old code and untouched old data if any gate fails
   before accepting candidate traffic.
5. Reopen only the existing authorized anonymous preview after successful
   private verification. Public release, DNS migration and hosted
   accounts remain separate decisions.
6. **After accepting candidate traffic, do not blindly restore the old
   backup.** Gate ingress and preserve current candidate data, including
   writes and deletion semantics, then fix forward. A backward migration
   would need separate verified preservation of new records, cursor
   generations, opaque job hashes, TTL, evidence semantics and
   continuation compatibility; restoring an obsolete snapshot could
   discard new data or resurrect deletions. Candidate-issued continuations
   may not be interpretable by old code.

This procedure is an operational safety gate, not a claim that the
live archive or named consumer clients have been migrated. No public
launch or actual private-account activation is authorized by this record.
