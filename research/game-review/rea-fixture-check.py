#!/usr/bin/env python3
"""Opt-in REA 7.2.0 stdio smoke against our synthetic chess-review fixture.

Pass the setup-created config.toml under an isolated home and an output path
outside the repository. The script uses config's absolute Node + REA script
path, minimal environment, and no browser/network/authentication operations.
Do not point this script at third-party data or code.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import queue
import subprocess
import tempfile
from threading import Thread
import time
import tomllib


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def run(config_path, receipt_path):
    cfg = tomllib.loads(config_path.read_text())["mcp_servers"]["rea"]
    config_home = config_path.parent.parent
    assert config_path.parent.name == ".codex"
    cmd = [cfg["command"], *cfg["args"]]
    # Verify exact launcher structure from the setup-owned registration.
    assert Path(cmd[0]).is_absolute() and Path(cmd[1]).is_absolute()
    assert Path(cmd[1]).name == "rea.mjs" and cmd[2:] == ["mcp"]
    package_path = Path(cmd[1]).parent.parent / "package.json"
    assert json.loads(package_path.read_text())["version"] == "7.2.0"
    env = {
        "HOME": str(config_home),
        "XDG_CONFIG_HOME": str(config_home / "config"),
        "XDG_CACHE_HOME": str(config_home / "cache"),
        "PATH": str(Path(cmd[0]).parent) + ":/usr/bin:/bin",
    }
    with tempfile.TemporaryDirectory(prefix="oc-rea-fixture-") as directory:
        root = Path(directory)
        fixture = root / "synthetic-review"
        fixture.mkdir()
        files = {
            "package.json": '{"name":"oc-rea-review-fixture","version":"1.0.0","type":"module","main":"review.js"}\n',
            "review.js": (
                'import { expectedScoreLoss } from "./score.js";\n'
                'export function reviewSyntheticMove(best, played) {\n'
                '  return { loss: expectedScoreLoss(best, played), note: "synthetic-only" };\n'
                '}\n'
            ),
            "score.js": (
                'export function expectedScoreLoss(best, played) {\n'
                '  return Math.max(0, best - played);\n'
                '}\n'
            ),
        }
        for name, source in files.items():
            (fixture / name).write_text(source)
        process = subprocess.Popen(
            cmd, cwd=root, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL, env=env, text=True, bufsize=1,
        )
        lines = queue.Queue()

        def read_stdout():
            for line in process.stdout:
                lines.put(line)
            lines.put(None)

        reader = Thread(target=read_stdout, daemon=True)
        reader.start()
        start = time.monotonic()

        def send(method, params=None, identifier=None):
            req = {"jsonrpc": "2.0", "method": method}
            if params is not None:
                req["params"] = params
            if identifier is not None:
                req["id"] = identifier
            process.stdin.write(json.dumps(req) + "\n")
            process.stdin.flush()
            if identifier is None:
                return None
            deadline = time.monotonic() + 60
            while time.monotonic() < deadline:
                line = lines.get(timeout=max(.01, deadline - time.monotonic()))
                if line is None:
                    raise RuntimeError("REA MCP stopped before reply")
                result = json.loads(line)
                if result.get("id") == identifier:
                    if "error" in result:
                        raise RuntimeError(result["error"])
                    return result["result"]
            raise TimeoutError(method)

        try:
            initialized = send("initialize", {
                "protocolVersion": "2025-11-25", "capabilities": {},
                "clientInfo": {"name": "openchess-research-fixture", "version": "1"},
            }, 1)
            assert initialized["serverInfo"]["version"] == "7.2.0"
            send("notifications/initialized")
            listed = send("tools/list", {}, 2)["tools"]
            tool = next(t for t in listed if t["name"] == "analyze_javascript_application")
            args = {"input_path": str(fixture), "format": "directory"}
            properties = tool["inputSchema"]["properties"]
            if "detail" in properties:
                args["detail"] = "complete"
            result = send("tools/call", {"name": tool["name"], "arguments": args}, 3)
            if result.get("isError"):
                raise RuntimeError(result["content"])
            text = "".join(p["text"] for p in result["content"] if p.get("type") == "text")
            # Require positive analysis evidence rather than merely a successful status.
            assert "review.js" in text and "score.js" in text
            assert "expectedScoreLoss" in text
            assert "synthetic-only" in text or "reviewSyntheticMove" in text
            evidence = json.loads(text)
            receipt = {
                "server": initialized["serverInfo"],
                "protocol": initialized.get("protocolVersion"),
                "tool_count": len(listed),
                "tool": tool["name"],
                "fixture_sha256": {name: digest(fixture / name) for name in sorted(files)},
                "analytical_evidence_contains_both_modules_and_expectedScoreLoss": True,
                "result_keys": sorted(evidence.keys()),
                "evidence_ids": sorted({
                    x for x in [evidence.get("evidence_id"), evidence.get("summary", {}).get("evidence_id")] if x
                }),
                "result_utf8_bytes": len(text.encode("utf8")),
                "elapsed_seconds": round(time.monotonic() - start, 3),
            }
            receipt_path.parent.mkdir(parents=True, exist_ok=True)
            receipt_path.write_text(json.dumps(receipt, indent=2) + "\n")
            print(json.dumps(receipt, indent=2))
        finally:
            process.terminate()
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait(timeout=5)


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--config", type=Path, required=True)
    p.add_argument("--receipt", type=Path, required=True)
    a = p.parse_args()
    run(a.config.resolve(), a.receipt.resolve())
