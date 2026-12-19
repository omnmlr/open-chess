# Prospective archive observation receipt (prototype)

Historical rejection breakdowns and any eligible omissions remain unknown
where only aggregate counters survive. Do not backfill causes or infer them
from present-day provider responses.

The helper accepts a bounded batch count and one explicit, mutually exclusive
disposition per committed, in-scope observation. Do not pass the raw provider
count: cursor pages may include out-of-window records. The helper aggregates
and bounds caller decisions; it does not classify records or resolve which
reason takes precedence. An eventual caller will need tested rules at the
relevant parse, identity and admission stages.

Candidate distinctions: verified incomplete games may be counted as
unfinished; known unsupported variants or modes as unsupported; failed parse
or legal replay as invalid; verified player mismatch or conflicting provider
identity as identityOrSourceMismatch. A generic imported PGN metadata-only
collision may be recorded under both older duplicate and reject counters.
That alone does not prove a source or game ID mismatch; when using this version,
count a retained opaque exclusion as uncategorized. A public record with the
same provider game ID but changed content may legitimately replace or enrich
the stored record, so change alone is not a rejection. Provider errors,
aborted or rolled-back batches and pages never received are not game
rejections. Verified duplicate observations are separate from exclusions.

The helper retains no raw records, usernames, URLs, PGNs or exceptions. It
returns observation counts, not a provider total or a completeness proof.
Admitted observations are not necessarily distinct games across overlapping
batches. The 10,000-observation limit is per receipt, not an archive limit.
A malformed, sparse or inherited-only input does not yield a partial receipt.

No runtime call sites, storage changes, provider requests, public telemetry
or deployment. If instrumentation is later wired in, make it emit aggregate
receipts only for committed batches, and bind deduplication of retries to the
same checkpoint boundary as archive state. Verify this with the opponent
indexing (#47) and queue recovery (#53) changes before integrating.
