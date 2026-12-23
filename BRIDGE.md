# Use an AI client with a Nebula Space Systems tab

The [bridge](bridge.mjs) is a local MCP server launched by the client over standard input and output. A single Studio tab pairs with that process and runs the commands. No development SDK, package install or LAN port change is required to use the bridge. The browser owns the permission checks, workspace, jobs and analytical calculations.

**Privacy.** Choose a trusted local MCP client. A client can retain messages or forward them to its model provider. Even a read grant can reveal locations, object properties and measurement data in a copied project. Use a new empty scenario for a first trial. Only authorize private inputs for a client allowed to receive them. Local transport cannot enforce the client’s retention or downstream network policy.

## Hosted Studio with Codex

Open [AI session](https://www.nebulaspacesystems.com/?mode=analysis&tool=agent) on the same computer as your local agent. This link delays 3D graphics until you open a project. You can also use **AI session** in an existing Studio tab. Use the exact `www` address.

1. Expand **Set up Codex or another MCP client**. Save the [standalone bridge](https://www.nebulaspacesystems.com/nebula-mcp.mjs) to a permanent folder. Review it and compare its SHA-256 with the [release checksum](https://www.nebulaspacesystems.com/nebula-mcp.sha256). In PowerShell use `Get-FileHash .\nebula-mcp.mjs`. This checks the download against the site, without independently authenticating the publisher.
2. With Node.js 22.18 or newer installed, register the bridge once using its actual absolute path.

```sh
codex mcp add nebula -- node "/absolute/path/to/nebula-mcp.mjs" --port 0
```

3. Start a fresh Codex session. Ask it to call `orbital_pairing`. Check the returned origin is `https://www.nebulaspacesystems.com`. Enter the port and code in Studio, choose access and connect. Allow local network access for this site if prompted. Keep the tab and agent session open.
4. For a first test, grant read access to an empty workspace and ask “Call of_status and list available examples.” For a study, allow editing and running. Grant export only when needed. Try “Build the Look angle report example, preview the changes, commit them, run the report and summarize its samples.” Choose **Open copy in Studio** to review it. See the permissions and disconnect instructions below.

The downloadable file includes public tool schemas. Replace it with the reviewed current download when updating. Remove the registration with `codex mcp remove nebula`. If using a repository checkout instead, substitute `bridge.mjs` and append `--origin https://www.nebulaspacesystems.com`. For a different stdio client use the same Node arguments. A cloud-only agent without a connection to your computer's loopback interface cannot pair this way. The website has no public MCP endpoint.

## Local installation

1. Start Nebula Space Systems normally and open [Studio on this computer](http://127.0.0.1:4173/?mode=analysis). This feature uses numeric loopback. The normal LAN viewer continues to work separately.
2. Configure a **stdio** server in the MCP client. Use Node 22.18 or a compatible release. The server command is `node` and its first argument is the absolute path to `bridge.mjs`. The following example is for clients that use an `mcpServers` configuration object. A client with a different configuration format needs the same command and arguments.

```json
{
  "mcpServers": {
    "orbital-field": {
      "command": "node",
      "args": ["/absolute/path/to/orbital-field/bridge.mjs", "--port", "0"]
    }
  }
}
```

3. Let the local MCP client launch the process. Ask it to call `orbital_pairing` with an empty argument object and show the returned port and one-time code to the operator. Keep that client running. Each process has its own pairing state. A separately launched terminal process will be waiting for its own JSON-RPC input.
4. In Studio choose **Utilities → Console → AI session**, or **AI session** on the start screen. Copy the port and 24-character code into the matching fields. Choose **New, empty scenario** or **Copy of open scenario**. Review the scopes below and choose **Connect locally**. The token stays in tab memory. If the code expires, call `orbital_pairing` again. Keep codes and tokens out of URLs, scripts, exports and logs.
5. Call `of_status` to inspect the workspace, revision, scopes and jobs. Use `of_catalog` with `{"section":"examples"}` or `{"section":"commands","query":"insert"}`. The public tool schemas can be discovered even before pairing. Calling a workspace tool before pairing returns `PAIR_REQUIRED`.
6. Reopen the status panel via **AI connected** to inspect activity. **Open copy in Studio** creates a separate copy for review and saving. For a completed typed table, use **Open in Report Designer** with run and export grants. This copies the job's original project and attaches the [frozen result](REPORT-OUTPUTS.md). Closing the panel keeps the connection active. **Disconnect** revokes the session, stops its active work and discards unsaved edits in its private workspace. To change permissions, disconnect and pair again. Preserve any needed results first.

| Browser grant | Authority |
| --- | --- |
| Read | Inspect the workspace, inputs and catalog. Required for a connected session. |
| Write | Create, edit, import and undo or redo in the isolated workspace. A current revision is required for scenario changes. |
| Run | Launch work, inspect results and manage jobs. Some commands also require write. |
| Export | Return file contents to the client. Private project exports can include sensitive inputs. Job files also require run. |

A grant corresponds to a chosen tab and workspace. The bridge never provides arbitrary scripts, remote shell execution, filesystem access or an HTTP tool-invocation endpoint. Keep the trusted Studio origin exclusively for this app.

## A first client workflow

With read, write and run, use the following sequence. Each row is a tool and its argument object. Replace each example revision with the current `revision` string returned by the previous successful operation. The command schema and numeric values come from Studio.

| Tool | Arguments |
| --- | --- |
| `of_status` | `{}` |
| `of_new` | `{"revision":"REV","name":"Demo","start":1797292800000,"end":1797296400000}` |
| `of_catalog` | `{"section":"examples","query":"power"}` |
| `of_commands` | `{"mode":"preview","revision":"REV","document":DOCUMENT}` |
| `of_commands` | `{"mode":"commit","revision":"REV","document":DOCUMENT}` |
| `of_run` | `{"request":{"id":"usable","mode":"at","time":1797292830000}}` |
| `of_job` | `{"job":"JOB_ID","action":"status"}` |
| `of_results` | `{"job":"JOB_ID","offset":0,"count":1}` |

Use the following JSON object for `DOCUMENT`. Use the job identifier from `of_run` in place of `JOB_ID`, then wait for the complete state. The result should be 80 W at the time halfway between the two samples.

```json
{
  "version": 1,
  "commands": [
    {
      "action": "insert", "kind": "provider", "id": "watts",
      "spec": {
        "kind": "series", "name": "Input power", "source": "Fixture", "revision": "1",
        "unit": "W", "frame": "Scalar", "from": 1797292800000, "until": 1797296400000,
        "samples": [[1797292800000, 80], [1797292860000, 120]],
        "interpolation": "linear", "gapSeconds": 65
      }
    },
    {
      "action": "insert", "kind": "provider", "id": "usable",
      "spec": {
        "kind": "formula", "name": "Usable power", "source": "Fixture", "revision": "1",
        "unit": "W", "frame": "Scalar", "from": 1797292800000, "until": 1797296400000,
        "refs": {"input": "watts"}, "formula": "0.8 * input"
      }
    }
  ]
}
```

Use `result.structuredContent` when available. Otherwise parse `result.content[0].text` as JSON. Check MCP `isError` and the returned error code. After a stale revision, disconnect or timeout, inspect the actual state before repeating an edit. Canceling a pending MCP request signals the browser if already dispatched. It cannot reverse an edit that already committed. A background analysis that has returned a job ID has its own lifetime. Use `of_job` with `{"job":"JOB_ID","action":"cancel"}` to stop it. Follow `next` as the next offset until it is null.

## Transport and limits

The host starts one process per session. The bridge supports [MCP stdio](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/stdio), [per-request metadata and discovery](https://modelcontextprotocol.io/specification/2026-07-28/server/discover) for 2026-07-28, and the [initialization handshake](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle) for 2025-11-25, 2025-06-18, 2025-03-26 and 2024-11-05. Clients receive one page of [tool definitions](https://modelcontextprotocol.io/specification/2025-11-25/server/tools). Legacy clients receive tool list change notifications on pairing and revocation. Modern clients should refresh after pairing. The bridge has no subscriptions, resources or prompts.

The second link is a private loopback channel initiated by the tab. The listener checks the host, socket address, exact Studio origin, authorization and content type. Every exchange is a POST with JSON, an authorization bearer and no cookies. `/pair` accepts the single-use code and tool schemas, then returns a random session token. `/poll` retrieves work and cancellation tickets. `/reply` delivers results and `/close` revokes access. The bridge issues independent request tickets and drops late replies. Codes expire after five minutes. The 20-second long poll refreshes a 75-second lease. Losing the tab eventually revokes the lease. Closing the MCP input stream stops the bridge. No secrets are written by the bridge to stderr or disk.

| Option | Default | Use |
| --- | --- | --- |
| `--port` | 4174 | Use 0 for an available port, especially for multiple clients. |
| `--origin` | Checkout uses `http://127.0.0.1:4173`. Download uses `https://www.nebulaspacesystems.com`. | One exact origin per process. Only numeric HTTP loopback or the canonical HTTPS site is accepted. |
| `--max-message-mib` | 32 | Byte budget for each incoming frame, each HTTP body and the aggregate of pending request frames. A result represented as both text and structured data can require more bytes from the MCP host. Request smaller pages where practical. |
| `--max-pending` | 256 | Outstanding MCP call allowance. Wait for other calls after `BRIDGE_BUSY`. |
| `--timeout-ms` | 300000 | Per-call response timeout. Host timeouts can be shorter. It does not limit the duration of a browser job. |

## Verification

From the project root, run the first two checks with the normal project dependencies. The [independent check](bridge/verify-sdk.mjs) uses the [official TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) from a separate validation cache. The SDK is unnecessary for running the bridge.

```powershell
node --test tests/bridge-transport.test.mjs
node tests/bridge-transport.browser.mjs
npm.cmd install --prefix .orbital-cache/mcp-check --cache .npm-cache --no-package-lock --no-save --ignore-scripts --no-fund --no-audit @modelcontextprotocol/sdk@1.32.2
node bridge/verify-sdk.mjs
```

[SDK evidence](output/Automation-bridge/sdk.json) includes the client and browser versions, advertised tool names, error checks, result and source hashes. The probe uses an explicitly granted synthetic browser session, the actual stdio bridge and the browser worker. It verifies discovery, atomic edits, revision checks, job retrieval, denied export and revoked access. The probe bypasses the pairing dialog for setup and makes no claim about every third-party host.
