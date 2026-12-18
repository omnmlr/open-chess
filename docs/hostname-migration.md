# Future independent hostname migration

**Status: planning only, Dec 18, 2026.** The owner is securing a separate
personal developer domain, ideally `omnmlr.me`. The proposed future endpoint,
if secured and authorized, is `https://openchess.omnmlr.me/mcp`. It is not a
verified or active endpoint. Do not register a domain, query a registrar account,
add records, issue a certificate, or configure SpiderzAI's DNS for this work.
Leave the existing authorized limited IP preview unchanged until the owner
confirms the new domain and DNS access.

The [tested-configuration operator cutover runbook](hostname-cutover-runbook.md)
contains the exact DNS record, offline staging artifacts, isolated Certbot
renewal, dual-route testing and rollback commands. It is not yet activated.

## Pre-migration checks

- Confirm the owner's exact hostname and DNS control (not just a public DNS
  response). Check parent-zone policy and that the label does not already
  serve another project.
- Confirm the existing isolated AWS instance, its actual current public
  address, service and budget actions. No new instance, IP allocation,
  managed certificate service, load balancer, paid domain or credit purchase
  is authorized by this plan.
- Qualify the pinned candidate privately and retain the existing release,
  configuration, encrypted data and rollback path. The anonymous pilot does
  not expose hosted accounts; that separate gate remains independent.
- Use an authorized free public TLS certificate and its existing compatible
  renewal method. Do not disable certificate validation, weaken CORS/Host
  protections, or expose arbitrary paths.

## Reversible migration, only after the owner secures the domain

1. Add only the requested new hostname's DNS record to the verified existing
   preview IP. Preserve all other records. Verify normal public DNS resolution
   from more than one permitted network, including that unexpected AAAA or
   CNAME records do not conflict.
2. Preserve the working IP certificate and route. Prepare a parallel
   new-host-only HTTP ACME challenge path rooted at the existing isolated
   challenge directory; other unauthenticated HTTP routes remain denied.
   Use the supported webroot renewal method after DNS propagates. Validate
   the new hostname certificate, ownership and expiry using normal TLS
   verification. Do not issue prematurely.
3. Configure a parallel Caddy HTTPS hostname route for exactly `/mcp`, POST
   only, strict request body and upstream time limits, no public health or
   account route. Retain existing upstream loopback binding, header stripping
   for anonymous MCP, no access logging, traffic cap, engine quota, service
   isolation and monthly spending safeguards. Validate configuration before
   a controlled reload, and use the exact new primary origin with the old
   already-approved IP as an explicit alternate origin:
   `OPENCHESS_CONSUMER_ORIGIN=https://YOUR_CONFIRMED_HOST`,
   `OPENCHESS_CONSUMER_ALTERNATE_ORIGINS=https://CURRENT_APPROVED_IP`.
   Do not use a wildcard origin. The code admits no unrelated hosts.
4. Probe normal TLS hostname verification, GET 405 / POST protocol
   initialization, notification acknowledgment, tool discovery, evidence-only
   analysis, explicit UI and invalid Host/Origin refusal. Verify both approved
   origins independently, and a genuine named eligible host if access permits.
   A loopback or same-instance public-address test is not independent external
   qualification. Do not bypass a managed network's certificate check.
5. Monitor service health, actual memory/traffic/spend limits and renewal
   timer. Update the public privacy notice and operator-supplied installation
   address **only once the new route has genuinely passed qualification**.
   Keep the older authorized endpoint for users until retirement is deliberately
   approved. If any check fails, revert the staged configuration and restart
   the exact previous release/route; preserve user data and cert renewal.

## Public setup cutover, separate from hostname testing

After the new route has been qualified and the owner explicitly authorizes public
access, update the setup manifest's endpoint, `stage`, `publicRelease` and notice
in one reviewed change with README, INSTALL, both address examples in the
assistant guide and the native setup reference. Remove the actual invitation
notice only at that point; the guide's conditional preview instructions remain
useful. Update the privacy and hosting statements to the actual new state, use
durable default-branch documentation URLs in the public setup card, and verify
those links after merging. The onboarding documentation test checks the exact
manifest endpoint in every address-bearing entry point and asserts that the
invitation notice is displayed if and only if the current stage is preview. Run
it and independently repeat a real external connector call before distribution.
Do not mark all consumer accounts compatible from one successful account.

This plan does not authorize a public announcement, app-directory submission,
new spending, hosted-account activation or change to other projects. The
candidate's alternate-origin validation is implemented and tested independently
of DNS; the hostname and TLS steps remain deliberately blocked until ownership.
