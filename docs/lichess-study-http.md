# Lichess private study transport

The integration targets API 2.0.187 at [official schema
commit 667a6a2](https://github.com/lichess-org/api/tree/667a6a21238f0950179a581774623ab77c044cdc/doc/specs).
Relevant entries are `/api/study`, `/api/study/{studyId}.pgn`,
`/api/study/{studyId}/{chapterId}.pgn`, `/api/study/{studyId}/import-pgn`,
and `/api/study/by/{username}`.

The transport is not login, consent, or a durable state machine. Before calling
it, the client must verify that the token belongs to the separately confirmed
expected Lichess account and has the approved `study:read` and `study:write`
scopes. It must also get approval for the exact remote action, labels and
chess data, and serialize writes in a durable journal. Never put bearer values
in CLI args, user-visible transcripts, journal state, error details or logs.

- Create writes only an empty study with explicit `visibility=private` and
  owner-only computer/explorer/cloning/sharing/chat settings. The create
  response alone is not evidence about how the provider serves that study.
- Verify reads one blank chapter from the authenticated owner study export,
  confirms that same exact blank chapter separately with authentication, and
  requires anonymous HTTP 401 from the same exact export URI. This is a
  point-in-time check, not a permanent privacy guarantee. A different status
  (including 404), conflicting export, missing ownership/identity tag or a
  redirect does not pass. Authorization is deliberately not sent on the
  anonymous request.
- A fresh adapter-instance proof is bound to the token hash, owner, study and
  transport. It expires after 10 seconds and is consumed once. The import
  accepts a single legal mainline and reconstructs a one-chapter PGN with
  position and moves only, discarding arbitrary PGN metadata, notes and
  annotations; the separately approved chapter title goes in the form.
  The fixed analysis mode is `gamebook`.
- A dispatched write can fail or settle remotely even when the local response
  is missing, late or malformed. A partial 200 (including a non-null
  `error`) is uncertain. Never automatically retry. An exact unique marker
  in a bounded owner listing can find a created-study candidate after recovery.
  For import recovery, require the original blank chapter plus one exact
  imported chapter matching the title, legal line, starting FEN and anonymous
  denial. Unconfirmed/multiple results remain uncertain. An absence is not
  proof that another POST is safe.
- No user account, study creation, study import, or hosted lesson performance
  was qualified by the offline transport tests. Consult Lichess's rules and
  use only the approved private operation with an authorized account.
