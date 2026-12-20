# Coverage from the local browser API

Use `of_coverage` on a saved coverage definition. The browser runs the Coverage window's solver, resolves the same sensor and station dependencies, applies the same simultaneous access rules and calculates the same figures of merit. The bridge transports commands and pages. The `run` grant permits calculation and inspection, `write` permits authoring and `export` permits local file export.

## Reproduce a two-spacecraft study

Start a paired session and call `of_status`. Supply the current response revision to each edit. In a fresh isolated session, send `of_new` the following arguments after substituting that revision.

```json
{"revision":"<current revision>","name":"Two-pass design","start":1797292800000,"end":1797300000000,"epoch":1797292800000}
```

Use the document below as the `document` argument of `of_commands`. Preview it with `mode: "preview"`, inspect the returned changes and repeat with `mode: "commit"`. Keep the revision returned by `of_new` for both calls. Existing projects can skip this setup and use an existing coverage object.

```json
{
  "version": 1,
  "commands": [
    {"action":"insert","kind":"point","id":"point:gs","spec":{"label":"South","latitude":0,"longitude":-84,"heightKm":0}},
    {"action":"insert","kind":"vehicle","id":"sat:3000000701","spec":{"kind":"ideal","name":"Coast 1","epoch":1797292800000,"perigeeKm":475,"inclination":52,"raan":0}},
    {"action":"insert","kind":"vehicle","id":"sat:3000000702","spec":{"kind":"ideal","name":"Coast 2","epoch":1797292800000,"perigeeKm":475,"inclination":52,"raan":1}},
    {
      "action":"insert","kind":"coverage","id":"coverage:network",
      "spec":{
        "name":"Fleet access","assetIds":["3000000701","3000000702"],"targetIds":["gs"],
        "settings":{"mask":5,"requiredCount":2,"grid":{"spacing":2,"mode":"sampled","streamed":true},"stepSeconds":30},
        "figures":[
          {"id":"duration","metric":"contactS","threshold":30},
          {"id":"gap","metric":"longestGapS","statistic":"p95"},
          {"id":"score","metric":"custom","expression":"contactS / windowS","unit":"1"}
        ]
      }
    }
  ]
}
```

The stable object reference uses the `coverage:` prefix. Explicit selection lists in this definition contain local IDs. `settings.requiredCount` requires two simultaneous contributors. `threshold` tests cumulative contact seconds for each location.

1. Call `of_coverage` with `{"mode":"estimate","id":"coverage:network","cellIntervals":true}`. Review `grid.count`, `grid.checks`, `grid.windows`, byte estimates and `targetBrackets`. Estimates cover the numerical grid workload. Include headroom for named targets, figure evaluation, retained pages and the browser.
2. Send the same request with `mode: "run"`. Omit `cellIntervals` to retain only named target intervals. Optional `table` selects the initial table. The default is `summary`.
3. Poll `of_job` with `{"job":"<run id>"}` for progress and stage. Request cancellation with `action: "cancel"`. The worker writes pages incrementally. Results become readable after successful completion. The underlying solver can reuse compatible tiles persisted by the browser. Cancelled jobs have no portable resume token.
4. Call `of_results` with `{"job":"<run id>","offset":0,"count":10}` and follow `next` until null. Read `summary.tables` for all seven counts, `summary.table.columns` for the active schema and `summary.run` for the basis, recipe, warnings, provenance, sensitivity and execution counters.
5. Request another view with `of_coverage` and `{"mode":"table","job":"<original run id>","table":"cells"}`. Poll and page the returned job as above. This reuses immutable table pages from the original run. Use the same original ID for every table request.
6. To find qualifying locations, call `of_transform` with the following arguments, replacing the job placeholder with the **cells job**. Use `mode: "preview"` first to inspect columns.

```json
{
  "mode":"run",
  "sources":[{"job":"<cells job>","id":"fleet"}],
  "spec":{
    "version":1,
    "filters":[{"column":"met_duration","op":"eq","value":true}],
    "select":[{"column":"site"},{"column":"longitude"},{"column":"latitude"},{"column":"figure_duration","unit":"min"}],
    "sort":[{"column":"figure_duration","direction":"desc"}]
  }
}
```

7. Export with `of_export` and `{"job":"<transform job>","kind":"csv","count":3}`. For larger exports use pages or chunked transfer. Keep the JSON metadata and frozen project together with the CSV to reproduce the calculation. Capture the input project with `of_export` using the original run ID, `kind: "project"` and `private: true` only in an authorized local workspace.

## Interpret the outputs

| Table | Rows and units |
| --- | --- |
| `summary` | One row with UTC bounds in milliseconds, duration in seconds, counts, grid area in km² and time-mean coverage in percent. Each `figure_<id>` uses the figure's own units. `validPct_<id>` and `satisfiedPct_<id>` use the full population denominator. |
| `figures` | One row per metric, including formula, statistic, threshold, relation, value, unit, valid and satisfied fractions. Use the wide summary for typed arithmetic across different units. |
| `targets` | One row per named point. Stable object ID, saved coordinates in degrees, height in km, timing and delivery metrics, figure values and threshold flags. For a moving target the coordinates describe its saved reference, while the solver follows the defined route. |
| `cells` | Grid centers, edges, areas and location metrics with the same figure fields. `cell:<index>` identifies a cell within this grid. Match coordinates and bounds before comparing different grids. |
| `timeline` | UTC milliseconds and instantaneous percentage after each change, plus endpoints. Hold each ordinate until the next change. Weight by elapsed time to recover the reported mean. |
| `intervals` | Qualified simultaneous access in half-open UTC intervals, grouped by site, with pass ordinal and seconds. Includes cell intervals only when requested at run time. |
| `assets` | Per-spacecraft ID, element epoch, available bounds, missing time and lighting totals in seconds. |

A grid uses area weights over cells with centers in the selected region. Named targets are reported separately. A study without a grid uses equally weighted targets. Unavailable revisit and delivery metrics stay null. A missing value fails a configured threshold and is excluded from the associated statistic. `geometricPct` and `visiblePct` indicate whether an opportunity occurred. Use `coveragePct` for the fraction of time covered.

The solver uses sampled grid timing unless refinement is requested. Named targets and single cells use the refined event solver. Coarse time steps can miss short passes. Inspect `run.basis` for timing and counting rules. The curve, aggregate and pass tables share those assumptions. A map can consume the latitude, longitude, bounds and scalar values in the cells table. These calls return data, with no automatic display changes.

Result freshness uses the resolved coverage inputs and figures. Edits to an unselected station or an unused sweep proposal leave the result current. Changes to selected assets, active inherited limits or the study window mark the original and derived jobs stale. Their frozen pages remain available in the session. Request a new run after changing the design.

## Evidence and limits

Run `node --test tests/automation-coverage.test.mjs` for named, sampled, refined and packed solver comparisons. Run `node tests/automation-coverage.browser.mjs` for paired Chromium execution, denial of an unknown ID, cancellation, paging across a chunk boundary, transformations, CSV, stale-result propagation and a second design.

The two-hour case above produced 16,200 cells, 241 curve records and 5,079 qualified intervals. The mean was 2.1587739107502917%. Integrating the event curve differed by 8.88 × 10⁻¹⁵ percentage points against a tolerance of 10⁻⁹. A total of 4,235 cells met the 30-second threshold, representing 31.8308% of the grid area. See [the run summary](output/Automation/coverage/coverage.json) and [three exported locations](output/Automation/coverage/qualifying-sites.csv).

These checks verify consistency with the native coverage path and the time integral. They do not establish independent orbital accuracy. The worker retains the solver's packed contact state and figure accumulators during calculation. Time curves and saved result rows use immutable browser-managed pages. Very large jobs can still exceed available memory or browser storage.
