# Use an AI client with a Nebula Space Systems tab

This guide covers the optional **Advanced · Local MCP bridge** connection. For browser site tools, existing AI services and the shared relay, see [Connect AI](CONNECT-AI.md). The walkthrough below uses **Independent Study**. Select **Collaborate Live** to work in the open mission.

The [bridge](bridge.mjs) is a local MCP server launched by the client over standard input and output. A single Studio tab pairs with that process and runs the commands. No development SDK, package install or LAN port change is required to use the bridge. The browser owns the permission checks, workspace, jobs and analytical calculations.

**Privacy.** Choose a trusted local MCP client. A client can retain messages or forward them to its model provider. Even a read grant can reveal locations, object properties and measurement data in a copied project. Use a new empty scenario for a first trial. Only authorize private inputs for a client allowed to receive them. Local transport cannot enforce the client’s retention or downstream network policy.

## Codex in VS Code

Use the **Codex extension** in a local VS Code window and open [Connect AI for VS Code](https://www.nebulaspacesystems.com/?mode=analysis&tool=agent&client=vscode) in a browser on the same computer. The extension can launch the bridge with VS Code’s own runtime. It needs no ChatGPT desktop app, separate Codex CLI, npm packages, administrator privileges or hosted relay. The one-time setup does require saving **one bridge file**. Use a local extension session. Cloud tasks and remote extension hosts in WSL, containers or SSH can have a different loopback interface. For those, use a [shared relay](relay/README.md) reachable by both parties.

1. Select **Codex in VS Code · Local MCP**. Save `nebula-mcp.mjs` in a trusted permanent folder. Review the file and compare its SHA-256 to the linked checksum. Keep your copy current when Nebula's tool schemas change.
2. Paste its full path in **Saved bridge**. On Windows, File Explorer's **Copy as path** works. Verify the suggested executable points to your installed VS Code application. On Windows choose `Code.exe`, on macOS the app's `Contents/MacOS/Electron`, and on Linux the actual Code binary. The helper generates the configuration in the page. It never reads your files.
3. Choose **Copy configuration**. In the Codex extension open **Settings → Open config.toml**, or edit `~/.codex/config.toml` under your user account. Append the generated block, replacing any existing `[mcp_servers.nebula]` block. VS Code's Copilot `.vscode/mcp.json` is a separate configuration. Save, run **Developer: Reload Window** from the Command Palette and start a fresh local Codex chat.
4. Choose **Copy pairing prompt** or ask Codex to call `orbital_pairing`. Verify the origin is exactly `https://www.nebulaspacesystems.com`, enter the returned port and one-time code in the tab, choose permissions and click **Connect locally**. Allow local network access if prompted. **Collaborate Live** shows edits in the open scenario. Use **Observe** to start read-only.
5. Ask Codex to call `of_status` and `of_live` and confirm the mission title, revision and permissions. Keep the tab and chat open. Disconnect in Studio to revoke access. Use a fresh code when pairing again. To remove the integration delete the Nebula block in Codex settings and reload the window.

If the server is missing, check for duplicate config entries, wrong paths or a managed MCP restriction. If an editor window opens instead of the bridge, your build may disable [Electron's Node mode](https://www.electronjs.org/docs/latest/api/environment-variables#electron_run_as_node). Enter `node` or its full executable path with Node.js 22.18+ installed, copy the updated block and reload. See [Codex MCP configuration](https://learn.chatgpt.com/docs/extend/mcp?surface=ide).

## Hosted Studio with Codex CLI

Open [Connect AI](https://www.nebulaspacesystems.com/?mode=analysis&tool=agent) on the same computer as your local agent. This link delays 3D graphics until you open a project. You can also use **Utilities → Connect AI** in an existing Studio tab. Use the exact `www` address. Choose **Advanced · Local MCP bridge** and **Independent Study**.

1. Expand **Set up Codex or another MCP client**. Save the [standalone bridge](https://www.nebulaspacesystems.com/nebula-mcp.mjs) to a permanent folder. Review it and compare its SHA-256 with the [release checksum](https://www.nebulaspacesystems.com/nebula-mcp.sha256). In PowerShell use `Get-FileHash .\nebula-mcp.mjs`. This checks the download against the site, without independently authenticating the publisher.
2. With Node.js 22.18 or newer installed, register the bridge once using its actual absolute path.

```sh
codex mcp add nebula -- node "/absolute/path/to/nebula-mcp.mjs" --port 0
```

3. Start a fresh Codex session. Ask it to call `orbital_pairing`. Check the returned origin is `https://www.nebulaspacesystems.com`. Enter the port and code in Studio, choose access and connect. Allow local network access for this site if prompted. Keep the tab and agent session open.
4. For a first test, grant read access to an empty workspace and ask “Call of_status and list available examples.” For a study, allow editing and running. Grant export only when needed. Try “Build the Look angle report example, preview the changes, commit them, run the report and summarize its samples.” Choose **Open copy in Studio** to review it. See the permissions and disconnect instructions below.

The downloadable file includes public tool schemas. Replace it with the reviewed current download when updating. Remove the registration with `codex mcp remove nebula`. If using a repository checkout instead, substitute `bridge.mjs` and append `--origin https://www.nebulaspacesystems.com`. For a different stdio client use the same Node arguments. A cloud-only agent without a connection to your computer's loopback interface cannot pair this way. The website has no public MCP endpoint.

### Install the optional mission analysis skill

In a matching Studio release choose **Mission analysis skill** in setup. Check the ZIP against the adjacent SHA-256 file and inspect its contents. Extract the single `nebula-mission-analysis` folder into `$CODEX_HOME/skills` (normally `~/.codex/skills`). From a checkout the same [skill folder](skills/nebula-mission-analysis) is ready to copy. Start a new Codex session. The skill provides instructions and a runnable [tracking workflow](skills/nebula-mission-analysis/references/tracking.json). Pairing and grants are still required.

Run `node bridge.mjs --doctor` from the checkout or `node nebula-mcp.mjs --doctor` for the downloaded file. This inspects the local configuration without pairing. Check the origin, tool count and version. Studio reports a schema mismatch when the installed bridge and paired app disagree. Review the new download, replace the local copy, restart the agent and pair again. Keep the previous file until the new one works. A mismatch warning can also indicate a cached Studio tab. Save work before reloading.

See [operator controls and saved branches](AGENT-REVIEW.md), [dependencies and resumable workflows](BROWSER-WORKFLOWS.md), and the [Python and TypeScript clients](sdk/README.md).

## Local installation

1. Start Nebula Space Systems normally and open [Studio on this computer](http://127.0.0.1:4173/?mode=analysis). This feature uses numeric loopback. The normal LAN viewer continues to work separately.
2. Configure a **stdio** server in the MCP client. Use Node 22.18 or a compatible release. The server command is `node` and its first argument is the absolute path to `bridge.mjs`. The following example is for clients that use an `mcpServers` configuration object. A client with a different configuration format needs the same command and arguments.

```json
{
  "mcpServers": {
    "orbital-field": {
      "command": "node",
      "args": ["/absolute/path/to/nebula-space-systems/bridge.mjs", "--port", "0"]
    }
  }
}
```

3. Let the local MCP client launch the process. Ask it to call `orbital_pairing` with an empty argument object and show the returned port and one-time code to the operator. Keep that client running. Each process has its own pairing state. A separately launched terminal process will be waiting for its own JSON-RPC input.
4. Choose **Utilities → Connect AI** or **Connect AI** on the start screen. Select **Advanced · Local MCP bridge** and **Independent Study**. Enter the port and 24-character code. Choose **New, empty scenario** or **Copy of open scenario**. Review the scopes below and choose **Connect locally**. If the code expires, call `orbital_pairing` again. Keep codes and tokens out of URLs, scripts, exports and logs.
5. Call `of_status` to inspect the workspace, revision, scopes and jobs. Use `of_catalog` with `{"section":"examples"}` or `{"section":"commands","query":"insert"}`. The public tool schemas can be discovered even before pairing. Calling a workspace tool before pairing returns `PAIR_REQUIRED`.
6. Reopen **AI connected** to inspect activity. Use **Review into Studio copy** to accept selected edits or **Open copy in Studio** to take the entire mission. For a completed typed table, **Open in Report Designer** with run and export grants copies the job's original project and attaches the [frozen result](REPORT-OUTPUTS.md). Closing the panel keeps the connection active. **Disconnect** revokes the session and stops outstanding work. Unsaved edits and job handles expire. Opted-in local checkpoints remain on the device until removed. To change permissions, disconnect and pair again.

| Browser grant | Authority |
| --- | --- |
| Read | Inspect the workspace, inputs and catalog. Required for a connected session. |
| Write | Create, edit, import and undo or redo in the approved workspace. A current revision is required for scenario changes. |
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

The host starts one process per session. The bridge supports [MCP stdio](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/stdio), [per-request metadata and discovery](https://modelcontextprotocol.io/specification/2026-07-28/server/discover) for 2026-07-28, and the [initialization handshake](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle) for 2025-11-25, 2025-06-18, 2025-03-26 and 2024-11-05. Clients receive one page of [tool definitions](https://modelcontextprotocol.io/specification/2025-11-25/server/tools). Legacy clients receive tool list change notifications on pairing and revocation. Modern clients should refresh after pairing.

Use `resources/list` and `resources/read` for public JSON references under `nebula://reference/`. Start with `start`, `evidence`, `examples`, `kinds`, `commands`, `request`, `units`, `transforms` or `tools/of_run`. These describe the API without exposing a workspace. Search the authorized project via `of_catalog` with `section`, `query`, `detail:"summary"` and page parameters. Request full metadata by exact ID. The client can inspect the success, application error and transport error variants in each browser tool's output schema. There are no subscriptions or prompts.

Set `params._meta["com.nebulaspacesystems/requestKey"]` to a unique 1–128 character identifier using letters, digits, dot, underscore, colon or hyphen for an operation with side effects. Preserve the exact same JSON arguments and key when retrying that operation. In-flight duplicates share the result. Successful requests leave compact receipts. On `ALREADY_APPLIED`, inspect the current state. On `KEY_CONFLICT`, inspect what was submitted. A saved receipt can survive a checkpoint, but a crash before storage completes can still lose the latest receipt. Check the scenario revision before resubmission.

Use `of_wait` with a job ID and optional `params._meta.progressToken` on the MCP request to receive progress notifications. Repeat while running. The elapsed-time estimate uses observed progress and can change during a new stage. For chunk producers `of_results` with `partial:true` reads the currently available prefix. Treat it as provisional and fetch the final summary after completion. Pausing a session leaves already issued jobs under the operator's control.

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
python -B validation/guarded_graphics.py bridge-transport
npm.cmd install --prefix .orbital-cache/mcp-check --cache .npm-cache --no-package-lock --no-save --ignore-scripts --no-fund --no-audit @modelcontextprotocol/sdk@1.32.2
node tests/mcp-reference.browser.mjs
```

[SDK evidence](docs/agent-platform/sdk.json) includes the client and browser versions, advertised tool names, error checks, result and source hashes. The probe uses an explicitly granted synthetic browser session, the actual stdio bridge and the browser worker. It verifies discovery, atomic edits, revision checks, job retrieval, denied export and revoked access. The probe bypasses the pairing dialog for setup. The separate [Codex acceptance test](tests/hosted-mcp.browser.mjs) uses the dialog.
