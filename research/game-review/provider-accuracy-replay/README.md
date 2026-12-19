# Reported Chess.com accuracy: reproducible exploratory benchmark

This stand-alone research script reads four source-published files from [Ginzoh/chess-review](https://github.com/Ginzoh/chess-review/tree/main/scripts/data); this project does not redistribute them. The labels are publisher-transcribed game-side Chess.com accuracies, not per-move classifications. The engine features are from the publisher's depth-12 cache, not verified inputs to Chess.com's engine or native OpenChess WDL.

Run on Node.js 22+ with no dependencies. Download exact public Git blob bytes (immutable SHA, decoded without changing line endings):

```sh
DIR="$(mktemp -d)"
export DIR
python3 - <<'PY'
import base64, json, os, pathlib, urllib.request
pins = {
  "calibration-games": "3fd157e733e730938179211d23a68b1c015477f8",
  "calibration-moves": "740f79cd11298af5a82be7364f66efa58c042c2c",
  "mated-games": "10c37405675c70da0036d4d42429509f31d0eb0c",
  "mated-moves": "d0ed0bd30a7419ca6e8dfefe438cca107cd9e27b",
}
for name, sha in pins.items():
    url = f"https://api.github.com/repos/Ginzoh/chess-review/git/blobs/{sha}"
    with urllib.request.urlopen(url, timeout=30) as response:
        blob = json.load(response)
    if blob["sha"] != sha or blob["encoding"] != "base64":
        raise ValueError(f"Unexpected response for {name}")
    (pathlib.Path(os.environ["DIR"]) / (name + ".json")).write_bytes(base64.b64decode(blob["content"]))
PY
node research/game-review/provider-accuracy-replay/replay.mjs "$DIR"
```

The replay validates Git blob bytes before parsing, reads game metadata and the publisher's ordered cache, and verifies count, cached depth, time control, paired side labels/ratings and number/name uniqueness across cohorts where applicable. It excludes forced moves identically for all candidates. FNV1a on a fixed prefix plus source game ID places both sides together: 20 calibration games (6–18 plies) and 14 held-out games (9–19 plies); 30 additional checkmate games (36–118 plies) are a fixed transfer set, disjoint in IDs and case-folded usernames. The grid selects parameters solely by training MAE; no transfer-set adaptation.

| Baseline or candidate | Held-out MAE (pp) | Held-out Pearson r | Checkmate MAE (pp) |
| --- | ---: | ---: | ---: |
| Training-set mean | 22.50 | undefined | 9.86 |
| Cached win-change RMS proxy (not native stock WDL) | 27.64 | .744 | 23.72 |
| Frozen earlier proxy fit | 13.70 | .784 | 11.40 |
| Train-fitted centered sigmoid and power mean | 8.47 | .921 | 7.37 |
| Train-fitted rating-conditioned variant | 9.17 | .927 | 7.97 |

Scores above were independently reproduced against the exact GitHub blob identifiers. The table quantifies approximation to these source-published aggregate labels, **not** recovery of CAPS2, grade correctness, or generalization to typical games. The calibration population comprises only miniatures, the transfer cohort is selected on checkmate, and both have been examined by the source publisher. They are not blind tests for that publisher's formulas. There are no per-ply Chess.com labels to calibrate Expected Points V2 here. Do not promote either research candidate to live scoring on these results.
