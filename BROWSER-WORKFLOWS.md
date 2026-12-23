# Run a mission script in Nebula Space Systems

## First run

1. Open [Studio on this computer](http://127.0.0.1:4173/?mode=analysis) or [Studio on the home network](http://127.0.0.1:4173/?mode=analysis). Choose **Run workflow** on the welcome screen. From an open mission choose **Utilities → Script console → Workflow**.
2. The example creates a spacecraft and a fixed station, samples elevation every 10 seconds and exports one hour to CSV. Choose **Check**, **Step** and then **Continue**. The last step should have 361 rows plus its header.
3. Pick **samples** to inspect the first 10 rows. That step requests only 10. Select **file** and choose **Download** to check the full CSV with 361 data rows. The inspector may shorten the preview.
4. Set `parameters.sampleSeconds` to 20 and run again. Download **file** again and check for 181 data rows. Use **Save workflow** to keep your edited source.
5. Choose **Open copy in Studio** to review the result as a separate mission. Save the project if you want to keep it. Stop or close the workflow to discard the working session. Download job outputs and checkpoints first.

For all five examples and the API reference, extract the [starter ZIP](output/Automation/Workflow-starter.zip). You can also download the [observation study](output/Automation/acceptance/replay/first/author/mission.workflow.json) or the [relay study](output/Automation/acceptance/replay/second/author/mission.workflow.json) and use **Load JSON**. [Study export and replay](AGENT-REPLAY.md) describes the exact settings and validation.

For a graphical comparison, load [Kite](output/Automation/confirmation/Kite.workflow.json) and choose **Run**. Select **ranges** or **difference** and then **Download file** for the actual SVG. Select **table** to download the CSV. Use **comparison → Open in Report Designer** for synchronized graphs and a copy of the original project. **Descriptor JSON** contains a short-lived handle. Download files before closing this session. [Plot and data guide](REPORT-OUTPUTS.md).

Two further workflows exercise the installed client with no prior mission.

| Example | Steps to inspect | Expected result |
| --- | --- | --- |
| [Harbor](output/Automation/confirmation/Harbor.workflow.json) | **score**, **errors**, **proposal**, **preview**, **commit**, **checkOrbit**, **settings** | [Orbit fitting](ESTIMATION-AUTOMATION.md) uses 61 sampled positions, then scores 120 later epochs. The same ideal two-body model generates both trajectories. The small residual measures numerical recovery only. The additional check includes the cutoff and the next 120 epochs. |
| [Passband](output/Automation/confirmation/Passband.workflow.json) | **links**, **narrowCsv**, **preview**, **commit**, **oldStatus**, **wideCsv**, **settings** | Observe 61 samples each at 2 MHz and 21 MHz. The tone at +9 MHz falls outside the narrow band and inside the wide band. The two-second calibration pulse stays at −125 dBW when present. [Live RF quantities](RF-AUTOMATION.md) expose both channels. |

The workflow editor previews and commits inside the isolated copy. Use **Step** to stop before a commit and examine the proposed changes. The **settings** steps explicitly export private values from these synthetic scenarios. Inspect those requests before adapting the workflows to sensitive missions.

## Ordered version 1 workflows

The browser and the [paired client](AUTOMATION.md) both call the same session dispatcher. The runner uses a private workspace with read, write, run and export access. It starts empty unless you explicitly select an open scenario copy. No pairing or model account is needed. Uploaded scripts can process the inputs available in this workspace. Inspect them first. An individual command batch is atomic. An entire workflow can include multiple committed batches within the isolated copy.

- `version` is 1. The optional `name` is a string. `parameters` is an optional object containing JSON data.
- `steps` is a nonempty ordered array. Use unique IDs starting with a letter, followed by letters, numbers, hyphens or underscores. Each step names one public `tool` and its `args` object. The right pane contains each tool's current schema.
- An argument of the form `{"$ref":"mission.revision"}` resolves to a previously returned field. Keep the response envelope, including `data`. Use `{"$ref":"parameters.name"}` for a parameter and `{"$ref":"samples.data.rows.0"}` for the first returned row. References cannot point forward.
- Set `wait` to true for calls that return job descriptions. The runner polls until complete or paused and updates the step's data with the final job description. A paused job needs a checkpoint or resume action. Use `of_results` for completed jobs.
- **Check** verifies the document, identifiers, tool names and references. Some arguments can only be validated after earlier steps complete. Use a preview operation to review model changes before applying them. **Step** runs the next call. **Stop** cancels the private session, including its running jobs. A new run starts in a fresh copy.
- Results from each step remain available in the open workflow. Avoid embedding an entire large study in the script. Prefer a small first page, a selected column, or verified file transfers. Use a paired client for paging loops, adaptive decisions and incremental downloads.

### A short example

This creates an empty scenario and lists the Workbench operations involving distance. The project epoch and clock are in UTC Unix milliseconds.

```json
{
  "version": 1,
  "name": "Explore the Workbench",
  "parameters": {"name": "Orbit concepts"},
  "steps": [
    {"id": "start", "tool": "of_status"},
    {"id": "mission", "tool": "of_new", "args": {
      "revision": {"$ref": "start.revision"},
      "name": {"$ref": "parameters.name"},
      "start": 1797292800000, "end": 1797296400000
    }},
    {"id": "quantities", "tool": "of_catalog", "args": {
      "section": "operations", "query": "distance"
    }}
  ]
}
```

To use the same JSON with a local agent, follow [Run a workflow from a shell](AUTOMATION.md#run-a-workflow-from-a-shell). The browser executes the study in both cases.

## Dependency workflows in Studio and MCP

Choose **Try sampling sweep** for a complete version 2 example. It builds the same look-angle mission, runs three sampling intervals and checks each result. Choose **Dependency plan** to see the order and which calls can share a worker wave. **Step** runs one iteration of the next available step. **Pause** lets current calls finish, then **Continue** resumes in the same private session. Closing this editor discards its session. Keep the document with **Save workflow**. For crash recovery, use a paired branch with checkpointing enabled.

The expected sample counts for the one-hour report are 361, 181 and 121 for intervals of 10, 20 and 30 seconds. The first and last times are included. Set `parameters.seconds` in ascending order if using the built-in example's first row as the finest result. Verify the output of **samples** before increasing the number of cases. The full reports remain in session jobs, while each sweep row keeps the job ID and sample count.

### Step reference

Version 1 remains ordered. Version 2 derives dependencies from every `$ref` and the optional `after` list. Forward references are valid. If a read must follow an edit, depend explicitly on that edit even when its response is unused. Keep all dependent writes linked by revisions. An independent step may run before a dependent write further up the document.

| Field | Behavior |
| --- | --- |
| `id` | Unique step key. Reserved names include `parameters`, `iteration`, `point`, `previous`, `response` and `local`. |
| `tool` and `args` | Call an existing operation under its normal grants. Use `wait:true` for jobs. Nested `of_workflow` calls are rejected. |
| `body` | Ordered array of calls with local IDs. `local.A.data` reads the response of an earlier call A. The last response becomes the step output. Pause may preserve a partially completed body. |
| `value` | Compute a JSON value using the expression language. Choose exactly one of `tool`, `body` and `value`. |
| `when` | Boolean checked before each iteration. False skips this point and returns `skipped:true` with null data. Guard consumers of skipped steps. |
| `sweep` | Map of nonempty lists or references to them. Points are generated in Cartesian order with the final axis changing fastest. Each `data.rows` entry contains `point` and `response`. |
| `repeat` | Supply a positive integer `max`. Omit `until` for a fixed loop. Otherwise a false test at the bound raises `NO_CONVERGENCE`. `iteration` starts at zero. `previous` holds the last projected response or `initial` on entry, default null. |
| `assert`, `message` | Check a boolean on each successful iteration. False stops further scheduling with `ASSERTION_FAILED`. Prior commits remain in the private workspace. |
| `select` | Project the response's `data` before keeping it. Inside `select`, `assert` and `until`, `response` refers to the original response. Repeated steps retain just the final iteration per point. |

Set `concurrency` on the document to opt into parallel execution, default 1. Parallel reads and supported awaited calculations share a wave until the browser worker and memory budgets are reached. Potentially mutating calls run alone within that workflow. Sweep cases within a step run one at a time. Repeated job producers wait for new jobs before launching the next case. Standard `of_run` results reuse exact eligible session inputs unless `fresh:true`. Use `of_job` with `action:"forget"` in a body after extracting all needed fields to release a completed job in large studies. A later step cannot read a forgotten job.

### Example with a convergence check

This small arithmetic example doubles a sample count until the interval meets each requested resolution. It checks spacing only. Validate the physical result separately, for example with `of_precision`.

```json
{
  "version": 2,
  "parameters": {"spanSeconds":3600},
  "steps": [
    {
      "id":"grid",
      "sweep":{"maxSeconds":[60,30,10]},
      "repeat":{
        "max":12,
        "initial":{"data":1},
        "until":{"$op":"le","args":[
          {"$op":"div","args":[{"$ref":"parameters.spanSeconds"},{"$ref":"response.data"}]},
          {"$ref":"point.maxSeconds"}
        ]}
      },
      "value":{"$op":"mul","args":[{"$ref":"previous.data"},2]},
      "assert":{"$op":"gt","args":[{"$ref":"response.data"},0]}
    },
    {"id":"count","value":{"$op":"length","args":[{"$ref":"grid.data.rows"}]}}
  ]
}
```

Expect 64, 128 and 512 intervals. Expressions support numeric `add sub mul div min max abs`, scalar comparisons `eq ne`, numeric comparisons `lt le gt ge`, boolean `and or not`, conditional `if` and array `sum mean length at`. `if` takes test, true branch and false branch. `at` uses a zero-based index. Boolean operators short-circuit. Number operations reject nonfinite inputs or results. Use consistent units. Only literal workflow expressions execute. Tool response fields are data.

### Agent control and recovery

Use `of_workflow` with one of the following modes. Each operation returns the regular response envelope. Read the flow ID from `data.id`, distinct from a calculation job ID.

1. Send `validate` with `document`, then `start` with the same reviewed document. Inspect dynamic arguments as each tool runs. Validate checks structure and static inputs.
2. Use `list` or `status` with the run `id`. Inspect `active` for step, point, iteration and running job IDs. `completed` counts finished steps.
3. Send `pause` or `checkpoint` with `id`. Wait for `paused` before `resume`. A short run may already be complete. Changes to the scenario or compute policy invalidate resume. If only the settings changed, restore the original `of_compute` settings first. Include deliberate engine changes as explicit workflow steps. A failed assertion, an external edit or a nonconverging loop requires review and a new run.
4. Use `result` with `id` and `step`. For sweeps read `data.data.rows` and follow `data.data.next` with `offset` and `count`, default 50. The two levels are the MCP response and the saved step response.
5. `cancel` stops scheduling and requests cancellation of jobs the flow created and is awaiting. It leaves other session work alone. `forget` drops the flow after it stops. Job data has a separate lifetime.

Checkpointing a workflow pauses in memory. To recover across disconnects, enable **Checkpoint this branch in this browser** before pairing. This may store private inputs, workflow documents and step results. Only use it on a trusted device. Reconnect to the exact recovered branch with the original grants and resume explicitly. The runner refuses to replay an interrupted potential edit. After reload, dependent reads can reconstruct a completed, awaited `of_run` or `of_analysis` job at the same revision and compute policy. This runs the calculation again. `replayingJobs` counts such replacements. Original job handles, transient transfers, other job types and live environmental inputs are not restored by the flow. Archive critical results independently.

### Reusable scientific analysis

Call `of_catalog` with `{"section":"science"}` and read `data.rows[0].workflow` for an executable v2 transform. Validate it first. Running the example in a scratch project adds a synthetic dataset, a named analysis and a retained result. Use distinct IDs before trying it in an existing project. A custom edit is a scheduling barrier. Set `wait:true` on `of_custom` steps that run or open a result. Inspect the checks before using that result in other calculations.

Explicitly retain the completed custom job before checkpointing. At the same project revision and compute policy, a dependent read can reopen the saved output after recovery without running the calculation again. Unretained script results cannot be recovered this way. Reopen the original definition and start a newly reviewed run. Approval to execute Python never survives recovery.

## Recording, study setup and drafts

Use [Script console](SCRIPT-EDITOR.md) to record and debug editable commands, including reusable functions. Use **Parameter study → Save runnable workflow** for a scenario plus the study definition. Recording property edits alone does not capture a complete study or reproduce camera gestures.

**Recover drafts → Save private workflow** packages one working project with uncommitted editor inputs. It includes private data. The last step lists the editors from the supplied file. Add a step calling `of_draft` with `draft:{"$ref":"parameters.draft"}` and a zero-based `index` to see one editor. Review unresolved form fields or unfinished script text before translating them to commands. They never execute automatically. Resume and discard controls for the original browser drafts remain local to their owner.

## Scope and evidence

- [Dependency graph tests](tests/automation-flow-graph.test.mjs) cover validation, convergence, memory admission, permissions, cancellation and recovery.
- [Studio and MCP comparison](tests/automation-flow-graph.browser.mjs) runs the sampling sweep from scratch in both interfaces under the graphics guard.

On 23 December 2026 the Windows check returned 361, 181 and 121 samples through each interface. The MCP run paused, saved a named version, disconnected, reloaded Studio, paired again and resumed. With `NEBULA_VERIFY_SCHEMA=yes` and the optional [SDK test dependencies](BRIDGE.md#verification), 25 workflow replies and two status replies passed schema validation. The guarded browser and automation job peaked at 1,008.4 MiB on the deferred graphics route. This compares two entry points into the same analysis engine. It does not independently establish orbital accuracy.

The saved workflow supplies commands, inputs and execution settings. Independent tools and data may require installed assets. The satellite catalog can change between runs. Pin specific elements and archive the resulting project for reproducibility. A changed decision rule can select a different winner. Review the selected case before using `of_promote`.

- [Runner test](tests/automation-workflow.browser.mjs) exercises sampling, stale writes, opening a copy and narrow layout.
- [Step and revision tests](tests/automation-workflow.test.mjs) exercise references, errors, cancellation and concurrent editing.
- [Recovery test](tests/studio-recovery.browser.mjs) exercises inert editor fields, reload and operator controls.
- [Independent mission replay](output/Automation/acceptance/replay/workflow.json) records case and report comparisons.
