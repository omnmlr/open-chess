# Evidence-based audit and durable training

Use the shared CLI or MCP with the same `player`, `source`, `timeControl`, and
`rated` on each operation. For a file with no known pool, use `pgn`,
`unclassified`, and `null` if those describe its fields. Imported games with
a TimeControl tag keep that exact value. The older `coach_assess` still shows
its inferred pool; subsequent comparisons should pin it explicitly.

```sh
node bin/openchess.mjs coach_evidence '{"player":"Ana","source":"lichess","timeControl":"rapid","rated":true}'
node bin/openchess.mjs training_assign '{"player":"Ana","source":"lichess","timeControl":"rapid","rated":true,"mode":"assessment"}'
node bin/openchess.mjs training_attempt '{"player":"Ana","source":"lichess","timeControl":"rapid","rated":true,"id":"COPY_ASSIGNMENT_UUID","move":"a1a8"}'
node bin/openchess.mjs training_progress '{"player":"Ana","source":"lichess","timeControl":"rapid","rated":true}'
```

- **Audit:** compares verified tactical opportunities in a bounded, explicit
  sample of completed games. Position misses, any-miss games and first
  eligible opportunities have different denominators. Wilson intervals
  describe the evaluated first opportunities; selection and unobserved
  candidates may still bias the result. `coach_evidence_latest` does not
  reanalyze games; it retrieves the last same-pool receipt. Date-window comparisons
  only describe dates represented in the capped recent sample; they do not fill
  each past window from the whole archive.
- **Practice:** may show a motif and offers a recorded hint or answer via
  `training_cue`. Record the cue before communicating it. Asking twice
  resumes the pending assignment rather than presenting a second one. Use
  `training_skip` to abandon it without grading it; its presentation remains
  an exposure.
- **Assessment:** hides motif and solutions. It uses a small public bank, not
  a held-out human-study dataset. Neutral goal and exact FEN remain visible.
  A single unhinted success is not proof of transfer.
- **Review:** only a due, uncued retrieval earns a longer interval. Immediate
  retries and duplicate requests do not advance a review. Phase I
  `coach_*` practice records remain readable and are not backfilled as
  independently measured evidence.

Inputs and receipts stay in the same local SQLite store. Ordinary JSON export
and SQLite backup include them; confirmed local erase removes them without
erasing external copies. Use a Phase II build to erase Phase II records; an
older build does not know about the new evidence tables. Relatedness unknown or a bounded history omitted
means no clean novelty claim. Prefer relying on a consented, appropriately
licensed, independently labeled test bank for any efficacy study.

The forecast comparison is reproducible with
`node examples/evidence-forecast-simulation.mjs`. In its synthetic worlds a
recent-only estimator appeared to improve when the position difficulty changed
although simulated ability did not. This motivates keeping descriptive trends
separate from ability inference, not a claim of better human training.

On one local Node 24 / in-memory SQLite run, the archive backfill for 10,001
synthetic 80-ply game records took 409 ms. In 200 warmed queries for the oldest
inserted matching player, the index-only ID selection was 0.014 ms p50 and
0.037 ms p95; the original import-order cap omitted that game entirely. These
are synthetic component timings, not file-backed end-to-end latency.
