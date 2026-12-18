# Optional OpenChess player accounts — staged engineering preview

OpenChess's anonymous analysis, training board and local owner-controlled toolkit remain independent of accounts. This change introduces a separate account service foundation; it does **not** turn on authentication or durable player storage for the current public pilot. The existing local player SQLite database is designed for a trusted owner, not multiple unrelated users. Do not expose it through a multi-tenant server.

## What is implemented

- Private player preferences with optimistic versions, optional public chess aliases, study preferences and accessibility settings. A chess alias is never an identity credential.
- Owner-scoped storage for supplied completed PGNs (standard chess, legal replay, incremental deduplication, compact move history including validated top-level clock annotations), legal repertoire lines and catalog-graded practice attempts. The recorded result/completion and assistance status are client reports, not evidence of an official game or independent player ability.
- Per-account paginated listing, read/write/delete and a separately privileged, human-controlled OAuth browser export/erasure interface. No account ID or access token is a tool parameter.
- Separate SQLite application ID, four transactional schema migrations, foreign keys, account-scoped keys, rollback, private-path checks and bounded storage.
- High-entropy, hashed, expiring **local** operator-issued sessions. A revoked or deleted local session cannot keep using an earlier scoped handle.
- An optional OAuth **resource server** for a configured identity provider. This is not a password database, OAuth authorization server, or identity-provider implementation.
- A separate stateless authenticated MCP service and resource metadata. The existing anonymous MCP endpoint is unchanged.
- Session-free online backups and explicitly reconciled, offline restoration.
- Private account-owned learning continuity across authenticated clients (only if configured), including service-graded lessons, hints, assessments, adaptive plans and versioned progress. No anonymous continuation can establish an identity.
- Full saved-history aggregate totals and flexible comparisons by time pool, color, reported opening, arbitrary period and opponent ratings, alongside separately labelled bounded replay detail. Account-owned skill estimates use only saved service-graded evidence and trusted career reports; no engine-measured claims without engine evidence.

Private external account imports and provider ownership verification are separate capabilities. The account route accepts only user-authorized supplied completed PGNs (one or up to 20 games, 48 KiB total per batch). It legally replays each game, strips raw comments/variations, retains only bounded headers and unambiguous validated per-ply clock values, and deduplicates by canonical game identity. A later identical legal replay can enrich missing clock/time/termination metadata; disagreements keep the original evidence and mark affected observations so career analysis abstains. Canonical deduplication cannot distinguish separate games with identical moves/result and absent identifying headers; include accurate names/date/round if available. A capacity failure rolls back the whole accepted batch; malformed/unfinished games are rejected individually. The account route does not contact external chess sites or handle their credentials.

Saved career reporting computes exact aggregate outcomes, moves, clock observations, reported ratings/openings and date/color/time-class group statistics across **all matching saved records**, with no game-count ceiling. `get_saved_career_totals` performs the fast pass without position replay; `compare_saved_performance` computes two full filtered cohorts. `analyze_saved_career` also supplies a separately labelled rich sample (up to 200 games/40,000 half-moves per request). `fullArchive` is the authoritative full saved-history aggregate; `overall` and position evidence in the legacy report describe only the detail sample. Display them separately. Top 12 openings, latest 24 monthly outcome points and at most 40 monthly rating points per pool are presentation bounds, not omitted game totals. Users can request arbitrary period/opening selectors. Full compact statistics count available clock intervals without reconstructing all boards; phase and engine evidence require richer verified detail. Selection aliases are not identity proof or verified platform ownership; a saved collection is not necessarily every game ever played. The separate public-history helper can fetch public chess history; this protected route accepts supplied PGNs without accessing account credentials or private external services.

The protected account server can supply a skill profile using the same `buildPlayerSkillProfile` analyzer as anonymous learning, built only from the authenticated store's current service-graded learning evidence and saved report. No host-provided assessment score or archived snapshot sum is accepted. Stable service-observed item receipts persist as an account-private first-distinct-family ledger across lesson/session reset; repeated family receipts do not inflate the estimate. The ledger is explicitly bounded by bytes and flags truncation or legacy gaps; export includes the retained records. Without item chronology, legacy topic counts remain observed counts, not calibrated predictions.

## Data and trust boundary

```text
Anonymous client ------------------> Existing /mcp (unchanged, no account store)
                            HTTPS
OAuth client <--- sign in ---> Dedicated identity provider
       |
       | Authorization: Bearer <access token>
       v
Separate /account/mcp -> bounded token introspection -> configured provider
       |
       | verified issuer + opaque subject + exact audience + scopes
       v
Request-bound account handle -> account-specific preferences & records
       |
       +-> private, operator-managed SQLite account DB
```

A verified issuer/subject pair is hashed into a pseudonymous identity fingerprint, unique in the account database. The service does not store OAuth access or refresh tokens, passwords, or a host conversation identifier. The fingerprint is not anonymous; the DB contains private user data. An external identity provider that gives a person different pairwise subjects for different client registrations will produce different OpenChess accounts. Linking disparate subjects intentionally is **not** implemented; never guess account linkage by matching a name, email, chess alias, or model-supplied information.

A new verified subject has no profile until the user explicitly requests profile creation. Enrollment after erasure creates a fresh, empty account, never restores the erased account. OAuth disconnect/revocation is performed at the issuing provider. Local sessions are neither OAuth tokens nor remote login credentials.

Read/write requests have separate scopes. Profile management/export/erasure requires a distinct management scope and is intentionally not presented as an assistant-callable MCP tool. The optional direct browser management route limits globally initiated sign-ins to four in a burst and twelve per minute (independent of caller-supplied IP headers), retains separate 64-pending and 64-signed-session capacities, and does not charge callbacks or signed-in operations against the start bucket. This bounds one-burst denial but is not a substitute for operator-side admission and edge abuse controls against sustained public traffic. It implements this interface with a dedicated confidential client, exact callback, authorization code + S256, issuer and state validation, and management-only scopes. Its secure browser cookie carries only a random session handle; bearer token and PKCE material remain server-side in memory. A confirmation flag in a tool call is a user-experience instruction to the host, not an independent human-approval mechanism. Do not expose the operator API or filesystem to assistant tools.

## Interfaces

All entry points below are trusted server/owner code, which must control the path, settings, authorization provider and task invocation.

```js
import { openAccountStore } from './src/account-store.mjs';

const store = openAccountStore('/absolute/private/openchess/accounts.sqlite');
// Local operator-controlled example only, not a remote login flow:
const id = store.createLocalAccount({ studyMinutes: 15, experience: 'beginner' });
const { token } = store.issueLocalSession(id);
const player = store.authenticateLocal(token);

const profile = player.getProfile();
player.updatePreferences({
  preferences: { ...profile.preferences, goal: 'Improve endgames' },
  expectedVersion: profile.version,
});
player.saveCompletedGame('1. e4 e5 2. Nf3 Nc6 1-0');
console.log(player.listGames());
console.log(player.exportProfile()); // private data, explicitly for the owner
player.revokeLocalSession();
store.close();
```

Do not paste the generated session token, provider credentials, private export, or database into a conversation or issue. Local issuance is a trusted operator action; it must never be callable from a public route.

Other methods of a scoped handle:

- `hasProfile()`, `enroll(preferences)` (OAuth only), `getProfile()`, `updatePreferences({preferences, expectedVersion})` (full replacement, not patch).
- `saveCompletedGame(pgn)`, `saveCompletedGames(pgn)` (bounded batch, returns counts and rejected indices), `listGames({after,limit})`, `getGame(id)`, `deleteGame(id,expectedVersion)`, `careerReport({player,limit,from,through,timeClasses,balanced,color,opening,opponentRatingMin,opponentRatingMax,relativeRatingMin,relativeRatingMax})` (full aggregate plus bounded detail), `careerTotals(filters)` (full aggregate only), `compareCareer({left,right})`, `skillProfile({player})` (when configured).
- `saveRepertoire({label,startFen,moves,note}, {id,expectedVersion})`, `listRepertoire({after,limit})`, `deleteRepertoire(id,expectedVersion)` (UCI line, legal replay).
- `recordPractice({exerciseId,move,requestId,assisted})`, `listPractice({after,limit})`, `deletePractice(id,expectedVersion)`. Request IDs are scoped idempotency keys; reuse only for retrying the same attempt. False/self-reported assistance is not independent performance evidence.
- With account learning configured: `startLearning(options,{expectedVersion,resetExpired})`, `getLearning()`, `advanceLearning({action,move,answer,expectedVersion})`, `planLearning({minutes,focus,days})`, `getLearningEvidence()`, `eraseLearning(expectedVersion)`. There is no public continuation-token input.
- `exportProfile()`, `writeProfileExport(writeChunk)` (streamed JSON), `eraseProfile({confirm:'DELETE MY OPENCHESS PROFILE'})` (trusted management interface only).
- `revokeLocalSession()` (local only).

## OAuth resource server setup (not deployed)

The resource server implements the HTTP resource-side authorization primitives from [MCP authorization (2025-11-25)](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization) and retains those primitives in the [2026-07-28 authorization profile](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization). The newer profile recommends Client ID Metadata Documents (CIMD), with DCR deprecated but retained for compatibility; provider/client compatibility with those discovery modes still requires explicit qualification. The implementation uses [RFC 7662 introspection](https://datatracker.ietf.org/doc/html/rfc7662), [RFC 9728 protected-resource metadata](https://datatracker.ietf.org/doc/html/rfc9728), and [RFC 6750 bearer challenges](https://datatracker.ietf.org/doc/html/rfc6750). An authorization server remains necessary. Do not implement your own password or OAuth server in the application merely to complete a demo.

Example operator configuration (placeholder URLs, no account provider or public URL is asserted):

```js
import {createAccountTokenVerifier} from './src/account-auth.mjs';
import {openAccountStore} from './src/account-store.mjs';
import {createProtectedAccountServer} from './src/account-http.mjs';

const verifier = createAccountTokenVerifier({
  issuer: 'https://identity.example',
  resource: 'https://private-chess.example/account/mcp',
  introspectionEndpoint: 'https://identity.example/oauth/introspect',
  clientId: process.env.OPENCHESS_INTROSPECTION_CLIENT_ID,
  clientSecret: process.env.OPENCHESS_INTROSPECTION_CLIENT_SECRET,
});
const store = openAccountStore('/absolute/private/openchess/accounts.sqlite', {oauthVerifier: verifier});
const server = createProtectedAccountServer({store});
server.listen(8766, '127.0.0.1'); // behind a reviewed TLS reverse proxy
```

Create the private DB directory yourself, mode 0700 on Unix (file 0600). Restrict the corresponding ACL to the operator on Windows. Keep the DB, auth credentials, backups and identity provider separate from public repositories, static file roots and the anonymous pilot.

The exact resource URL is path-qualified. Discovery is at `/.well-known/oauth-protected-resource/account/mcp`, advertised in the HTTP 401 challenge. The authorization server must support authorized public or confidential clients, authorization-code + S256 PKCE, precise redirect validation, appropriate registration, resource-bound access tokens, consent and revocation. Only issue the OpenChess account scopes to user-delegated access grants, not service/client-credential grants:

- `openchess:profile:read` — inspect the authenticated player's data.
- `openchess:profile:write` — also requires the read scope, adds/updates/removes only that player's records.
- `openchess:profile:manage` — user-controlled full export/erasure outside assistant tool discovery. Register a separate human-management OAuth client for this scope; never grant it to assistant connector clients merely for convenient data access. Set its exact, separately registered client ID in the resource verifier (different from the introspection client). Without that setting management access fails closed; even an overbroad assistant/DCR grant cannot retain management scope, and the reserved management client cannot retain assistant read/write scopes. Public MCP resource metadata advertises only read and write; the initial challenge requests read, and a write operation challenges for both. A host's actual scope-upgrade flow must be qualified.

The verifier sends an access token only to an authenticated, operator-pinned HTTPS introspection endpoint on the configured issuer's origin. It rejects redirects, invalid/inactive responses and oversized bodies, checks exact issuer, exact sole audience, expiry, not-before (if present), bearer type, user subject, client identifier and scopes, and rejects known client-credentials grants, a subject identical to its client ID or sender-constrained tokens (this endpoint implements ordinary bearer tokens, not DPoP or other proof-of-possession). This profile requires the introspection response to carry `iss`, `sub`, `client_id`, `aud`, `exp`, `token_type`, `scope` and `active`; some providers omit optional RFC 7662 fields and need an explicit compatible configuration. It does not decode an unsigned JWT or accept token claims from a tool. The issuer must attest a genuine user-delegated subject; the resource server cannot infer that property simply from its spelling.

Each HTTP request introspects again (no persistent token cache). A request handle is valid only for that request, at most ten seconds and no longer than the bearer expiry. Revocation checks occur at each subsequent request; in-flight work cannot be retracted after its transactional commit. Local account handles separately recheck hashed sessions before each operation.

The HTTP service expects exact public Host forwarding and validates an Origin when sent. Only stateless JSON POST is supported for MCP calls; there are no SSE subscriptions or MCP sessions holding identities. It responds to protected-resource metadata GET without credentials, returns 401/403 challenges with required scopes, and marks tool auth requirements. The SDK tool metadata and error challenge groundwork is included. It is not a proof of a consumer client's login UI working. Browser-direct CORS is intentionally not enabled.

**Never add this route to the current anonymous pilot without separately reviewing its reverse proxy:** anonymous header stripping would discard credentials and normal behavior today relies on no private storage. The private proxy must forward the bearer token only to this account service, preserve the approved Host, terminate valid TLS, disable caching and credential/request-body logging, and isolate the DB. Do not remove its existing anonymous safeguards.

### Client research, not completed consumer qualification

| Client | Documented mechanism | Actual status |
| --- | --- | --- |
| ChatGPT / Codex | [OpenAI authentication guide](https://developers.openai.com/plugins/build/auth) describes protected-resource metadata, provider discovery, PKCE, client registration modes, exact resource-bound tokens, tool security schemes and auth challenge metadata. | Resource-server primitives implemented. No verified OpenAI OAuth login, linking UI or consumer account test. |
| Claude | [Remote MCP custom connector guide](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp) describes user-authorized remote OAuth; [connector setup](https://support.claude.com/en/articles/11176164-use-connectors-to-extend-claude-s-capabilities) describes published identity, automatic or configured OAuth client. | No verified Claude OAuth session. Do not use a shared team API key as proof of an individual profile identity. |
| Gemini | [Google Connected Apps OAuth guide](https://developers.google.com/connected-apps/mcp/oauth) documents authorization-code flow, PKCE and discovery; the guidance specifically calls out dynamic registration for Gemini unless a supported explicit client configuration is used. [Developer Mode](https://developers.google.com/connected-apps/mcp/dev-mode/usage) documents live verification. | Public review/preview and custom connector auth are separate. No verified Gemini OAuth session. |
| Other MCP clients | MCP authorization standard is the intended resource-server contract. | Requires actual provider/client-specific verification; no claim that Grok, OpenCode, Antigravity or another host supports this profile auth on a particular version/account. |

The current live anonymous endpoint and a public beta may be useful without this staged feature. Do not present this page as an instruction to add a live account endpoint; a selected provider and each client must be qualified first.

## Storage, failure recovery and privacy

Default small-host configuration: 250 accounts, 128 MiB logical record payload per account, 256 MiB maximum SQLite DB pages, 256 repertoire lines, 4,096 practice attempts and 16 local sessions/account. There is no fixed game-count ceiling; imports are bounded at batch and actual byte/storage capacity. Schema v4 maintains per-account bytes transactionally on insert/update/delete and backfills during migration, avoiding a full-record scan for every saved game. The HTTP service limits JSON body size (64 KiB), active requests (8), connections (16), global, verified-subject and separate saved-career report requests per minute, and response page sizes (maximum 50 records and approximately 56 KiB of record payload). Configuration is operator controlled. This is a small single-service prototype, not a capacity claim for production traffic. PostgreSQL or another reviewed store may be appropriate for higher scale.

`store.backupTo(path)` makes a consistent online snapshot into a private sibling staging file, strips local session fingerprints, assigns a distinct backup-only SQLite application marker and compacts it before atomically publishing a new output file. A backup cannot be opened directly as a live account store. Restoration also stages and reconciles the copy before atomically publishing; a process interruption before publication never leaves a partially reconciled database at the final destination. The local filesystem must support same-directory atomic no-overwrite hardlinks. If interrupted, inspect/delete abandoned private `.openchess-account-partial-*.sqlite` files only as an offline operator; do not open them as account databases. Do not overwrite an existing path. OAuth tokens are never in the database. The file still includes private profile data and identity bindings. Use appropriately encrypted storage, restricted backups and an explicitly adopted retention/deletion policy before real users enroll. Secure deletion in SQLite is best effort; it does not promise erasure from prior snapshots, filesystem copies or an identity provider.

`restoreAccountBackup(source,destination,{keepAccountIds})` validates the snapshot's SQLite identity/schema (including legacy v2/v3 and v4 session-free snapshots), consistency, references and absence of local sessions. It must run with the destination offline, into a fresh file. The operator must supply the authoritative survivor list (reconcile current account IDs, deletions and post-snapshot events using independent trusted records; `store.listAccountIds()` is the local operator API). An empty survivor list preserves no accounts. Accounts not known to survive are withheld rather than silently resurrected. A restored snapshot lacks local sessions; issue new ones through trusted local management. Newer data not in the backup is not reconstructed, and previous offline backups remain subject to retention. Restored OAuth identities require normal fresh provider verification.

Before public account activation: independent code/security review; select and configure an existing compatible identity provider without spending or deploying it unapproved; launch a separate TLS/account route and storage; qualify real consent, refresh, revocation, account-vs-service token distinction, scope handling, client switching and deletion with two test users; qualify the implemented human-controlled management route and adopt a backup/deletion retention workflow; update the actual privacy notice and operational logs policy. Do not call the account system production-ready on fixture evidence alone.

## Reproduce implemented behavior

With the locked dependencies installed:

```sh
node --test test/account*.test.mjs
```

The default tests use real SQLite and local MCP SDK client/server invocations with a simulated introspection authority and controlled Host forwarding. The separate manual experiment below uses a real local authorization provider and trusted private HTTPS. They exercise two account owners, independent client tokens, exact identity binding, anonymous isolation, invalid/revoked tokens, scope challenges, denial of cross-account object IDs, consistent backup, selective recovery, migrations, deletion/expiry, legal chess replay and deterministic practice grading. They do **not** contact an identity provider, prove TLS/production configuration, perform real consumer-host OAuth login, or verify an account feature in the public pilot.

## Runnable operator commands

The separate resource server and local management commands are available without changing the existing CLI or the anonymous service:

```sh
node bin/openchess-account.mjs --help
```

A local self-hoster can explicitly create an account and an expiring local session, direct the secret to a private file, and manage its data from the terminal:

```sh
mkdir -m 700 "$HOME/.openchess-accounts"
export OPENCHESS_ACCOUNT_DB="$HOME/.openchess-accounts/accounts.sqlite"
owner_id="$(node bin/openchess-account.mjs create-local)"
node bin/openchess-account.mjs issue-local "$owner_id" "$HOME/.openchess-accounts/session.token"
node bin/openchess-account.mjs export "$HOME/.openchess-accounts/session.token" "$HOME/.openchess-accounts/export.json"
node bin/openchess-account.mjs revoke-local "$HOME/.openchess-accounts/session.token"
```

This is an operator-owned local account workflow, not an authorization endpoint or a public sign-up service. For an authenticated private profile, `erase TOKEN_FILE` requires the owner to type the displayed confirmation in an interactive terminal. `export-oauth` and `erase-oauth` use the configured remote verifier and a **manage-scoped** access token obtained through the identity provider's sanctioned human authorization mechanism, stored locally in a private file. Do not paste bearer tokens into chat or shell arguments. The operator must keep access to this CLI and the database restricted. Provider login and provider account deletion remain separate from deleting OpenChess profile storage.

To start the separate resource server, have the operator set the approved provider configuration using private environment/secret management:

```text
OPENCHESS_ACCOUNT_PREVIEW=1
OPENCHESS_ACCOUNT_DB=/absolute/private/openchess/accounts.sqlite
OPENCHESS_ACCOUNT_RESOURCE=https://private-chess.example/account/mcp
OPENCHESS_ACCOUNT_ISSUER=https://identity.example
OPENCHESS_ACCOUNT_INTROSPECTION_ENDPOINT=https://identity.example/oauth/introspect
OPENCHESS_ACCOUNT_INTROSPECTION_CLIENT_ID=<restricted provider-issued client>
OPENCHESS_ACCOUNT_INTROSPECTION_CLIENT_SECRET=<restricted local secret>
OPENCHESS_ACCOUNT_MANAGEMENT_CLIENT_ID=<separate confidential human client; required for OAuth management>
OPENCHESS_ACCOUNT_PORT=8766
OPENCHESS_ACCOUNT_LEARNING_SECRET=<optional separate stable secret of at least 32 bytes>
OPENCHESS_ACCOUNT_MAX_ACCOUNTS=250
OPENCHESS_ACCOUNT_MAX_USER_MIB=128
OPENCHESS_ACCOUNT_MAX_DB_MIB=256
```

Set the optional account learning secret only if you want server-owned progress. Keep it distinct from `OPENCHESS_LEARNING_SECRET` used by anonymous/local learning. The operator must retain and back it up securely separately from account data. The account service initializes a two-year (730-day) rolling, encrypted continuation kept exclusively server-side; anonymous tokens retain the default 31-day lifespan. The account's verified curriculum revision must remain compatible. The service serializes lesson changes at a version, so a stale client cannot branch or replay an old lesson action. A user can switch to another authorized host and ask to resume the saved lesson without providing any previous token. On expiry/revision change it preserves the last observed evidence separately (up to three archived resets) and requires an explicit reset; these overlapping snapshots are **not** cumulative ratings and should never be summed. No raw continuation is returned from any MCP tool or accepted by it, not even an otherwise valid anonymous token. The owner's private data export includes validated learning evidence and archived summaries, not the sealed server-state continuation or authorization credentials. The temporary export is streamed from a private snapshot and is itself sensitive. User-submitted moves/answers are graded by the service, but external assistance and who physically entered a move are not independently observable. Erasing a profile erases its lesson state; a scoped lesson erasure is also available.

Then run `node bin/openchess-account.mjs serve`. It refuses startup unless explicitly enabled and properly configured, listens only on IPv4 loopback, and drains requests before closing its store on termination. TLS and correct external routing are separate operator responsibilities. There is intentionally no account flag on the existing public pilot's executable. The public MCP URL in the example is a placeholder.

### Human profile management route (optional; not enabled publicly)

Use the identity provider's sanctioned registration interface to create a **distinct confidential web client** with the single exact redirect `https://private-chess.example/account/manage/callback`, `client_secret_basic`, mandatory S256 and **manage scope only** on the same exact resource. Configure the verified provider issuer to return the RFC 9207 `iss` authorization response parameter. Do not issue refresh credentials to this portal; the local session lasts at most ten minutes. Set, privately:

```text
OPENCHESS_ACCOUNT_MANAGEMENT=1
OPENCHESS_ACCOUNT_MANAGEMENT_CLIENT_ID=<separately registered confidential web client>
OPENCHESS_ACCOUNT_MANAGEMENT_CLIENT_SECRET=<private secret>
OPENCHESS_ACCOUNT_AUTHORIZATION_ENDPOINT=https://identity.example/oauth/authorize
OPENCHESS_ACCOUNT_TOKEN_ENDPOINT=https://identity.example/oauth/token
OPENCHESS_ACCOUNT_REVOCATION_ENDPOINT=https://identity.example/oauth/revoke
```

These endpoints must be on the exact configured issuer origin; no redirects are followed by token exchange. The TLS proxy must forward only the explicit management paths and `/account/mcp` to the private account backend, preserve Host, and disable credential/body/query logging (the callback carries temporary authorization codes), cache and framing. Leave the anonymous route untouched. `/account/manage` is a direct human-only browser route, not a separate chess product or an MCP tool. A user can authorize in their existing provider, download their own verified profile JSON or type the requested erasure phrase. No bearer or account identity is embedded in page HTML; export and deletion are same-origin POSTs with server-side CSRF, short-lived state, rotated Secure/HttpOnly/SameSite cookie, and fresh provider introspection. A profile deleted and re-enrolled by another client invalidates an older management browser session. The operator must provision private encrypted storage and restrictive logs/backup retention before accepting real data. Unix export snapshots unlink before streaming; a killed process during snapshot creation may leave private orphan `openchess-export-*` directories under the account DB directory. Inspect and clean only those abandoned export files as the offline operator. Browser logout is local, with optional best-effort provider token revocation; it does not terminate every connector session or delete the identity-provider account.

For approved external provider setup, [Better Auth documentation](https://better-auth.com/docs/plugins/oauth-provider/clients) distinguishes static registrations, CIMD and DCR; [resource scopes and refresh](https://better-auth.com/docs/plugins/oauth-provider/tokens) constrain grants. For a real provider, require explicit per-client resources, user grants, exact redirects and PKCE; disable public dynamic registration until reviewed, or restrict registration defaults to assistant read/write/necessary refresh scopes (not management). OpenAI ChatGPT/Codex supports CIMD, DCR and predefined clients per its [authentication guide](https://developers.openai.com/plugins/build/auth); Claude supports a configured client with its documented callback or automatic registration per [custom connectors](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp); Google documents DCR or a supported registration configuration in [Connected Apps OAuth](https://developers.google.com/connected-apps/mcp/oauth). These guides do not establish availability for any particular account. No Grok OAuth assumptions are made. Before activation choose/configure a compatible real issuer with safe sign-in, verified enrollment, consent/recovery, production TLS and actual host login/refresh/revocation; never reuse an unrelated provider client or disable its security checks merely to make a fixture pass.


## Real local authorization-provider qualification

A separate manual experiment uses **Better Auth 1.7.30 and @better-auth/oauth-provider 1.7.30**, whose installed `package.json` metadata and `LICENSE.md` both confirmed MIT licensing (copyright Bereket Engida). This does not add them as runtime dependencies in OpenChess. The experiment exercises the actual packaged provider and OAuth flow rather than injecting fabricated introspection claims. No external account, connection, API charge, public deployment, or real user data is involved.

The provider configuration used the maintained [OAuth provider plugin](https://better-auth.com/docs/plugins/oauth-provider) with an exact resource allowlist, opaque tokens (`disableJwtPlugin: true`, **no** JWT plugin), explicit operator-only client registration and authorization-code S256 PKCE. The [provider resource-server guide](https://better-auth.com/docs/plugins/oauth-provider/resource-server) warns of a JWT token-type verification gap in the 1.7 introspection-only path; the opaque-token experiment avoids that path. Do not enable the JWT plugin for this configuration without separately reviewing and enforcing the needed JWT access-token type/signature checks. The [client](https://better-auth.com/docs/plugins/oauth-provider/clients) and [sign-in/consent](https://better-auth.com/docs/plugins/oauth-provider/sign-in-flow) documentation describes the necessary client permission hooks and signed consent query. Production identity hosting must provide legitimate user authentication, verified enrollment/recovery, consent UI, rate limits and tested administrative restrictions; none of this fixture's sign-up conveniences is a production configuration.

Observed locally on Node 24.24.0:

- Real auth provider discovery over trusted HTTPS to the reserved test hostname `openchess.example`, isolated in-process to loopback only. Provider web-client redirect rules require non-loopback HTTPS hostname; a test-only DNS dispatcher maps only this hostname and the certificate verifies normally. No production DNS or TLS bypass.
- Real synthetic-user signup/session, signed OAuth consent, code exchange and S256 proof: wrong verifier and reused code rejected; real `offline_access` refresh issued a resource-bound token for the same user.
- Two separately registered OAuth client IDs received resource-bound opaque access tokens for the **same** verified user; one different user received a separate profile.
- The actual resource verifier accepted issuer/resource/audience and client-scoped access tokens, denied an access token for the wrong resource, and kept a read-only client from discovering write tools.
- Actual MCP SDK clients saved and read completed games/profile across two host identities; a different user's known game ID did not disclose it. The same authenticated profile also resumed a verified beginner lesson across hosts (without accepting or returning a token) and generated rapid/blitz clock analysis from its saved PGNs.
- A fresh account server and SQLite connection retained the correct profile, lesson version and games on reconnection.
- Real issuer revocation rendered the access token invalid; the next MCP request was denied. A distinct management-only client could export and erase the correct profile, while the read/write assistant client's token could not export. The same provider actually executed the browser authorization-code flow using the dedicated confidential management client, consent, PKCE, callback issuer/state checks, session rotation, replay rejection, same-origin CSRF rejection, streamed download and typed erasure. The second user stayed intact.
- The experiment uses static client preregistration, not dynamic client registration or CIMD. It does not establish Gemini's DCR flow, consumer ChatGPT/Claude/Gemini UI login, a production identity provider, or hosted account capacity.

To reproduce, use a private temporary directory with Node and OpenSSL available; the script does not run as part of the default test suite and needs the pinned packages installed there. The experiment only binds localhost. Keep temporary TLS private keys and generated credentials out of the repository:

```sh
repo="$PWD"
tmp="$(mktemp -d)"
chmod 700 "$tmp"
cp test/experiments/better-auth-account-qualification.mjs "$tmp/"
(
  cd "$tmp"
  printf '{"private":true,"type":"module"}\n' > package.json
  npm install --save-exact --ignore-scripts --no-audit --no-fund \
    better-auth@1.7.30 @better-auth/oauth-provider@1.7.30 undici@7.16.0
  openssl req -x509 -newkey rsa:2048 -nodes -keyout key.pem -out cert.pem \
    -days 1 -subj '/CN=openchess.example' -addext 'subjectAltName=DNS:openchess.example'
  chmod 600 key.pem cert.pem
  OPENCHESS_REPO="$repo" NODE_EXTRA_CA_CERTS="$tmp/cert.pem" \
    node better-auth-account-qualification.mjs
)
rm -rf "$tmp"
```

The final script reports nine Boolean phase results, not customer credentials, bearer tokens or user identities. All nine passed in the local isolated engineering experiment. A separate fixture exercised stale-profile-generation denial, management-only client binding, and streamed-export cleanup. Chromium 158 rendered the actual returned synthetic management page at 320/390/800 CSS pixels in light and dark themes with zero horizontal overflow and 44px controls. This is rendered local UI, not an actual connector login UI. This is an evidence-backed **candidate** external issuer path, still not public account activation or consumer-platform qualification.

## Bounded 100-game resource benchmark

Reproduce with `node scripts/benchmark-account-store.mjs 100`. The script generates deterministic legal 80-half-move-or-earlier games, with synthetic names/results/clocks, batches them through the actual private account import and analyzes the actual saved records. It excludes game generation time from import latency. No external data or credentials are used.

One measured Linux x64, Node 24.24.0 managed shared-host run (9 logical CPUs available):

| Measurement | Observed |
| --- | ---: |
| Games / legally replayed half-moves | 100 / 7,824 |
| Original PGN bytes / bounded batches | 198,628 / 5 |
| All imports, wall / CPU time | 570.65 ms / 630.61 CPU-ms |
| Account SQLite database after import | 495,616 bytes |
| Cold, balanced rapid/blitz report | 847.65 ms |
| Five warm reports, median (range) | 837.77 ms (813.02–1,022.07 ms) |
| Coverage | 100 games, 3,814 estimable clock moves |
| Report JSON / engine-measured positions | 43,499 bytes / 0 |
| Whole process peak RSS | 237,940,736 bytes (~227 MiB) |

The result is a deterministic synthetic resource experiment, **not** actual player behavior or a production concurrency/capacity estimate. Whole-process peak RSS includes fixture generation, runtime libraries, input collection, database, and report processing; it is not an incremental per-request memory requirement. Real provider latency, concurrent clients and Stockfish are excluded. The separately gated anonymous public-history job service and hosted pilot require their own capacity qualification.

### Read-only account views

The staged account MCP endpoint advertises separate, static `account-insights-v1` and `account-learning-v1` MCP Apps resources using the shared OpenChess visual assets. An authenticated profile, saved career/clock report, saved learning evidence or weekly plan can be rendered by a compatible host. The saved lesson viewer projects only the scoped, validated learning step; it never receives the sealed continuation. It displays read-only prompts, positions, choices, progress and feedback. Continue via the assistant's authorized account tools, which use the current record version, rather than by direct widget requests.

All account tools are marked model-only (`ui.visibility: ["model"]`, legacy `openai/widgetAccessible: false`), even when a write-authorized host invokes a tool whose result displays a widget. Account UI CSP allows no external connections, remote resources, frames or redirects. Resource reads return static HTML rather than private profile content; the authenticated tool result supplies the requested account data. The model/host already receives the authorized tool result, so a sandbox does not substitute for the operator's identity, consent or retention controls. Private aliases and free-text goals are not displayed by default in the profile card. No direct widget edits or OAuth credential access are enabled.

All user-facing tools have text/structured fallback. SDK discovery/resource tests establish that the resources, scoped tool metadata and read-only result contracts work locally; named consumer clients must still qualify the actual account OAuth and widget integration before public activation.

## Full saved-history acceptance: 20,000 games

Run `node scripts/benchmark-account-full-history.mjs 20000`. This tests the real account store, bounded batches, all-game aggregates, filter comparison, duplicate no-op, restart, tenant isolation, pagination and streaming export. The deterministic synthetic records have four legal half-moves (not long real player games), distinct headers and controlled clocks.

| Measurement | Observed on the local Node 24.24.0 run |
| --- | ---: |
| Saved games / legally checked half-moves | 20,000 / 80,000 |
| Database bytes | 16,195,584 |
| Import all batches | 7,540 ms |
| All matching aggregate totals | 119 ms |
| Two full time-class cohorts | 395 ms |
| Full totals plus 100 sampled detailed games | 140 ms |
| Stream all export records | 107 ms / 13,589,170 bytes |
| Process peak RSS | 152,100,864 bytes |

Full results, exact controlled clock totals, duplicate detection and cross-account recovery passed. This is not capacity for 20,000 long real games concurrently or evidence of public cloud throughput. The operator's physical byte budget still applies. The full-archive pipeline counts complete records without engine work, while detailed chess replay stays bounded. External public-game import/synchronization, hosted accounts and client-specific OAuth remain separate qualification gates.
