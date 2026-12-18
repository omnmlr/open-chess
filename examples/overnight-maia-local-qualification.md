# Optional local Maia-3 5M CPU opponent: verified research checkpoint

OpenChess's default opponent and analysis engine remain Stockfish. The new separately configured local-only `predictMaiaPolicy` and `playMaiaTrainingTurn` modules can obtain legal moves from the **actual official Maia-3 5M model**, using its documented UCI interface and rating conditioning. This optional model was run on CPU in an isolated development virtual environment. It is not bundled, auto-installed, remotely enabled, advertised as calibrated Elo, or qualified in the public consumer UI.

Maia policy ranking and Stockfish analysis are deliberately separate. The official Maia interface emits likely-move ranks and a human-game outcome WDL head for each shown candidate; its synthetic centipawn field exists for GUI compatibility. We discard that field, never feed Maia scores into Stockfish loss/accuracy calculations, and do not invent a move-policy probability unavailable in UCI. `temperature=0` is argmax; `temperature=1` samples the upstream policy, whose default seed is fixed for each process. A sampled move may be outside the reported top list; no rank is invented for it.

## Pinned research environment and source

- Official [CSSLab Maia-3 source](https://github.com/CSSLab/maia3/tree/1e13597c42d4858b7cfd7cfdae01e297263364b2), commit `1e13597c42d4858b7cfd7cfdae01e297263364b2`. The downloaded source archive SHA-256 was `05cef5d2a34533e7b7a5a2997a7563c98d2c39cf4ad3155dbb8bc4cd25e7ff62`. [Chessformer paper](https://arxiv.org/abs/2605.19091).
- Official [5M checkpoint](https://huggingface.co/UofTCSSLab/Maia3-5M/tree/b6559de2398d7140b985f28fd2c19fb5e47ddabe), pinned revision `b6559de2398d7140b985f28fd2c19fb5e47ddabe` (May 23, 2026). The downloaded 20,968,049-byte file matched the official Hugging Face LFS SHA-256 `ba14208b2992d85502f5fb501934abf6aaaeb355e9f3fdf90e326911f562524f`. Its model card states training data from January 2023 through July 2025.
- The official source's default loading path uses `torch.load(..., weights_only=True)`. The local adapter also sets `TORCH_FORCE_WEIGHTS_ONLY_LOAD=1`, verifies the exact pinned checkpoint size and hash before launch, and refuses missing/unexpected weight-key warnings. No trusted-pickle flag, arbitrary assistant-controlled flags, shell command, API token, or remote model download is supported by the adapter. Its trusted operator executable must be independently reviewed/pinned and immutable; environment filtering is not an operating-system sandbox.
- Research install: Python 3.12.16, PyTorch `2.9.1+cpu` from the official CPU index, numpy 2.2.6, chess 1.11.2 (python-chess 1.999), Hugging Face Hub 0.34.4 and the separately installed official source package. The venv occupied about 947 MiB. This is materially larger than the standalone Stockfish dependency and cannot be assumed suitable for the existing small cloud service.

The upstream code/weights have AGPL-3.0 licensing as identified by CSSLab ([Maia-3 repository](https://github.com/CSSLab/maia3), [Maia-2 license note](https://github.com/CSSLab/maia2)). Nothing from the AGPL implementation or weight archive is redistributed in the MIT OpenChess repository. A separately installed external process is not itself a determination of all license obligations. Review actual obligations before any distribution, modification, or public hosted use; this checkpoint authorizes no such deployment.

## Reproduce the optional local experiment

These commands are a deliberate developer/research setup, not a default installer. Keep the external code, checkpoint and environment outside the OpenChess source tree.

```sh
python -m venv /path/to/maia-research-venv
/path/to/maia-research-venv/bin/python -m pip install \
  --index-url https://download.pytorch.org/whl/cpu 'torch==2.9.1+cpu'
/path/to/maia-research-venv/bin/python -m pip install \
  'numpy==2.2.6' 'python-chess==1.999' 'chess==1.11.2' 'huggingface-hub==0.34.4'
# Separately obtain/review the exact CSSLab source commit above and install it.
/path/to/maia-research-venv/bin/python -m pip install --no-deps /path/to/reviewed-maia3-source
# Separately obtain the exact checkpoint revision above and verify its SHA-256.
export OPENCHESS_MAIA_EXECUTABLE=/path/to/maia-research-venv/bin/maia3-uci
export OPENCHESS_MAIA_CHECKPOINT=/path/to/verified/maia3-5m.pt
export OPENCHESS_STOCKFISH=/path/to/independently-installed/stockfish
node scripts/benchmark-maia-policy.mjs
OPENCHESS_TEST_MAIA_EXECUTABLE="$OPENCHESS_MAIA_EXECUTABLE" \
  OPENCHESS_TEST_MAIA_CHECKPOINT="$OPENCHESS_MAIA_CHECKPOINT" \
  node --test test/maia-policy.test.mjs
```

Example Node call to the independently configured local module:

```js
import {predictMaiaPolicy} from './src/maia-policy.mjs';
const result = await predictMaiaPolicy({
  moves:['e2e4','e7e5','g1f3'], selfElo:1450, opponentElo:1550,
  permitted:true, localModelOptIn:true,
}, {
  enabled:true, executable:process.env.OPENCHESS_MAIA_EXECUTABLE,
  checkpointPath:process.env.OPENCHESS_MAIA_CHECKPOINT,
});
```

This configuration is **local operator-only**, never exposed as arbitrary MCP path/flag arguments. A single request-local process resets UCI board/history between batch positions, with one active slot, bounded output and wall-clock timeout, child cleanup, legal move validation, and fixed local-files-only flags. The optional training wrapper supports either human color, custom legal FEN, legal move history, inspection without invented moves, and one verified opponent reply. Its measured `engine.wallMs` is process launch-to-close (checkpoint hash preflight excluded). The existing hosted Stockfish widget does not claim Maia support; no protected model service, remote feature or account routing was activated.

## Held-out recorded-move evaluation

The [evaluation fixture](overnight-maia-eval-fixtures.json) was fixed before running inference. It uses 48 moves (two decisions from each of 24 distinct-player games) in four Lichess rating bands from a bounded 4 MiB HTTP range of the October 2026 [CC0 archive](https://database.lichess.org/). This postdates both the stated training cutoff and the pinned checkpoint release. The selection excludes provider-marked BOT records, uses unique queried EPDs, picks one White and one Black move per game near predefined game fractions, and records no player handles. It is a small, nonrandom temporal diagnostic, not proof all play was human/unaided or a rating distribution study.

Raw evidence, latency and measured engine RSS are in [the evaluation result](overnight-maia-policy-results.json). Maia top-one matches recorded play 30/48 (62.5%), top-three 40/48, top-five 47/48; Stockfish policy-selected matches were gentle 20/48, balanced 22/48 and strong 23/48. The lowest band did not favor Maia over every Stockfish mode. Maia's behavior is better aligned with this particular recorded-move sample, not a claim of stronger chess, calibrated opponent strength, learning gains, or universally human-like play. Two moves per game are correlated and the sample is not representative. UCI doesn't supply Maia policy probabilities, so no log-loss/calibration results are claimed.

Maia warmed model inference consumed tens of milliseconds per local UCI query, with a separate ~1 second fresh initialization and ~280 MiB sampled child peak RSS. Exact figures are in the result; a warm batched query and a standalone fresh Stockfish process are different execution forms. These local CPU measurements are not AWS throughput, memory, cost, or service capacity estimates. A production adoption decision still requires a justified operator/licensing path, actual host resource tests, and larger prospective game/player-level evaluation.

Local CLI and stdio MCP expose `predict_maia_policy` and `play_maia_training_turn` only when the operator sets `OPENCHESS_MAIA_ENABLED=1` and both trusted executable/checkpoint paths above. Each request requires explicit `localModelOptIn:true` and permitted offline training. No consumer HTTP tool is enabled by these settings.
