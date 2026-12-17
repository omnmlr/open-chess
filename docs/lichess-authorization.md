# Lichess authorization boundary

The local helper is for an operator who explicitly starts authorization on the
same machine that runs OpenChess. It starts a single-use listener on an
ephemeral **127.0.0.1** port and presents an official HTTPS Lichess OAuth link.
The owner opens that link in their browser, confirms the account and decides
whether to grant access. A ChatGPT cloud session, an arbitrary host or a
shared remote browser may not be able to reach that loopback address. Do not
route the callback over the internet or ask the user to paste credentials,
authorization codes, callback URLs or PKCE material into chat.

The helper requests exactly `study:read` and `study:write`, checks the
authenticated `/api/account` and rejects a credential for a different owner,
missing scopes, or wider scopes. These Lichess scopes can access studies and
broadcasts; the OpenChess helper does not narrow Lichess's underlying grant.
The access token is returned in memory to a trusted local operator caller
only. Do not print it, persist it in the OpenChess database, pass it to models
or inherit it into child processes. Authenticated study upload requires a
separate explicit approval of the exact study action and content. Authorization
itself does not create any study. If a real credential is issued during an
aborted or mismatched session, the account owner can review and revoke the grant
in [Lichess OAuth settings](https://lichess.org/account/oauth/app).

## Key contracts and independent checks

- [Lichess OAuth authorize](https://github.com/lichess-org/api/blob/667a6a21238f0950179a581774623ab77c044cdc/doc/specs/tags/oauth/oauth.yaml)
  uses Authorization Code with PKCE S256. The local helper binds a random state
  to a single request and exchanges its code with the exact redirect URI.
- [Lichess token exchange](https://github.com/lichess-org/api/blob/667a6a21238f0950179a581774623ab77c044cdc/doc/specs/tags/oauth/api-token.yaml)
  documents token lifetime information and explicit revocation. No refresh
  token is assumed. The helper neither publishes nor revokes automatically.
- [Lila OAuth response headers](https://github.com/lichess-org/lila/blob/3aaef3f7d00445fe99238ddf616318cd96fc1a23/modules/oauth/src/main/OAuthServer.scala#L92-L96)
  attach comma-separated `X-OAuth-Scopes` to scoped responses including
  `/api/account`. The helper does not call the echoing token-test API.
- `node --test test/lichess-auth.test.mjs` tests real local callbacks with a
  simulated Lichess transport. This does not verify owner sign-in, a live token
  grant, study creation, chapter import or a Lichess bot account.
