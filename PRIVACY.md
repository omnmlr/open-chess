# OpenChess privacy policy

Published: 17 December 2026

Updated: 19 December 2026 (public connector, career synchronization and completed-game analysis)

This policy covers the free, open-source OpenChess toolkit maintained in [omnmlr/open-chess](https://github.com/omnmlr/open-chess) and the OpenChess-operated remote Model Context Protocol (MCP) service. It does not govern independent installations operated by someone else or the separate services you connect to. The public connector uses HTTPS. Host directory listings, including Google Connected Apps, are separate. Access and rendering vary by host; a successful connection on one account does not establish availability on another.

## Using OpenChess locally

The local toolkit can store imported games, study history and settings in a SQLite database on your device. It does not encrypt that database itself. You control the machine, files and backups. If you ask OpenChess to use an optional external integration, such as a public game import or an authorized Lichess operation, the relevant request goes to that service under its own policy. A hosted assistant may also receive the information you send it or authorize it to read, even if OpenChess itself runs locally.

To delete your local data, locate your configured OpenChess data directory, close OpenChess, and remove the databases, exports and backups you no longer want to keep. See [Security and privacy](SECURITY.md) before sharing a database or game record.

## What the remote service processes

When you invoke an OpenChess tool from a host such as Gemini, the host sends the tool arguments needed for that action. Depending on the tool, these can include a completed game in PGN format, a board position in FEN format, selected or attempted moves, a training game state, an opening query, or a chess diagnostic response. For screenshot-based analysis, the receiving assistant can send a transcribed board (piece rows, orientation, side to move and relevant chess metadata); the OpenChess screenshot-position tool validates those structured arguments, not the original image pixels. The assistant's handling of any uploaded screenshot remains subject to its own policy. PGN headers and comments may contain names, usernames or other personal information. Remove identifying details and share only games you are allowed to share.

OpenChess uses these arguments to validate the chess input, run the local Stockfish engine or reference tools when appropriate, and return results to the requesting host. The backend does not request full chat prompts, conversation history, access to a Google account, or contact details. It does not maintain user accounts or give the host access to your local chess database. The host can see tool arguments and results it routes, and its own retention and deletion settings apply. For Gemini, see the [Gemini Apps Privacy Hub](https://support.google.com/gemini/answer/13594961).

## Storage, hosting and sharing

Basic anonymous position analysis, replay and training process submitted games in memory without saving them to a player database or intentionally logging request bodies. Explicitly requested public career synchronization, when enabled, has separate bounded persistent storage described below. The software supports an optional bounded, up-to-three-minute in-memory position analysis cache; that cache is disabled in the hosted service. That optional position cache does not cache submitted PGNs; requested review has the separate bounded handling described below. Training state is supplied back with subsequent tool calls rather than stored as a user profile. OpenChess does not sell submitted data, use it for advertising, or use it to train models.

The service runs on a dedicated AWS EC2 instance in Stockholm, Sweden (eu-north-1), with encrypted local block storage. The backend binds to loopback and is exposed only through an HTTPS reverse proxy. The public endpoint uses a trusted certificate for openchess.omnmlr.me. Network and operations components necessarily process connection metadata, such as IP addresses and timestamps. The reverse proxy does not enable access logs, discards its runtime output, and removes authorization and cookie headers before forwarding requests. The service does not intentionally log request bodies or PGNs. Local service and operating-system journals are configured for up to seven days with a 64 MB persistent size limit (32 MB runtime); that is a retention configuration, not a promise about independent AWS infrastructure or security records. Certificate renewal and administrative audit records may also be retained by the relevant tools and AWS under their own settings. No paid application log shipping is enabled. OpenChess does not operate a hosted private player account database in the hosted service or collect full chat transcripts. Material changes to these hosting or logging choices will be documented before public operation of the affected feature. See the [technical deployment notes](docs/consumer-chat.md) and [AWS privacy notice](https://aws.amazon.com/privacy/).

## Optional capabilities in the public service

When the service advertises the corresponding tools, anonymous learning and public
history retrieval are available on the public service. A learning tool may return an
encrypted, authenticated continuation that the assistant keeps and sends with
future lesson actions. It is not an account or proof of identity. It can hold
bounded learning history, attempts and, for an explicitly requested personal
exercise, an exact board and validated teaching answer. It is intended to
expire after the configured period (31 days per newly issued anonymous learning continuation). The host still sees the displayed board,
the player's submitted moves, and the opaque continuation it carries. Do not
publish or log continuation values. Independent host copies remain governed
by that host's settings.

The optional public-history helper contacts Lichess or Chess.com's public
game API with the selected player handle and scope only when requested.
These providers receive that request under their own policies. The helper
expires temporary report jobs ten minutes after creation and periodically
removes expired jobs from memory. Cancelling a temporary result discards its
contents and can leave a minimal cancellation status until the original expiry.
A queued exact game lookup can wait in memory for up to two minutes before a
provider request. Where the user explicitly requests engine enrichment, it also retains a
bounded public-game snapshot in memory for the same job. The snapshot is
passed only through a private local socket to the main process for legal
replay and bounded native engine measurement; the public tool returns
aggregated evidence and selected findings, not the raw collection. Cancel the
job to remove its saved in-memory result/snapshot, or wait for expiry. An
in-progress engine call has its own cancellation and timeout. The helper
does not access a private chess account, request account passwords, or save
an anonymous history to a database in its quick-sample mode. Temporary job
tokens are not identity.

The optional public-history service also supports explicitly requested, separate durable
public career synchronization. It stores the selected public username,
completed legal game replays, available source identifiers, date, opening,
rating and clock observations, retrieval checkpoints and optionally measured
Stockfish observations in a private bounded SQLite archive. Explicit background engine sampling stores only committed measured observations and checkpoints in that archive; temporary control state is memory-only, can be reclaimed during later controller activity, and is lost on restart. It does not automatically resume. Measured progress and estimates describe the requested job. The opaque job
continuation grants access to this archive's results; it is not a login.
Do not share or log it. It can be paused, refreshed or deleted without
affecting the source chess account. A completed scan is limited to publicly
available eligible records; a full successful rescan removes records no
longer available, whereas an interrupted or incremental scan may retain
previously cached public records. Default public inactivity expiry is seven
days; the expired token stops working, with cleanup on service start and
periodic sweeps while running. Secure SQLite deletion is enabled, but
physical storage and backups may retain copies. The hosted archive has a configured aggregate SQLite page quota of 512 MiB and at most eight stored job slots, with one provider scan at a time. This resource quota is not a fixed number of games. Local-only private
PGN archives never use provider retrieval and are explicitly erasable; they
do not expire automatically. The feature is active only when the service advertises the full-history tools; the anonymous position-analysis path does not require a career archive.

### Review and optional visual continuations in the public service

When advertised by the service, a requested single public completed-game
lookup contacts only the chosen provider's documented public API for the
specified game or player. Its selected validated legal PGN is held in the
separate helper's bounded memory for up to ten minutes. The temporary lookup
token permits reviewing that selected game, not logging in or modifying a
chess account. Cancel the job to erase its retained copy. The service does
not expose raw provider responses or retrieve ongoing games for coaching. If
public player photos are explicitly requested, the documented Chess.com
public profile for the selected game's participants and its approved public
image source may be contacted. Only public username linkage and a small,
validated, metadata-stripped 48-pixel thumbnail may be retained, not unrelated
profile fields. A profile photo is current public metadata, not necessarily
the historical game-time image or licensed for public redistribution. No
arbitrary image URL is accepted, and the widget does not load player photos
directly from third parties. Lichess does not document a public user photo
field. Missing or unsuitable images use a local fallback.

A premium review continuation is encrypted/authenticated and returned to
the requesting assistant. It carries the validated canonical moves, clock
observations and compact measured review results. It can also retain bounded
source-reported player display names, reported ratings, game result and time
control, and optional small public profile thumbnails for presentation, all
in the encrypted continuation for up to seven days. Ordinary analysis text
and sanitized PGN exports omit this display identity. Arbitrary comments,
unknown headers and untrusted evaluation tags are discarded. Its default expiry is
seven days per newly issued continuation. Cancelling a live job does not revoke
previously issued continuations. The host may keep this token and the displayed results under its
own policies. Anyone with a valid token can resume/reconstruct that sanitized
game with the same service; do not share or log it. Exporting a FEN or PGN
does not upload it. Opening a third-party analysis link shares the position
with that site.

If the user requests background review, the service temporarily holds the
sanitized game and verified results in bounded memory (at most three jobs,
up to sixty minutes per active run, absolute twenty minutes after pause,
and twenty minutes inactivity for finished jobs; expired entries are periodically removed, and older finished/failed results may be reclaimed sooner to admit new requests). Cancelling removes its temporary game/review copy from the job store and frees the job slot. Process
restart loses temporary jobs; a kept valid continuation can rebuild the
review. The separate on-demand visual receipt is encrypted and expires
after fifteen minutes; it contains bounded derived chart data and, where
relevant, the selected bounded game presentation metadata. Explicit in-chat
review graphics can show selected player names, reported ratings and photos
where available with an anonymization option; share graphics are anonymous
by default, with explicit reveal controls. For selected public games, the
private host tool result can contain public identity fields even while the
local share preview/export hides them; hiding the name and photo does not
guarantee that distinctive game statistics cannot identify a player. For supplied private PGN names,
a named share graphic requires explicit selection. Any image the user
exports may contain identity if they choose to reveal it; local rendering
is not publication. Neither visual receipts nor anonymous review continuations
create a hosted account. Review and graphics are used for the requested
chess task, not external publication or training.

An additional, separate authenticated account service is in development
staging. **It is not enabled on the public service.** If a future
operator activates it, it uses an explicitly configured identity provider
and verified issuer/subject and scopes, not a chess username or conversation
ID. It can store consented player profile/preferences, completed game moves
and selected clock/termination fields, repertoire and learning activity in
an account-owned SQLite database. OAuth access/refresh tokens are not stored
in the account database; an identity provider independently processes login
and authorization. The database and backups are operator-controlled and
are not encrypted by SQLite itself. A separately scoped owner-controlled
browser management route supports streamed export and explicit profile erasure;
OAuth session revocation is handled at the issuing provider. Backup restoration requires
an explicit survivor list rather than reviving erased accounts or sessions.
No production retention schedule, provider deployment, cross-client account
linkage or public login is represented as available today. Before enabling
the account route publicly, the operator must document the actual provider,
storage/backup retention, management and deletion access, and deployment.

## Control your data or contact us

You can stop remote processing by not invoking the tool or by disconnecting it in your assistant. When a public career archive is created, use its exact private continuation with OpenChess's deletion tool to erase the cached archive. Basic anonymous analysis has no saved remote game library. Keep the continuation private; it is not a user account. Use the host's settings to remove any copy in your conversation history; deleting a local file does not delete the host's copy.

For privacy questions, access or deletion requests relating to data OpenChess itself holds, contact the project maintainers through [OpenChess on GitHub](https://github.com/omnmlr/open-chess/issues). You can ask for a private follow-up there without posting your identity documents, private PGNs, tokens or other sensitive information. See [Security and privacy](SECURITY.md) for private vulnerability reporting.

Material changes to this policy will be published here before they apply to public operation of the affected feature.
