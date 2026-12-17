# OpenChess AWS pilot

**Do not execute or provision this template without approval.** It creates a dedicated
VPC and one continuously billable host, disk and IPv4, even with ingress disabled.
It does not change an existing VPC or touch GitBall or SpiderzAI. It does not install
software, authorize external testing, or publish an app.

## Limited operator pilot — 17 December 2026

An isolated ARM64 pilot was provisioned in Stockholm (`eu-north-1`) using this
template. This is **not a public assistant-directory release**. The owner has
the temporary HTTPS IP endpoint for authorized connector testing. The intended
domain's DNS access and independent external/named-client qualification remain
unverified.

The deployed configuration uses the official Ubuntu ARM64 image, pinned
Node.js 22.24.0, verified Stockfish 19 archive checksum, a single t4g.micro
with Standard CPU credits, encrypted 12 GB gp3 storage, one static IPv4, and
no SSH or public MCP backend port. Caddy proxies only POST /mcp over TLS;
the direct health and administrative routes are not exposed. The HTTPS IP
certificate is publicly issued by Let's Encrypt, with twice-daily renewal
checks. The backend service is limited to 500 MiB, one CPU and 32 tasks;
the reverse proxy to 128 MiB and half a CPU; total host egress is shaped to
256 kbit/s. The global engine admission rate is five per minute, and there
is no hosted position cache.

The existing acceptance workflow passed twice through the real TLS proxy via
loopback, including Stockfish known-mate verification, completed game review,
concurrency rejection and training moves across fresh connections; the second
run followed a service restart. An external managed environment could not
validate the IP certificate through its egress proxy; these results therefore
do not certify an external client or Gemini compatibility.

At 730 hours, current Stockholm list pricing implies approximately $10.93
gross monthly before taxes and additional transfer charges. Budgets and
instance stop actions were configured; they are not guaranteed spending caps.
The separate tagged-cost budget requires active cost allocation tagging.
Do not assume that instance stop removes disk or IPv4 charges.

## Proposed order of operations

1. Confirm the AWS account, region (estimate: us-east-1), exact credit expiry and
   covered products in Billing → Credits. Never paste IAM keys in chat. Have the
   owner use the console or approve a short-lived federated role with access to the
   approved stack. Do not attach an administrator policy to the instance. Use an
   independently scoped Session Manager operator identity after launch; no port 22.
   The stack uses the [session-only instance profile](https://docs.aws.amazon.com/systems-manager/latest/userguide/getting-started-create-iam-instance-profile.html),
   not the broad SSM managed instance policy. Review the role before acknowledging
   `CAPABILITY_IAM`; require an agent version that uses `ssmmessages`.
2. Set up notifications before creating the host. Create a gross-cost budget excluding
   credits with actual alerts at $8/$12/$15 and forecast alert at $15. Also track net
   charges and the credit expiry. Budgets lag and are **not** a spending ceiling.
   Review existing account commitments and whether tagging/reporting can isolate this
   pilot. Schedule teardown or renewal before expiry; do not rely on the alert alone.
3. Verify the pinned official non-Pro Canonical Ubuntu Server 24.04 LTS ARM64 image and its root device
   (/dev/sda1 in this template), free OS memory and Session Manager availability.
   Resolve and pin the official AMI ID for the chosen region using
   `/aws/service/canonical/ubuntu/server/24.04/stable/current/arm64/hvm/ebs-gp3/ami-id`;
   verify owner, architecture and device from DescribeImages. This Stockfish build
   requires GLIBC_2.35; AL2023 uses 2.34, so don’t substitute it.
   Check the AWS CloudFormation change set and estimated pricing before execution.
   No user data downloads or runs packages automatically. Keep public ingress closed
   initially. This uses an attached static IPv4 (not a second auto-assigned IP).
   CloudFormation launch-template changes can replace the instance and its root
   disk, with a brief second-instance charge. Keep the host stateless and
   rehearse setup/rollback before changing the AMI or instance type.
4. Via the approved operator session, install pinned Node.js 22.16+ and pinned Caddy.
   The security group allows outbound TCP 443 only; use official HTTPS package
   sources (Ubuntu Ports for ARM64) and keep package signature validation enabled.
   Verify the official Stockfish 19 ARM64 universal archive SHA-256
   `fe26cfd1d9db4c8af3d21e24d9ff34cacb31c1f940085a7583da11796f2bac01` from the
   [official release](https://github.com/official-stockfish/Stockfish/releases/tag/sf_19),
   then run UCI and a known-mate check on the actual host. Keep upstream GPL notices
   and corresponding-source obligations if distributing an engine/container image.
   Install dependencies from the lockfile. Keep code and engine read-only to the
   service user. Start one worker with five engine admissions per minute initially
   (`OPENCHESS_CONSUMER_REVIEWS_PER_MINUTE=5`) via the parent directory’s systemd unit; leave no engine
   or application listener open to the internet. Cap journald retention; don't
   log bodies or PGNs, or enable paid log shipping by default.
5. Configure the public origin and Caddy only for the approved endpoint. Prefer a
   stable subdomain of a domain the owner already controls (no purchase and no
   Route 53 requirement). With no domain, the stable IPv4 plus a trusted six-day
   Let's Encrypt IP certificate is a **transport pilot**, not a verified app
   publishing address. Use staging first, then a daily automated renewal check
   and successful-renewal Caddy reload; alarm if expiry is under 48 hours. The
   example Caddyfile uses ordinary hostname automation; do not copy it unchanged
   for an IP literal (Caddy can otherwise use a local CA). Use Certbot 5.4+ with
   the shortlived profile and a dedicated HTTP-01 webroot, configure Caddy with
   the issued full chain/key, make the key readable only to its service, and
   verify renewal and reload against the staging CA before production use.
   HTTP-01 needs separately authorized TCP 80 open; leave the MCP backend and
   TLS listener stopped until a trusted certificate is ready. Check
   normal browser trust and the actual connector before treating it as accepted.
6. With separate public test authorization, enable public ports 80/443 and verify
   the TCP/TLS route, external MCP tool/resource discovery and two real Stockfish
   operations. Verify 8787 and SSH are not externally reachable; verify the
   public surface does not expose origin health/admin paths, and review load and
   log/no-PGN checks. Check an actual ChatGPT workspace connection on web before
   calling this a ChatGPT pilot. Record Android and Free tests separately; a browser
   fixture does not qualify either. Do not submit the pilot's IP URL for review. For the approved production DNS
   host, expose a token-only GET at the exact `/.well-known/openai-apps-challenge`
   route before the Caddy catch-all 404, verify from outside against the exact MCP
   hostname, then follow the publisher portal's guidance on token retention.
7. Watch basic EC2 CPUUtilization, CPUCreditBalance, StatusCheckFailed and network;
   inspect host available memory, service cgroup RSS/limits, disk, engine saturation,
   observed latency and renewals from the operator session. No CloudWatch
   custom agent metrics or paid alarms enabled automatically. With Standard CPU
   credits, a depleted host slows down rather than buying surplus CPU. If a
   single active game overwhelms the host with a low credit balance, reduce search
   budgets/traffic or stop; price a larger dedicated host before resizing.
8. To pause external access, disable ingress and verify reachability stops. To stop
   recurring costs delete the stack and verify the instance, EBS and IPv4 are gone.
   A stopped instance alone does not remove IPv4 or EBS charges.

## Cost and isolation

At 730 hours, us-east-1 Linux t4g.micro: $6.13 compute, $3.65 for one public IPv4 and
$0.96 for 12 GB gp3, about **$10.74/month gross**. Estimate excludes tax, account-wide
data transfer overages, snapshots, monitoring and other optional extras. Data
transfer allowances are account-wide, not reserved for this app. Credit eligibility
and expiry have not been checked in the owner's account. The template adds neither
a load balancer, NAT, paid observability service nor an additional data store.

One micro is not sized for both products. If GitBall is considered later, first
coordinate with Mira, then measure both workloads. Each would have independent
deployments, service users, container/process quotas, secrets and data mounts;
neither would have access to the other's container socket or metadata credentials.
Prefer separate hosts if the apps' trust boundaries or availability needs differ.

Pricing: [EC2](https://aws.amazon.com/ec2/pricing/on-demand/), [IPv4](https://aws.amazon.com/vpc/pricing/),
[gp3](https://aws.amazon.com/ebs/pricing/), [budgets](https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-managing-costs.html),
[short-lived IP certificates](https://letsencrypt.org/2026/03/11/shorter-certs-certbot/),
[OpenAI submission](https://developers.openai.com/plugins/deploy/submission).

## Read-only account preflight

From [AWS CloudShell](https://docs.aws.amazon.com/cloudshell/latest/userguide/working-with-aws-cli.html)
or a machine with an authorized temporary AWS CLI session, run:

```sh
bash examples/consumer-hosting/aws/preflight.sh EXPECTED_12_DIGIT_AWS_ACCOUNT_ID
```

Replace the placeholder locally with the intended account ID. Required reads:
STS caller identity, the Canonical public SSM parameter, EC2 image describe,
and CloudFormation template validation. The check stops on an unexpected
account or AMI and does not create a stack, execute a change set, change
billing, or expose any port. Verify applicable credits and expiry date in
Billing separately; the script does not guess billing coverage. Do not
share passwords, authorization codes, AWS keys, or session tokens. For a
separate operator, use a scoped [IAM Identity Center session](https://docs.aws.amazon.com/cli/latest/userguide/cli-configure-sso.html)
when already configured, rather than adding long-lived keys.

## Verify the authorized HTTPS pilot

From a separate operator machine with Node 22.16+ and the repository's
locked dependencies, test only the endpoint you control and have approved:

```sh
npm ci --ignore-scripts
node scripts/check-consumer-https.mjs --authorized-test https://APPROVED_HOST/mcp
```

Run once after a quiet minute so the five-admissions-per-minute pilot can
serve up to five engine requests. The script uses normal certificate
validation, does not follow redirects, sends only synthetic chess inputs
and runs no writes or scans. It verifies routing (no public /healthz and
POST-only MCP), tool and board-resource discovery, refusal without
permission, completed game replay, two concurrent known-mate requests and
legal training play reconstructed over a fresh connection. At least one
parallel request must produce a correct Stockfish result; the other may
return the engine-limit response. If both succeed, the concurrency policy
was not necessarily exercised because the searches may have serialized.

The JSON receipt is transport and engine evidence, not proof of provider UI,
rate-limit exhaustion or sustained capacity. Check systemd resource ceilings,
imposed rate limits, no public engine/admin listeners and absence of PGN in
operator logs separately. To qualify service recovery, repeat the acceptance
once the operator has deliberately restarted the service and allowed its
budget to refill. Test each named client separately with synthetic inputs.
