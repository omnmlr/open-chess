# Security and privacy

The intended deployment is a trusted person's machine and local stdio. Do not
expose it as a multi-tenant service. Keep the state directory and selected engine
executable under your control. SQLite is not encrypted by OpenChess. Use system
permissions and disk encryption as appropriate; an existing database can have
different permissions. PGN tags and comments are untrusted. Share private game
data or local match seat credentials only with explicitly authorized parties.

For a vulnerability, use a private GitHub security advisory if enabled. Do not
include secrets or private PGNs in a public issue. Do not use live games to test
restrictions.
