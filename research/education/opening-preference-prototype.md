# Opening preferences: evidence-bounded White recommendation prototype

## Before

Static audit of `ce5a8e8`: `explore_chess_opening` returns named legal reference lines, not a recommendation or move-frequency model. `prepare_opening_from_games` returns empirical continuations from a specific decision position in provided completed games, with one first match per game and transpositions. The full-history tools expose filtering and opening statistics; the account preferences and coach surfaces do not carry a dedicated London-versus-Scotch style preference field. These separate mechanisms do not ensure the host hears “fast, open, tactical” and uses it before a generic recommendation. The historical host transcript is owner-reported; no claim the backend emitted the London System or that this reproduces the exact assistant turn.

## Prototype

`compareOpeningPreferences` is pure, offline and intentionally not wired to a tool, account or database. It offers two authored White options for one explicit preference. A confirmed desire for open, tactical positions maps to a starting Scotch study candidate, while a desire for a repeatable setup maps to a London study candidate. This is a transparent teaching distinction, not a claim every Scotch position is tactical or every London position closed. No explicit goal means no personalized recommendation. The host should map the intent from natural conversation only when clear; higher familiarity with the other option does not override it. Playing faster is not a measured benefit of either line. Rating is not consumed.

When supplied with a shared permitted completed PGN sample, the prototype calls the existing preparation helper before the focal White decision, with an exact player filter, same White pool, scope and bounds for both candidates. It reports eligible sample count, position opportunities with a recorded decision, observed choices, and exclusions. A matched board with no recorded continuation is not a choice. No match is not unfamiliarity, no history is not zero, and an omitted continuation is not observed zero. One exposure is illustrative, not strength or mastery. The helper accepts one to 100 records (64 KiB); do not silently truncate a career or present this as a complete career query. A future caller should supply a truly provider/date/time-control-filtered cohort and render its stable scope; raw PGN does not prove those scope properties.

The Scotch only becomes available after its specific reply path; the adapter offers verified legal study examples for the Petrov, Sicilian, French, Caro-Kann and Scandinavian, not complete repertoires or best/forced lines. The course experiment is separate. No private player results were used.

## Verification

`node --test test/opening-preference.test.mjs test/consumer-opening-preparation.test.mjs` from a prepared checkout. The four prototype cases exercise legal lines, explicit preference overcoming historical familiarity, White-only scoped example counts (including transposition, duplicates, missing replies and unfinished games), and absence/uncertainty. Human learning outcomes and real host orchestration are untested. Next fixture should include competing explicit goals (novelty versus familiarity), validated archive metadata, alternative `1.e4 e5` replies, and both colors, without silently substituting recommendation for requested analysis.
