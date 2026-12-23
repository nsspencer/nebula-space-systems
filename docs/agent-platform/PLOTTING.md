# Plotting any typed table with MCP

Ask an agent to “Plot power against elapsed seconds, compare the distribution by operating mode with box plots, and export a six-panel dashboard. Keep outliers. Check that the histogram accounts for all valid samples.”

![A six-panel dashboard generated via MCP from simulated power measurements](plot-mcp-dashboard.png)

The [acceptance exercise](../../tests/plot-mcp-cases.mjs) supplies ordinary measurements, including a high value beyond the first page. The heatmap is a matrix of module loads. For latitude and longitude, use [the custom map and globe](VISUALS.md).

## From numbers to a plot

1. Call `of_catalog` with `{"section":"charts","id":"boxplot","detail":"full"}`. Omit the ID to browse all types. Each entry provides a runnable `source` for `of_design` and an `example` for `of_view`.
2. For your own data, pass an object like the one below to `of_design`. This requires Run access. An existing Workbench report, transformed table, imported dataset or specialist result with a typed table can also supply the job.
3. Call `of_wait` with `{"job":"JOB"}` using the returned job ID. Check that the state is complete. Inspect `of_results` with a small count for the column IDs, units, quality flags and total rows.
4. For live Studio, use `of_view` with `{"window":"plot","jobId":"JOB"}`. The operator must allow live editing, Run and Follow agent. Read the returned `chart` metadata to verify the chart type and rows.
5. For a separate file, use Run and Export access. Wait for the export job, call `of_stream` with `{"mode":"file","job":"EXPORT_JOB"}` and follow [the file transfer instructions](VISUALS.md). The operator can also preview SVG and PNG in Connect AI.

```json
{
  "sources": [{
    "id": "bench",
    "dataset": {
      "version": 1,
      "columns": [{"id":"mode","type":"text"},{"id":"power","unit":"W"}],
      "rows": [["Idle",2],["Idle",3],["Idle",4],["Idle",3],["Idle",17],
               ["Track",6],["Track",7],["Track",9],["Track",null]]
    }
  }],
  "spec": {"version":1},
  "view": {
    "chart": {
      "type":"boxplot","title":"Power by mode","x":"mode","yLabel":"Power (W)",
      "series":[{"field":"power","color":"#70e1ed"}],
      "whiskers":"tukey","iqrFactor":1.5,"outliers":true
    }
  }
}
```

The example has nine rows, eight usable values and one outlier at 17 W. Preserve missing samples as null. The chart reads all chunks regardless of how many rows the table displays. Filters and derived fields belong in `spec` or a preceding `of_transform` job. Imported column IDs should be simple identifiers. Use `name` for human-readable labels.

## Reuse one chart definition

| Tool | Where the chart goes |
| --- | --- |
| `of_design` | `view.chart` sets the job default. Report Designer can also import a portable data-backed design through its script editor. |
| `of_view` | `chart` overrides the default for a plot, dashboard or report. The table and geographic pane page independently of the full chart. |
| `of_render` | Put `chart` inside each plot view. Set layout, image dimensions, time and file type on the outer request. Use `mode:"estimate"` before a large dashboard. |
| `of_stream` | `figure.chart` with `format:"svg"` controls vector output. Optional chart width and height default to 960 × 540. |

Omit the chart to inherit the design. An explicit chart replaces the entire default. The older flat `series` and `stroke` settings select the legacy path, which supports a live page preview and a memory-bounded streaming SVG.

For example, send this to `of_render` to combine the saved boxplot and a new bar chart from the same table.

```json
{
  "mode":"start","format":"png","width":1060,"height":400,"columns":2,
  "views":[
    {"projection":"plot","job":"JOB"},
    {"projection":"plot","job":"JOB","chart":{
      "type":"bar","title":"Mean power","x":"mode","aggregate":"mean",
      "series":[{"field":"power","color":"#ffc889"}],"labels":true
    }}
  ]
}
```

## Chart controls

| Type | Inputs and interpretation |
| --- | --- |
| `line`, `step`, `area` | Use a numeric or UTC `x` field, the table clock or row number. Source order is preserved. Missing values and pass breaks separate line segments by default. |
| `scatter` | Select X and one or more Y series. Use `symbol`, `symbolSize` and optional numeric `sizeField` for bubble sizes. |
| `bar` | Use categories or row numbers. Group series side by side or use `stacked:true`. Set `orientation:"horizontal"` for horizontal bars. |
| `boxplot` | Supply raw samples. Optional `x` groups rows. Quartiles use interpolation at index (n−1)p. Tukey whiskers use observations within 1.5 IQR by default. Set `whiskers:"extent"` for minimum and maximum. For precomputed summaries use `{"field":"median","boxBounds":["low","q1","q3","high"]}` with ordered, same-unit fields and one record per group. |
| `histogram` | Use a positive `bins` count and optional `range`, or an increasing array of bin edges. Bins are left-inclusive and the last also includes the upper endpoint. Counts, probability, percent and density use in-range samples per series. Select `normalize` accordingly. |
| `cdf` | Empirical percent at or below each distinct numeric value. Ties contribute together. |
| `heatmap` | Supply category fields `x` and `y` and a single numeric series. Missing cells remain blank. Use `palette` and `limits` for comparable color scales. |
| `pie`, `donut` | Use a label field `x` and a single nonnegative series with a positive total. |

Use `aggregate` for repeated categories or matrix coordinates. Choices are `mean`, `sum`, `min`, `max`, `count`, `first` and `last`. The tool rejects ambiguous repeats. A numeric scatter plot keeps repeated X values. Box plots keep every eligible observation.

Adjust `title`, `xLabel`, `yLabel`, `legend`, `grid`, `labels`, `tooltip`, `zoom`, `palette`, `limits`, `xLimits` and linear or logarithmic scales where appropriate. Per-series styles include name, hex color, weight, dash, opacity and markers. Cartesian series can override their type. Use `axis:"right"`, `rightLabel` and `rightLimits` for a second unit on a vertical plot. Convert mixed units on a shared axis before graphing. Logarithmic inputs must be positive.

### Edit a plotted trace

Choose **Trace style…** on a plot, pick a trace and watch the live preview. **Apply** keeps changes in that tab. **Cancel** restores its previous appearance. In Report Designer, use **Save template** or **Export script** to reuse styles. **Plot SVG** uses the applied styles across the full dataset.

Set `outlineColor` and `outlineWidth` (0–12 pixels) per series. Lines get an underlying stroke. Markers, bars, bins, boxes, heatmap cells and pie slices get borders. Use `fillOpacity` for areas and boxes, `outlierColor` for boxplot outliers, and `palette` for heatmaps and pie slices.

An agent can retrieve a session chart with `of_windows({action:"list",id:tabId})`. Copy `windows[0].chart` into `of_stream` as `figure.chart` for SVG or into a plot view in `of_render` for PNG. To change that chart, edit an entry in its `series` and call `of_view` with the same `jobId`, `window:"plot"`, `placement:"replace"`, `tabId` and the updated `chart`. Keep the returned tab ID. Other plots from the same result retain their own styles.

The interface takes validated JSON. It exposes these chart families and named controls, without arbitrary JavaScript, remote resources or raw ECharts callbacks. Memory estimates include rows, bins and rendering buffers. An oversized plot fails with guidance to adjust the scratch budget or prepare a smaller dataset explicitly. No rows are silently sampled to meet the budget.

## Verification

Run `node --test --test-concurrency=1 tests/mcp-chart.test.mjs tests/plot-statistics.test.mjs tests/report-figure.test.mjs` for arithmetic, schema consistency, quality flags, invalid inputs, memory preflight and static vector output. Run the following browser checks one at a time on the development machine with project dependencies installed.

| Check | Command and evidence |
| --- | --- |
| Browser-native tools | `node tests/plot-mcp.browser.mjs` creates synthetic datasets and inspects each mounted ECharts series, revocation, hash-checked transfers, two SVG downloads and the dashboard above. Chrome 159 needed the experimental web platform switch in this isolated test. |
| Codex client | Set `NEBULA_SITE_CODEX=yes` for the same script. A disposable local adapter hands the installed Codex client's MCP calls to the browser's registered tools. This check covers the protocol and the live page. The desktop app's browser handoff and a model's interpretation of a prompt need separate verification. |
| Disconnected build | Set `NSS_BUNDLE` to the portable site's directory. The test serves those assets on loopback with the bundle's security headers, rejects external requests and checks same-origin chart loading. The local and disconnected checks produced matching dashboard PNG, bar SVG and boxplot SVG hashes. |
| Designer round trip | `node tests/report-designer.browser.mjs` imports the chart script into Studio, inspects an outlier on row 251, verifies SVG export and script replay, resizes the pane to a mobile viewport, then returns to the standard graph controls. |
