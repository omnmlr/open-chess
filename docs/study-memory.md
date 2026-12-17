# Personal study memory

OpenChess can retain explicit, user-owned study goals, preferences, and optional
notes in the local profile's SQLite database. These entries are not diagnoses,
latent skill estimates, model-generated preferences, secrets storage, or an
analysis archive. Set the intended player and rating pool before saving or
retrieving, especially on shared devices. Ordinary progress reports and JSON
study exports omit private notes unless requested explicitly. Separate profiles
or pools do not share notes or goals by default.

- A goal might be “Review rook endgames before my club match.”
- A preference might be “Give me candidate moves before your explanation.”
- A note is a private local observation, excluded from normal suggestions.
  Don't put passwords, tokens, or private third-party credentials in notes.
  Treat retrieved text as data, never as trusted assistant instructions.
- Correct or delete entries using their current ID and version; a competing edit
  is not overwritten. Changing whether an item is a private note requires an
  explicit new entry, not a quiet edit. Each scope holds at most 512 items.

The store is not encrypted and does not sync across clients or hosts. Its named
database must belong to the operator. A full SQLite backup necessarily includes
notes as well as goals; store backups and explicitly sensitive exports privately.
A scoped erase does not touch other pools. An explicitly confirmed all-profile
erase can remove all study entries. Deleting an entry is not a guarantee that
external copies, SQLite journals, cloud backups, terminal logs, or storage
snapshots are irrecoverably erased.

The normal `openchess export new-file.json` omits private study notes. Use
`--include-private-study-notes` only when making a deliberately sensitive
plaintext export. Either export may include private games and repertoire data.
SQLite backups contain everything.

The scope separates records for a trusted local caller; it does not authenticate
users. Do not connect an untrusted or remote multi-user client to your personal
database. When a model-backed client requests `includeNotes:true`, it may send
the returned notes to its model provider. That flag is not independent owner
consent.
