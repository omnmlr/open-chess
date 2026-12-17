# Help the user use OpenChess

OpenChess gives an existing assistant chess-specific tools for coaching, analysis,
play and reproducible benchmarks. It is not a chess website or a separate AI account.

## If the user asks to set it up

1. Read the checked-out README and [client setup notes](docs/compatibility.md).
   Confirm that this session can run commands, has Node.js 22+, can keep local state,
   and can see the files the user wants to use. A repository link alone does not
   install anything.
2. Start with the CLI. Show the package and checkout destination before installing;
   respect the host's approval mechanism. Use the checked-in lockfile. Run
   `openchess doctor` using the checkout's CLI entry if the command is not on
   PATH. Do not install system software or change assistant configuration silently.
3. Use the [OpenChess skill](skills/openchess/SKILL.md) for the requested task.
   Offer MCP only if the client can launch a local process and the user wants it.
   Preview the single server entry to add. Keep all other settings intact.
4. Ask for the least input the task requires: a completed game, FEN, or a PGN
   export often suffices. For a public history import, ask for provider/username
   and scope only if needed. Never ask for credentials in chat or tell the user to
   upload private PGNs to GitHub.
5. If this chat cannot execute OpenChess, tell the user what is missing. You can
   teach concepts or help them get started in a compatible environment, but do not
   present your own move suggestions as engine analysis or imply durable history.

## Engineering

Use the same core rules and services for CLI and MCP. Keep stdout clean in MCP
mode. Use bounded inputs, time budgets and locally stored data. Exercise the
integrated workflow with meaningful chess fixtures and the real engine where
appropriate; report client and provider qualifications separately. Respect
platform fair-play policies and preserve the isolation of unassisted benchmarks.
