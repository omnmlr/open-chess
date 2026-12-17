# Use an existing domain and prepare Gemini verification

Use a dedicated hostname, for example `openchess.example.org`, only after its owner approves it. The DNS record is the only shared dependency. Point an otherwise unused **A** record at the dedicated OpenChess pilot IPv4 address; don't point it at a production load balancer, reverse proxy, or application. Leave the parent domain, nameservers, mail, wildcards, and existing records unchanged. Check A/AAAA/CNAME and nameserver responses before editing; a missing public record is not proof the label is available. Prefer DNS-only for the pilot so the existing direct TLS and request-limit assumptions hold. Coordinate with the parent app owner if any production cookies are scoped to the parent domain: don't enable a shared-domain deployment that would expose production cookies to this host.

Update the OpenChess [Caddy example](Caddyfile) site label and `OPENCHESS_CONSUMER_ORIGIN` to match the chosen hostname and follow the [AWS pilot runbook](aws/README.md) for inbound rules and service limits. Confirm public DNS and a valid publicly trusted TLS chain before sharing `https://YOUR_HOST/mcp`. Do not use a temporary IP or tunnel as the Gemini registration domain.

## Optional: Google Connected Apps

Keep this route off unless the operator has an eligible Google Connected Console project and is ready to verify it. [Google's instructions](https://developers.google.com/connected-apps/gpc/perform-the-steps#step_3_enter_your_mcp_endpoint_and_verify_domain_ownership) require the downloaded verification JSON at `/.well-known/google-connected-apps`, returning a direct HTTPS 200 without redirects. If Google already recognizes your verified domain or parent, you may not need this route.

Save and validate the exact Google-issued JSON as `/srv/openchess-verification/google-connected-apps.json`, in a directory writable only by an operator and readable by Caddy. The verification file is meant to be served publicly, but keep it out of Git and never place other credentials or files there. Add this block **inside the dedicated OpenChess site** alongside the existing handlers, not in the parent site's configuration:

```caddyfile
@google_connected_apps {
  path /.well-known/google-connected-apps
  method GET HEAD
}
handle @google_connected_apps {
  root * /srv/openchess-verification
  rewrite * /google-connected-apps.json
  header Content-Type "application/json"
  header Cache-Control "no-store"
  file_server
}
```

Validate and reload Caddy. From outside the host, check that `curl --fail --show-error --silent --dump-header - https://YOUR_HOST/.well-known/google-connected-apps` returns status 200, JSON content type and the exact downloaded JSON with its `verification_tokens` array. Do not use `-k` or follow redirects. Confirm the raw filename and sibling paths return 404, and rerun the `/mcp` Stockfish acceptance check. Then use Google's Verify domain step. Domain verification does not verify tool behavior, grant user access, or submit the app.

The current anonymous, stateless tools don't call external inference services or access private history. For the Google transport, use the shared Streamable HTTP endpoint and verify the supported negotiated version and actual tool calls in Google's console. Keep Android UI and region/account qualification separate. See [consumer integration gates](../../docs/consumer-chat.md).
