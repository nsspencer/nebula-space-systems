# Move a result between Studio, a workflow and a local agent

Start with [Kite](output/Automation/confirmation/Kite.workflow.json) to compare two orbits against the same reference spacecraft. The two-body model is deliberately simple. It makes it easy to check the times, phases, units and report math.

## Explore a result without changing the original

1. In [Studio](http://127.0.0.1:4173/?mode=analysis) choose **Run workflow → Load JSON**, select the Kite file and choose **Run**. In the results list, **score** holds the sampled statistics. **ranges**, **difference** and **table** each have a **Download file** action. The adjacent **Descriptor JSON** contains the session handle and digest. Handles expire when the session ends.
2. Select **comparison → Open in Report Designer**. This opens a copy of the source job's mission with a frozen table attached. Keep other downloads before leaving the workflow. Use **Run design** to view the table. The original counts are 1,081 rows, two distances in kilometres and their difference in metres. Negative values mean the outer vehicle is closer to the reference.
3. Under **Columns, units and graph style**, select the two range columns. Set **Layout** to **Overlay matching units**. To keep a common vertical scale across repeated designs, use 0 and 500 for the shared minimum and maximum. For individual lanes, expand **Line and axis** under each series and choose bounds, colors, stroke type and weight. Clear both limits to return to automatic scaling.
4. Choose **Run design → Graph**. Inspect a point to seek on the project timeline. The interactive graph shows the selected page. **Plot SVG** draws all selected rows, including those on other pages. **Map** uses the [map settings](REPORT-MAPS.md) for spatial fields. **Format page…** opens the Studio formatter for the current page. **CSV** and **JSONL** export the entire result.
5. Keep the [raw comparison](output/Automation/graph-acceptance/Kite.csv), [overlaid chart](output/Automation/graph-acceptance/Kite.svg) and [residual chart](output/Automation/graph-acceptance/Difference.svg) together. Read the [independent acceptance notes](output/Automation/graph-acceptance/README.md) for tolerances and model limits.

## Other entry points

| Starting point | Operation | What it preserves |
| --- | --- | --- |
| Connected AI session | Select a completed result under **AI connected** and choose **Open in Report Designer**. The paired workspace needs run and export grants. | The mission as it stood when this job started. Later edits remain in the paired session. |
| Analysis → Study outputs | Select a solved quantity and choose **Report Designer…**. | A snapshot of the full scalar history or summary. Use **Bind output → Live** for dependent calculations that need refresh. |
| A specialist result with **Browse outputs** | Choose **Report Designer…**, search for fields, select one or more, then choose **Open selection**. | Unit, frame, interpolation and common sample times. This applies to engineering, schedules, PNT, spacecraft systems, radiation, radio studies, estimation and lunar outputs where the window supplies fields. |
| A Studio table export | Choose **Report Designer…**. | The original data supplied to that export, before display rounding or formatting. Mixed columns become text. A strictly increasing UTC column can be used for alignment. |
| Open designer for the same project | Attach another table. | The existing design and the new frozen source. Review the primary clock and choose a join explicitly. |

Two selected histories must have identical times for a single table. Constant fields repeat over those rows. When histories have different clocks, attach them separately and select an exact, previous, nearest or linear [time join](REPORT-TRANSFORMS.md). A summary without a clock cannot be joined by UTC. Excluded, missing and zero values have different meanings. Check JSONL for per-cell quality.

A template stores source references and revisions. Reopen the result or rebind a missing source before running it. **Export script with private data** embeds samples and can include station coordinates and equipment settings. Keep that file local. It assembles the full attachment, so prefer a paged result file for a very large table. **Inputs** is the project snapshot. The project alone cannot restore a separately attached table.

## Public API

Use the [connection guide](BRIDGE.md) to authorize a browser. Inspect `of_catalog` sections `tools`, `transform`, `figure` and `map`. Every job is asynchronous. Poll `of_job` until it is complete, paused, failed or cancelled. Read structured `error.code`, `path` and `hint` before retrying. Use the same completed job to correct a display option.

- `of_quantity` accepts one `quantity` path for a column named `value`, or an array of `quantities` for named columns. Discover the paths on a completed `of_analysis` job. Combining incompatible histories raises `TIME_ALIGNMENT`.
- `of_design` accepts one or more source aliases. Each has a live `request`, completed `job` or inline `dataset`. A superseded job from this project requires `allowHistorical:true`. An inline version 1 dataset supplies typed columns, rows and optional epoch, clock ID, metadata and quality. Local capture tokens only work in the owning designer.
- `of_stream` requires run and export grants. Start with a typed job, then request the file with the completed **download job ID**. Use `of_transfer` to read the bytes and release the transfer. The supplied [client](agent-client.mjs) checks SHA-256 and coverage of the byte ranges.
- SVG uses two passes over immutable table chunks. The first finds axis bounds and the second emits paths, including every numeric sample. Gaps split lines. For a categorical horizontal axis use row number and keep category labels in the table. Use `figure.series` to choose Y columns and `figure.x` for a numeric X column. A shared range requires matching units. Convert units in the analysis before plotting. An invalid series returns `INVALID_FIGURE` with its index.
- CSV and JSONL use one formatter page at a time. The default is 512 rows. Supply `pageRows` at start and optionally `pauseAfter` at start or resume. Pause manually with `of_job` action `pause`. Resume with `of_stream` mode `resume` and the paused download job ID. Track the **new** job ID. Pause takes effect after a page. The old cursor cannot be reused. Cancel works for all three formats. SVG always starts from the first row.
- JSONL contains one result envelope per page, including revision, original request or schema, compute settings and any quality flags. CSV has a single header. Keep the scenario and the producing workflow with either export. The browser holds the source data and the completed bytes until released. The resume cursor is local to an active session. Closing that session discards it.

### Download a plot from the shell

From the installation folder with the development browser available, run this command using a new destination filename.

```powershell
node output/Automation/run-workflow.mjs output/Automation/confirmation/Kite.workflow.json --run --step ranges --artifact --out Kite-ranges.svg
```

Use step `difference` for the difference plot and `table` for CSV. The browser owns calculation and file generation. The shell downloads the file into a temporary file beside the chosen destination, checks its length and digest, and refuses to replace an existing destination. It needs sufficient temporary and destination space. For programmatic use, [run.mjs](output/Automation/graph-acceptance/run.mjs) shows the complete call sequence, inspection, error recovery and verified download.

## Test evidence

[Matched clocks](output/Automation/study-charts/verified.json) · [Historical and fresh comparisons](output/Automation/report-input/verified.json) · [36,001-row resume and cancellation](output/Automation/stream/verified.json) · [SVG coordinate checks](output/Automation/graph-acceptance/verified.json) · [Designer replay](output/Automation/designer/evidence.json)

A file digest detects byte differences. The SVG probe measures coordinate agreement against the same calculated numbers. Neither test establishes independent physical accuracy.
