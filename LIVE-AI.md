# Live AI collaboration roadmap

This records the original local development campaign. See [browser site tools](docs/agent-platform/README.md#browser-site-tools) and [the current audit](docs/agent-platform/MCP-COVERAGE.md) for the subsequent release checks. Preserve the static site, desktop bridge, SDKs, real browser workers, project formats, selective branch review and memory protections. Test browsers one at a time through validation/guarded_graphics.py.

## Architecture and acceptance

Studio owns the current mission and view. The existing versioned automation session, registry, schema validators, jobs, worker queue and review pane are shared by all transports. Never let a remote model run JavaScript. Keep the bridge and isolated recovery workflow usable without network AI. A provider connection permits the chosen endpoint to see returned data. A cloud-hosted client cannot reach a private network simply because its user can.

1. [x] **Live state**. Bind the session to Studio, track operator mutations and selections, guard transactions and retain Independent Study. Accept when Observe cannot write, a committed edit is visible without importing and stale revisions fail. Verify independent copy and selective merge.
2. [x] **Site tools**, after 1. Register permitted typed tools from the registry using WebMCP on compatible secure pages. Revoke on close. Exercise registration, dispatch, errors, cancellation and unsupported browser fallback.
3. [x] **Connect AI**, after 1–2 and in parallel with 6/8. Separate browser agents, remote MCP, existing model servers, network agents and advanced local bridge. Verify explicit grants, origin, agent-specific launch/setup, failure and reconnect. Never report agent attachment from a launch link.
4. [x] **Follow**, after 1. Reuse Studio's views, commands and results for selection, timeline, layers, maps, cameras, coverage, reports, plots, tables and dashboards. Verify follow off preserves human control. Compare displayed and computed results.
5. [x] **Operator control**, after 1, 3–4. Surface edits, conflicts, objectives, jobs, previews, errors and history. Test concurrent work, pause, cancel, undo, revoke, recovery and no automatic reauthorization.
6. [x] **Chat**, after 1/9. Stream typed tool use through Ollama, OpenAI-compatible services including LM Studio/vLLM, and supported network agent protocols. Exercise multi-step study, errors, context limits, cancellation, endpoint isolation and malformed tool inputs.
7. [x] **Disconnected bundle**, after policy contract. Package local assets and versioned data packs. Verify updates, freshness, internal AI access, no external requests, offline launch and no account requirement. Distinguish optional data from distributed content.
8. [x] **Optional relay**, after 1/9. Use Streamable HTTP to authenticated, expiring per-tab WebSocket sessions for Cloudflare or a LAN. Exercise real protocol requests, two-room isolation, reconnect, expiration, quota and revocation. No required relay for static use.
9. [x] **Administration**, before exposing connectors. Enforce role and grant ceilings, data sharing, endpoint/credentials, exports and audit retention. Test denial on bypass and credential handling.
10. [x] **Compatibility**, after 1–9. Verify setup diagnostics in the GUI and guide. Run guarded browser mission, concurrent edit, recovery, offline LAN and numerical parity checks. Record tested clients separately from simulated services.

## Reference points

- [Site tools](https://learn.chatgpt.com/docs/webmcp), [WebMCP changes](https://developer.chrome.com/docs/ai/webmcp/updates), [Codex launch commands](https://learn.chatgpt.com/docs/app/commands)
- [Codex MCP](https://learn.chatgpt.com/docs/extend/mcp?surface=cli), [Claude Code MCP](https://code.claude.com/docs/en/mcp), [Claude remote connectors](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp)
- [Ollama tools](https://docs.ollama.com/capabilities/tool-calling), [Cloudflare WebSockets](https://developers.cloudflare.com/durable-objects/best-practices/websockets/)

## Work log

- Baseline inspected. Existing pairing creates an isolated session with browser analysis, scoped calls, recovery, job monitoring and review. Studio currently imports a copy separately. Preserve that behavior as an explicit mode.
- Implemented all ten local deliverables. The checked items refer to the implementations and local acceptance cases below. See [Connect AI](CONNECT-AI.md) for setup and the external verification limits before planning a release.

## Verification record · 23 December 2026

| Phase | Evidence | Result |
| --- | --- | --- |
| 1, 4, 5 | [Live Studio test](tests/agent-live.browser.mjs), [race and policy tests](tests/agent-live.test.mjs) | The real bridge created a mission and displayed a station, map, globe, timeline, coverage, plots and dashboard. A GUI readout agreed with the returned numeric row within 0.0001°. Clicking a timestamp moved the mission clock. Follow off protected the viewer. A human draft blocked agent undo and a human edit invalidated it. A delayed command could not overwrite an operator change. Observe refused writes. |
| 2, 3 | [Connection exercise](tests/agent-connect.browser.mjs), [WebMCP adapter tests](tests/agent-live.test.mjs) | Verified registration with a simulated host, grant filtering, dispatch, input checks, cancellation, partial registration cleanup and revocation. This Chromium build lacked native WebMCP. The UI showed its alternative paths. [Panel screenshot](docs/agent-platform/connect-ai.png). |
| 4, 5 | [Live mission](docs/agent-platform/live-mission.png), [coverage](docs/agent-platform/live-coverage.png), [two-tab review](tests/automation-review.browser.mjs) | Layer configuration, a saved report style with Follow disabled, undo and redo, two independent branches, operator approval and rejection, narrower grants, verified preview and portable reopen passed. Presentation uses paged results. Coverage can require a separate cached Studio map calculation. |
| 5 | [Reload](tests/automation-recovery.browser.mjs), [workflow](tests/automation-flow-graph.browser.mjs) | A study resumed after 4 cases and matched all 60 fresh rows. A paused sweep restored with new credentials and matched Studio at 361, 181 and 121 samples. No credential restoration. |
| 6 | [Provider tests](tests/ai-providers.test.mjs), [chat exercise](docs/agent-platform/online-chat.png) | 16 fixture tests. The Ollama-protocol HTTP fixture drove live mission creation, station insertion and selection in four streaming replies. Five J2 states agreed with direct Studio screening. Compatibility streams covered OpenAI-style providers and Agent2Agent. No inference engine was run. |
| 7 | [Disconnected hosting](DISCONNECTED.md), [browser](tests/disconnected.browser.mjs), [pack tests](tests/disconnected.test.mjs) | Replayed local EOP and solar weather, loaded sky and Studio, verified local relief and WASM, refused missing worker policy, streamed an approved loopback model response. No unexpected external traffic or requests reached the unauthorized listener. Exported, imported and verified a separate data pack. |
| 8, 9 | [Relay](relay/README.md), [integration tests](tests/relay.integration.mjs), [Codex HTTP test](tests/codex-relay.mjs) | 9 relay cases passed on loopback and local workerd. Real SDK discovery and calls, isolation, scopes, replay denial, cancellation, quotas, expiry, test OAuth tokens and reconnect passed. Codex app-server discovered 48 authorized tools over the LAN HTTP endpoint. It read the live station and previewed a rename. The operator approved it and Studio showed the new name. |
| 9, 10 | [Admin restrictions](public/agent-policy.mjs), [provider guide](AI-PROVIDERS.md), [public candidate](tests/hosted-mcp.browser.mjs) | Origin and redirect controls, role ceilings, session credentials, read-only grants and bounded audit passed. The terminal test used disposable Codex homes and direct tool calls without an AI model turn. Native interfaces that require separate credentials were excluded. |

### Regression and packaging

- The selected 32-file regression suite passed **188/188** cases with a 256 MiB JS heap and sequential scheduling, including the new provider, policy, disconnected, imagery and static checks. The optional relay suite passed **9/9**. TypeScript declaration drift and strict compilation checks passed. SDK tests passed **4/4** for TypeScript and preflight, **3/3** for Python.
- The public candidate passed local release checks for 1,152 files, 125 models and 50 archive members. Codex discovered the packaged skill and 52 tools on the optional bridge. Coastal coverage and APNG, geosynchronous statistics and 120 existing GMAT gates, a high-latitude clearance and epoch violation case, and a 361-sample report with CSV and Studio handoff passed. The refined high-latitude minimum agreed within 10 m. This reran stored reference gates without installing a new GMAT or STK instance.
- Windows browser suites ran sequentially through the existing memory guard. The largest observed private job footprint in this validation was about 1.47 GiB. This is a synthetic test measurement. Hardware stress tests remain deferred.
- The final disconnected site in `output/Nebula-Disconnected` verified 1,167 files and 398,566,951 bytes before the checksum manifest. Manifest SHA-256 `b938a239af23de84c039fd9a802f76e809be7f0d19aece42754a78b66b02f1dc`. Verified all 1,168 entries in `output/Nebula-Disconnected.zip`, including the manifest. ZIP SHA-256 `9a874d43ad3a0aa2d8717f61b63cc955416ca212919eed558f4daa6b0d0b8675`. The default archive grants no LAN origins. Rebuild with an approved policy for internal services.

### Reproduction

Run the regular static build before the asset parity check. Build the public candidate locally with the repository's documented release settings before the hosted client test. The optional integrations need the local dependencies described in [the relay guide](relay/README.md). Use a fresh output directory when rebuilding a verified offline site.

```powershell
node sdk/generate.mjs --check
node --max-old-space-size=256 --test --test-concurrency=1 tests/agent-live.test.mjs tests/ai-providers.test.mjs tests/disconnected.test.mjs
node --max-old-space-size=192 tests/relay.integration.mjs
$env:NEBULA_VERIFY_SCHEMA='yes'
node tests/agent-live.browser.mjs
$env:NEBULA_RELAY_CODEX='yes'
node tests/agent-connect.browser.mjs
$env:NEBULA_AGENT_MISSIONS='yes'
node tests/hosted-mcp.browser.mjs
node tests/automation-review.browser.mjs
node tests/automation-recovery.browser.mjs
node tests/automation-flow-graph.browser.mjs
$env:NSS_BUNDLE='output/Nebula-Disconnected'
node tests/disconnected.browser.mjs
```

### Verification limits

The original local exercise excluded deployment, public endpoints, paid services, externally hosted inference, native ChatGPT site tools, Claude and Claude Code, actual model servers, a live OAuth issuer, production Cloudflare, Caddy and a second physical machine on a disconnected LAN. Loopback tests exercise actual HTTP and WebSocket transports. They cannot establish certificate trust, firewall behavior, deployment-specific CORS, inference quality or data retention by a service. Reference clouds and historical environment tables are dated snapshots. Regional imagery and updated mission data must be supplied separately.
