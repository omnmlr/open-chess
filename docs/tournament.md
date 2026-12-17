# Run a local chess tournament

For an offline reference or control match, install [Stockfish](https://stockfishchess.org/download/)
separately and run:

```sh
openchess tournament --plan examples/tournament-stockfish.json > tournament-report.json
```

From a source checkout, use `node bin/openchess.mjs` in place of `openchess`.
If needed, set `OPENCHESS_STOCKFISH` to the **absolute** path of a trusted
local executable. Never point it at software you have not verified. The
runner does not download or distribute the engine, and cannot select an
executable from a plan. A tournament with only seeded controls needs no
engine. No account, network call, paid access, MCP host or shared service is
required by this workflow.

Copy [the example](../examples/tournament-stockfish.json) to make your own
plan. Keep the v1 schema name. Each of the 2–6 players has a unique lowercase
ID with letters, digits, underscores or hyphens, and a kind:

- **`stockfish`**: set `nodes` to 1,000–2,000,000 per turn. Each move uses
  fresh single-threaded UCI, 16 MiB hash, MultiPV=1 and the same selected
  trusted executable. Two entries with different nodes are two budgets, not
  two models or human-strength ratings. Stockfish may report slightly more
  than the requested nodes.
- **`seeded-legal`**: omit `nodes`. The control chooses from the legal move
  list via a stable hash of seed, initial position, side and history. It has
  no engine, model or coaching memory. It is legality-assisted, not
  unassisted AI.

Optional parameters: `starts` (1–4 full standard nonterminal FENs; standard
start by default), `seed` (nonnegative integer), `maxPlies` (1–256),
`timeoutMs` (100–30,000 wall ms per turn), `totalMaxMs` (100–900,000 wall ms
for play, not setup or binary hashing). Default limits are 24 plies, five
seconds per turn and two minutes for play. The plan caps the worst-case
requested node budget across mirrored games at 800 million. This is a
nominal cap, not an exact total node/overhead counter.

The report contains normalized input, schedule and digest; game PGNs,
moves/timing, termination reasons and standings; the effective Stockfish
engine name, requested and engine-reported nodes, depth and wall time for
each accepted engine move; and a SHA-256 fingerprint of the operator-selected
executable (no filesystem path). A hash identifies bytes, not provider
provenance or executable safety; report the binary build and platform when
comparing results. The plan and schedule digests exclude measured timing.
Do not expect identical timing or identical cutoff outcomes on different
hardware. Games reaching the ply limit remain incomplete and score no points.

Each pairing plays both colors from every specified position. Each turn has
one move submission with no replacement, hints or retries. Rules
terminations and protocol forfeits are reported separately. The built-in
CLI offers only the two typed local references above. The separate
JavaScript `runTournament` API accepts trusted caller-owned callbacks and
applies assistance boundaries to their inputs; it is not an operating
system sandbox or proof that code outside that boundary is unassisted. For
hosted-model evaluation, see [sealed benchmarks](sealed-benchmark.md).

## Verification example

At phase-II baseline `7820bf1`, the example ran against Stockfish 19 with
executable SHA-256
`0f83d24cc46d2c66c60f16001af5444873bc112b7d028594513426894c12da19`.
Both mirrored PGNs replayed legally; each stopped at six plies, yielding
zero scored points. There were 12 search receipts: the 1,000-node reference
reported 6,007 total nodes and the 5,000-node reference reported 30,021.
This is protocol and measurement evidence, not a strength comparison.
