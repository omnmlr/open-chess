# REA static scoring baseline

**Actual tool run, on OpenChess only.** [REA 7.2.0 official tag](https://github.com/morluto/rea/releases/tag/rea-agents-7.2.0) resolves upstream source `b945c9c83362fc49e12082378d09f77b2a386544`. Installed the exact npm release after verifying SHA-512 integrity, with install scripts and optional tooling disabled, in a disposable work area. Invoked only the static JavaScript application parser; no target URLs, browser session, MCP server, runtime bootstrap of the analyzed file, or credential access.

## Exact baseline

OpenChess stable commit `ce5a8e85646249a8b7d399913d07180bfb55815a`, file `src/review-metrics.mjs` SHA-256:

```
5d6c0c4bfd54efb1354fce423b2a0131da7ff209b6eaba9d132140eece9b4fe8
```

Actual REA result: one JavaScript file parsed, 16,856 source bytes, 2,299 AST nodes, zero parse failures. The full evidence graph contains the exported `scoreMoveQuality` and `summarizeMoveQuality` bindings and the internal `validExactScore` reference. The parser marked syntax complete for this file, not its entire runtime behavior; semantic graph unknowns remain. Reading and comparing behavior still requires tests on fixed inputs.

## Approved third-party artifact intake

Use an explicitly permitted, downloadable standalone JavaScript file or minimal authorized module snapshot with build ID. If available, include expected SHA-256 and whether associated worker code is part of the reviewed scope. Do not request browser credentials, session exports, raw network archives, customer data, or arbitrary server logs. Keep proprietary bytes and evidence private. Separate legal permission to inspect from permission to redistribute the file or conclusions.

With an isolated and verified REA installation, provide only the exact authorized source file in an otherwise clean input directory. Select the known relative source path, not a wildcard. Produce static evidence first:

```sh
rea analyze-javascript-application ./approved-input --source-path review-metrics.mjs --json
```

Use the actual authorized file name for later targets. The analyzer parses JavaScript as inert text; do not execute a downloaded bundle or use unrelated dynamic/security capabilities. When a module is minified, a missing source identifier is not proof of absence. Distinguish UI adapters, local computation, and remote response consumption from evidence rather than naming. Verify numerical findings separately with input/output receipts. **No Chess.com source was run through REA in this checkpoint.**
