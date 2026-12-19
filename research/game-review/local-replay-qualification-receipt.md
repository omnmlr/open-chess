# Local-only staged rehearsal receipt

**Scope:** built-in anonymous localhost harness, synthetic data, no accounts, public-provider calls, deployment, external tunnel, real assistant account or named-host assertion. No separate launcher implementation was needed: the exact rehearsal's test already instantiates the intended consumer service with the otherwise off replay opt-in. This documentation commit is not itself the tested source.

## Identifiers and observed CI evidence

- Candidate commit: `b7a835e6d8efacc1e6e9e629a0631e3eb905ee24`.
- Candidate tree: `338d72aebf8eebc66458674ee98b982bf8966ad9`.
- [Verify run 50498735356, Node 24 job](https://github.com/omnmlr/open-chess/actions/runs/50498735356/job/155817089597) checked out that exact commit and verified the pinned official Stockfish 19 Linux x86-64 universal archive SHA-256 `9defc0d4e55d49c65a6d042f3e571a39fcea499ade6dbe741b53b8c65e03611f`. Observed log lines confirm passes for **actual HTTP MCP returns stored replay pages independently of exhausted Stockfish admission**, default-off discovery, deterministic UCI mock auth/quota fixture, expired/spent/invented grant indistinguishability, established-player diagnostic and dialogue recovery. The entire Node 24 suite had 773 pass, 3 skip, 0 fail; independent overnight journeys had 10 pass, 1 skip, 0 fail. The Node 22 job also succeeded but explicitly skips native engine installation and integrated journeys. These are CI-hosted **loopback** SDK tests; a real external plugin and UI were not involved.
- This note did not download another native engine or rerun the exact candidate on this executor: the verified binary was not locally available. There is no external endpoint or deployment consequence. The pre-existing exact hosted runner probes service behavior over loopback; CI visibility does not make the service public.

## Shortest isolated invocation

From a disposable local checkout, verify pinned commit/tree (commands below assume the commit was already obtained). Install only pinned repository dependencies if needed and approved for the isolated environment. Set the binary path to a **locally verified compatible Stockfish 19** executable obtained under its upstream terms. Do not feed production URLs, secrets, archive files, OAuth config or user PGNs.

```sh
test "$(git rev-parse HEAD)" = b7a835e6d8efacc1e6e9e629a0631e3eb905ee24
test "$(git rev-parse 'HEAD^{tree}')" = 338d72aebf8eebc66458674ee98b982bf8966ad9
npm ci --ignore-scripts
OPENCHESS_TEST_STOCKFISH=/absolute/path/to/verified/stockfish \
  node --test test/completed-review-replay-mcp.test.mjs test/diagnostic-conversation.test.mjs
```

The native assertion explicitly skips when `OPENCHESS_TEST_STOCKFISH` is absent. The Linux deterministic test creates a private temporary scripted UCI executable, then removes it with the existing test lifecycle; this is a mock, not Stockfish. The native test itself creates no account/provider storage: `createConsumerHttp` listens on an ephemeral `127.0.0.1` socket; its extension constructed with `enableCompletedReviewReplay:true` gets no public-history helper or account service. It caps the native review at 6,000 requested nodes/search, has a 20-second test timeout, uses fixed-clock admission, at most twelve status probes, test-only in-process review state and closes active connections during cleanup. Do not run the regular contribution/consumer CLI and assume this optional replay feature is on; the pinned consumer entry point does not set that flag.

## What the existing test actually checks

Synthetic completed Fool's mate (`1. f3 e5 2. g4 Qh4# 0-1`) with synthetic privacy sentinels. The anonymous SDK negotiates and lists exact routes, reads the actual review HTML, starts a two-half-move-per-page job and verifies complete status. It rejects the stale intermediate continuation, invented job capability and forbidden disclosure. An actual extra Stockfish call then consumes the final engine admission and the next engine call is denied. With this bounded quota exhausted, the prepared one-use replay receipt still renders the exact previously committed `g4` page and its matching stored move evidence; final page reaches `Qh4#` without fabricating terminal evaluation. Reuse is refused, tokens and source sentinels are absent from the view, and cancelling the job revokes a pending display receipt. This proves replay can use retained evidence even when new engine work is unavailable, not browser rendering or that every Stockfish request on a real service will meet user latency expectations.

The adjacent diagnostic tests prove clarification without scoring, one recorded wrong answer, latest-continuation recovery, guarded next-step behavior, intermediate board tasks and promotion shorthand recovery through actual locally hosted tool calls where specified. No private player input. Chromium mock and real named-host certification remain separate gates. Neither the tiny clock fixture nor CI covers public availability.
