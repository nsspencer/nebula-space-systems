# Nebula Space Systems for analysts and AI clients

Version 1 • Workspaces, workers and data live in the browser. Begin with an empty, disposable workspace. Use a real mission only when its owner has authorized sharing that data with your client and its model provider. Keep private exports on the authorized machine. Never place pairing codes in transcripts, scripts or evidence.

[Download five synthetic workflows and the API reference](output/Automation/Workflow-starter.zip) or inspect the [machine-readable index](output/Automation/reference/index.json). The snapshot describes an empty workspace. Use `of_catalog` in the authorized browser session to discover the actual project, installed extensions, available bindings and current schemas. The [interactive review](output/Automation/Review.html) shows expected results and the limits of the example studies.

## Query, validate and visualize a study

Open [Connect AI](CONNECT-AI.md) and check `of_status` for mode, grants and revision. Use `of_live` for the operator’s selection, current camera, clock and recent activity. In Collaborate Live with Follow enabled, use `of_view` to show an object, map, camera, coverage output or completed analysis in the same window. Respect operator changes and refresh the revision before writing.

Use the [connection guide](BRIDGE.md) and [review guide](AGENT-REVIEW.md) to start a named, isolated branch. Use [workflows](BROWSER-WORKFLOWS.md) for repeated or conditional steps. The [SDKs](sdk/README.md) expose the same operations from Python and TypeScript.

Start with `of_catalog` and the **Look angle report** example. Create the example with `of_new`, preview its document with `of_commands` and commit at the same revision. Run `of_run` with `{"request":{"id":"angles"}}`. Wait for completion with `of_wait` and use the ID in place of `REPORT` below. Each analysis returns its own job. Inspect the new job's `of_results` summary after it finishes.

| Tool | Arguments | What to inspect |
|---|---|---|
| `of_results` | `{"job":"REPORT","count":3}` | Column IDs, units, base scale, dimension powers, available frame metadata, quality flags and provenance. |
| `of_query` | `{"job":"REPORT","column":"el","percentiles":[5,50,95],"buckets":80}` | Population deviation and percentiles in summary.stats. Rows contain bucket extrema in source order. Add `estimate:true` before requesting large exact quantiles. |
| `of_validate` | `{"job":"REPORT","column":"el","minimum":-90,"maximum":90,"maxStepSeconds":10}` | Check completeness, clock order, sampled bounds and step size. An unavailable reference remains unchecked. |
| `of_render` | `{"mode":"start","width":1100,"height":400,"columns":2,"views":[{"projection":"globe","grid":true},{"projection":"plot","job":"REPORT","column":"el"}]}` | Requires run and export. Preview a completed image with `{"mode":"preview","job":"IMAGE"}` or in **AI connected → Rendered views and exports**. |

Use `of_design` to ingest independent observations. Check source dates, units and coordinate frames. Use `of_transform` to align, derive, filter, group, order or select fields. Exact UTC matching is preferable for like-for-like samples. Specify a maximum gap for interpolation. Pass the resulting job and both column IDs to `of_validate` using `column`, `reference`, `referenceLabel` and absolute `tolerance`. Set `sigma` and `multiplier` for a symmetric margin on the tested limits. That margin is an assumption. It does not estimate uncertainty from the reference residuals.

Use `of_orbit_check` with a `vehicle` ID, `stepSeconds` and mission-specific `minimumHeightKm` or `maxEpochDistanceHours`. Check the returned model, reference epoch, Earth orientation source, interval coverage, finite states and sampled WGS84 heights. Energy and angular momentum invariants apply to unforced two-body coasts. A passing screen can still miss an extremum between samples. Repeat at a finer step, run `of_precision` for convergence and check model assumptions against independent evidence.

Add a `map` panel or set `follow` to a vehicle ID. Adjust longitude, latitude, zoom, labels, imagery, sites, tracks, samples and trail duration per geographic panel. A time plot reads one current numeric series with increasing UTC times. The plot retains pixel extrema and breaks on flagged gaps. Set `time` and `end` inside the scenario in UTC milliseconds, plus `frames` and `fps`, for an animated PNG. Use `mode:"estimate"` first. Animations and large previews use `of_stream` in file mode, then `of_transfer` and checksum verification. For vector plots request `of_stream` in start mode with `format:"svg"` on a typed job. The isolated imagery shows the supplied scenario without capturing the operator's desktop, full live WebGL scene or weather.

## Choose an entry point

For a round trip from Studio to a program and back, see the [GUI action and scripting guide](COHESION-GUIDE.md). For a selected quantity choose **Go to a property or tool → Inspect value → Show script** to capture its ID and UTC instant.

| Task | Where to start |
| --- | --- |
| Run a JSON workflow without a paired client | [Browser workflows](BROWSER-WORKFLOWS.md) · [Observation and relay examples](AGENT-REPLAY.md) |
| Operate Studio through a local agent | [MCP connection](BRIDGE.md) · [First script](#first-script) |
| Build and debug calculations | [Command reference](COMMAND-CATALOG.md) · [Editor](SCRIPT-EDITOR.md) · [Version 2 extensions](EXTENSION-WORKFLOWS.md) |
| Create, clone and manage objects | [Object edits](OBJECT-EDITS.md) · [Property inspection and changes](PROPERTY-EDITS.md) · [Inheritance](OBJECT-TEMPLATES.md) · [Catalog snapshots](AUTOMATION-CATALOG.md) |
| Work with analysis results | [Study bindings](STUDY-OUTPUTS.md) · [Report transforms](REPORT-TRANSFORMS.md) · [Report Designer and full SVG plots](REPORT-OUTPUTS.md) · [Map designer](REPORT-MAPS.md) |
| Analyze access, coverage and scheduling | [Coverage](COVERAGE-AUTOMATION.md) · [Sweeps and delivery](AUTOMATION-TRADES.md) · [Resource schedules](#resource-schedules) |
| Analyze trajectories and systems | [Orbit fitting and insertion](ESTIMATION-AUTOMATION.md) · [Targeting and prediction](CAMPAIGN-AUTOMATION.md) · [Lunar](AUTOMATION-LUNAR.md) · [RF](RF-AUTOMATION.md) · [Comparisons](COMPARISON-AUTOMATION.md) · [Engineering](ENGINEERING-AUTOMATION.md) |
| Move inputs and export results | [Project packages and orbit files](AUTOMATION-ARTIFACTS.md) · [Verified transfers](AUTOMATION-TRANSFER.md) · [Table presets](#table-presets) · [Property comparisons](#property-comparisons) |
| Navigate and compare | [Focus, layers and playback](WORKSPACE-CONTROLS.md) · [Kite formation](output/Automation/graph-acceptance/README.md) |
| Verify a calculation or time a job | [Validation plans](VALIDATION-AUTOMATION.md) · [Mixed benchmarks](BENCHMARK-AUTOMATION.md) |

## Connect

Open [Studio on this computer](http://127.0.0.1:4173/?mode=analysis). Run `node agent-client.mjs` in the installation directory. Select **AI session**, enter the temporary port and code, choose the empty scenario and grant only the permissions you need. The reference client accepts one JSON request per line. Send `{"list":true}` then `{"name":"of_status"}`. Use [MCP setup](BRIDGE.md) for an integrated agent host. Each client starts its own bridge. LAN access to the viewer is independent of the loopback-only bridge.

For local development, `import {openLab} from './agent-lab.mjs'` and `const client=await openLab()` create an isolated, offline browser and pair it with a separate MCP process. Use this only for synthetic trials. The returned interface has exactly three methods, `tools()`, `call(name,arguments)` and `close()`. Pass `{grants:[]}` for read only. The normal default lab gives write, run and export on its empty scratch space. Always await close in a finally block. A production client can instead import `openAutomation` from `agent-client.mjs`, call `await client.pairing()`, then wait for the owner to pair in Studio. Both paths use the same browser implementation. No web service performs analytical work.

## First script

The isolated `openLab()` example uses Node, the development dependency `playwright-core` and a local Chrome, Edge or Chromium browser. If you installed only the runtime dependencies, run `npm ci --include=dev` in a development copy of the installation first. Set `CHROME_PATH` to the browser executable if it is installed in a nonstandard location. A normally paired session in Studio does not require the test harness.

Save as a local .mjs file next to this guide and run with Node. The script discovers a working mission recipe, changes its sample step, verifies the batch and reads its results. Steady-state automation requires no mouse or screen access.

```js
import {openLab} from './agent-lab.mjs'
const client = await openLab()
let revision
async function call(name, args = {}) {
  const response = await client.call(name, args)
  if (!response.ok) throw Object.assign(new Error(response.error?.message ?? response.code), response.error)
  revision = response.revision
  return response.data
}
async function finish(job) {
  while (job.state === 'running') {
    await new Promise(resolve => setTimeout(resolve, 100))
    job = await call('of_job', {job:job.id})
  }
  if (job.state !== 'complete') throw Error(JSON.stringify(job))
  return job.id
}
try {
  const {rows} = await call('of_catalog', {section:'examples'})
  const {scenario,document} = rows.find(e => e.title === 'Look angle report')
  await call('of_new', {...scenario,revision})
  delete document.request
  const preview = await call('of_commands', {mode:'preview',revision,document})
  console.log(preview.changes)
  await call('of_commands', {mode:'commit',revision,document})
  const job = await finish(await call('of_run', {request:{id:'angles',stepSeconds:30}}))
  console.log(await call('of_results', {job,count:3}))
} finally {
  await client.close()
}
```

## Run a workflow from a shell

A local agent can use the [workflow client](output/Automation/run-workflow.mjs) from the installation directory. The first command checks the JSON structure and lists the step IDs. The second starts an isolated browser with synthetic or explicitly provided inputs, runs the full workflow, and writes one chosen response to a new file. No manual pairing is needed for this disposable browser. Only the browser executes the analytical operations. Development dependencies and a local browser are required as described under [First script](#first-script).

```powershell
node output/Automation/run-workflow.mjs output/Automation/confirmation/Harbor.workflow.json
node output/Automation/run-workflow.mjs output/Automation/confirmation/Harbor.workflow.json --run --step score --out Harbor-score.json
```

- The validator checks structure and references. Arguments whose values depend on earlier results are checked during execution. Review imported scenario data, grants and export flags before choosing `--run`.
- `--step` selects the output to save. The workflow still runs through its last step. The response envelope contains the revision and the returned data. For an inline file such as Harbor's **errors** step, append `--artifact` to write its exact text. A ready download descriptor also supports `--artifact`. The client verifies the streamed bytes before publishing the file. See the [Kite command and data formats](REPORT-OUTPUTS.md). The command refuses to overwrite existing files. Use Ctrl+C to close the disposable session.
- [Checked outputs](output/Automation/confirmation/cli/verified.json) include the workflow hash and row count. The two **studyRows** results were compared to the GUI-authored study files. **score** and **wideRows** were compared to the corresponding downloads from the installed browser UI. Time-dependent service data and newly generated IDs can vary between runs.

## Discovery and error recovery

Use `client.tools()` for transport schemas. Use `of_catalog` with a section and optional `query`, exact `id`, `offset` and `count`. Begin with `detail:"summary"` to save context. Omit detail to retrieve examples and JSON schemas. Follow `next` until it is null. A tool call returns `{version,ok,revision,data}` or `{version,ok,revision,error}`. Before pairing, the bridge can return a transport error such as PAIR_REQUIRED.

| Sections | Use |
| --- | --- |
| tools, commands, kinds, examples, request | Discover accepted actions, object definitions, setup documents and request formats |
| operations, units, objects | Search formulas and geometry, inspect compatible units and find live IDs |
| inputs, outputs | Find valid study controls, bounds, metric names and statistics |
| specialists, sources, studyConfig, bindings | Discover specialist workers, applied configurations and linked channel status |
| extension, transform, map | Get versioned extension, table and spatial settings |

1. Call `of_status` to read grants, epoch, UTC interval, revision and jobs. Use `of_new` with a name and start/end UTC Unix milliseconds. Use scenario-relative times only where a field explicitly requests them.
2. Inspect `of_catalog` and [object contracts](COMMAND-CATALOG.md). Give each object a stable ID. List setup actions only once when combining examples. Use `of_commands` with `document:{version:1,commands:[...]}`. Valid modes are inspect, validate, preview and commit. Inspect permits read operations only. Preview returns proposed changes and affected objects. Pass the exact reviewed revision to commit. A failed command rolls back the batch. `of_history` accepts undo and redo with a revision.
3. On error, record the code, path, message and hint. Read the schema at the failing command, correct the input and preview again. On STALE, inspect the new state and reconsider the edit. Never silently substitute a revision or retry a write after losing a reply. Check status, object IDs and the audit trail first. DENIED requires the operator to change the grant.
4. Submit `of_run` for a report, scalar, grid, point, explanation or interval list. Repeated requests can share frozen pages when the exact dependencies agree. Set `fresh:true` to force recalculation. Use `of_job` with action status, cancel, pause or forget. Use `of_results` with job, offset and count. A result with `job.current:false` is historical. Its revision and original project remain available until that job is forgotten or its session ends.
5. The [editor](SCRIPT-EDITOR.md) supports reusable functions and recorded edits. [Object templates](OBJECT-TEMPLATES.md) keep local overrides separate from inherited properties. [Analysis API](ANALYSIS-API.md) documents the underlying version 1 documents.

## Trade studies

A minimal `of_study` call after the sample script builds its report, using the exact node IDs and keys from inputs and outputs, is shown below. A parameter can belong to a spacecraft, instrument or calculation. For an actual trade, check bounds, units, direction, missing data, constraints and whether each input influences its intended metric.

```json
{"mode":"estimate","recipe":{"method":"grid","seed":1957,"stepSeconds":15,"dimensions":[{"node":"sat:3000000701","key":"perigeeKm","values":[450,500,550]}],"metrics":[{"node":"el","stat":"max","direction":"max"}]}}
```

Inspect the estimate, then change mode to start. For a resumable trial specify `keep:true`. To test interruption, set `pauseAfter:2` on a sufficiently large grid. The pause occurs at a completed batch boundary and a small experiment may finish first. Poll until paused or complete. Use `of_study({mode:"resume"})` within the same workspace. To recover in a different session, export the checkpoint and **private** project separately. Import the project, then resume with the parsed checkpoint or a verified upload. Paired and workflow checkpoints live in the private session until closed. Export a checkpoint before disconnecting. Ordinary Studio studies retain their browser recovery store. Checkpoints can contain private inputs. Never assume an unsaved session can be restored with a job ID.

Use `of_results` to inspect individual cases including parameters, reasons, rank, feasibility and missing data. CSV displays a one-based Case and a separate zero-based API index. Use the original zero-based API index with `of_promote({job,index,mode:"preview",revision})` before committing it. Preserve a baseline and rerun the improved design. Compare by exact timestamps, common units and stable IDs. Keep independent validation separate from replay consistency.

## Custom models and outputs

For a reusable scientific analysis, call `of_catalog` with `{"section":"science"}` or read the static MCP resource `nebula://reference/science`. It includes a typed dataset, a NumPy example and a workflow v2 example that uses a declarative transform. Use `of_custom` to inspect, validate, capture input data, define analyses, run and retain results. Preview edits before committing at the same revision. The read and run grants let you inspect a project. Commit also requires write access. Python requires its own operator review even when a workflow was reviewed earlier. See [scientific SDKs](docs/EXTERNAL-SCIENCE.md) for browser calls and separately authorized local Python.

Read [extensions](EXTENSIONS.md) and [version 2 compositions](EXTENSION-WORKFLOWS.md) and query `of_catalog({section:"extension"})`. Use the published schema to create your own package with a source, revision, validity and explicit units. Call `of_extension` with `package` and optional input bindings. Inspect the preview, then validate and commit the returned document through `of_commands`. The compiler accepts data. It never loads network scripts. Unknown operators, incompatible units and missing models should fail before installation.

Read [Study outputs](STUDY-OUTPUTS.md) and use the specialist catalog to find available study types. Configure saved inputs first, discover configured objects using `section:"sources"`, then call `of_analysis({request:{id,source}})`. Results are one row per output quantity. Pass a completed analysis job and the quantity path to `of_quantity` for a separate job containing samples. To use a quantity across other analyses, preview and commit `of_bind` with request, quantity, id, name, revision and behavior live or frozen. Check `bindings` for stale or unavailable inputs. Preview and commit `of_refresh` to update linked channels. Frozen samples keep their original revision.

## Reports, plots and evidence

[Compare three spacecraft](output/Automation/confirmation/Kite.workflow.json) or review the [independent check](output/Automation/graph-acceptance/README.md) of every CSV value and all 3,243 plotted vertices. [Report Designer](REPORT-OUTPUTS.md) accepts completed workflow results, agent tables, specialist histories and Studio table exports. Use `of_catalog` section `figure` for SVG options. `of_stream` writes a complete CSV, JSONL or SVG from a typed job. CSV and JSONL can pause and resume at page boundaries in this session.

In Studio, open **Analysis → Report Designer**. Select one or more reports or calculations. Choose an explicit UTC alignment and gap policy when comparing sources. Add derived fields, filters, grouping and output units. Select **Run design**, then select a UTC entry to seek or switch to **Graph**. Graphs display the selected results page. Adjust Page size to inspect a longer range. **CSV** exports the full table. **JSONL** preserves page metadata and quality. **Inputs** includes the private project. Saved templates are local to this browser. Use **Export script** to share a reusable design. Use **Edit or paste a script** to reopen one.

Call `of_design` with the arguments from a saved design to calculate it from the active scenario. Call `of_transform` to compare completed jobs. Give each one an alias. A comparison with an earlier revision uses `sources:[{id:"current",job:a},{id:"baseline",job:b,allowHistorical:true}]`. A historical source must belong to the same project. Its derived jobs remain historical while the original input is out of date. `of_query`, `of_validate` and `of_publish` take `allowHistorical` alongside `job`. Frozen rows remain readable through `of_results`. Specify `mode:"preview"` or `mode:"run"` and a version 1 spec for `of_transform`. Primary columns use their IDs from `summary.table.columns`, secondary ones use alias.field. Read [table transformations](REPORT-TRANSFORMS.md) for formulas, quality rules and examples.

```json
{"version":1,"align":{"mode":"exact","join":"inner"},"derive":[{"id":"delta","formula":"a-b","refs":{"a":"el","b":"baseline.el"},"unit":"deg"}],"select":[{"column":"time"},{"column":"delta"}]}
```

An agent should deliver the scenario or a reconstruction script, command log, model versions, design settings, seeds, assumptions, validity and sampling limits, objective and constraints, numerical tables and a reproducible conclusion. Do not include secrets or owner locations in public evidence.

- Export with `of_export({kind:"csv",job,offset,count})` or kind json. Concatenate CSV pages in order. Only page zero includes headers. Keep JSON for typed values and quality. Follow next until null. Use kind project and job to select the scenario that produced a given run. A mixed-revision comparison requires the original projects of **each source**.
- Project exports default to redacted. Use private only for authorized local reproduction. Large file support is in [verified transfers](AUTOMATION-TRANSFER.md). Kind audit returns action names and outcomes without command arguments. Choose **Open copy in Studio** to inspect a separate copy. Save it before leaving. Disconnect stops the client's access and its running jobs.
- The [workflow inventory](output/Automation/inventory/README.md) distinguishes direct, partial and missing operations. The [roadmap](AUTOMATION-ROADMAP.md) records tested paths. Do not assume all specialist dialogs have a scripted equivalent.

## Repeatable views and radio networks

Use the read-only `workspace` action to inspect saved view IDs, projection, current time, cameras, graphics, output definitions, lanes and named tasks. Edit times in UTC milliseconds. A `scenario` edit changes name, epoch, start, end, mask or time. It preserves the original element epochs. A `configureWorkspace` edit changes one or more viewer or timeline properties. New viewers need name, ID and camera projection. An existing view can be patched by ID. Tracking uses graph IDs for from and to. A globe keyframe needs a unit quaternion, and a map keyframe needs normalized x, y and zoom. Use the same reference frame throughout a camera path. A saved task restores display state against the current mission. Use **Open copy in Studio** to see the generated workspace.

```json
{"version":1,"commands":[{"action":"configureWorkspace","spec":{"views":[{"id":"overhead","name":"Overview","camera":{"view":"map","map":{"x":0.5,"y":0.43,"zoom":2}},"layers":{"clouds":false}}],"activeView":"overhead","task":{"mode":"save","name":"Map inspection"}}},{"action":"workspace"}]}
```

For a multi-hop connection, inspect `of_catalog` kinds chain, rfEquipment, rfAntenna and rfLink. Begin with geometry and one empty leg object per hop. Alternate paths share endpoints. Use mode routes on of_run to get known, service and per-route intervals. RF links reference reusable signal, receiver channel and environment IDs in their profile. A channel references its receiver as device and a receiver references its front end. Use impact before changing a shared part. A coverage output of kind curve, map or table points to a coverage definition, with a figure ID for a map.

The two [independent observation](output/Automation/acceptance/first/README.md) and [relay](output/Automation/acceptance/second/transcript.md) studies include runnable examples. Their models are synthetic and their numerical checks cover only the stated conditions.

## Working with calculation files

`of_library` operates only on selected calculations or a file you supply. Extract by component or report ID, validate the returned tool, then map each input role to a compatible object. The binding result contains editable insert commands. It changes the mission only when those commands are committed. `of_terrain` similarly returns proposed station constraints. The local relief calculation samples 360 azimuths over distances from 2 to 180 km. It cannot resolve nearby structures. A new location requires a fresh mask.

```js
const {tool} = await call('of_library', {action:'extract',id:'angles'})
const {inputs} = await call('of_library', {action:'validate',tool})
const bindings = Object.fromEntries(inputs.map(input =>
  [input.id, input.type === 'satellite' ? 'sat:3000000701' : 'point:gs']))
const copy = await call('of_library', {action:'bind',tool,bindings})
const preview = await call('of_commands', {mode:'preview',revision,document:copy.document})
console.log(preview.changes, preview.affected, preview.preserved)
```

This example uses the first script’s look-angle mission. Review any input defaults and labels before sharing a file. A tool can contain proprietary expressions and data.

## Resource schedules

For repeated analysis, [save a named recipe](SCHEDULING.md) with task IDs, then use `of_analysis` with a request such as `{"id":"resource-schedule","source":"@schedule:pass"}`. Bind the scheduled duration or task state with `of_bind`. Use `of_quantity` with `quantities` to compare several fields on a common clock. The [worked example](output/Automation/study-charts/verified.json) shows an idle instrument during the post-task reservation.

Create a condition or interval in the Workbench. Pass its ID as the event for each task. Use `of_schedule` in estimate mode first. Inspect each result for resource conflicts. A positive rate generates data and a negative rate drains storage. A zero duration requests the whole event window. The scenario and recipe are captured in the job. Supply the completed job and a unique prefix to preview or commit accepted windows. Publication requires both run and write permission and a current revision. Refer to the [schedule test](tests/automation-schedule.browser.mjs) for a complete input set.

## Verify accuracy

Use [validation plans](VALIDATION-AUTOMATION.md) for finite repetitions, history, raw sample inspection and rescoring. The [mixed benchmark](BENCHMARK-AUTOMATION.md) can exercise concurrent propagation and coverage with optional cancellation. Both honor the operator's local limits.

- `of_controls` with mode catalog lists available reference suites. Select validation with a list of checks, gmat for the installed comparison fixture, or annual for a specific archived reference case and day. Supply a previous validation job as baseline to examine differences. Local reference comparisons do not require a running GMAT or Orekit service.
- `of_precision` compares report sampling, event resolution, orbit integration, coverage or a completed parameter study. For studies use axes first. Check the resulting measurements and case reversals. Use mode table for events, changes or cells as listed in the result. Coverage axes include spacing, time and refine. Refine switches from sampling to event refinement.
- To keep a refined report or grid, use `of_precision` mode proposal with its original precision job and a new ID. Use the returned insert document in a preview and commit. A coverage ID starts with `coverage:`. The new definition has no sweep. The source is preserved.
- `of_compute` inspects the current policy. With write and run permissions, mode configure accepts temporary worker settings and the current revision. Reset removes the override. Device-wide quotas remain in force. Repeated calculations do not reuse the prior session report cache entry if the compute policy changed. Set `fresh:true` on `of_run` to request a new calculation directly.

## Preserving and reusing results

A job is an immutable result of its original inputs. Its `current` flag indicates whether the tracked dependencies still match the workspace. Compare archived rows freely. Review a fresh run before changing a design. The opaque revision returned by a read identifies the project that was read. Following a concurrent edit, a write using that revision will be rejected. Undo/redo changes the working project and leaves finished jobs available for review.

| Goal | Call |
| --- | --- |
| Store a report in the project | Use `of_reports` action freeze with mode preview, revision, job and optionally name, offset and count. Commit after review. The browser checks every archived value and quality marker in the requested range against the original calculation. |
| Recover a frozen report | List with `of_reports`, read by snapshot ID, then page `of_results`. The output identifies the captured run. A removed snapshot is still present in previous exported project versions. |
| Apply a chart to other objects | Use saveStyle with report and name. Use bindStyle with the returned style ID, a bindings map keyed by role ID and an optional name. These writes support preview. Personal browser styles stay private. |
| Preserve a numeric column as evidence | Use `of_publish` with job, column, new component ID, mode and revision. Choose a time column or one zero-based row for a constant. Interpolation defaults to exact. Historical samples from the same project require `allowHistorical:true`. |
| Recalculate after an edit | Use `of_bind` with behavior live for supported study outputs. Inspect bindings and call `of_refresh` on the affected sources. Never treat a frozen column as a live solver. |

Binding a report style creates new IDs on each insertion. Use the committed response IDs downstream. A snapshot includes original model and timing information. Reproducing a large snapshot requires enough memory for the selected report range. Read raw results in pages when you only need numerical evidence.

## Table presets

Choose **Save JSON** in Studio’s table export dialog to keep a portable preset. Use the same column layout in the source job. Confirm its order and unit metadata first. For a complete vector plot, use `of_stream` with format `svg`. Use the interactive chart for local image formats and chart-specific options.

```js
const file = await call('of_export', {
  job, kind:'table', offset:0, count:361,
  preset:{format:'csv', columns:[1,0], labels:['UTC','Elevation'],
          time:'iso', precision:4, missing:'NA', delimiter:';', stride:2}
})
```

Column indices and page offsets are zero-based. First and last are one-based within the page. Each formatted page is a standalone file. Filtering, sorting and sampling apply to that page. For global operations over a large source, transform the dataset first and page the transformed result. A formatted export materializes the requested page in a browser worker. With `chunked:true`, the output goes to [verified downloads](AUTOMATION-TRANSFER.md). Preserve raw JSON along with a presentation file for missing-value flags, original units and precision.

A large source can exceed the client context window even when the browser job succeeds. Ask for the schema, then a small page, and request only the columns and summaries needed to make the next decision.

## Property comparisons

In Studio use **File → Export data → Object properties**. Choose the objects, then the side-by-side layout. For the paired browser, use `of_export` with the export grant and explicit `private:true`. Applied values can contain coordinates and private hardware settings. Unsaved edits in a dialog are separate. The following example uses an authorized local client and the two synthetic stations from the [comparison test](tests/automation-properties.browser.mjs). Use `of_catalog` with section `objects` to substitute IDs from your mission.

```js
const status = await client.call('of_status')
if (!status.ok) throw Error(status.error.message)
const request = {
  kind:'properties', private:true, revision:status.revision, count:128,
  selection:{ids:['point:north','point:south'],layout:'wide',search:'latitude deg'},
  preset:{format:'json',includeMeta:true}
}
for (let offset = 0; offset !== null;) {
  const page = await client.call('of_export', {...request,offset})
  if (!page.ok) throw Error(page.error.code + ' ' + page.error.hint)
  const table = JSON.parse(page.data.text)
  // Consume table.rows and keep table.metadata alongside the results.
  console.log(table.rows.length, table.metadata.revision)
  offset = page.data.next
}
```

- Set `selection.view` to `properties`, `objects`, `dependencies`, `profiles` for effective RF properties, or `scenario` for applied scenario settings. For an object directory or dependency list, use `name` to filter by name or ID. For properties, `search` matches words in names, units, references and field paths. With no IDs or scope the default is all objects. Use `scope` for a class such as `points` or `vehicles`. The order of explicit IDs determines the comparison column order.
- `total` counts source rows after the selection and before any preset filtering. A page with no displayed rows can still have a non-null `next`. Keep the original revision across pages. On STALE, inspect the changes and restart the export. Each page scans the selected inputs in the browser. For a large selection, filter by ID first or request a larger page with `chunked:true` and use [byte transfers](AUTOMATION-TRANSFER.md).
- [The comparison](output/Automation/properties/verified.json) checks both clients, units, order, raw JSON and rounded CSV. [Pagination tests](tests/studio-data-tools.test.mjs) include the last few items of an array with 200,003 values. Wide comparisons maintain a unique field index and allocate value columns for the selected page.
