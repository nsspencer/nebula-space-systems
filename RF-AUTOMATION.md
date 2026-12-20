# RF automation

`of_rf` exposes the RF spectrum, link uncertainty, scheduling, paired trials and reference validation workers already used by Studio. All calculations stay in the browser. A paired agent needs the run grant for analysis. It needs the write grant to commit settings or a map and the export grant for CSV or JSON.

## Use live RF quantities in calculations

In Studio open **Insert → Insert object → Analysis component** and continue to the calculation builder. Search for **RF path quantity** or **RF carrier contribution** under Communications. Select an RF path and a quantity. Carrier analysis also asks for one uniquely named manual signal or a shared environment signal at this receiver. The same fields are available when configuring report providers. A path choice refers to one hop of an adaptive RF link. A spacecraft crosslink supports calculation and reporting even when there is no ground point for a map.

In a paired session call `of_rf` with `{"mode":"inspect"}`. Read the following fields.

- `paths[i].live.existing` lists generated Workbench channels. Use their IDs directly in expressions, reports and constraints.
- `paths[i].live.refs` supplies the rate component reference for a new quantity. The live metadata includes the path clock, nominal scenario window, source revision, and carrier keys. The revision identifies the path inputs. The individual calculation also depends on its selected quantity and carrier.
- `liveQuantities.rfPathValue` and `liveQuantities.rfCarrierValue` map each quantity key to its label and unit. Path selections include geometry, receiver status, total power, calibrated quality, available upstream relay values and the original budget fields.
- `paths[i].live.carriers` maps stable selectors to display names. A manual signal uses its unique name, such as `manual:Calibration burst`. Shared equipment uses its signal object ID with a `signal:` prefix. Reordering manually supplied rows does not retarget an existing calculation. Give duplicate manual names distinct labels before binding. A renamed or removed source must be rebound. Pass table `signals.carrier` uses the same syntax, but a transient profile override only exists during that preview.

For a link whose rate ID is `downlink-path1-hop1-rate` and whose saved profile includes a manual signal named Calibration burst, send the following document through `of_commands` in preview and then commit mode with the current revision.

```json
{
  "version": 1,
  "commands": [
    {
      "action": "insert",
      "kind": "component",
      "id": "receiver-path-length",
      "spec": {
        "name": "Signal path length",
        "op": "rfPathValue",
        "refs": {"rate": "downlink-path1-hop1-rate"},
        "params": {"quantity": "rangeKm"}
      }
    },
    {
      "action": "insert",
      "kind": "component",
      "id": "calibration-db",
      "spec": {
        "name": "Calibration carrier in band",
        "op": "rfCarrierValue",
        "refs": {"rate": "downlink-path1-hop1-rate"},
        "params": {"carrier": "manual:Calibration burst", "quantity": "filteredDbw"}
      }
    },
    {
      "action": "insert",
      "kind": "report",
      "id": "pass-samples",
      "spec": {"name": "Receiver signals", "channels": ["receiver-path-length", "calibration-db"], "stepSeconds": 1}
    }
  ]
}
```

Use `of_run` with `{"request":{"id":"pass-samples"}}`. Each evaluation reuses the native instantaneous budget for that path and epoch. Positions and rates follow the resolved path clock, including its transmit or receive light-time convention. Ground azimuth and elevation use local station geometry. Spacecraft ray azimuth and off-axis angles use the native orbital frame. Crosslink clearance uses the Earth limb. Missing trajectory data or physically unavailable quantities return null. Status flags are numeric 0 or 1. With a valid receiver state, an absent signal gives `present=0` and null power. A signal outside the passband may be present with zero admitted fraction and null filtered dBW. Use `present` and `overlap` to distinguish those cases.

Runs and exports remain frozen. Editing a contributing path marks affected jobs stale. Run the same Workbench report again to get the updated values. Pass-averaged goodput, scheduled locks, spectrum bins and distributions from a Monte Carlo run are study results and retain their own timing and provenance. These selectors read instantaneous values only.

Run `node tests/automation-rf-live.browser.mjs` for the [paired browser and Studio selector regression](output/Automation/rf-live/verified.json). It creates a 61-epoch report, converts range to metres, reads crosslink clearance, verifies missing signals, reorders the carriers and changes power and receiver bandwidth. It checks selective invalidation, preserves the earlier CSV byte-for-byte, reopens the project and previews a fresh carrier calculation through the GUI.

## Inspect a single pass

Use `of_rf` with `{"mode":"inspect"}` and select a resolved path. Its `defaults.pass` supplies the exact path ID, scenario bounds and zero-based index. The response also lists `passControls` with native profile fields, menus and signal keys.

```json
{
  "mode": "run",
  "domain": "pass",
  "settings": {
    "id": "downlink-path1-hop1-rate",
    "index": 0,
    "profile": {
      "txPowerW": 10,
      "frequencyMHz": 2201,
      "bandwidthMHz": 20,
      "signals": [{"name":"Side carrier","frequencyMHz":2209,"widthMHz":2,"powerDbw":-130}]
    }
  }
}
```

Use `mode:"estimate"` first to estimate manual checks. Optional `settings.start` and `settings.end` constrain the geometric search in Unix UTC milliseconds. Profile overrides apply to this preview only. Nested groups and signal lists replace the supplied group. To persist changes, edit the link or its bound equipment using the command editor.

Poll `of_job`, then read the summary through `of_results`. Open another table with `of_rf` using `{"mode":"table","job":"ORIGINAL_JOB","table":"signals"}`. Request CSV or JSON through `of_export` on the resulting table job. Follow `next` for every page.

| Table | Contents |
|---|---|
| summary | Pass selection, gross and quality-adjusted volume, usable duration |
| passes | All geometric windows, UTC bounds, peak elevation where applicable |
| segments, qualified | Selected pass midpoint budgets and qualified subset |
| quality | Service state, outage reason, BER, packet error rate, gross rate, goodput and calibration flags |
| signals | One row per contributing source per segment, keyed by segment and source ID, with power before and after filtering |
| manual | Configured additional signals with original availability windows, including inactive sources |

Use the same path and time bounds for comparisons. Inspect index 0 first. A nonexistent nonzero index fails explicitly. An empty window returns zero passes. Null quality values mean unavailable quantities. Mean goodput integrates the native packet-success model when enabled. The Studio inspector samples half-steps and refines observed changes, so short transitions without an authored breakpoint can be missed. The existing solver accepts up to 500,000 mode steps and 25,000 changes per pass. Split an unusually long interval or increase the step if needed.

Run `node tests/automation-pass.browser.mjs` for the [recorded paired comparison](output/Automation/rf-pass/verified.json) and [signal CSV](output/Automation/rf-pass/signals.csv). Two profile variants on one 60-second telemetry pass reproduce every source row from the native inspector, including a 200 ms burst. Raising bandwidth from 15 to 20 MHz admitted the side carrier. Gross volume was 185.89215 MB and delivered volume 180.03489 MB with the fixture’s constant packet-error model.

## Discover and configure a study

Use `of_rf` with `{"mode":"inspect","offset":0,"count":10}`. Follow `next` to page the resolved paths. The record includes path endpoints, available axes and units, map components, default settings, active saved settings, configurable receiver fields and table names. The path ID is the resolved rate component, such as `downlink-path1-hop1-rate`. The parent link and route have distinct IDs.

If no paths exist, create an RF link with the `rfLink` insertion example from the command catalog. For the complete deterministic case, use the [test fixture](tests/rf-automation-case.mjs) with a new scenario and a command document containing the exported `setup` array. It defines two ground receivers and two synthetic telemetry carriers.

Send `mode: "configure"` with a domain and settings. A returned document contains a guarded edit for the Studio configuration. Use `of_commands` to preview and then commit the document at the returned revision. The operations panel and paired study use the same saved settings. Overrides merge into the saved configuration. Pass `reset: true` to start from native defaults. Operations use an ordered `ids` array, while spectrum and single-path studies take `id`. A different primary spectrum or study path selects that path's defaults.

For one-off studies, pass the same `settings` directly to `mode: "estimate"` or `mode: "run"`. Omit `settings` to rerun saved configurations. The active scenario remains unchanged by estimates and runs.

## Reuse RF studies in the Workbench

Open **Analysis → Study outputs**. For a project with an RF link, the shortcuts open the spectrum analyzer, receiver operations and RF coverage & trades. Choose **Apply** in the spectrum analyzer or **Save settings** in either study. Return to Study outputs, select the applied study, and choose **Run study**. Select an output, give it a stable ID, choose Live or Frozen, and use **Bind output**. Add this ID to a report, formula or threshold like any other Workbench scalar.

| Applied study | Request for `of_analysis` | Example `quantity` |
|---|---|---|
| Spectrum | `{"id":"rf-spectrum","source":"@spectrum","at":1797292800000}` | `frame/integratedW` or `bin/2200.0625MHz-0.125MHz` |
| Receiver operations | `{"id":"rf-operations","source":"@rfOperations"}` | `receiver/downlink-path1-hop1-rate/locked` or `observations/downlink-path1-hop1-rate/frequency` |
| Paired trials | `{"id":"rf-campaign","source":"@rfOperations"}` | `level/lossDb/33/jointPct` |
| RF coverage & trades | `{"id":"rf-study","source":"@rfStudy"}` | `baseline/txPowerW/nominalS` or `level/txPowerW/10/successPct` |

1. Query `of_catalog` sections `specialists` and `sources` for requests and applied settings IDs. Use `of_rf` with `mode: "estimate"` to size the corresponding native study. A preview override is local to its run. Commit the configuration first for reusable channels.
2. Send `of_analysis` with the desired `request` from the table. Poll `of_job` with the returned job ID. Page `of_results` for names, quantities, frames, units, validity spans and interpolation rules. Use `of_quantity` with the analysis job ID and exact quantity string to page a column independently.
3. Use `of_bind` at the current revision with the **same request**, quantity, new ID and `behavior: "live"` or `"frozen"`. Preview and commit separately. Both require run and write grants. An applied study change blocks evaluation of affected live results. Query `of_catalog` section `bindings` and preview then commit `of_refresh` with optional `ids`, or use **Refresh stale** in Studio. Rerunning an analysis alone leaves saved channels unchanged.

### Time, units and scope

- The spectrum uses receive UTC. Set `at` in Unix milliseconds or use the scenario midpoint. The window shifts inward at the scenario boundaries. A control edits the UTC center in Studio. Each center is tracked separately, even when the same saved settings are used. Samples use the nearest available frame within the measured span and preserve missing rows. Each bin key contains its center and actual bandwidth, both in MHz. If a retune removes a bin, select a replacement. Display scale changes leave results current.
- Use `frame/integratedW` for checked arithmetic and conversions such as W to mW. Integrated dBm and displayed bin dBm, dBW or dBm/Hz are logarithmic. Use manual formulas with explicit units for logarithms. For example, subtracting two dBm values gives a difference in dB.
- Receiver allocation applies the saved availability gate, hop constraints, path priorities and resource settings. Lock, setup and occupancy use held states on half-open intervals at millisecond resolution. Idle is zero. Missing ephemeris yields null. Observations, local fits and paired differences are exact-epoch only. Missing detections remain empty and paired observations require matching UTC. Choose a report cadence matching the saved sampling grid or inspect all native timestamps with `of_quantity`.
- Trial results are scalar summaries of the saved analysis window. Baseline follows the active design. An explicit level follows its axis and numeric value through reordered sweeps. The single-link success percentage counts trials with positive service. Paired joint success requires every selected path to achieve the configured minimum lock time. Confidence bounds are Wilson 95% intervals. Per-path statistics, shortest-lock quantiles and defined sensitivity correlations are available separately. Use `of_rf` tables for individual draws. No artificial timeline is assigned to draws.
- An all-missing column is visible in the inventory but cannot be bound. Changes in units, frame or a removed quantity require a new binding. Save the scenario for durable receipts. Workers run in the browser and the RF studies retain their existing solver-resolution and receiver-model limitations.

Run `node --test tests/specialist-rf.test.mjs` and `node tests/specialist-rf.browser.mjs` for the [paired browser and Studio evidence](output/Automation/rf-study-outputs/rf-study-results.json). In the 60-second synthetic scenario, all 20 samples in the tested bin matched the native waterfall. An interference change moved the 5-second result from −69.235 to −72.149 dBm while preserving the frozen copy. The 33 dB loss case matched the native 25% joint pass rate across eight paired trials. These checks establish workflow and numerical consistency with the native solver.

### Spectrum

```json
{
  "mode":"run","domain":"spectrum","time":1797292830000,"table":"bins",
  "settings":{"id":"downlink-path1-hop1-rate","sources":["source-path1-hop1-rate"],
    "centerMHz":2200,"spanMHz":8,"rbwKHz":125,"rows":20,"seconds":40,"filter":"band"}
}
```

Sources must share the receiving platform. The native spectrum solver places modeled power into frequency bins. It uses propagated frequency offsets, signal spectra, receiver noise and filter response. Requested resolution bandwidth is an upper bound. Read `run.axis.width` for the actual bin width in MHz. Optional `seek: true` uses the GUI's coarse search for a visible primary carrier. It can miss short passes. Inspect `run.time` for the actual frame epoch.

### Paired receiver study

```json
{
  "mode":"run","domain":"campaign","table":"cases",
  "settings":{"ids":["downlink-path1-hop1-rate","north-path1-hop1-rate"],
    "step":5,"legConstraints":true,"gate":"downlink-path1","requirement":45,
    "axis":"lossDb","levels":[33,35],"draws":8,"seed":514,"sampleS":5,"commonPct":20}
}
```

The Workbench worker resolves the optional availability gate and individual hop constraints at the same time step as Studio. Each row of `cases` represents one tested setting. The solver includes the baseline. Joint success requires the minimum number of locked seconds on **every** path in the same draw. Confidence bounds use the native Wilson interval. Win share splits ties. All alternatives reuse the same random inputs. Use a larger draw count for decision support.

### Ground map

```json
{"mode":"map","map":{"id":"accessgrid","path":"downlink-path1-hop1-rate",
  "south":-1,"north":1,"west":-85,"east":-83,"spacing":1,"stepSeconds":10}}
```

Review the site and sample estimate, preview and commit the returned grid document with `of_commands`, then pass its `request` to `of_run`. The default statistic measures route service over time. Choose a different `component` and compatible `stat` from `inspect` for a raw field such as peak margin. Each grid point replaces the terrestrial endpoint and uses the existing hardware. An inter-satellite path has no ground map.

## Inspect and export

Poll `of_job` with the returned job ID. Add `action: "cancel"` to stop. Once complete, page `of_results`. Read `summary.run` for frozen settings, provenance, dependencies and path order, `summary.table.columns` for units and `summary.tables` for available counts. The default table is `summary`. To open another table without rerunning the solver, use `of_rf` with `{"mode":"table","job":"<original job>","table":"draws"}`. Use the resulting job IDs as `of_transform` inputs or with `of_export`.

| Domain | Available results |
| --- | --- |
| `spectrum` | Frame summary, `bins`, time-indexed `waterfall` and `contributors`. Missing measurements stay null. The frame can fall between sampled waterfall epochs. |
| `study` | Nominal service and volume, Monte Carlo percentiles and `draws` of signal and thermal offsets. Axis choices depend on the link model and active hardware. |
| `operations` | Per-path allocation, `schedule`, `locks`, `reasons`, `observations`, `accuracy`, `differences` and applied `windows`. The last table includes path gates and common availability. The `none` observation mode omits calibration results, while `single` retains path observations without differences. |
| `campaign` | All operations outputs plus `cases`, `byPath`, `draws` and `drivers`. Each `lock_<index>` column follows the order of paths in the run. Correlations measure associations with the shortest lock duration. |
| `validation` | Native reference checks with counts, tolerances and worst differences. Use `settings.stepSeconds` to vary the event search step. |

The worker returns a complete native result before table paging. Large studies still require memory for that result. Receiver trial jobs support cancellation and deterministic reruns. They do not checkpoint midway through a draw. The GUI retains its interactive tone preview and shortcuts to pin observation series or locked windows.

## Evidence

Run `node --test tests/automation-rf.test.mjs` and `node tests/automation-rf.browser.mjs`. The paired browser exercised 64 spectrum bins, 20 time rows, two contributing signals, three applied interval windows, a nine-site map and two identical seeded 24-draw campaigns. Summed bin power agreed with the native integrated level to 1.43 × 10⁻¹⁴ dB against a 10⁻⁹ dB tolerance. The 0, 33 and 35 dB loss cases produced joint pass rates of 100%, 25% and 0%. All 981 existing reference checks passed. These short synthetic trials exercise automation and repeatability. Extrapolation to a particular radio requires calibrated inputs and sufficient statistical power.

See [paired results](output/Automation/rf/radio.json) and [draws](output/Automation/rf/draws.csv).
