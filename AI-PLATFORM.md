# Nebula agent platform delivery ledger

Original architecture at a89035d. Studio owns the private workspace, scope checks, revision stamps,
worker budget and analytical physics. The Node stdio bridge brokers a single
authorized loopback tab. The public download embeds tool inputs. The 42 existing
tools expose many specialist operations but no MCP result schemas. Jobs store
chunked results, the existing workflow runner executes ordered steps and closing
the tab drops the session. Preserve the same computation path across entry points.

All fifteen delivery checks below have executable evidence in the working tree.
See the [benchmarks and reproduction steps](docs/agent-platform/README.md).
The tested build is a local release candidate. No Git push or deployment was performed.
Checkmarks apply to the stated acceptance criteria and limitations below.

| ID | Depends on | Required acceptance and regression |
|---|---|---|
| [x] 1 | registry | Search actions, dependencies, examples and limitations from generated MCP resources. Compare installed and hosted schemas and exercise example discovery before and after pairing. |
| [x] 2 | 1 | Validate tool inputs and outputs including nested contracts, errors and engineering metadata. Test valid and malformed payloads against real responses. |
| [x] 3 | 2 | Opt-in local checkpoints restore named work, assumptions, history and resumable jobs after tab loss. Require new grants, reject duplicate mutations and never save tokens. |
| [x] 4 | 2,10 | Submit DAGs, conditions, loops, sweeps, assertions and convergence through Studio and MCP. Compare resumed and sequential outputs. Test cycles, conflicts, budgets and cancellation. |
| [x] 5 | 3,12 | Operator sees live activity, reviews changes by object, intervenes, approves a subset and can undo. Reject stale merges and test fresh-copy isolation in browser. |
| [x] 6 | 1,2 | Python and TypeScript clients run the same workflow, discover tools, page rows, handle errors and verify files. Include notebook and custom analysis examples. |
| [x] 7 | 2,5 | Authorized agent controls isolated view, camera, layer, time and layout and receives real images, plots and animations. Inspect renders, test denial and teardown. |
| [x] 8 | 2,9 | Test physical consistency, dimensions, frames, sampling, convergence, uncertainty, model validity and requirement checks on reference and deliberately bad data. Distinguish unavailable evidence. |
| [x] 9 | 2 | Compare browser queries, group statistics, joins, comparisons, derived values, downsampling and quality flags against direct reductions. Verify compact pages. |
| [x] 10 | 2 | Job updates, native request progress, resource estimates, dependency handling, partial data, cancellation and recovery under existing worker budgets. Test stale and interrupted work. |
| [x] 11 | 1,6 | Installable Codex skill with runnable examples, analysis and validation guidance, recovery and review. Exercise from a fresh local Codex session. |
| [x] 12 | 3 | Compare named versions, branch, merge disjoint edits and reject unresolved conflicts. Reopen an exported reproducible package. |
| [x] 13 | 6 | Run the same mission unattended locally and open it in Studio. Compare outputs with interactive worker results. Preserve guardrails. |
| [x] 14 | 5,12 | Concurrent authorized agents work on isolated branches with coordinated resource use, provenance, revocation and operator-controlled merges. |
| [x] 15 | 1 | Verify clean setup, pairing diagnostics, version/feature negotiation, schema mismatch and disconnect for the hosted candidate and local loopback mode. |

## Integration gates

- [x] Run bridge transport, automation suites, SDK checks, static export and hosted download regression. No new server-side physics.
- [x] Exercise actual Codex MCP on diverse missions built from scratch, including coverage, mission operations and a non-LEO case. Save reproducible inputs, timings, tool calls and compact results.
- [x] Validate numerical samples against independent tools or published data, recording epochs, units, tolerances, errors and applicability.
- [x] Check GUI handoff and recovery with isolated browser profiles one at a time. Maintain the Windows memory guard and defer hardware stress testing.
- [x] Provide documentation, examples, benchmark results, completed checklist and remaining limitations with evidence before closing.

## Progress

- Initial inspection located the shared API in public/automation-session.mjs, the executable tool definitions in public/automation-tools.mjs, and the hosted distribution in hosting/mcp-download.mjs. Existing tests cover scoped pairing, jobs and specialist workflows. New acceptance work starts from these gates.

## Acceptance evidence · 23 December 2026

| ID | Implementation and observed check |
|---|---|
| 1 | [Generated references](bridge/reference.mjs) expose the command and object catalogs, setup dependencies, examples, units and individual schemas. [Transport tests](tests/bridge-transport.test.mjs) and the [reference client](docs/agent-platform/sdk.json) discovered the references before pairing. [Codex](tests/hosted-mcp.browser.mjs) selected and ran the tracking example after pairing. |
| 2 | [Tool inputs](public/automation-tools.mjs), [output schemas](public/automation-contracts.mjs) and [TypeScript declarations](sdk/tools.d.ts) share a registry. All 49 session schemas compiled in [AJV checks](sdk/validate.mjs). The 50th definition is pairing. Actual browser responses were schema checked, including failure cases. [Unit tests](tests/agent-platform.test.mjs) verify electrical dimensions, scale, frame, gaps, invalid units and margins. |
| 3 | [Recovery](public/automation-recovery.mjs) coalesces IndexedDB saves, retains assumptions, history, workflow state and resumable study data with operator consent. [Reconnection](tests/automation-recovery.browser.mjs) paused a 60-case study after four, reloaded and re-paired with a new process. All 60 rows matched a clean run. Tests cover duplicate request keys, conflicts and restricted grants. |
| 4 | [Workflow guide](BROWSER-WORKFLOWS.md), [planner](public/workflow-plan.mjs) and [tests](tests/automation-flow-graph.test.mjs) cover explicit and inferred dependencies, conditions, convergence, bounded parallel reads, exclusive edits, stale policy, cancellation, caching and safe replay. [Studio and MCP](tests/automation-flow-graph.browser.mjs) both returned 361, 181 and 121 samples after recovery. |
| 5 | The [review panel](AGENT-REVIEW.md) shows objectives, running work and field differences. [Operator test](tests/automation-review.browser.mjs) accepted a selected edit, retained a conflicting name, rejected a stale comparison and exercised undo, pause, preview and revocation. |
| 6 | [Clients and examples](sdk/README.md) use the shared bridge. Python and TypeScript completed preview, guarded commit, stale rejection, paging, result freeze and portable restore. Four Node checks, three Python tests, strict TypeScript compilation and declaration drift checks passed. [Notebook](sdk/notebook.py) reproduced the browser percentiles using NumPy. |
| 7 | [Rendering](public/agent-render.mjs) supports an isolated camera, layers, tracks, UTC plots, layouts, still images and animation. Inspected the [dashboard](docs/agent-platform/dashboard.png) and [geographic layout](docs/agent-platform/coast.png) after resolving label collisions. The [movie](docs/agent-platform/coast.apng) decoded in Chromium and Pillow. Run and export are required. |
| 8 | [Orbit checks](public/automation-physics.mjs) cover sampled model span, finite states, epoch distance, clearance and conditional two-body invariants. [Three cases](docs/agent-platform/missions.json) include two deliberate violations and a refined step. An incomplete J2 arc cannot pass conservation. All 120 gated GMAT/frame/time checks passed. [Lunar reference](docs/agent-platform/lunar.json) records 361 samples and 48 event boundaries. |
| 9 | [Queries](public/automation-query.mjs) extend [report transformations](public/report-transform-schema.mjs) with page-wise statistics, exact quantiles, uncertainty checks and extrema. Tests compare two coverage reductions, filter 16,200 cells, validate partially missing references and preserve quality flags. |
| 10 | The browser queue schedules work. [Session](public/automation-session.mjs) provides estimates, timing and provisional chunk reads. [Transport](tests/bridge-transport.test.mjs) covers progress, timeout and cancellation. [Streaming](tests/automation-stream.browser.mjs) verified 36,001 rows, pause, resume, rejection and byte equality. Cancelling before receiving a job ID stops newly allocated work. |
| 11 | [Packaged skill](skills/nebula-mission-analysis/SKILL.md) passed skill validation. The candidate test verified its ZIP checksum, extracted it to a temporary Codex home, discovered it with skills/list and ran the included workflow through Codex. All 361 observations were valid. |
| 12 | [Branch comparison](public/automation-review.mjs) and [version tests](tests/automation-review.test.mjs) cover ancestry, named restore points, field-level changes and conflicts. The browser opened a verified private OFP1 archive. The [handoff](tests/agent-handoff.browser.mjs) opened frozen data through Studio's file chooser. |
| 13 | [Headless browser](sdk/headless.mjs) restricts app requests to loopback, checks the staged modules and uses the existing Windows Job guard. A fresh interactive session reproduced all 121 Python timestamps and elevations from a frozen package within 10⁻¹⁰ degrees. |
| 14 | [Two paired clients](tests/automation-review.browser.mjs) used independent tabs, projects and ports, a related fork, explicit grants and operator review. [Recovery tests](tests/automation-review.test.mjs) reject unrelated versions and withhold incompatible workflow state. Supported browsers share the existing worker budget. |
| 15 | [Setup instructions](BRIDGE.md) cover the downloadable bridge, optional skill, local installation, diagnostics and updates. The checker verified the loopback listener. Tests checked matching and differing schemas, invalid origins, single-use code rotation, discovery and revocation. Public candidate audit accepted 1,142 files and 125 models. |

## Regression record

The focused suite passed 155 tests in 28 files with no skips. Regenerate both static variants after source changes. Repeat [browser checks](docs/agent-platform/README.md) and run the following PowerShell commands from the repository root.

```powershell
$tests = Get-ChildItem tests -Filter '*.test.mjs' | Where-Object {
    $_.BaseName -match '^(agent-platform|active-publisher|automation.*|bridge-transport|report-transform.*|hosting.*|static.*|workspace-view|compute-queue|validation-dashboard|analysis-api|command-catalog|workflow.*)\.test$'
}
node --max-old-space-size=256 --test --test-concurrency=1 $tests.FullName
```

## Limits and release status

- Checks used the local app and the staged web build with actual Codex app-server calls. A deterministic client supplied mission commands. No live hosted update, new account permissions, external publication or hardware stress testing was performed.
- Authorize every fresh pairing. The bridge accepts only the canonical HTTPS origin or numeric loopback. Other LAN clients retain normal viewer access. It exposes no remote public AI endpoint.
- The optional branch store is browser-local. A checkpoint can be lost before its write finishes. Ordinary job handles, transfer IDs and undo stacks expire on disconnect. [Recovery rules](AGENT-REVIEW.md) describe grant changes and ancestry limits. Browser workers coordinate across tabs where SharedWorker is supported.
- Arbitrary extensions, specialists and project-defined report fields use runtime catalogs and table schemas. A client must look them up. Optional metadata may be unavailable. Validation covers the exercised modes and does not prove every possible combination. Exact quantiles need 8 bytes per input row of scratch space.
- Screenshots show isolated scenario graphics. They exclude other tabs, the operator's WebGL framebuffer and live weather. Sampling, reference and force-model limitations are recorded in [the quantitative report](docs/agent-platform/README.md).
