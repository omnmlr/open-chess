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
  reanalyze games; it retrieves the last same-pool receipt.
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
erasing external copies. Relatedness unknown or a bounded history omitted
means no clean novelty claim. Prefer relying on a consented, appropriately
licensed, independently labeled test bank for any efficacy study.

The forecast comparison is reproducible with
`node examples/evidence-forecast-simulation.mjs`. In its synthetic worlds a
recent-only estimator appeared to improve when the position difficulty changed
although simulated ability did not. This motivates keeping descriptive trends
separate from ability inference, not a claim of better human training.
