# Independent cold QA: transformation pre-integration

## Scope

Exact draft PR 27 commit `ba67614132c9d9ff9cea56cefd02a1d02bfae6d5` with tree `68c496778db31c6d805fe52f0ba3ba2e758fe51f` (local equivalent `cf5ff1044389f84a4e8130de59df6086c55b7b10`). Node 24.24.0. Tests use a real local MCP SDK/Streamable HTTP transport and actual headless Chromium, with the parent iframe emulating UI protocol. This is not a live ChatGPT, Claude, Gemini or Grok session. No commercial account, rate-limited external service, personal game data or production system is involved. The long replay consists of legal generated quiet moves, not a historical game.

## Findings

1. **Material replay transport/render mismatch.** Legal offline replay supports up to 400 half-moves at the server while review.html's normalizer accepts at most 257 positions. Reproduction via actual MCP call and browser:

| Legal plies | MCP result positions | Browser board | Browser status |
|---:|---:|---:|---|
| 256 | 257 | 64 squares, shown | visible summary states no new engine search |
| 257 | 258 | 0 squares, hidden | No valid replay positions were returned |
| 320 | 321 | 0 squares, hidden | No valid replay positions were returned |

The 256-ply comparison also describes the replay as “Engine review” despite explicitly no engine search. Recommended: deliberate legal-replay result kind, complete boundary-compatible renderer, factual source label, verify move highlighting via UCI.

2. **Explicit PGN overview loses prior filter selection.** A 12-game controlled fixture produces 6 games via `analyze_chess_history` with `timeClasses:['rapid']`; `show_career_overview` without filters reports 12, and `filters:{timeClasses:['rapid']}` produces an error. The explicit comprehensive view should maintain the user's selected scope and reject any unsupported filter explicitly rather than silently revert to the full sample.

3. **Conversation-first transport catalog passes.** Ordinarily analytical tools have neither `_meta.ui` nor `openai/outputTemplate`; explicit replay, review board, career overview and interactive lessons have UI metadata. This tests discoverable protocol contracts, not hosted assistant tool-selection behavior.

4. **Direct sealed visual receipt integrity passes.** The server-generated AES-GCM receipt defaults to hiding the synthetic player name on share-card; explicit opt-in reveals it. Tampered ciphertext, altered canonical encoding, wrong key, unknown view index and expiry are rejected. No player/opponent plaintext occurs in decoded ciphertext. The token is intentionally a bearer capability, not authentication. This cycle tests the receipt implementation directly; integration and rendered visuals need separate testing when enabled.

5. **Tactical edge cases pass.** The independent test confirms a checking castle is not labeled as a discovered check; en passant reveals a stationary rook check; underpromotion preserves material accounting and dead-position termination; 75-move and historical fivefold termination preclude extra moves. It does not prove general annotation quality or human skill calibration.

## Reproduction

```sh
OPENCHESS_TEST_CHROME=/absolute/path/to/chromium \
  node scripts/transformation-independent-qa.mjs --baseline
node --test test/transformation-independent-geometry.test.mjs
```

Use an eligible Chromium sandbox normally; only in an isolated, trusted synthetic fixture container where necessary may one set `OPENCHESS_TEST_TRUST_SANDBOX=containerized-fixture-only` to work around a disabled kernel browser sandbox. The baseline flag expects the observed failures. Remove it after fixing the product to exercise the acceptance assertions. No production changes are included in this QA work.

## Independent remediation recheck

Exact integrated candidate tested: `6b02ba7352fa939e83bc48b0a3b0711ef727ef64`, tree `8f6de841c3818e32ca246bddddea09065082ee85`. QA-only additions do not alter production code. Ran the script without `--baseline` through actual loopback MCP protocol and real Chromium. All assertions passed.

- 256, 257 and 320 legal half-moves respectively rendered 64 squares and 257, 258 and 321 timeline entries. The source now accurately says “Legal replay · No engine search”. The 390px frame had no horizontal overflow. Illegal moves, active/incomplete PGN, ambiguous replay inputs and missing permission were rejected.
- The filtered analytical report and explicit filtered overview now both return six rapid games (unfiltered: twelve).
- A requested outcomes chart derived from the actual six-game report returned 4 wins, 1 draw, 1 loss; it displayed 66.67%, 16.67%, 16.67% and explicitly noted that supplied history may be incomplete. No custom UI is associated with the analytical calls.
- Actual sealed share receipts generated live browser PNG canvases in square 1080×1080, portrait 1080×1920 and landscape 1600×900 layouts, with download enabled and no horizontal overflow. Card accessibility labels retain six games, eighteen moves, four wins, a two-win streak, selected 2026-01-01–2026-01-06 period, and incomplete-history qualification. No synthetic player name appears by default in tool response or card. Explicit name opt-in permits a local second opt-in toggle before name enters PNG content.
- Actual MCP `show_chess_visual` rejected tampered ciphertext, invented extra value payloads, and unknown visual indices without leaking the receipt/name. Direct module tests independently rejected noncanonical encoding, cross-secret token use and expiration.

These browser results establish renderer behavior and local PNG generation, not a successful export in a particular consumer AI host. The account-only authenticated MCP remains a separate disabled production path with its own qualification requirements; this result is specific to the anonymous consumer integration.
