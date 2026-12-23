# Optional MCP relay

Use this service when an agent supports [MCP Streamable HTTP](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http) and cannot use Studio's site tools. The browser owns the mission, executes every analysis and enforces approvals. The relay sends calls to one approved tab and returns its results. Studio, WebMCP, model chat and the original stdio bridge work without it.

An administrator runs **one shared service** for multiple isolated rooms. Users need a browser and their existing agent. The LAN service works without a cloud account. The Cloudflare implementation is separate from Pages, has no public route by default and uses no site publishing credentials. No deployment is performed by the tests.

## Quick start for an administrator

From the repository root on the **service host**, use Node 24 and install the optional service libraries. The browser never downloads these dependencies. For a disconnected deployment, stage the service directory and dependencies from a trusted connected build machine. Include the generated JSON catalog. No npm command or remote model is needed at runtime.

```sh
npm install --prefix relay --no-save --no-package-lock --ignore-scripts --no-audit --no-fund ws@8.23.1 jose@6.3.1
node relay/build-catalog.mjs
node relay/issue.mjs http://127.0.0.1:8787 http://127.0.0.1:4173 60
```

Replace both origins with the real, exact origins, without trailing slashes. The first is the relay and the second is Studio. The last number is the authorization lifetime in minutes **from issuance**. On a LAN use, for example, `https://relay.lab.example` and `https://studio.lab.example`. The utility creates a random room ID and two files with exclusive creation.

- Rename `relay/ID.room.local.json` to `relay/rooms.local.json` for a new service, or add its entry to the existing `rooms` object. Each room keeps a different ID and unique token hashes. The relay reads this configuration at startup. Restart the service after changing it.
- Protect `relay/ID.credentials.local.json` with administrator-only filesystem permissions. Share its `url` with both parties, `tab` **only** with the Studio operator, and `agent` **only** with the designated MCP client via a secure secret channel. Remove the credentials file once distributed. Never put these values in URLs, source control, agent prompts, browser storage or logs. Serve only the Studio static output directory, never this repository or the relay directory.

Start with `node relay/lan.mjs`. Defaults are loopback, the configured HTTP port and a local `relay/grants.sqlite` revocation database. Keep the database private and persistent. For direct LAN TLS set `NEBULA_CERT` and `NEBULA_KEY` to certificate chain and private key paths and set `NEBULA_BIND` to the host's internal interface address. Alternatively terminate HTTPS at a trusted internal proxy and keep the service on loopback. An HTTPS origin with no local certificate defaults to port 8787 behind a proxy. `NEBULA_PORT` overrides the listener port. Preserve the original Host, Origin, Authorization, MCP and Nebula headers and WebSocket upgrade protocol headers. Disable caching, body logging and buffering of event streams. Never redirect the endpoint. Limit access at the network perimeter, enforce rate limits there and trust the internal CA in both browsers and clients. The service rejects HTTP outside loopback.

### Approve a tab

1. Open Studio directly at the configured origin and choose **Connect AI → Claude, Codex & other MCP clients**.
2. Enter the issued URL, for example `https://relay.lab.example/mcp/missionA`, and the **private tab token**. Pick the mode, grants, follow behavior and approval settings. Click **Authorize this tab**. Start the agent after Studio reports the connection. A room has one binding for its lifetime.
3. Configure the agent using the **same URL** and its **different** credential. Ask the agent to call `of_status` and `of_live`, then inspect the current revision, access and active mission before editing. Leave this tab open. Disconnect in Studio to revoke the room. Closing only an MCP client session leaves the operator's authorization in place until revoked or expired.

For disconnected sites allow the internal relay's HTTPS origin and the `relay` provider in site policy. A restrictive CSP needs both the HTTPS and corresponding WSS origins in `connect-src`. Use the same Studio build to generate the service catalog. Rebuild with `node relay/build-catalog.mjs` and restart after a registry change.

### Clients

[Codex](https://developers.openai.com/codex/mcp/) can read the agent token from a protected process environment variable, for example `NEBULA_AGENT_TOKEN`. Configure `~/.codex/config.toml` with the exact URL from the credentials file.

```toml
[mcp_servers.nebula]
url = "https://relay.lab.example/mcp/missionA"
bearer_token_env_var = "NEBULA_AGENT_TOKEN"
```

For [Claude Code](https://code.claude.com/docs/en/mcp) use a trusted project's `.mcp.json` with environment expansion. Keep the token out of the file.

```json
{
  "mcpServers": {
    "nebula": {
      "type": "http",
      "url": "https://relay.lab.example/mcp/missionA",
      "headers": { "Authorization": "Bearer ${NEBULA_AGENT_TOKEN}" }
    }
  }
}
```

Other MCP clients can use Streamable HTTP at the room URL with the same agent bearer scheme. Never configure the client with the `/tab` path. The WebSocket is private to Studio. Hosted clients cannot reach a private LAN by default. For disconnected use choose an agent running on that network.

### OAuth for hosted or managed clients

The optional [OAuth resource server](https://modelcontextprotocol.io/specification/latest/basic/authorization) uses an **existing** trusted OAuth 2.1 authorization server. The relay never handles passwords, performs client registration, fetches keys, or acts as an identity provider. Configure authorization code + PKCE, discovery and the client's supported registration mechanism at that server. Pin the exact issuer, authorized subject, client ID and public signing keys per room. Configure the full room URL as the resource audience. The service publishes `/.well-known/oauth-protected-resource/mcp/missionA` and advertises it in a bearer challenge.

For a hosted Claude connector, use an operator-approved, publicly reachable HTTPS endpoint with OAuth. Enter the full room URL in the custom connector dialog, authorize at the configured identity service, then verify the connector's `of_status` response against the tab. Claude Code users can run `claude mcp add --transport http nebula https://relay.lab.example/mcp/missionA` and sign in via `/mcp`. For Codex with OAuth omit the bearer setting and use `codex mcp login nebula`. Availability depends on client version, account, registration and network policy. A private bearer-only relay does not by itself provide hosted sign-in.

## Configuration

The LAN service accepts `NEBULA_RELAY` or `relay/rooms.local.json`. The Worker uses a private `NEBULA_RELAY` binding containing the same JSON. In the example below replace the descriptive token hashes with the generated fields. The HTTP origin and room path jointly identify the audience.

```json
{
  "origin": "https://relay.lab.example",
  "rooms": {
    "missionA": {
      "studio": "https://studio.lab.example",
      "tabHash": "generated tab SHA-256 in unpadded base64url",
      "agentHash": "generated agent SHA-256 in unpadded base64url",
      "expiresAt": "2027-01-01T12:00:00Z",
      "maxMinutes": 60,
      "maxGrants": ["read", "run", "write"],
      "requestsPerMinute": 120,
      "timeoutSeconds": 120
    }
  }
}
```

For OAuth, replace `agentHash` with an `oauth` object containing `issuer`, `subject`, `clientId` and `jwks` (an object with a `keys` array of the issuer's public RSA or EC keys). A room with both authentication methods enabled trusts either credential. Prefer one method for a single principal. Access tokens must be `at+jwt`, signed with RS256 or ES256, and include `iat`, `exp`, `iss`, `sub`, `client_id`, `aud` and the space-separated scope `nebula.mcp`. Rotate pinned keys deliberately, use short token lifetimes and issue fresh rooms after identity changes. There is no runtime token introspection. To revoke an issued JWT immediately for this workspace, disconnect Studio or disable its room.

`maxGrants` sets an upper bound, defaulting to read, write, run and export. The operator still chooses the actual grants, subject to Studio's site policy. The other limits in the example are defaults. Use a new room for each operator and trusted agent. Removing a room disables access. Changing its principal or allowed grants invalidates an existing binding. Do not recycle room IDs.

### Cloudflare implementation

`relay/wrangler.jsonc` declares a dedicated Worker and one SQLite-backed Durable Object per room with a WebSocket hibernation handler. The custom build runs `node build-catalog.mjs` from the relay directory. Set a separate Worker secret named `NEBULA_RELAY` only when the administrator is ready for this optional service. Configure a dedicated hostname matching `origin` before public use. Leave this configuration out of static site deployment. The [Durable Objects usage limits and pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/) apply. Hibernation and per-room admission limits reduce routine load but cannot impose a billing cap or absorb arbitrary inbound traffic.

## Transport and recovery

- Studio requests a 12-second upgrade ticket at `POST /mcp/ID/tab`. Its bearer, random in-memory resume proof, grants and catalog digest travel only in request headers. The tab accepts no redirects. Upgrade the same path with protocols `nebula.v1` and `ticket.<ticket>`. Only the first protocol is acknowledged. Origin is mandatory and exact. WebSocket calls carry an opaque ticket, name, arguments, optional request key and progress flag. Responses, progress and cancellation correlate only to that ticket. No agent bearer goes to the tab.
- MCP POST uses the [2026-07-28 binding](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http) with per-request metadata and matching headers, or a 2025-11-25, 2025-06-18 or 2025-03-26 initialize handshake with an independent session ID. Tool discovery respects grants. Resource discovery exposes only registry documentation. Tool results include text and structured JSON. SSE carries request-specific progress and completion. A client can close a response stream to cancel. Legacy notifications and session DELETE are scoped to their own session. GET returns 405. The tool set is fixed for a binding. No persistent subscription, resumable event log or server-initiated sampling is advertised.
- Transport budgets are 2 MiB per incoming JSON request and tab response, 4 MiB total in-flight request bodies, four simultaneous request decoders, eight active calls and eight legacy sessions per room. Use smaller result pages or `of_stream` for large data. Close legacy sessions via DELETE. Quotas never block operator revocation.
- A broken socket aborts in-flight work. The same tab retries briefly with its in-memory proof and unchanged grants within a 30-second grace period. Previously dispatched edits are **never automatically replayed**. Inspect `of_status` before continuing. For edits supply a unique `_meta["com.nebulaspacesystems/requestKey"]` and the current revision. On intentional disconnect the browser sends both WebSocket revocation and an authenticated DELETE. Expiration and lost-connection handling cover abrupt exits.
- The relay sees arguments and replies in transit. Trust the service host and selected agent with approved mission data. SQLite persists only binding metadata, expiry, upgrade ticket hashes, quotas and MCP session state. It never saves mission payloads or raw tab and agent bearer credentials. Protect database backups and purge retired records only once their room configuration is removed. Keep secrets and request or response bodies out of proxy, browser and service logs.

If connection fails, check the exact Studio origin and approved site policy, TLS trust, network access, OPTIONS handling, unmodified upgrade headers and host. HTTP 401 indicates a credential issue. A 403 can indicate an origin or grant mismatch. A 409 means the room belongs to another tab, 410 means revoked or expired, and 412 means the relay catalog differs from Studio. A 429 means wait for capacity. A 503 means authorize or reconnect Studio first.

## Local verification

Install the reference MCP SDK under `.orbital-cache/mcp-check` as described in [the bridge guide](../BRIDGE.md). For the Worker test use the repository's existing `hosting/tools` dev dependencies and Node 24. Run `node --max-old-space-size=192 tests/relay.integration.mjs` or add `--lan-only` to omit workerd. All requests target disposable loopback servers. The suite uses simulated browser origin headers with the real Studio session API, an actual WebSocket client and the reference MCP SDK. It validates both transports, resource and tool discovery, modern header checks, mission editing, replay protection, stale revisions, grant filtering, cross-room isolation, revocation, signed test JWTs, interruption, progress, cancellation and capacity limits. External account login, a real issuer, public Cloudflare routing, hosted Claude, Codex desktop and a physical disconnected LAN remain separate acceptance checks.
