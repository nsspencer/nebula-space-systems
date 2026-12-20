# Studio parameter studies

Open **Studio → Try Aurora**. Select **Power & contact** or **Battery charge**, then **Parameter study**. The initial six cases vary array area and continuous load. Choose **Battery sizing → Run study** for the same twelve cases as [the Node example](examples/studio.mjs).

The sizing preset tests four array areas and three battery capacities. It requires at least 60% charge at every output sample. The three objectives favor a larger minimum charge, a smaller array and a smaller battery. Clicking a point or a table row reveals its inputs, outputs and reason for exclusion. **Open as scenario** makes an independent working copy with the chosen parameters. Use Studio’s **Save** to keep the copy.

## Design a study

1. Choose a component, report or the parameter study entry in Studio's new item menu. Use the input picker to vary editable orbit or location properties and component parameters. Each input appears once. A linked parameter follows its source. Change the source or switch the parameter to a literal to vary it directly. Formulas and references stay fixed.
2. For **Full grid**, enter comma-separated levels. For **Monte Carlo** or **Latin hypercube**, use discrete levels or a continuous range such as `0.25..1.5`. Menus use the option keys shown above the field. Those random sampling methods use independent uniform inputs. Latin sampling stratifies each axis separately. The same seed, axis order and recipe reproduce the draws, including repeated discrete combinations.
3. Choose the measures to minimize, maximize or monitor. Select an inclusive limit, then **+ Limit** to add more bounds on the same measure. Numeric inputs themselves can represent costs. Use a scalar formula component to build a custom measure from existing outputs.
4. Run the study. A separate worker evaluates the cases. Sweeps of component settings can share orbital states. When a dimension changes the underlying geometry, each case evaluates its own states. **Stop** terminates that worker. Click **Sensitivity** below the table for mean effects across each level or bin. These are descriptive summaries and can reflect interactions with other inputs.
5. **Export CSV** includes every case, limits that failed, rank, front, inputs, measured outputs and the UTC window. **Save recipe** exports versioned JSON with parameter IDs, levels, measures, objectives, constraints and sampling settings. It excludes scene geometry and observations. Review IDs and parameter values before sharing. Load that recipe against the same scenario and time window to reproduce the study.

Every feasible case on front 1 is Pareto optimal among the evaluated cases. A dominating design is at least as good on every objective and strictly better on one or more. Subsequent fronts repeat that comparison after removing earlier fronts. Ties within a front use the objective order, then original case order. Percentiles and sensitivity include all complete cases, including those outside the limits.

## Check a ranking before choosing a design

**Output step · s** controls sampling of scalar values and vector magnitudes. **Event search · s** controls the search for interval boundaries, including the source of an **Only inside intervals** measure. Clear the event field to follow the output step. A short opportunity can disappear between search probes even with a 1 ms boundary solver. Sample spacing then determines how well the values *within* each detected opportunity are resolved. The design review counts output samples and event probes separately, including the unchanged baseline.

1. Run **Analysis → Parameter study**. Select **Check rankings…** in the results header. Choose one setting to halve. The preview uses the original fleet and grid for a nominal work estimate. Orbit propagation, event refinement, linked calculations and changes in fleet size can add substantial work.
2. Press **Compare rankings** to run the finer calculation in a separate browser worker. The original results stay available. **Stop** cancels the comparison. The button is available on computed results. Run an imported archive against the current scenario before comparing it.
3. Inspect pass/fail changes and reversed pairs. A limit crossing is shown even if another failed requirement still excludes the case. A reversal means two previously ordered designs switched order while both remained feasible. The table identifies one opposing case per affected design. Ties and shifts from other designs becoming feasible do not count as reversals. Missing data is reported separately.
4. **Comparison JSON** includes the original recipe, design parameters, outcomes, ranks, changed measurements, crossed limits, timing and nominal cost. **Changed cells…** opens the configurable export of changed case measurements. Keep the original project or package to replay the input model.
5. For a sampling or event check, choose **Use checked timing** to put both values into the draft. Review costs, then select **Save recipe** or **Run study**. Applying the timing does not start a solve. A fresh adaptive optimization can visit different designs because the evaluated scores can change its search path.

Scalar sampling, event search and each gridded coverage definition have independent controls. A varied input stays fixed at its case value. A constrained search replays the designs it actually visited. Stochastic studies retain their draws and seed. This checks numerical sensitivity. Assess input uncertainty separately with perturbations appropriate to the measurement or model.

In scripts use `{...recipe, stepSeconds: 20, eventStep: 10}` to keep 20 s output samples while probing for contacts every 10 s. Omit `eventStep` for the historical linked behavior. Both controls accept 0.1–86,400 seconds at millisecond resolution. Quick CSV retains the original columns and appends **Event search s**. A checkpoint includes the chosen timing and seed. Imported packages with conflicting saved recipes or experiment revisions are rejected. Older packages without a revision are checked against their stored recipe when present. This consistency check cannot authenticate an archive.

In the [restricted measurement example](output/Experiment-followup/EVIDENCE.md), a shorter search step found a second eligible window, changing the winning design. Applying the checked timing reproduced the three measured values and the new ranking.

For individual reports and access relationships select **Check steps…**. Use **Check resolution…** on a gridded coverage output to inspect spatial changes. A smaller search step can recover missed events. **Allowed event boundary shift** sets the comparison tolerance while detected boundaries retain 1 ms resolution. Compare each fine center to its enclosing coarse cell. Changes then include a change of location. Polygon edges can admit centers without a matching parent or remove the last center in a coarse cell. These are identified separately. Select **Include locations and values** for a complete change export. Large grids start with **Counts only** to reduce memory. Detailed exports may contain private inputs.

For local scripts, use the same recipe and scenario as the GUI. The script computes the original and refined results in one invocation.

```js
import * as satellite from 'satellite.js';
import * as astronomy from 'astronomy-engine';
import {precisionStudy} from './public/studio-precision.mjs';
const check = precisionStudy(project, {kind:'trade', recipe, axis:'sample'}, satellite, astronomy);
console.log(check.flips, check.reversals, check.cells);
```

Python supports `app.precision(kind="trade", recipe=recipe, axis="sample")`. Other axes include `event`, `time:coverage:survey` and `spacing:coverage:survey`. Substitute the actual coverage ID for `survey`. Request `kind="coverage", id="coverage:survey", axis="spacing", saveCells=True` for the individual geographic differences. See [the fixed-design and grid checks](tests/trade-convergence.test.mjs) and [the browser exercise](tests/resolution.browser.mjs).

## Combine coverage and component measures

Under **Analysis → Parameter study**, choose a saved coverage definition and **Use coverage sweep**. This replaces the draft with a copy of its levels or sampling ranges, seed, objectives and limits. A one-axis sweep starts with the mean coverage objective. Add Workbench measures and spacecraft parameters, then run, save, compare or open cases using the same controls as a component study. Editing the recipe leaves the saved sweep unchanged.

Coverage measures include mean coverage, spacecraft count, worst gap, mean eclipse duration, each configured figure and the percentage meeting each configured threshold. They use the coverage definition’s own window, assets, sites, pointing and sampling rules. An incomplete spacecraft ephemeris excludes that coverage case. Output step and minimum valid time govern the Workbench measures. To require two conditions at the same instant, combine them before measuring the resulting intervals.

The shared editor accepts elevation, half-cone, required count, first N independent assets in scenario order, grid spacing, sampled grid step and delivery settings. Change a common inclination, circular altitude or propagator for eligible designed spacecraft, including fleets with mixed starting values. A shared orbit change applies to those spacecraft across the scenario. A smaller fleet restricts the coverage definition and leaves other scenario objects intact. Vary compatible individual spacecraft inputs in the same recipe. Whole-number ranges include both endpoints.

Use **Generate a constellation** to extend a fleet or replace its independent cone assets. Inspect a case, **Pin** it and select another to compare differences before promotion. The [Tidewatch fleet walkthrough](UNIFIED-STUDY.md) explains mixed inputs, fuel totals, multiple bounds, generated orbits and replay. The [comparison tests](tests/coverage-parameter-study.test.mjs) cover matched grid, Latin hypercube and Monte Carlo studies.

## Script a study

```js
import * as library from 'satellite.js'
import * as astronomy from 'astronomy-engine'
import { studioExample, auroraSizing } from './public/studio-script.mjs'
import { solveLabTrade, labTradeProject, labTradeCSV } from './public/lab-trade.mjs'

const scene = await studioExample()
const recipe = {
  ...auroraSizing,
  method: 'latin', seed: 42, samples: 24,
  dimensions: [
    { node: 'panel-watts', key: 'areaM2', min: 0.22, max: 0.5 },
    { node: 'panel-charge', key: 'capacityWh', values: [200, 350, 500] }
  ]
}
const study = solveLabTrade(scene, recipe, library, astronomy)
const best = study.rows.find(row => row.feasible)
if (best) {
  const copy = labTradeProject(scene, study.recipe, best.index)
  console.log(copy.name)
}
console.log(labTradeCSV(study))
```

Rows are ranked. Each row retains its original zero-based `index`, `parameters.p0`, `parameters.p1` and measured `m0`, `m1` columns. Resolve labels from `study.titles`. For progress or cancellation, supply `{onProgress, signal}` as the fifth argument to `solveLabTrade`. Fractions advance after each case.

Recipe version 1 supports `grid`, `latin`, `monte-carlo`, `correlated` and `optimize` methods. Each entry in `metrics` has `node`, `stat` and an optional `direction` of `min`, `max` or `target`. Omit direction to monitor. Set `relation` to `gte` or `lte` and provide a finite `threshold` to add a constraint. Include additional bounds in a `limits` array of relation and threshold pairs.

| Output | Statistics |
| --- | --- |
| Scalar or vector magnitude | `min`, `max`, `mean`, `rms`, `initial`, `final` |
| Condition or interval | `coverage` in percent, `count`, `duration`, `longest`, `longestGap` in seconds |
| Numeric design input | `parameter` with the input's `key` |

Scalar and vector samples include the exact window endpoints. Mean and RMS use trapezoidal time weights. Extrema use sampled values. Events use the component evaluator's refined intervals. By default a case needs 100% valid time. Lower **Minimum valid time** to allow incomplete data. The integral and mean use valid spans. Inspect missing values and compare the selected case with the original baseline before promotion. Decrease `stepSeconds` and check convergence for brief events or fast changes. History components, including batteries, have their own integration step. Choose **Invalid cases** to exclude a failed case with a reason or stop the study at the failure.

**Constrained search** accepts bounded continuous inputs, whole-number ranges and lists of allowed levels. Choose one objective to minimize or maximize, or set one or more measures to **Target value**. Enter each desired result and its positive tolerance in the indicated units. The solver first seeks feasible cases and then minimizes the largest absolute residual divided by its tolerance. All goals have to pass on the same trial. The result shows achieved values, signed residuals, a convergence message and the evaluation history. A fully discrete space that fits within the budget is evaluated exhaustively. Otherwise seeded scouting and coordinate refinement can miss solutions.

For example, choose a designed spacecraft with an impulsive maneuver. Add its geodetic altitude as a Workbench field. Vary the segment’s in-track speed over a continuous range such as `1..135` m/s. Choose altitude at **Final**, select **Target value**, and enter your goal and tolerance in km. The [test case](tests/studio-jobs.test.mjs) targets 845 km at 2,900 s after a maneuver from a 550 km circular equatorial orbit. Open the converged scenario and inspect the achieved trajectory. A final altitude alone does not imply a circular orbit.

**Correlated Monte Carlo** accepts two continuous ranges first, with a requested uniform Pearson correlation from −1 to +1. The Gaussian copula leaves the other draws independent. The observed sample correlation can differ from the request.

**Execution** uses Web Workers on your device. **Browser · keep progress** runs while the study is hidden and saves completed cases in IndexedDB. Save your scenario, then choose **Hide study** and follow progress in the Studio footer. To resume after closing the tab, open the saved scenario in the same browser at the same address and choose **Resume**. **Browser · temporary** skips local storage. See [runtime and privacy](STUDIO-MILESTONES.md#studies-and-storage).

A complete package includes the full scenario, recipe and cases. Import it once under **File → New / Open → Import scenario JSON**. Open **Analysis → Parameter study** for the archived chart. **Packaged study** restores it during the same session. Rankings are recalculated from the archived measurements. Rerun to activate a case. For longest gaps and longest events, select either displayed boundary to start a separate case scenario at that UTC time.

Use **Find** beside a parameter or measurement to search by object and field together. For example, search for **opposite** to find an orbit raise target or **Wallops downlink** for the named station access interval in [Tidewatch](TIDEWATCH.md). The coverage percentage selector includes the requirement and its units.

### Experiment records and resource planning

Coverage sweeps, Workbench studies and mission engineering comparisons expose an `orbital-experiment/1` record. This includes typed parameters, units where supplied, objective directions, threshold relations, sampling method, seed, SHA-256 design revision and approximate summary storage. Engineering retains its paired uncertainty draws, mission gates, risk ranking and distinct sampler. Compare revisions within one solver. Different physical interpretations and samplers can produce different results with the same seed. Workbench **Export…** includes the original solver request with the experiment record for fresh results. An imported archive is flagged separately.

Choose **Parameter study → Coverage sweep** to make a supported coverage definition resumable as a Workbench experiment. The same grid, stratified and independent sampling code drives both workflows. The coverage editor also retains its direct sequential map viewer. That path reuses coverage tiles when possible. In Mission engineering, use **Compare designs**, expand **Review changes** beside a design and choose **Open as new scenario**. Selecting the design name still edits the draft. In Parameter study, the selected case shows the original and new values before **Open as scenario**.

The earlier 256, 2,048 and 8,192 case gates and per-study sample thresholds have been removed. Setup estimates working summary space and nominal sample count. Grid products support indexed access without constructing the entire design in each worker. During execution, workers send completed cases in batches controlled by **Computation & benchmarks → Trade cases per worker** and elapsed time. Completed batches are recoverable. Cases still in a worker at pause are recalculated. Latin sampling allocates stratum arrays proportional to draws and variables. Mission engineering retains its own random stream and allocates jitter alongside the strata. The shared worker budget controls concurrency. Calculations retain the authored time step and resolution.

Final ranking, statistics, exports and checkpoints still require memory proportional to the result. The storage estimate excludes worker inputs, orbital histories, grid working sets and browser overhead. Exact integer indexing, typed array capacity, JavaScript heap and browser storage remain practical limits. One or two objectives use O(n log n) Pareto depth. More objectives can take O(n²). Tables page through 150 rows. Dense plots group close points on screen. Data exports preserve all requested rows. Use the [computation guide](COMPUTE.md) for pause, cancellation and memory policy.

### Browser scripting

The asynchronous API uses the same scheduler, case order, solvers and IndexedDB checkpoints as the panel. Pass an existing scenario object and an exported recipe.

```js
const {runParameterStudy, pauseStudy} = await import('/studio-jobs.mjs')
const first = await runParameterStudy(project, recipe, {
  onBatch(rows) {
    console.table(rows)
    if (rows.some(row => row.index >= 20)) pauseStudy(project.id)
  }
})
const result = first.paused
  ? await runParameterStudy(project, undefined, {resume: true})
  : first
console.table(result.rows.filter(row => row.pareto))
```

`keep:false` runs a temporary study. An AbortSignal stops a scripted run. For direct calculations, use `labTradePlan(buildGraph(project),recipe)`, `solveLabTrade` and `labTradeProject`. Plans expose indexed cases. `experimentBatches(cases,{start,end,stride,size,signal})` streams a selected range. The shared helpers include `experimentDiff`, `coverageExperiment`, `engineeringExperiment`, `engineeringChanges` and `promoteEngineeringDesign`.

### Reproduction evidence

`node tests/experiment.browser.mjs` ran a 64-case Latin design with seed 1977, panel area from 0.21 to 0.55 m² and battery capacity from 150 to 600 Wh. The test paused the GUI job after six cases, packed a private project, resumed the remaining 58 in an isolated browser profile and ran the complete recipe again through the client-side scripting API. Every input, measured value, rank, front and feasibility decision matched. All 38 feasible cases were on the first front. Case 36 reproduced the selected area and capacity on promotion. A second GUI workflow reviewed changes and opened a separate engineering scenario. See [recorded results](output/Experiment/trade.json), [setup](output/Experiment/design.jpg), [case changes](output/Experiment/promotion.jpg) and [engineering promotion](output/Experiment/engineering-copy.jpg). The number of cases completed before the pause can vary.

`node --test tests/experiment.test.mjs tests/large-studies.test.mjs` checks large indexed products, 8,193 executed cases, 50,000 indexed engineering designs, prior sample thresholds, coverage conversion and derived project independence. The billion-point case tests indexed access and cancellation only.

Run `node --test tests/lab-trade.test.mjs tests/trade-convergence.test.mjs`, `node tests/resolution.browser.mjs` and `node tests/experiment.browser.mjs` for numerical and browser checks.
