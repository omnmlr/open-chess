# Publish a private lesson to Lichess

The local PGN export still works without an account. The optional account
workflow starts with a new empty **private** study only. OpenChess will not
accept arbitrary existing study IDs as upload destinations or change account
types. It does not use the Board API for engine assistance.

## Preview and approve locally

Create a local JSON file specifying the actual study account, names and one
verified lesson line. Choose generic labels, not a private name or opponent
identity. OpenChess sends only that FEN and legal line, no notes, names from
imported games, ratings, usernames of other people, clocks or source IDs.

```json
{
  "owner": "YourLichessName",
  "title": "OpenChess trial",
  "chapterTitle": "Synthetic checkmate",
  "fen": "6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1",
  "moves": ["a1a8"],
  "permitted": true
}
```

```sh
node bin/openchess.mjs study-preview lesson.json
node bin/openchess.mjs study-publish COPY_PLAN_ID
```

Preview does not contact Lichess. The second command requires the account
owner's **interactive terminal on the same computer as their browser**.
Review the exact position, line, labels, account and destination, enter the
displayed digest, then sign in and grant only `study:read` and `study:write`
in the browser. No tokens or passwords belong in chat or command arguments.
They are not written to the player database or tool output.

Before transmitting a lesson, OpenChess checks the new study has an exact
blank owner-authenticated chapter that returns HTTP 401 anonymously. After
import it verifies the exact legal content, gamebook mode and anonymous denial for that
chapter. The Lichess platform still receives the proposed position and may
add your account as the study's annotator. The preview/approval window is
short-lived. A lost or ambiguous write freezes rather than retries; inspect
`study-status`, then use owner-local `study-reconcile PLAN_ID` for a bounded
read-only check. Absence in a list is not proof no write occurred. Remove
unwanted studies and revoke access through Lichess; deleting local state does
not remove remote content.

This first route uploads one linear gamebook chapter, not an exhaustive
set of accepted branches. Keep multi-solution grading in OpenChess until
Lichess's correction path is verified. No official study attempt retrieval
was found, so keep practice progress in the local ledger. The integration
has offline provider-contract tests and local loopback checks; it has not
yet created any live study.
