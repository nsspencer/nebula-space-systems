# Visual controls and exports through MCP

For custom numerical charts over a whole job, start with [Plotting any typed table](PLOTTING.md). The flat `series` and `styles` examples below remain available for a quick page preview or a streaming line plot.

## Rendering choices

Studio keeps its own map and globe engines, geographic overlays, coverage grids, labels and picking. A map and a numerical chart can share a dashboard and clock. Geographic image exports use the dedicated worker map and globe projections. They illustrate the requested scene and data layers and do not capture every live WebGL effect.

[Apache ECharts](https://echarts.apache.org/en/feature.html) provides interactive numerical charts, including time, XY, stepped lines and point series. It combines multiple coordinated axes, gap handling, zoom and Canvas support in one browser module. We chose it over a time-series-only approach for the variety of reports. The pinned [Apache-2.0 distribution](https://github.com/apache/echarts/blob/master/LICENSE) and notices ship with the site and offline bundle. The first eligible numerical graph loads it from the same origin. No CDN, plotting service, external font or executable chart configuration is needed.

Report Designer retains its cursor, pass separators, units and annotations. The bounded Canvas paths handle very dense plots, small panels and a failed chart download. Streaming SVG, custom polar and specialist plots remain separate. Map-only exports never load ECharts. The [browser exercise](../../tests/site-analysis.mjs) checks this before creating a mixed dashboard and exporting its still and movie.

## Controls

Use `of_status` to check the current mission, revision, grants and jobs. Use `of_live` to check whether Studio is following the agent. The same inputs work in the browser session and through the MCP bridge.

| Goal | Tool and inputs | Access |
| --- | --- | --- |
| Inspect Studio | `of_live` for current camera, selection and layers. Use `of_commands` in `inspect` mode with the `workspace` action for saved windows. | read |
| Present a result | `of_view` with `window` set to `report`, `dashboard`, `plot` or `table` and a completed `jobId`. A saved calculation `resultId` can start its own run. | live, Follow agent, write and run |
| Move a camera | `of_view` with `window` set to `2d` or `3d`. Use an existing `viewId` to target a specific pane. Pass `latitudeDeg` and `longitudeDeg` together, or focus an `objectId`. | live, Follow agent and write. Satellite focus requires run. |
| Ride a spacecraft | `of_view` with `window: "ride"`, a spacecraft `objectId` and optional `motion`. Inspect `of_live.rideMotion`. | live, Follow agent, write and run |
| Configure saved views | Preview and commit [configureWorkspace](../../WORKSPACE-CONTROLS.md) through `of_commands` with the same revision. This covers camera tracking, keyframes, comparison scenes, map and globe layers, graphical annotations, readout plots, timeline and layouts. | write, plus run for computed requests and Follow agent for live layout edits |
| Export imagery | `of_render` for still PNGs, APNG or WebM movies. Set `views` and `columns` for a dashboard. | run and export |
| Export a full graph or dataset | `of_stream` with `format` set to `svg`, `csv` or `jsonl`. Use `of_export` for formatted table pages and `of_arc` for trajectory OEM or CZML. | run and export |

## Spacecraft rotation

Use the spacecraft ID from the current Studio scenario. This example sets a custom ride display in the active window and shows it ten seconds after scenario start. Substitute your scenario's UTC epoch in milliseconds and pass your current revision. With the example epoch equal to scenario start, the model has turned 60° about Z at the requested time, before any display offsets.

```json
{
  "window": "ride",
  "objectId": "sat:3000000701",
  "timeSec": 10,
  "motion": {
    "mode": "tumble",
    "epoch": 1767225600000,
    "quaternion": [0, 0, 0, 1],
    "rateDegS": [0, 0, 6],
    "inertiaKgM2": [12, 13, 14]
  }
}
```

Omit `motion` to keep the saved settings. Use `{"mode":"auto"}` to reset or `{"mode":"mission"}` to suppress the estimated spin. To edit without boarding, preview and commit `configureWorkspace` with `views: [{id: viewId, tracks: {[objectId]: {motion}}}]`. This preserves the track style. Live display edits respect operator control, review and undo. Project exports include saved motion data. Live Explorer preferences remain separate.

- `of_live.rideMotion` reports the class, mode, current source and sampled model-to-TEME quaternion before visual offsets. A null quaternion means the regular attitude renderer controls the pose. For a measured arc the summary includes the sample count and bounds. Read the window track for saved inputs. Only the ride display changes. Use the mission attitude program for analysis.
- Automatic classification uses debris and rocket-body tags or catalog names, payload status `-` and a known Envisat fallback. An unknown status alone does not imply a retired spacecraft. Status reflects the available catalog, even for historical scenarios. Automatic rotation yields to mission guidance.
- The initial estimates use a repeatable catalog-ID seed and 1 January 2026 UTC. Illustrative starting speeds are 6–48°/s for fragments, 0.45–5.4°/s for stages and 0.18–2.7°/s for retired payloads. Inertia uses the unscaled model bounds as a uniform box, assuming 2, 2,000 or 1,000 kg respectively. Supply physical moments for a specific study. Initial body rates use model XYZ principal axes. Reflections use scene lighting and model materials. Neither the rates nor brightness are measured.
- Free rotation conserves angular momentum and kinetic energy. The browser tabulates one cycle of body momentum for asymmetric bodies so a timeline seek skips whole cycles. Optional `torqueNm` is a constant body-frame vector from `epoch` for `durationSec` seconds. A nonzero torque requires explicit rates, positive physical moments and duration. A bounded RK4 integration covers the pulse only, with free rotation before and after. Pulses requiring more than 8,192 angular steps are rejected. No environmental torque or damping is inferred.
- For measured samples use `{"mode":"measured","csv":"elapsed_s,qx,qy,qz,qw\n0,0,0,0,1\n20,1,0,0,0","epoch":1767225600000}` or a `utc` column with ISO timestamps ending in Z. Supply at least two strictly increasing times, unit quaternions with scalar last, and enough samples to resolve rotations between frames. Interpolation follows the shortest rotation. There is no extrapolation. The editor accepts CSV files up to 1 MiB. MCP message limits also apply.

## Example data

This example uses an illustrative four-row dataset. Send the following arguments to `of_design`. Use the returned ID with `of_wait`, then inspect `of_results` and its `summary.table.columns`. Replace `JOB` below with the completed job ID. A completed typed report, grid, study or transformed table can supply the same fields.

```json
{
  "sources": [{
    "id": "samples",
    "dataset": {
      "version": 1,
      "name": "Altitude comparison",
      "columns": [
        {"id":"lat","type":"number","unit":"deg"},
        {"id":"lon","type":"number","unit":"deg"},
        {"id":"alt","type":"number","unit":"km"},
        {"id":"ref","type":"number","unit":"km"}
      ],
      "rows": [[-12,60,502,500],[0,80,501,501],[15,95,499,500],[29,110,503,502]]
    }
  }],
  "spec": {"version":1}
}
```

## Present a live page

Send this to `of_view`. The table uses `fields` in order and `digits` significant digits. The plot and interactive map can use any column in the source, including fields hidden from the table. The map supports zoom, pan and selection. Selecting a mapped sample highlights its row. For timestamped data, selecting a row or plotted sample also seeks the Studio clock.

```json
{
  "window": "dashboard",
  "jobId": "JOB",
  "title": "Altitude comparison",
  "offset": 0,
  "count": 4,
  "fields": ["lat","alt","ref"],
  "digits": 5,
  "x": "lat",
  "series": ["alt","ref"],
  "limits": [495,505],
  "styles": {
    "alt":{"color":"#70e1ed","stroke":"both","weight":2},
    "ref":{"color":"#ffc889","stroke":"dash"}
  },
  "map": {"latitude":"lat","longitude":"lon","value":"alt","shape":"points"}
}
```

Live results are scoped to one page. The default page size is 120 and the maximum is 500. `offset` starts at zero. Send another `of_view` call with a new offset to change pages, or use `{"window":"dismiss"}` to close the agent result panel. Keep `map` on a report or dashboard. Use `window: "coverage"` with a coverage job to present Studio's coverage output.

## Make a downloadable dashboard

Call `of_render` with these arguments. Review `scratchBytes` against the session budget, then change `mode` to `start`. This draws the authorized mission in an isolated worker. It uses a static Earth basemap and its own orthographic globe or equirectangular map. The result excludes Studio UI, live weather and other projects.

```json
{
  "mode": "estimate",
  "width": 960,
  "height": 600,
  "columns": 2,
  "views": [
    {
      "projection":"globe","job":"JOB","longitude":85,"latitude":8,"grid":true,
      "map":{"latitude":"lat","longitude":"lon","value":"alt","shape":"points"}
    },
    {
      "projection":"map","job":"JOB","longitude":85,"latitude":8,"zoom":2,
      "map":{"latitude":"lat","longitude":"lon","value":"alt","shape":"cells",
             "widthDeg":8,"heightDeg":8,"range":"fixed","minimum":498,"maximum":504}
    },
    {
      "projection":"plot","job":"JOB","x":"lat","series":["alt","ref"],
      "styles":{"alt":{"stroke":"both"},"ref":{"stroke":"dash"}}
    },
    {"projection":"table","job":"JOB","fields":["lat","lon","alt","ref"],"count":4}
  ]
}
```

- A chart accepts one numeric `column` or several same-unit `series`. Use `of_transform` for unit conversions and joins. Horizontal `x` defaults to the primary UTC column, then the one-based row number. Set `xLimits` or `limits` to two increasing values. UTC limits use Unix milliseconds. Choose `line`, `points`, `step`, `dash`, `both` or `auto`. Use points for repeated timestamps. Missing and excluded observations break lines.
- An exported UTC plot defaults to the scenario interval, with a cursor for the current frame. Numeric XY paths retain input order. A table shows a fixed page. Each panel needs at least 160 × 120 pixels and 80 pixels per selected field or series. Omit `count` to fit the available height.
- A geographic overlay accepts [Report Designer map settings](../../REPORT-MAPS.md). The chosen panel determines the projection. Coordinates require angular units. Points show sample locations. Cells use explicit angular spans or automatic detection of a complete global grid. With `clock: true` and a typed `time` field, the nearest sampled epoch is shown. Scale limits span the input so colors remain comparable across frames. Use `levelKm` for one altitude layer. The live map computes its scale over the current page.
- For a movie, add `time` and a later `end` in scenario UTC milliseconds, `frames` greater than one and an integer `fps`. The default is APNG. Set `format` to `webm` for VP8 keyframes, with optional `quality` from 0.1 to 1. The browser must support lossy WebP. Encoding caps quality at 0.99 to obtain VP8 packets.

## Read a file

Wait for the **download job** to finish. Call `of_stream` with `{"mode":"file","job":"DOWNLOAD_JOB"}`. Read the returned transfer with `of_transfer` using `action: "read"`, starting at offset zero and continuing at each `next` until null. Decode each base64 chunk and verify the combined length and SHA-256. Drop the transfer after reading. For a PNG up to 2 MiB, `of_render` also accepts `{"mode":"preview","job":"DOWNLOAD_JOB"}`.

To create a vector graph from the entire source, send the following to `of_stream` and follow the same download procedure. SVG uses `figure.columns` for per-field styling and `overlay` for a shared axis. View the available settings with `of_catalog` section `figure`.

```json
{
  "mode":"start","job":"JOB","format":"svg",
  "figure":{"name":"Altitude comparison","x":"lat","series":["alt","ref"],
            "overlay":true,"columns":{"alt":{"stroke":"both"},"ref":{"stroke":"dash"}}}
}
```
