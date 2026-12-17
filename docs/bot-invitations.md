# Opt-in Lichess BOT invitations

This low-level boundary targets [Lichess API 2.0.187 at
667a6a2](https://github.com/lichess-org/api/tree/667a6a21238f0950179a581774623ab77c044cdc/doc/specs).
Use it only between two explicitly approved existing BOT accounts under
[Lichess fair play](https://lichess.org/page/fair-play). It does not upgrade an
account, accept arbitrary incoming challenges, start a sign-in, submit a
move, or repeatedly watch an account.

## Intended operator wiring

1. `prepareBotInvitation` produces an exact, normalized intent and a stable
   digest for the operator's preview. The intent identifies the operation,
   account, opponent, standard unrated rules, clock and explicit
   **challenger's** color. Accept also pins the exact eight-character incoming
   challenge ID. The fresh operation ID separates genuinely new approvals.
   It is not a bearer token.
2. Obtain approval outside the adapter and bind it to the digest. Use
   `createLichessBotHttp().verifyBotAccounts` as the injected preflight, which
   proves the bearer belongs to the expected BOT with exact `bot:play` scope
   and verifies the other BOT using its public account. The receiver uses
   its own bearer and separately authorizes acceptance. Never transfer a
   token or participation credential between assistants or store one in the
   journal.
3. The injected `claimDispatch({intent,digest,dispatchKey,signal})` must make
   a **single durable atomic** claim against previously authorized intent and
   return literal `true` only when dispatch is allowed. No bearer is included
   in the claim. Reserve acceptance by fixed receiver+challenge identity,
   even when someone supplies a different operation ID. Preserve uncertainty
   across restarts.
4. Call `createInvitation` or `acceptInvitation` with the approved intent
   and digest. The former sends one directed timed creation request with
   explicit `rated=false`, `variant=standard`, `color`, and both clock
   settings. It does not use keep-alive; Lichess documents that such realtime
   challenges expire after about 20 seconds if not accepted. The latter
   makes one bounded authenticated event-stream read, requires the exact
   directed incoming **created** challenge and BOT-compatibility evidence,
   and dispatches at most once while that evidence is fresh. Opening the
   provider event stream can close a previous stream with the same token;
   include that in the receiver's approval.
5. Only return safe IDs and statuses. A provider 200 `{ok:true}` acknowledges
   the accept request; it does not verify that an intended game has started.
   Verify the same game ID with the separate authenticated game observer,
   exact players, standard unrated board and expected seats/clock. A directed
   challenge is not a promise of privacy or unlisted visibility.

## No retry on ambiguous writes

`refused` signifies no adapter POST was attempted. `uncertain` is a dispatched
operation whose exact effect could not be proved, including HTTP errors,
timeouts, malformed/partial responses and cancellations after dispatch.
Do not blindly re-create or re-accept. Reconcile against positive provider
state and the saved authorization rather than interpreting absence as proof
that nothing happened.

The [pinned Lila controller at 3aaef3f](https://github.com/lichess-org/lila/blob/3aaef3f7d00445fe99238ddf616318cd96fc1a23/app/controllers/Challenge.scala)
can route missing or already-accepted IDs through rematch logic. The fresh
exact event, expiration and one-dispatch boundary prevent deliberate stale
or duplicate accepts; the API has no conditional accept, so they cannot
rule out a race between proof and server receipt. If the owner cannot accept
that residual concurrency risk, use a separately authorized provider client
and verify the already-existing BOT game instead.

These primitives were exercised only against injected offline fixtures. No
real challenge, acceptance, account upgrade, or live play was attempted.
