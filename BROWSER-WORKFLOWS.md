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

## What runs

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

## Recording, study setup and drafts

Use [Script console](SCRIPT-EDITOR.md) to record and debug editable commands, including reusable functions. Use **Parameter study → Save runnable workflow** for a scenario plus the study definition. Recording property edits alone does not capture a complete study or reproduce camera gestures.

**Recover drafts → Save private workflow** packages one working project with uncommitted editor inputs. It includes private data. The last step lists the editors from the supplied file. Add a step calling `of_draft` with `draft:{"$ref":"parameters.draft"}` and a zero-based `index` to see one editor. Review unresolved form fields or unfinished script text before translating them to commands. They never execute automatically. Resume and discard controls for the original browser drafts remain local to their owner.

## Scope and evidence

The saved workflow supplies commands, inputs and execution settings. Independent tools and data may require installed assets. The satellite catalog can change between runs. Pin specific elements and archive the resulting project for reproducibility. A changed decision rule can select a different winner. Review the selected case before using `of_promote`.

- [Runner test](tests/automation-workflow.browser.mjs) exercises sampling, stale writes, opening a copy and narrow layout.
- [Step and revision tests](tests/automation-workflow.test.mjs) exercise references, errors, cancellation and concurrent editing.
- [Recovery test](tests/studio-recovery.browser.mjs) exercises inert editor fields, reload and operator controls.
- [Independent mission replay](output/Automation/acceptance/replay/workflow.json) records case and report comparisons.
