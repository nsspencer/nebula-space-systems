# Mission chat and network agents

Open **Studio → Connect AI** in the browser. Choose a model service or a network agent. The service runs inference. Studio handles mission changes, propagation, analysis, and visualization in the current browser. An existing service on a workstation or LAN is enough. The chat path does not require a local bridge, Node.js, an MCP server, or a cloud account.

## First connection

1. Choose **Observe** for a read-only trial. Enter an administrator-approved service URL. If authentication is required, use a short-lived, narrowly scoped bearer token for that service.
2. Select **Test connection**. This reads the advertised models or public agent metadata. It does not send the mission, load a model, perform inference, or prove the model knows how to call tools.
3. Select an exact model ID. A blank field selects the first advertised model, which may be unsuitable for chat. For A2A, read the negotiated capabilities instead.
4. Select **Connect & open chat**. Inspect the destination shown above the first message. Try **Summarize the mission**. A successful structured request leaves expandable tool results and Studio activity. A natural-language answer alone does not prove an operation ran.
5. For edits, reconnect with **Collaborate Live** and enable **Approve each mission edit** if you want review. Enable **Follow** to let the agent present views. **Independent Study** keeps the work in a branch for review. Export is a separate permission.

Try a study in a mission that contains a satellite.

> Find my selected satellite. Use the orbit check tool to sample its first minute every 15 seconds, wait for completion, read the result and report the valid sample count, minimum sampled WGS84 height, units and job ID. Do not change the orbit.

Check the vehicle ID and time span against Studio. Distinguish a sampled minimum from a continuous-time extremum. A tool-capable model can use `of_catalog`, `nebula_tools`, `of_orbit_check`, `of_wait` and `of_results` for this study. If no relevant tool appears, check the model template and the parser configuration below.

## Connections

| Choice | Service URL | Discovery and interaction | Setup |
| --- | --- | --- | --- |
| Ollama | `http://localhost:11434` | `GET /api/tags` and `POST /api/chat`, streaming NDJSON | Use a [tool-capable model](https://docs.ollama.com/capabilities/tool-calling). Configure the Studio origin through [OLLAMA_ORIGINS](https://docs.ollama.com/faq). |
| LM Studio | `http://localhost:1234/v1` | `GET /models` and `POST /chat/completions` relative to this base | Start the server. Review [browser access settings](https://lmstudio.ai/docs/developer/core/server/settings) and [model tool support](https://lmstudio.ai/docs/developer/openai-compat/tools). |
| vLLM | `http://localhost:8000/v1` | Chat Completions with streaming function calls | Match the model's [tool parser](https://docs.vllm.ai/en/latest/features/tool_calling/) and chat template. Configure `--enable-auto-tool-choice` and `--tool-call-parser` where required. |
| OpenAI compatible | `https://models.internal/v1` | Model list and Chat Completions with [function calling](https://developers.openai.com/api/docs/guides/function-calling/) | Use a trusted service with browser access. Responses-only APIs and APIs without compatible model discovery require a gateway. |
| Agent2Agent | `https://agent.internal/.well-known/agent-card.json` | Read the Agent Card and use its same-origin JSON-RPC interface | Supports the [A2A 1.0](https://a2a-protocol.org/latest/specification/) and [0.3](https://a2a-protocol.org/v0.3.0/specification/) subsets described below. |

A model endpoint receives chat messages and tool schemas. An A2A agent owns its conversation and may have independent capabilities. External assistants such as Codex and Claude have separate connection paths through site tools, the optional relay or the existing bridge. See [the automation guide](AUTOMATION.md).

### Browser and LAN setup

- Serve Studio and the model or agent from trusted HTTPS origins. Loopback HTTP is allowed for local development. A device's `localhost` means that device, so use the LAN service's actual HTTPS hostname from phones or other workstations.
- Configure the service and the site's connection policy to allow each other. For CORS, allow the exact Studio origin and handle `OPTIONS`, `GET` and `POST`. Permit `Content-Type` and, where used, `Authorization`, `A2A-Version` and `A2A-Extensions`. Allow browser local-network access only to an intended service. Disable proxy buffering for streaming replies.
- The browser omits ambient credentials and referrers, rejects redirects and rejects credentials, query strings and fragments in endpoint URLs. Enter a token only for a service you trust. The optional token is used for metadata and inference requests and is kept out of model messages, tool results and chat persistence. Follow [OpenAI's credential guidance](https://help.openai.com/en/articles/5112595-best-practices-for-api-key-safety) and keep long-lived cloud keys on a protected service. Use an internal gateway if necessary.
- For a disconnected deployment, approve only internal origins. Use locally loaded model weights and disable outbound forwarding at the inference host. A browser cannot control what a separate network service does with submitted content. Verify the service's logging, retention, egress rules and model routing separately.
- A provider can see prompts, the model-facing context including session grants and revision, and requested tool outputs within the approved scopes. Read access can expose sensitive mission content. A remote agent may retain messages even after **New chat**. Never paste secrets into a prompt.

## Working with long studies

- The compact tool list uses Studio's registry and the active session's grants. `nebula_tools` discovers specialists and can expose up to four additional schemas per selection. The model can change its selection without reconnecting. Studio checks every requested mission operation. Free text, HTML and file links never invoke a tool.
- The default turn budget is 12 model replies. **Chat settings** changes it. **Continue** sends the next request after the last complete step. **Stop** aborts the active reply and in-flight call. Already delivered jobs belong to the session and may keep running. Inspect or cancel them in Studio. A2A task cancellation is best effort once the task ID is known. Closing the tab cannot guarantee remote cancellation.
- **New chat** clears local conversational context. It preserves completed changes, results, session grants and Studio activity. Use Studio undo or branch review for mission changes. Hiding the chat leaves the connection active. **Disconnect** revokes access. Reconnect after reload. Use Studio's own checkpoint controls to save analysis work.
- A turn never runs incomplete streamed calls. A stale revision, declined change, pause or permission denial halts further calls from the same reply. Review the last operation before continuing, particularly after a network interruption. The adapter never retries a submitted edit automatically.
- The history setting counts serialized characters rather than tokens. It excludes the system prompt, active tool schemas and the server's formatting overhead. The default is 24,000 characters. Older history is trimmed in whole exchanges. Large outputs return marked previews with guidance to use smaller pages. Transport guards allow 2 MiB per response, 32 calls per model reply and 4,096–262,144 characters of model-facing history. The visible log retains recent messages. These bounds apply to chat. Full analytical results and resources are controlled by Studio.
- Response errors point to model availability, authentication, CORS, capacity or formatting problems without copying server error bodies into the transcript. A pretty-printed function in assistant text indicates the provider failed to produce structured calls. Use a suitable model, template and parser. If a reply exceeds the local guard, ask for smaller result pages. For context errors, choose a smaller history, clear the chat or increase the model's context on the service.

## A2A integration contract

The JSON-RPC client supports message sends, streamed text artifacts when advertised, task polling, continuation after input requests and best-effort cancellation. It checks JSON-RPC identifiers and conversation continuity. It supports the 1.0 `supportedInterfaces` selection and 0.3 primary JSON-RPC transport. Only a same-origin RPC endpoint is accepted. Authentication is optional bearer authorization. It does not implement arbitrary security schemes, gRPC, push callbacks, file retrieval, task subscriptions, or a general A2A server.

By default an A2A connection is **chat only**. Plain agents receive the submitted text and any prior server-side context ID. Studio tools require the optional application-specific extension below. This URI identifies a local protocol and is never fetched.

```json
{
  "capabilities": {
    "streaming": true,
    "extensions": [{"uri": "https://www.nebulaspacesystems.com/extensions/studio-tools/v1"}]
  }
}
```

When the card advertises this extension, the client opts in using the `A2A-Extensions` header and the message's `extensions` array. A data part carries `data.nebula.tools` as the currently available OpenAI-style function descriptors and `data.nebula.results` as an array of completed calls, initially empty. The agent may request a call with a structured **agent message** carrying the same extension. A 1.0 example follows.

```json
{
  "role": "ROLE_AGENT",
  "contextId": "study-1",
  "messageId": "request-1",
  "extensions": ["https://www.nebulaspacesystems.com/extensions/studio-tools/v1"],
  "parts": [{"data":{"nebula":{"call":{"id":"request-1","name":"of_status","arguments":{}}}}}]
}
```

For a task, return this message in the input-required status. The next user message carries the tool result in `data.nebula.results` as `{"id":"request-1","name":"of_status","result":{...}}`. For 0.3 use role `agent`, message kind `message` and data part kind `data`. Tool requests in artifacts, plain text, unnegotiated data and file content are ignored. If an agent requires an unknown extension, connection fails.

## Extending and testing

The adapter table in [ai-providers.mjs](public/ai-providers.mjs) separates metadata discovery and completion. An adapter translates one request or stream to an assistant message with optional function calls. Add a provider descriptor and policy entry, reuse the approved request helper and keep per-connection context isolated. Only [ai-chat.mjs](public/ai-chat.mjs) drives the session and user controls. The browser does not load provider-supplied scripts.

Run `node --test tests/ai-providers.test.mjs`. The suite uses one ephemeral loopback server and deterministic in-memory HTTP streams. It makes no cloud requests.

- The loopback Ollama-compatible fixture checked a J2 arc over 60 seconds at 15-second intervals. All five states were valid. The mission session returned the exact same checks as a direct call to Studio's orbit screening function, including a sampled minimum height of 559.9513123078395 km. This checks transport and result parity. Both paths use the same physics implementation.
- All 16 tests passed locally. The protocol fixtures cover fragmented UTF-8, split and interleaved calls, grant reduction, paused sessions, incomplete generation, malformed replies, cancellation, manual continuation, stale revisions, denied edits, context limits, provider discovery and endpoint binding, A2A extension handling, task cancellation and chat-only isolation.
- Local command discovery found Codex. Ollama, LM Studio CLI, vLLM, llama-server, llamafile and Claude CLI were absent from PATH. No local inference process was observed in the checked process names. These fixtures do not establish compatibility with a particular deployed agent, model quality, GPU performance, LAN certificates, real CORS configuration or cloud credentials. No model was installed or run.
