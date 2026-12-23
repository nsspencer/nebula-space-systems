# Checking Studio access through MCP

Start with `of_status` for grants and the current revision, then `of_catalog` with `{"section":"guides"}` for working examples. Use `detail:"full"` and an exact `id` for a schema. Follow `next` until it is null when reading a catalog or result.

## What the check covers

Run this offline from the repository root with Node 22.15 or later and installed project dependencies.

```sh
node --max-old-space-size=192 --test --test-concurrency=1 tests/mcp-coverage.test.mjs tests/agent-platform.test.mjs
```

[The coverage test](../../tests/mcp-coverage.test.mjs) compares the MCP registry with session dispatch, the Studio command catalog, public Workbench operations, specialist adapters, viewer defaults, layer support, Report Designer menus and table formatters. It classifies each entry in [the Studio command menu](../../public/studio-actions.mjs) and reports the counts from the current checkout. New entries need a reviewed route or an explicit limitation.

The test previews every Console command and insert example using an isolated session and the Studio worker. It checks selected calculations against the panel solver, conditions their output, verifies missing and excluded samples, and compares each formatted table with the Studio exporter. Node maps the worker's two browser imports to the installed orbit and astronomy packages. Older Node versions skip that worker test.

These checks establish registry coverage and exercise representative workflows. They do not execute every possible parameter combination, drive every browser control, test a third-party model's interpretation of a prompt, or verify a deployed relay. The standalone bridge also advertises its own pairing tool. A connected client can see fewer tools because of grants.

## Choosing a route

| Goal | Starting point | What to check |
| --- | --- | --- |
| Find and change objects | `of_catalog` sections `objects`, `kinds`, `commands` and `operations` | Preview an `of_commands` document and commit at the same revision. Use `of_history` to undo or redo. |
| Create formulas and reusable steps | `of_catalog` sections `guides`, `units`, `transform` and `extension` | Workbench components and table derivations carry physical units. Use `of_workflow` for data functions, branching and repetition. Use `of_library` for reusable calculations. |
| Compute or inspect a quantity | `of_run` or a live `request` in `of_design` | Modes include `at`, `explain`, `run`, `intervals` and `routes`. Check `summary.table.columns` before using the result in another tool. |
| Analyze geometric access and spacecraft lighting | `of_passes` | Supply a mission vehicle, a station for access and an optional time span and elevation mask. Use `of_coverage` or an access definition for additional constraints. |
| Analyze a saved study | `of_catalog` sections `specialists`, `studyConfig` and `sources`, then `of_analysis` | Choose output paths through `of_quantity`. Bind selected quantities with `of_bind` and refresh stale live inputs with `of_refresh`. |
| Run a mission-specific solver | `of_coverage`, `of_rf`, `of_schedule`, `of_lunar`, `of_estimate`, `of_engineering` or `of_campaign` | For jobs with several tables, inspect the inventory before requesting a secondary table. |
| Compare alternatives and check quality | `of_study`, `of_trades`, `of_compare`, `of_query`, `of_validate`, `of_precision`, `of_controls` or `of_orbit_check` | Confirm units, frame, provenance, sample spacing, missing data and whether each job is current. |
| Condition and reuse data | `of_design` accepts typed datasets, live requests and jobs. Use `of_transform` for jobs. | Join increasing UTC series with an explicit alignment policy. Filter, derive, group, aggregate, sort and convert before publishing with `of_publish`. |
| Create a numerical plot | `of_catalog` section `charts` | Choose a [full-table chart](PLOTTING.md), then use the same specification in Studio, a raster panel, or SVG. Check missing samples, histogram range and duplicate-category handling. |
| Present a result | `of_view` for a followed session, `of_commands` action `configureWorkspace` for stored views | Inspect `of_catalog` sections `layers`, `map` and `figure` for settings. Use `of_reports` for report styles and frozen evidence. |
| Export data or visuals | `of_export` for pages, properties or projects, `of_stream` for complete tables or SVG, `of_render` for rendered panels | Check format, page bounds and privacy. Use `of_arc` for OEM or CZML. For a download descriptor, read `of_transfer` in order and verify byte length and SHA-256 before dropping the transfer. |

## Example prompt

> Find every pass of Coast above 5 degrees at South. Show peak elevation against UTC, give the duration of each pass, and export all passes to CSV. Report eclipse time for the same interval.

Look up the vehicle and point IDs in `of_catalog`. For the example mission the first job uses `of_passes` with these arguments.

```json
{"vehicle":"sat:3000000701","station":"point:gs","table":"access","minElevation":5}
```

Wait with `of_wait`, then read `of_results` with the job ID. Each row has UTC `start`, `end` and `peakTime`, `durationSeconds`, `peakElevation`, `azimuth`, `rangeKm`, `sunElevation` and `light`. The coordinates are the station position at peak, including for a moving route. A successful analysis with zero contacts returns an empty typed table. The solver clips the requested window to the available trajectory. Access uses geometric elevation and omits terrain, refraction and link constraints.

Use `summary.lightingTotals.eclipseMs` for total eclipse time. For individual shadow intervals, request `table:"lighting"` on the same vehicle and span. The station is optional for spacecraft illumination.

To plot and export, replace `ACCESS_JOB` with the completed access job ID and call `of_stream` once per file.

```json
{"mode":"start","job":"ACCESS_JOB","format":"svg","figure":{"x":"peakTime","series":["peakElevation"],"columns":{"peakElevation":{"stroke":"points"}}}}
```

```json
{"mode":"start","job":"ACCESS_JOB","format":"csv"}
```

Wait for each download job, then call `of_stream` with `mode:"file"` and its download job ID. A live chart can also use `of_view` with `window:"plot"`, `jobId`, `x:"peakTime"` and `series:["peakElevation"]`.

## Data and control boundaries

- To turn a summary into a dataset, set `of_query` argument `output` to `statistics` for one row, or `percentiles` with a requested list such as `[5,50,95]` for a plottable `p` and `value` pair. Use `buckets` separately to keep extrema in source order. For `of_validate`, choose `output:"checks"` to get check names, states, observations, requirements and a numeric `passed` column. A pass is 1, a failure is 0 and unavailable evidence stays null. Omitting `output` preserves the compact summary.
- For generic `intervals`, filter `set` to `yes` before summing `durationSeconds`. For `routes`, choose `service` or a particular `route`. The `known` domain overlaps those intervals. Both endpoints are UTC fields, and overlapping sets have no unique alignment clock.
- Point results preserve the original `value`. Vector results also provide numeric `x`, `y` and `z`. Explanation trees mix data types and units, so the table includes `valueText` for display. Use a separate calculation for quantitative work. Query extrema carry a source revision and can feed a second transform. A series published from flagged cells retains gaps. An unavailable cell cannot become a constant.
- Formula and workflow operations run within the supported expression language, browser resource limits and the session's grants. Arbitrary host code, operating-system access and automatic access to private files are outside this interface.
- Save, copy, projects, templates, recovery and messages have session-specific equivalents. A recovery draft must be supplied explicitly. Existing private browser libraries and unrelated operator messages remain outside the session.
- The operator controls pairing, return to Live, toolbar customization, keyboard shortcuts, help, the command palette, opening external monitor windows, tiling all editors and resetting the workspace.

## Switching windows and comparing results

Open **Window** to jump to a saved Earth view, a result or an editor. **Tabs** searches the open results. Shift-click a second tab to compare it, or use **Tile** and choose by name. Drag tabs to reorder them. With a tab focused, use the arrow keys to switch, Alt+arrows to move and Delete to close. **Float** makes the result group movable inside Studio. **Fold** gives space back to the Earth viewer.

Use `of_live` with read access to discover the current `windows`. With Live, Follow, write and run access, make these calls using real IDs from the response.

| Tool | Example arguments | Result |
| --- | --- | --- |
| `of_view` | `{"window":"plot","jobId":"J","column":"watts","title":"Power"}` | Opens a new plot and returns its `tabId` (A). |
| `of_view` | `{"window":"table","jobId":"J","placement":"compare","tabId":"A"}` | Opens a table (B) beside the plot. |
| `of_windows` | `{"action":"single","id":"B"}` | Shows only the table, keeping the plot open. |
| `of_windows` | `{"action":"move","id":"B","index":0}` | Moves B to the first tab. |
| `of_windows` | `{"action":"compare","id":"A","otherId":"B"}` | Reopens the pair. Use `expand` and `reduce` on the primary tab to adjust its size. |

Other actions include `list`, `activate`, `float`, `dock`, `fold`, `restore`, `rename` and `close`. Use the complete ID including its prefix. Only session tabs can be renamed or replaced with `of_view` placement `replace`. Agents can activate, minimize, restore, float or dock existing tools. Only a human can close an editor. Earth views support activation. Supply the raw workspace view ID to `of_view.viewId` for camera edits.

Project results retain their order when saved. Session tabs reference jobs in memory. They close when the job is forgotten, its inputs become stale or the session disconnects. Export these results to retain them. The [browser exercise](../../tests/plot-mcp-cases.mjs) checks paging, selection, switching, comparison, replacement, cleanup and all eleven plot types.
