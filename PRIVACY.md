# OpenChess privacy policy

Published: 17 December 2026

This policy covers the free, open-source OpenChess toolkit maintained in [omnmlr/open-chess](https://github.com/omnmlr/open-chess) and the planned OpenChess-operated remote Model Context Protocol (MCP) preview. It does not govern independent installations operated by someone else or the separate services you connect to. The AWS deployment and Google Connected Apps integration are not live as of this revision.

## Using OpenChess locally

The local toolkit can store imported games, study history and settings in a SQLite database on your device. It does not encrypt that database itself. You control the machine, files and backups. If you ask OpenChess to use an optional external integration, such as a public game import or an authorized Lichess operation, the relevant request goes to that service under its own policy. A hosted assistant may also receive the information you send it or authorize it to read, even if OpenChess itself runs locally.

To delete your local data, locate your configured OpenChess data directory, close OpenChess, and remove the databases, exports and backups you no longer want to keep. See [Security and privacy](SECURITY.md) before sharing a database or game record.

## What the remote preview processes

When you invoke an OpenChess tool from a host such as Gemini, the host sends the tool arguments needed for that action. Depending on the tool, these can include a completed game in PGN format, a board position in FEN format, selected or attempted moves, a training game state, an opening query, or a chess diagnostic response. PGN headers and comments may contain names, usernames or other personal information. Remove identifying details and share only games you are allowed to share.

OpenChess uses these arguments to validate the chess input, run the local Stockfish engine or reference tools when appropriate, and return results to the requesting host. The backend does not request full chat prompts, conversation history, access to a Google account, or contact details. It does not maintain user accounts or give the host access to your local chess database. The host can see tool arguments and results it routes, and its own retention and deletion settings apply. For Gemini, see the [Gemini Apps Privacy Hub](https://support.google.com/gemini/answer/13594961).

## Storage, hosting and sharing

The current remote backend processes submitted games in memory and does not save them to a player database, write game history to disk, or intentionally log request bodies. A bounded in-memory cache can retain standalone position analysis results for up to three minutes under the current implementation. It does not cache submitted PGNs. Training state is supplied back with subsequent tool calls rather than stored as a user profile. OpenChess does not sell submitted data, use it for advertising, or use it to train models.

AWS is planned to provide infrastructure for the remote preview. If launched there, the public interface will use HTTPS. Network and operations components necessarily handle connection metadata, such as IP addresses and timestamps. Infrastructure may retain limited access and error metadata for security, abuse prevention, and reliability. The production region, actual log fields and retention settings have not been established. Before enabling public access, the operator must verify the deployed configuration, exclude chess inputs, request bodies, cookies and tokens from logs, and update this notice with the actual hosting and retention details. See the [technical deployment notes](docs/consumer-chat.md) and [AWS privacy notice](https://aws.amazon.com/privacy/).

## Control your data or contact us

You can stop remote processing by not invoking the tool or by disconnecting it in your assistant. OpenChess has no remote game library to browse or delete. Use the host's settings to remove any copy in your conversation history; deleting a local file does not delete the host's copy.

For privacy questions, access or deletion requests relating to data OpenChess itself holds, contact the project maintainers through [OpenChess on GitHub](https://github.com/omnmlr/open-chess/issues). You can ask for a private follow-up there without posting your identity documents, private PGNs, tokens or other sensitive information. See [Security and privacy](SECURITY.md) for private vulnerability reporting.

Material changes to this policy will be published here before they apply to public operation of the affected feature.
