#!/usr/bin/env bash
set -Eeuo pipefail
base=ce5a8e85646249a8b7d399913d07180bfb55815a
opponent=d5dc4829802ef456f83f2d2b1626bd9731090a5d
queue=f28455f3cf6ca43b07ddd38b8a320297b2287865
performance=3c08cce9c1af5292ee9c097d4a0559169485bb3e
test "$(git rev-parse "$performance^{tree}")" = b522c9d17e24b36b431370f95cce2e5cbc310931
test "$(git rev-parse "$performance^")" = "$opponent"
test "$(uname -m)" = aarch64
test "$(ps -p 1 -o comm=)" = systemd
test "$(id -u nobody)" = 65534
test "$(getent group nogroup | cut -d: -f3)" = 65534
for row in "$base:6fb089fab31860e35671303cff78ad02c8c6f634" "$opponent:f00b55daa5f0c70d043071608044506e8484f750" "$queue:e1c68336f16b272f86414cf8e1a478974a511e30"; do
  test "$(git rev-parse "${row%:*}^{tree}")" = "${row#*:}"
done
stage=$(mktemp -d /var/tmp/oc-gh-arm-XXXXXXXX)
unit=oc-gh-arm-${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}
trap 'sudo systemctl stop "$unit.service" >/dev/null 2>&1 || true; sudo rm -rf -- "$stage"' EXIT
chmod 755 "$stage"
mkdir -m 755 "$stage"/{fixture-bin,harness,scratch}
install -m 755 "$(command -v node)" "$stage/fixture-bin/node"
install -m 644 research/product-quality/{run-arm-qualification.sh,arm-legacy-ddl.mjs} "$stage/harness/"
for kind in stable combined; do
  git clone --local --no-hardlinks --no-checkout "$GITHUB_WORKSPACE" "$stage/$kind"
  git -C "$stage/$kind" checkout --detach "$base"
done
for ref in "$opponent" "$queue"; do
  git diff --binary "$base" "$ref" | git -C "$stage/combined" apply --3way --index
done
test "$(git -C "$stage/combined" write-tree)" = 07d10f79563cc75d69b7509a4a659b166934b2e2
git diff --binary "$opponent" "$performance" | git -C "$stage/combined" apply --3way --index
test "$(git -C "$stage/combined" write-tree)" = b2684e9b427414243bbc4a0ad53af6b94fa842b6
# Apply exact cooperative follow-up; the only expected overlap is the response/delete hunk.
cooperative=080334d7dec8b4001065b1596e75d37dffb0c16b
test "$(git rev-parse "$cooperative^{tree}")" = c8839e60d03de188171c6ff8ab22c1d993a93dcb
test "$(git rev-parse "$cooperative^")" = "$performance"
if ! git diff --binary "$performance" "$cooperative" | git -C "$stage/combined" apply --3way --index; then
  file=src/consumer-public-history.mjs
  test "$(git -C "$stage/combined" diff --name-only --diff-filter=U)" = "$file"
  python3 - "$stage/combined/$file" <<'PY'
from pathlib import Path
import sys
p=Path(sys.argv[1]); s=p.read_text()
a=s.index('<<<<<<<'); b=s.index('=======',a); c=s.index('>>>>>>>',b); d=s.index('\n',c)
ours=s[s.index('\n',a)+1:b]
assert s.count('<<<<<<<')==1 and 'archiveQueue.delete(jobToken)' in ours and 'if(res.destroyed)return;' in s[b:c]
p.write_text(s[:a]+ours+'      if(res.destroyed)return;\n'+s[d+1:])
PY
  git -C "$stage/combined" add "$file"
fi
test "$(git -C "$stage/combined" hash-object "$stage/combined/src/consumer-public-history.mjs")" = bbd270dcc6aa0622d6ec53b20073010aac79413a
test "$(git -C "$stage/combined" write-tree)" = ecc7a3b582859ae49cc41415625304e11565a88a
proof=test/cooperative-queued-mcp.proof.mjs
printf '%s  %s\n' 4d89eb6252f6c6f7262e71530107c402f112c4284ed55a9a52d7f0092baea6f8 "$proof" | sha256sum -c -
install -m 644 "$proof" "$stage/combined/$proof"
git -C "$stage/combined" add "$proof"
git -C "$stage/combined" diff --cached --name-only ecc7a3b582859ae49cc41415625304e11565a88a | grep -x "$proof"
test "$(git -C "$stage/combined" diff --cached --name-only ecc7a3b582859ae49cc41415625304e11565a88a | wc -l)" = 1
echo 'Testing exact ecc7a3b runtime plus sole authenticated-by-sha256 fixture on native AF_UNIX'
git -C "$stage/combined" -c user.name=Fixture -c user.email=fixture@example.invalid commit -m "Pinned synthetic fixture only"
combined=$(git -C "$stage/combined" rev-parse HEAD)
for kind in stable combined; do
  (cd "$stage/$kind"; npm ci --ignore-scripts --no-audit --no-fund)
done
sudo chown -R nobody:nogroup "$stage"/{stable,combined}
sudo systemd-run --wait --pipe --unit="$unit" \
  -p User=nobody -p Group=nogroup -p NoNewPrivileges=yes \
  -p PrivateNetwork=yes -p PrivateDevices=yes -p ProtectHome=yes \
  -p ProtectSystem=strict -p RestrictAddressFamilies='AF_UNIX AF_INET AF_INET6' \
  -p MemoryHigh=128M -p MemoryMax=192M -p MemorySwapMax=0 \
  -p CPUQuota=40% -p TasksMax=16 -p RuntimeMaxSec=120s -p TimeoutStopSec=3s \
  -p LimitFSIZE=134217728 \
  -p "TemporaryFileSystem=$stage/scratch:rw,size=1152M,uid=65534,gid=65534,mode=0700,nodev,nosuid,noexec" \
  /usr/bin/env -i "PATH=$stage/fixture-bin:/usr/bin:/bin" OC_DEDICATED_ARM=1 \
    HOME="$stage/scratch" GIT_OPTIONAL_LOCKS=0 UV_THREADPOOL_SIZE=2 NODE_OPTIONS=--v8-pool-size=1 \
    /usr/bin/timeout --signal=TERM --kill-after=3s 105s \
    /bin/sh "$stage/harness/run-arm-qualification.sh" "$stage/combined" "$combined" "$stage/scratch" "$stage/stable"
