# Study outputs in the Workbench

Use **Analysis → Study outputs** to bind a saved study's scalar histories or summary values to equations, tables, thresholds and reports. Studies run inside browser workers. Local automation can request the same calculations and page through the outputs.

## In Studio

1. Apply settings in the original study editor. Unsaved form drafts do not change a study's applied model.
2. Open **Analysis → Study outputs**, choose the applied study, then select **Run study**. Each output shows its unit, time range, frame or reference context and interpolation.
3. Choose **Live** or **Frozen**. Give the channel a stable, unique Workbench ID and a readable name. Select **Bind output**. The calculator, report and plotting editors can now use this channel like any scalar.
4. Move the receiver or change an applied setting. The panel updates status automatically. A stale live channel refuses evaluation until **Refresh this** or **Refresh stale** recomputes it, including dependent run metadata. The original frozen copy remains unchanged. **Refresh stale** commits the affected channels together. Undo on the Edit menu restores the previous revision.

A live channel stores the last solve so it can be saved offline. It tracks the exact study inputs and dependencies. Refresh is explicit because a solve can be expensive. A measurement outside its sampled span or across a declared gap yields missing data. Summary values remain constant. Live channels include their study, output path, time basis and originating run in the project. To preserve these links choose a full private project.

## Inspect several quantities together

In the original panel choose **Report Designer…**, select output fields and choose **Open selection**. From **Analysis → Study outputs** the same action opens the chosen field. The [designer](REPORT-OUTPUTS.md) captures the original data and records the source run. For a live calculation, first bind the output and then select that Workbench component.

Use `of_quantity` with a list such as `{"job":"<analysis job>","quantities":["history/timingNs","history/phaseSigmaNs"]}` for several fields. Inspect `of_results` for the exact field IDs on that job. Combined histories must agree at every UTC. Metadata distinguishes held values from interpolated values. For incompatible clocks, create separate jobs and align them with a declared policy in `of_design`.

## Automation workflow

Use the local bridge with **read**, **run** and **write** permissions in the paired browser. Obtain the latest revision from each successful response. Start with a scenario in the automation workspace. The following is a version 1 command document for an empty 30-minute scenario, for example 2024-04-14 00:00–00:30 UTC.

```json
{
  "version": 1,
  "commands": [
    {"action":"insert","kind":"point","id":"point:ridge","spec":{"label":"Ridge","latitude":38.5,"longitude":-106.5,"heightKm":1.8}},
    {"action":"configureStudy","mode":"create","domain":"pnt","source":"@pnt:main","spec":{"name":"Timing reference","receiver":"point:ridge","stepS":30}}
  ]
}
```

Pass this as **document** in **of_commands** with the latest revision, first in preview mode, then commit. For a different study use **of_catalog** with section **studyConfig** to see setup examples and configuration schemas. **specialists** lists adapters, and **sources** lists the applied models.

| Step | Call | Input |
|---|---|---|
| Solve | of_analysis | `{"request":{"id":"pnt","source":"@pnt:main"}}` |
| Check progress | of_job | Use the returned job ID as job. Wait for complete or inspect the error. Cancel with action cancel. |
| Search output metadata | of_results | Use job, offset and count. Follow next until null. Copy a returned quantity, such as history/timingNs. |
| Inspect numeric values | of_quantity | Supply the completed analysis job ID as job and the output path as quantity. Poll this new job, then page its rows with of_results. |
| Create a channel | of_bind | Use the payload below with the latest revision. Repeat with mode commit. |
| Compare | of_bind | Choose a new ID, display name and behavior frozen to retain a reference copy. |
| Inspect / refresh | of_catalog, of_refresh | Query section bindings. For refresh supply revision, mode preview then commit, and optionally ids containing live channel IDs. |

```json
{
  "revision": "<current revision>",
  "mode": "preview",
  "request": {"id":"pnt","source":"@pnt:main"},
  "quantity": "history/timingNs",
  "id": "liveTime",
  "name": "Live timing",
  "behavior": "live"
}
```

With a second binding named **fixedTime** and behavior **frozen**, create an equation and comparison report using a second document.

```json
{
  "version": 1,
  "commands": [
    {"action":"insert","kind":"component","id":"delta","spec":{"name":"Change in timing","op":"expression","refs":{"a":"liveTime","b":"fixedTime"},"params":{"formula":"a-b","unitPolicy":"checked","unit":"ns"}}},
    {"action":"insert","kind":"report","id":"comparison","spec":{"name":"Timing comparison","channels":["liveTime","fixedTime","delta"],"stepSeconds":30}}
  ]
}
```

Run **of_run** with request `{"id":"comparison"}` and query the paged rows. The difference should be zero before changing the scenario. Next commit a **set** command changing the site's latitude to 46 degrees. The live binding should become stale and the comparison should refuse to run until refreshed. Recompute, then run the report again to inspect changes. The first run is still available as evidence through its own job ID.

## Domain contracts

| Adapter | Applied source example | Example quantities |
|---|---|---|
| pnt | @pnt:main | history/timingNs, history/phaseSigmaNs |
| rf-spectrum | @spectrum | frame/integratedW |
| rf-operations | @rfOperations | receiver/downlink-path1-hop1-rate/locked |
| rf-campaign | @rfOperations | level/lossDb/33/jointPct |
| rf-study | @rfStudy | baseline/txPowerW/nominalS |
| resource-schedule | @schedule:ops | task/image/active, pool/pool/reserved |
| spacecraft-systems | bus | state/charge, summary/minCharge |
| engineering | @engineering | Use the returned telemetry and metrics paths |
| radiation | @radiation:3000000701 | dose-3000000701-worst/total, belt-3000000701-worst/tid |

See [RF study inputs](RF-AUTOMATION.md) and [named schedules](SCHEDULING.md) to set up the source for each binding. The examples use fixture names. Discover IDs with `of_catalog` and the study result before selecting a path. [The catalog snapshot](output/Automation/reference/specialists.json) contains each request schema.

Radiation paths include the spacecraft ID and the resolved model (`min`, `max`, `worst` or `import`). Selecting both phases produces separate `min` and `max` paths. Reordering comparisons preserves each binding. **Refresh stale** converts an older positional link such as `dose-1/total` only when its saved run identifies a unique case. If that case is missing, restore the spacecraft and model. If the original run is ambiguous, bind a new output. Frozen copies stay unchanged.

Available columns depend on the study. Use returned identifiers. A missing quantity, missing study, changed frame or incompatible unit requires restoring the source, correcting the request or binding a replacement. The display label alone is insufficient as a stable identifier.

Bindings are limited to numeric and boolean histories and numeric summaries exposed by these adapters. Specialist results are solved before evaluation. A trade or grid that substitutes a study dependency inside an existing evaluator is rejected. Recompute each design with its own applied settings and refresh its live channels, or intentionally use frozen evidence. Refreshing can hold both old and new histories in memory. Retain immutable evidence separately before making substantial edits.

## Verification

- `node --test tests/specialist-bindings.test.mjs` isolates clock and source invalidation, preserving frozen copies, gap interpolation, missing sources, edits to saved values, cancellation and project round-trip with synthetic samples.
- `node --test tests/specialist-radiation.test.mjs` checks migration and refusal of ambiguous runs. `node tests/specialist-config.browser.mjs` verifies dose and belt histories after reordering comparisons and changing the phase selection.
- `node tests/specialist-automation.browser.mjs` runs actual PNT and spacecraft systems solvers through the browser and local MCP bridge. It verifies catalog browsing, quantity pagination, live and frozen binding, formula/report comparison, rejection of stale values, preview, selective refresh and rerun. Evidence in `output/Study-outputs/automation.json`.
- `node tests/specialist-panel.browser.mjs` exercises the GUI, station edit and automatic stale status, then refreshes the changed channel. Screenshots in `output/Study-outputs/Study-binding-uHdu43`.

These checks verify integration and consistency, including exact equality between the original timing sample and its frozen copy. They do not independently benchmark the underlying physics.
