# Connect AI to Nebula Space Systems

Open Analysis Studio and choose **Connect AI**. Inside a mission use **Utilities → Connect AI**, or open the Console and choose **Connect AI**. The direct route is `/?mode=analysis&tool=agent`. This entry defers Earth graphics until a mission opens.

**Offline on Windows** · Extract [Portable Studio](DISCONNECTED.md#portable-studio-for-windows), open **Start Nebula.exe** and choose **Open Studio**. Standard local model ports work without administrator rights. For a different local port or an internal HTTPS service, choose the provider and enter its URL in the launcher first. Enter credentials only in Studio.

For a first trial use a synthetic mission. A read grant can reveal locations, measurements and other private inputs. Select an agent and model provider that are authorized to receive them.

![Connect AI with a local model and live workspace permissions](docs/agent-platform/connect-ai.png)

## Choose a connection

**Codex extension in VS Code** · Open [Codex in VS Code · Local MCP](https://www.nebulaspacesystems.com/?mode=analysis&tool=agent&client=vscode) in your browser. Use the [one-time setup](BRIDGE.md#codex-in-vs-code) to save the bridge and generate the extension's configuration. You can use the VS Code app's bundled runtime without installing ChatGPT desktop. For later sessions choose **Already configured? Go to pairing**.

For Codex in a compatible desktop browser, open [Connect AI for Codex](https://www.nebulaspacesystems.com/?mode=analysis&tool=agent&client=codex) in that browser. Select **Collaborate Live**, allow the scopes you need and choose **Allow site tools**. Leave **Export** off unless you want the agent to read files it generates. No bridge or skill download is required for this path. If the panel says site tools are unavailable, opening the same URL in a separate browser will not connect that tab to Codex.

Try asking “Check the current mission and available tools. Preview the Look angle report example in a new mission. Wait for approval before applying it. Show elevation against UTC and mark the ground station on the 2D map.” See the [tool audit](docs/agent-platform/MCP-COVERAGE.md) for limits.

| You already have | Connection | Verification |
| --- | --- | --- |
| A browser agent with WebMCP, including supported ChatGPT/Codex desktop browser sessions | **ChatGPT / Codex · Site tools**. Choose grants and click **Allow site tools**. In the same tab ask the agent to call `of_status`. | Check the mode, mission title and tool activity. Registration alone establishes that the browser accepted tools. |
| A local or shared Ollama, LM Studio, vLLM or compatible Chat Completions server | Select the provider, edit the service URL and choose **Test connection**. Select a tool-capable model, then **Connect & open chat**. Admin presets can prefill a service. | Discovery checks the model list. Send a request, expand the tool entry and inspect the changed mission. See [Mission chat](AI-PROVIDERS.md). |
| An existing Agent2Agent service | Choose **Agent2Agent**, enter the card URL and test it. | An agent without the [Studio tools extension](AI-PROVIDERS.md) is chat-only. The card and RPC endpoint must share an origin. |
| Claude Code, Codex CLI, another MCP client, or a hosted connector | Select **Claude, Codex & other MCP clients** and choose the client. Enter a room URL and private tab token. Authorize the agent separately using the [relay instructions](relay/README.md). | Confirm that the agent can call `of_status` and read the selected object via `of_live`. The tab and client require separate credentials. |
| The existing standalone bridge | Select **Advanced · Local MCP bridge**. Follow [the stdio setup](BRIDGE.md). | Match the origin, enter the one-time code and port and inspect the schema status. This optional path requires Node on the same machine. |

### What can be automatic

Site tools are registered only in the approved tab. Use a secure context, a compatible model and the required browser permissions. [ChatGPT site tools](https://learn.chatgpt.com/docs/webmcp) currently require the built-in desktop browser. The [desktop launch link](https://learn.chatgpt.com/docs/app/commands) prepares a prompt. It cannot attach a different browser's open tab, copy its unsaved data, change client settings or approve access. For a mission open in another browser, use the relay or model chat there, or transfer a saved project and approve the new tab.

[Codex](https://learn.chatgpt.com/docs/extend/mcp?surface=cli) and [Claude Code](https://code.claude.com/docs/en/mcp) can connect to a compatible HTTP MCP service. An administrator can provision a shared service on the LAN. [Hosted Claude connectors](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp) originate from Anthropic's infrastructure and need a reachable service with appropriate authorization. For a disconnected network choose an internal model or agent. Keep model inference and all of its dependencies inside that network.

## Control the workspace

- **Observe** follows the current mission and selection with read access only. The operator can work while the agent inspects. Choose an open scenario for useful context.
- **Collaborate Live** is the normal starting choice. Review the checkboxes before approving the connection. The current mission is shared. With an empty Studio, the first mission edit opens a project. Inspect the scope before attaching to private data. Creating or importing a replacement prompts for review. Save the original first.
- **Independent Study** lets an agent work on an empty mission, a copy or a local checkpoint. Use [branch review](AGENT-REVIEW.md) for comparisons, conflict resolution and selective merging.

In Live mode, clear **Follow** to keep control of views. Choose **Approve each mission edit** to inspect proposed changes before they take effect. Use the selector to inspect individual changes. Explicit presentation requests such as displaying the existing map, chart, timeline or inspector use the Follow permission. Creating a coverage output is a mission edit. **Run** allows computations and result reads. **Export** separately allows file extraction. It cannot prevent a client from keeping information it already received through its read and run permissions.

The connection badge reopens activity, objective, jobs and operator controls. Pause blocks new work, including additional chat steps. Stop existing jobs individually or disconnect. Undo/redo applies to agent transactions since the last operator edit. Closing the panel keeps the connection active. Closing the tab, leaving Studio or switching to another mission ends live access. Disconnect before changing grants. Normal Studio edits remain in the open mission. Save it or use opt-in local checkpoints for recovery. A restored checkpoint opens as an independent branch with fresh authorization. Model conversation, credentials, running workers and live sockets do not survive a reload.

## Ask for a study

![A local model protocol fixture creating a site and selecting it in Studio](docs/agent-platform/online-chat.png)

> Use of_status and of_live to confirm you see my mission. In an empty project, build the Look angle report example from of_catalog. Preview changes, commit at that revision and run the angles report. Show the station on the 2D map, then show the result as a dashboard. Tell me the sample count and units.

For a running scenario, ask the agent to inspect existing IDs first. A stale revision or outstanding edit means the agent should pause, reread state and review the new proposal. The browser API validates tool schemas and runs mission calculations in local workers. Use the [automation reference](AUTOMATION.md) for additional requests.

![Studio showing a paged dashboard and its ground station](docs/agent-platform/live-mission.png)

[See the coverage map from this exercise](docs/agent-platform/live-coverage.png).

| Tool | Example inputs | Behavior |
| --- | --- | --- |
| `of_live` | `{"since":12}` | Read the mode, Follow, current selection, UTC milliseconds, camera, layers and recent events. Update the cursor using `sequence`. This is bounded history. Refresh `of_status` when there is a gap. |
| `of_windows` | `{"action":"minimize","id":"panel:objects"}` | Free up space in the viewer. Use `restore` to bring the panel back. Read `of_live.windows` for all IDs and supported actions, including hidden panels. |
| `of_windows` | `{"action":"move","id":"panel:inspector","rect":[0.6,0.15,0.35,0.7]}` | Place the inspector near the right edge. The four fractions give left, top, width and height relative to the viewport. See [layout controls](docs/agent-platform/MCP-COVERAGE.md#switching-windows-and-comparing-results). |
| `of_view` | `{"window":"2d","objectId":"point:gs","timeSec":60}` | Focus a graph object one minute after scenario start. A satellite focus uses the propagation engine and requires Run. |
| `of_view` | `{"window":"3d","latitudeDeg":12,"longitudeDeg":23,"zoom":1.5}` | Set a geographic camera. Use a positive zoom factor within Studio's saved camera range. |
| `of_view` | `{"window":"dashboard","jobId":"…" }` | Present the completed current job. Table, plot, report and dashboard read bounded pages of the same results. Choose a series or click a timestamp to seek. Plots show sample order on the current page. A saved report ID can be passed as `resultId` to run it. |
| `of_view` | `{"window":"coverage","objectId":"coverage:coast"}` | Open a configured map or create one for the first figure. Use `resultId` for a specific saved output. An original coverage job ID selects the definition. Studio can recompute map geometry from current inputs using its cached solver. |
| `of_commands` | Use the `configureWorkspace` catalog entry | Edit layers, style bindings, multiple views and saved layouts at a specific revision. |

## Administration and troubleshooting

Set site defaults in [agent-settings.mjs](public/agent-settings.mjs) for a controlled installation. Use [disconnected packaging](DISCONNECTED.md) with a private policy file to add approved internal services and CSP. Never put service credentials in this file. The public build rejects LAN presets.

| Setting | Effect |
| --- | --- |
| `providers`, `allowedOrigins`, `serviceUrls` | Limit adapters and exact service origins, and supply convenient endpoint URLs keyed by provider. Null allows user choice on the ordinary site. An offline build starts with no network origins. |
| `role`, `maxGrants` | Observer permits read, operator adds write/run, analyst adds export. The effective permissions also require the operator's approval. |
| `allowSharing`, `requireToken` | Disable all connections or require a service token. Token-required mode disables site tools and the local bridge. Enforce identity and roles again at the service and relay. |
| `auditLimit` | Retain at most this many recent session audit events. Zero disables the event history. The activity pane and checkpoint activity retain at most 60. Checkpoints still contain mission data and retry receipts. Remove them from Independent Study → Recover local work when no longer needed. |

These settings constrain the site's connectors. Serve managed builds over trusted HTTPS with authenticated services, strict network policy and the supplied CSP. A browser controlled by its user cannot enforce organization-wide data loss prevention, or revoke already transmitted data. [Relay security](relay/README.md) includes separate service authorization and quotas.

If discovery fails, check the exact model URL, allowed origin, certificate trust, CORS, browser local-network permission and selected model. Never disable browser security. If a relay room is busy or expired, confirm the correct tab, site origin, credential and room lifetime. An expired or revoked connection needs a new room. If the registry differs, rebuild the relay catalog from the same checkout as the site. If no agent tool calls appear, inspect the negotiated mode, grants, browser support, model tool support and provider logs without disclosing tokens. For large studies page results or use workflows and local checkpoints.

[Implementation roadmap and verification evidence](LIVE-AI.md)
