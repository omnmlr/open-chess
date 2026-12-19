#!/bin/sh
set -eu
repo=${1:?combined checkout required}
commit=${2:?expected pinned commit required}
scratch=${3:?private scratch parent required}
stable=${4:?stable checkout required}
[ "${OC_DEDICATED_ARM:-}" = 1 ] || { echo "Dedicated, non-production host required"; exit 1; }
[ "$(id -u)" != 0 ] || exit 1
[ "$(uname -m)" = aarch64 ] || [ "$(uname -m)" = arm64 ] || { echo 'ARM required'; exit 1; }
pinned(){
  [ "$(git -C "$1" rev-parse HEAD)" = "$2" ] &&
    [ -z "$(git -C "$1" status --porcelain --untracked-files=all)" ] &&
    [ -z "$(git -C "$1" ls-files --others --ignored --exclude-standard -- src test scripts bin research)" ] ||
      { echo 'Checkout not exact/clean or executable overlay present'; exit 1; }
}
pinned "$repo" "$commit"
pinned "$stable" ce5a8e85646249a8b7d399913d07180bfb55815a
scriptdir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
cg=$(awk -F: '$1==0 {print $3; exit}' /proc/self/cgroup)
[ -n "$cg" ] && [ "$cg" != / ] || exit 1
cg=/sys/fs/cgroup$cg
for row in memory.high:134217728 memory.max:201326592 memory.swap.max:0 pids.max:16; do
  lim=${row%:*}; ceil=${row#*:}; val=$(cat "$cg/$lim")
  case "$val" in ''|*[!0-9]*) exit 1;; esac
  [ "$val" -le "$ceil" ] || exit 1
done
read quota period < "$cg/cpu.max"
case "$quota:$period" in *[!0-9:]*) exit 1;; esac
[ "$((quota*100))" -le "$((period*40))" ] || exit 1
[ "$(awk -F: '/:/&&NR>2 {gsub(/ /,"",$1);print $1}' /proc/net/dev)" = lo ] || exit 1
[ "$(readlink -f "$scratch")" = "$scratch" ] && [ "$(stat -c '%a:%u' "$scratch")" = "700:$(id -u)" ] || exit 1
[ "$(df -Pk "$scratch" | awk 'END{print $4}')" -ge 1048576 ] || exit 1
umask 077
export TMPDIR
TMPDIR=$(mktemp -d "$scratch/oc-arm-XXXXXXXX")
trap 'rc=$?; echo "Qualification cgroup memory peak bytes: $(cat "$cg/memory.peak")"; cat "$cg/memory.events"; rm -rf -- "$TMPDIR"; exit "$rc"' EXIT
cd "$repo"
node --test --test-concurrency=1 --test-reporter=tap test/career-archive-opponents.test.mjs \
  test/archive-fair-scheduler.test.mjs test/public-history-auto-admission.test.mjs \
  test/public-history-mixed-baseline.test.mjs >"$TMPDIR/tests.tap" || { cat "$TMPDIR/tests.tap"; exit 1; }
cat "$TMPDIR/tests.tap"
grep -q '^# skipped 0$' "$TMPDIR/tests.tap" || { echo 'A test skipped or totals unavailable'; exit 1; }
timeout --signal=TERM --kill-after=3s 30s node "$scriptdir/arm-legacy-ddl.mjs" "$stable" "$repo"
failed=0
for i in 1 2 3; do
  node scripts/benchmark-opponent-archive.mjs >"$TMPDIR/metrics.json"
  cat "$TMPDIR/metrics.json"
  if ! node --input-type=module - "$TMPDIR/metrics.json" <<'JS'
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const r=JSON.parse(readFileSync(process.argv[2]));
assert.equal(r.games,20_000);
assert.equal(r.fuzzyCapReported,true);
const {status,fuzzy,games}=r.mixedLoopbackMs;
for(const x of [status,fuzzy,games]) assert(x.p95>0 && x.max<=1_000);
assert(status.p95<=250 && fuzzy.p95<=500,'Mixed latency ceiling exceeded');
JS
  then failed=1; fi
done
exit "$failed"
