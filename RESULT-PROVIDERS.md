# Quantities, sources and visibility

In **Analysis → Quantity explorer**, choose **Selected object** for geometry and native providers, **All calculations** to search instantiated outputs across objects, or **Published results** for sampled channels, external sources and copied models. Set Y and optionally X. Under **Time, filters & style** select an interval to restrict the result. In **Use quantity** choose a chart, checked formula, event, map, dynamic display or study. Additional variables and typed inputs are available in Calculation builder.

A published measurement series retains its sampled values and the authoring run. Changing a parent leaves those values intact. Recompute and publish to replace them with a new assessment. A copied clock model evaluates its copied parameters. An edited copy keeps the original attribution and identifies its parameters as changed. Ordinary live expressions follow dependencies. A live expression using frozen inputs continues to use the frozen samples. Full projects and report manifests can include sensitive sites and calibration data. Keep those files private when appropriate.

The object command `{"action":"providers","query":"pnt ns frozen"}` returns the instantiated calculation catalog filtered by all terms. Omit the query for the whole catalog. Use `inspect` for individual references, interpolation, UTC domain and effective visibility gates. `impact` separates downstream dependencies from preserved publications. Run records and published channel definitions are in `lab.publications` and `lab.nodes`. A publication stores a single snapshot per revision, shared by its channels. Unused snapshots are pruned on scenario normalization. Revision keys support change detection, not authentication.

## Example calculation

In the transfer fixture in tests/published-fixture.mjs, use the RF link's applied light time in milliseconds as Y and the free-running clock's phase uncertainty in nanoseconds as X. Restrict to **In view**. Create the checked formula `a + 3*b` in ms. Checked units convert nanoseconds automatically. This is an illustrative timing allowance and does not include every hardware or propagation error. The GUI rejects km as an output unit.

The **Only inside intervals** scalar uses the source unit and returns missing outside the selected interval. A restricted study metric integrates each half-open pass separately and samples the closing limit one millisecond before exit. Known exclusions do not consume the valid-data allowance. Unknown availability and gaps within selected windows do. Empty domains have no mean. Search cadence can miss short events. A study that needs the restricted denominator should put this gate at the output of the calculation. Expression nesting does not infer an arbitrary downstream domain.

The browser test exercises three design masks, plot, threshold, map, export and study. Stored series have no 150,000-sample or 8 MB CSV cutoff. Parsing, plotting, sorting and matrix execution still have browser memory costs. Unsupported specialist tables such as free-text logs are not automatically scalar time series.

## Station visibility

Open a fixed location's **Properties → Constraints** for elevation, slant range and an optional directional mask. Manual bearings are clockwise from true north. A terrain mask records its station coordinates and build time. The local ETOPO 2022 relief grid omits buildings. Missing tiles fail the build. Rebuild after moving the site. Optional measured lift subtracts a fixed angle from the profile, clamped at zero. It is not a weather-dependent ray trace.

Managed access, new devices and RF service apply the highest floor and shortest enabled range. Additional device, service, lighting and link gates still apply. Raw radio observables can be available outside service. Coverage explicitly chooses whether named targets and delivery terminals inherit limits. Anonymous grid cells do not inherit named-station terrain. Routes support time-varying positions with elevation and slant-range tests. A single fixed terrain mask is unsupported along a moving route. Engineering evaluates the linked station at its integration cadence. Scheduling consumes the chosen availability windows. An exclusive resource lock alone does not impose a new visibility test.

## Series quality and station service

Hover a report legend or column heading for the source revision, reference trajectory, UTC extent and counts. Explicit interval restrictions separate Excluded from unavailable and a valid numeric zero. Table filters can isolate each of these states. JSON with source metadata includes per-channel provenance and excluded sample spans, inclusive of the first and last excluded sample. Raw values remain numeric or null. Publishing to Workbench preserves the original frame and quality. Use `NA` for a missing measurement or `EXCLUDED` when the sample lies outside the chosen population. A provider accepts `[utcMs,null]` and `[utcMs,null,"excluded"]` respectively. Exact samples retain that distinction through formulas and nested restrictions. Neither flag interpolates a valid number across a gap. Between two excluded samples an enabled interpolation reports excluded within its maximum gap. An uncertain boundary stays missing.

In **Mission engineering → Results → Investigation** choose a station and time span. Select an outage bar or use the arrow keys to change incidents. The table and map use the whole selected interval across all stations, even if the timeline only shows one station. Teal means data sent, colored rings indicate outage overlap. Network time outside the current scenario remains inspectable without moving its clock. Transfer volumes are attributed uniformly across each transfer. Overlapping outage windows count once per station. Select **Export interval** to save UTC boundaries, sites, causes, sent MB and run identifiers.

For an archived flight, choose **Load transfers** when provided or import its complete unfiltered Transfers JSON. Missing logs display a dash. Revision metadata, if present, must match and all station totals must reconcile. Legacy arrays cannot establish an independent run identity. In scripts use checkedTransfers(log, flight) and networkInterval(flight, transfers, startS, endS) with elapsed seconds and an exclusive end. See output/Station-service.

## Find an output or reuse a table

**All available outputs** combines the selected object and partner's available fields, the scenario clock, existing calculations, published series, report columns, sampled and aggregate links, and saved spatial reductions. A search uses all terms and pages long lists. Selecting a field shows the unit, source behavior, time domain, interpolation rule and revision. The field preview and counters distinguish missing values from excluded samples.

For a table with no dedicated provider, choose **Export… → Publish column…** while working in Studio. This applies to the common export dialog. Use a distinct time column with UTC dates, Unix milliseconds, or seconds relative to the source run start. Alternatively publish one numeric cell as a scenario-wide constant. Specify the source unit when unknown. The source is the table sent to Export. Existing table filters can affect that source. The subsequent file formatting, sorting and precision controls are ignored for publication. A column without an attached run is identified as unverified. Use a formula for a conversion after publication.

Times are sorted, equal duplicate values merge and conflicting duplicates are rejected. A blank measurement is stored as NA. Even a linear interpolation will stop on either side of NA. The default uses only exact times. A nonzero gap limit also prevents interpolation between separated finite observations. This is a frozen numeric channel. Text, imagery and map rasters have no implicit scalar conversion.

```js
const list = applyActions(project, {version: 1, commands: [
  {action: "providers", owner: spacecraft, partner: station, query: "range"}
]}).responses[0]
const field = list.find(f => f.key === "field:range")
if (field) {
  const result = applyActions(project, {version: 1, commands: [
    {action: "bindQuantity", owner: spacecraft, partner: station,
      key: field.key, id: "path-range", name: "Slant range"}
  ]})
}
const frozen = publishResultColumn(project, {
  title: "Delay", data: [["seconds", "delay"], [0, 1.2], [10, null], [20, 2.1]],
  units: ["s", "ms"], metadata: {run}
}, {id: "delay-copy", column: 1, time: 0, scale: "seconds"})
```

Use existing component IDs directly. The `bindQuantity` command creates a node for a new field. `publishResultColumn` returns a new project, channel ID and manifest. Both paths run locally. See tests/result-channel.test.mjs and [Chrome publication](output/Published-quantities/publish.jpg).

## Audit the catalog

In **Quantity explorer → All available outputs** search for a unit, name, object identifier, domain, interpolation rule, source revision or behavior. For example, search for `frozen samples` to inspect snapshots. **Export catalog** includes all matching results across pages with source, owner, unit, operation, time span, gap policy and revision. A blank unit may represent an interval or unconstrained vector. The underlying quantity keeps its type. The script equivalent is the `providers` command with owner and optional partner. Use a component ID directly where one already exists.

[Browser export](output/Published-quantities/providers.csv) · [Inventory by binding](output/Published-quantities/inventory.json) · [Inventory check](validation/provider-inventory.mjs)

The inventory exercises six projects, including two voting rules, at 740 owner and partner selections. It checks the native field list, every authored calculation, the scenario clock, collision-free keys and required metadata. Rebuild it with `node validation/provider-inventory.mjs` after generating the imaging, altimeter and constellation cases. The inventory records each distinct binding once per project. Some fields are only meaningful relative to a selected partner. A specialist result that has no live provider must be published from its source before it becomes a reusable series.

## Open study results

1. Complete a study. Choose **Browse outputs** beside its controls or open **Analysis → Quantity explorer** and select **Open study results**. Leave the source window open for discovery. The run selector identifies the revision. The list reflects the latest completed result at the time you open or refresh the explorer.
2. Search for a name, unit or field key, then choose **Set Y** and optionally **Set X**. Use **Sample at** to follow the actual timestamps on either series. Exact ephemeris residuals select their native times automatically. A fixed step can miss irregular samples. Restrict the report interval to the scenario and check overlap before combining runs.
3. Choose **Run** for a preview or **Use quantity** to create a reusable calculation, report, map, condition or trade input. **Save view** retains the channels and sampling choice. Closing the source removes its entries from the next search. A view already saved in the scenario keeps its inputs. Re-running a source leaves existing snapshots unchanged.

The explorer offers PNT histories, engineering telemetry and metrics, spacecraft system states and summaries, trapped-particle dose and rate, orbit-fit residuals, lunar geometry, receiver allocation totals, RF case statistics, spectrum bins and schedule totals. A coverage figure or live object can still be selected through **All available outputs**. Use **Publish column** for additional numeric tables. A table of trials, a picture and a single time series have different meanings. Only time-indexed data is interpolated. A frozen summary is a constant for the recorded run. A summary remains fixed in a trade, so choose a live provider when the solver needs to respond to each design.

**Console example.** Run a PNT study and leave it open. Enter this command document in **Utilities → Console**.

```json
{"version":1,"commands":[{"action":"providers","query":"pnt history/phaseSigmaNs"}]}
```

Copy the matching `key` into a `bindQuantity` command. The optional `owner` for a study key must match the returned source. Saved projects store the bound channel with the original run. A command referencing an open run by key needs that run available again.

```json
{"version":1,"commands":[{"action":"bindQuantity","id":"uncertainty","key":"<key from the inventory>"}]}
```

**JavaScript.** For a calculation returning a run manifest and numeric rows, pass `studyFields(run, batches)` as the third argument of `applyActions(project, document, outputs)` from `analysis.mjs`. A batch supplies an ID, title, a numeric summary or rows with integer UTC milliseconds, and column definitions as shown in [the scripted tests](tests/study-outputs.test.mjs). No executable callbacks are accepted from command JSON. Script searches transfer metadata. Binding serializes only the selected channels. Missing values stay missing between valid spans. A changed derivative preserves its original attribution.

[GUI case evidence](output/Provider-check/README.md)
