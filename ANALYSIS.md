# Nebula Space Systems analysis workbench

## Choose the right tool

- **[Studio](STUDIO.md)** opens a graph of named objects, vectors, scalars, conditions, intervals, reports and spatial grids. Study component parameters with [parameter studies](LAB-TRADES.md), or vary constellation and sensor designs in [coverage trades](TRADES.md).
- **[Python](PYTHON.md)** offers the same local calculations and custom Python callbacks.

- **Analysis** is the quick check for a selected spacecraft, ground target, visibility, eclipse and light intervals. The scene timeline follows the selected spacecraft and the timeline elevation mask.
- **Scenarios → Coverage** manages multiple named coverage definitions and figures of merit. Use this for regional access, constellations, sensor geometry, requirements and repeatable design trades.
- **Local JavaScript** gives you time-dependent state functions, callbacks for new calculations, event intervals and composable rules. Run scripts with Node.js on the host. A shared file contains data only. The site does not execute uploaded code.

Regional polygon grids support spacing down to 0.05°. Studio selects full cells by center and weights them by area. Use **Analysis → Accuracy & convergence** to check sensitivity to finer spacing. The [Tidewatch walkthrough](TIDEWATCH.md) compares a mounted rectangular sensor on 120 and 480 cells.

This workbench follows the distinction between a [coverage definition](https://help.agi.com/stk/content/stk/ObjectMap_CovDef.htm) and a [figure of merit](https://help.agi.com/stk/Content/cov/fom-01.htm). The built-in solvers cover Earth-orbit geometry, simple link budgets and subsystem estimates. STK project import, terrain obstruction analysis and mission scheduling are outside the current scope.

## A first trade study

1. Open **Scenarios → Try a constellation**. In **Coverage**, change **Global access** to **North Atlantic trade**. The example has three simulated spacecraft and a 24-hour UTC window. The built-in version uses two-body orbits.
2. Open the spacecraft and target count to choose members. The definition includes all three satellites, a named ocean point and a rectangle covering 52° W to 12° W, 30° N to 58° N. Grid timing uses refined events at 280 cell centers. A grid study reports surface-weighted statistics. Named targets remain separately inspectable.
3. Open **Trade study** and run five sensor half-cones. Select a case to inspect it, pin it to keep the result, and compare a second case against it. **Trade CSV** contains compact numerical summaries. Full reports contain the inputs, intervals, figures and provenance of an individual case.
4. In the map selector choose **Meets · Longest gap**. This displays whether each center meets the six-hour limit. Select a cell to inspect its metrics, contributing satellites and UTC access intervals. Select a time to preview a case on Earth.
5. **Save a copy** to preserve the scenario with separate assumptions. Use **Duplicate** in Coverage to create a new definition inside the same scenario. **Remove** edits the current draft. Save the scenario to keep the change.

### Numerical example

Run `node examples/ocean-trade.mjs` from the project folder to repeat the study with the J2 + J3 model. It writes the following example outputs in `output/`. The three ideal spacecraft start at 650 km altitude with different inclinations. They share a 5° ground elevation mask and nadir pointing. All cell centers have valid orbital data.

| Sensor half-cone | Mean area covered | 95th percentile of longest gap | Area with longest gap ≤ 6 h |
| ---: | ---: | ---: | ---: |
| 50° | 1.66% | 11.38 h | 18.77% |
| 55° | 2.65% | 7.07 h | 42.67% |
| 60° | 4.68% | 6.51 h | 69.48% |
| 65° | 11.30% | 5.39 h | 100% |
| 70° | 11.30% | 5.39 h | 100% |

65° is the smallest tested half-cone satisfying this particular six-hour requirement throughout the sampled region. The elevation constraint already limits the footprint at 65°. Increasing the cone to 70° adds no access here. These are geometric predictions for one day and grid. Recheck spacing, duration, epoch and sensor assumptions before drawing broader conclusions.

- [Scenario with two coverage definitions](output/Atlantic-scenario.json) opens through **Scenarios → Import JSON**.
- [60° report](output/Atlantic-60deg-report.json) opens through **Scenarios → Coverage reports → Import report**. Select **Reproduce** to rerun from frozen inputs.
- [All five cases](output/Atlantic-trade.csv) and the [script](examples/ocean-trade.mjs) are available for editing or independent review.

## Orbit definitions and gravity

**Design spacecraft** accepts circular altitude, perigee and apogee altitudes, classical elements, Cartesian position and velocity, TLE, SGP4 OMM, and sampled TEME states. Starter orbits fill in editable parameters. Classical inputs use semimajor axis in km, eccentricity, inclination, RAAN, argument of perigee and mean or true anomaly in degrees. Classical elements are osculating. The plotted orbit line is a visualization. Access uses the propagated state at the actual queried time.

Cartesian inputs are in km and km/s at the UTC epoch. TEME is the app’s inertial convention. Earth-fixed inputs include the rotating-frame velocity correction. The transform uses a GMST rotation, UTC as an approximation for UT1, and a constant Earth spin. It omits polar motion and high-precision Earth orientation. Do not substitute J2000, GCRF or precise ITRF coordinates without an appropriate transform. Circular or equatorial inputs may use equivalent angular conventions after conversion.

| Source | State model |
| --- | --- |
| TLE or SGP4 OMM | SGP4 with deep-space terms when appropriate. These are mean elements. |
| Designed orbit · two-body | Analytic Kepler solution, no perturbations |
| Designed orbit · J2 | Numerical central gravity and degree-two zonal term |
| Designed orbit · J2 + J3 | Numerical central gravity, J2 and the degree-three zonal term |
| Designed orbit · [Advanced](FORCES.md) | Adaptive DOP853, rotating EGM96 through degree and order 12, solar and lunar gravity, solar pressure, optional NRLMSISE-00 drag and pinned environmental inputs |
| Sampled ephemeris | Cubic Hermite interpolation over supplied TEME states |

The J2 and J2 + J3 models use a fixed-pole approximation, unnormalized zonal coefficients and an eighth-order symmetric integrator with 60-second steps anchored at epoch and a final fractional step. Constants in km and seconds are μ = 398600.4418, R = 6378.137, J2 = 1.08262999 × 10⁻³ and J3 = −2.53215307 × 10⁻⁶. See [NASA’s oblate-Earth equations](https://ntrs.nasa.gov/citations/20160002944) and [independent integration fixtures](tests/zonal.test.mjs). Tests cover LEO, HEO, GEO, retrograde motion, reverse seeks and cache eviction. Numerical agreement for a common force law does not establish real orbit accuracy. Drag, solar pressure, third bodies, higher harmonics, variable orientation and maneuvers are omitted. Both zonal models keep restart states every two hours and at most 85 dense two-hour blocks per direction. Seeking outside this cache rebuilds a block from its checkpoint. The available trajectory span and an apogee radius ≤ 1,000,000 km still apply. Access starts at insertion or the first supported orbital state. An illustrative departure never supplies an analysis state.

## Coverage objects

A scenario owns `coverageDefinitions` and `activeCoverageId`. Each definition references stable spacecraft and target IDs. **All** follows new objects in the scenario. Explicit lists preserve membership through renaming and reordering. Set an independent UTC subwindow, mask, required simultaneous count, pointing, half-cone, target daylight, spacecraft illumination, grid and sensitivity checks. Each definition stores its figures and an optional parameter sweep. A saved report freezes the resolved records and points, exact interval, constraint settings, propagation sources and figure definitions.

- The geometric stage tests WGS84 line of sight and minimum elevation. **Sensor** lets you select one [mounted instrument](INSTRUMENTS.md#image-a-region-with-the-actual-instrument). The test uses its Workbench commands, field shape, range and availability at each grid center and named target. Steering stays tied to the original commanded object. Choose **Independent cone and pointing** for a generic circular cone around nadir, the initial nadir fixed in inertial axes, or the direction to the Sun. The independent **Track target** option allows free steering to each point and omits slew time.
- The next two stages apply local daylight and spacecraft illumination. The output counts intervals when at least the requested number of distinct spacecraft meet all active constraints simultaneously. A handover at one instant introduces no gap. Each contributor’s time list is shown before the simultaneous threshold.
- A polygon uses longitude, latitude pairs in degrees, shorter longitude edges and cell-center inclusion. The entire area of each selected spherical strip cell supplies its weight. Coverage of named points is equally weighted when no grid is selected. Boundary cells are approximate.
- **Sampled** tests each interval midpoint. Very short events may fall between samples. **Refined events** uses the point event solver on every cell, searching 10-second brackets and extrema and narrowing detected crossings to 1 ms. A millisecond boundary is a numerical tolerance. It is not a guarantee of physical accuracy or detection of every transient.
- **Test resolution** checks a separate cell spacing and sample cadence. For refined runs the time comparison uses sampled results minus refined results. The sample step does not change the refined solver. Use progressively finer grids and longer representative windows to test conclusions.
- New global grids default to 1° or 64,800 centers. [Coverage planning](COVERAGE-SCALE.md) describes the warnings, browser memory requirements and example constellation. Coverage accepts 256 expanded assets and 512 named targets. The scenario and coverage definition accept arbitrary valid UTC spans of at least a minute. Long grids use time blocks aligned to the original sampling cadence. See the [Meridian comparison with Orekit](validation/MERIDIAN.md) for gap definitions and measured errors.

### Shared station limits

Set a named station's minimum elevation and maximum slant range in **Properties → Constraints**. In a coverage definition, select **Station limits → Inherit for targets**. Each named target uses the higher of its saved elevation and the study floor. A 17° station in a 10° study still needs 17° elevation. Set range to 0 for unlimited distance. The solver checks slant range inside each geometric pass before applying pointing and lighting constraints. Grid cells retain the study floor, even at a named station's coordinates. The **Independent** default preserves existing studies.

Coverage figures, linked results and spatial metrics that inherit coverage limits follow station edits. A mask sweep varies the study floor while keeping the station floors and ranges fixed. The report inspector shows effective limits. Frozen reports retain each station's settings, and copying a report or promoting a trade case restores the constraints. Device-specific beam, antenna and local terrain settings belong to [devices and chains](INSTRUMENTS.md).

For scripts, set `settings.inheritStationConstraints = true` on the definition. Use `coverageInputs(project, definition)` to resolve `project.workspace.constraints['point:'+stationId]` into the worker input. A direct call to `computeCoverage` with this option requires `stationLimits: {mask, maxRangeKm}` on every named target.

New reports identify pinned Earth orientation in both the report header and the result when any selected spacecraft uses it. Older archives keep their original GMST header and per-run metadata. Choose **Reproduce** to compare with the current solver before relying on an older report.

### Figures and requirements

Select one or more figures per definition. The first drives the initial map. The statistic aggregates over space. Percentiles use the first value reaching the chosen cumulative weight. The area-weighted 95th percentile of longest gap describes the upper tail across locations. The 95th percentile revisit metric describes gaps over time at one location. Revisit excludes partial gaps at both window edges. Longest gap includes them.

Custom formulas operate on one location at a time. Times are seconds. Use arithmetic, parentheses, `min(a,b)`, `max(a,b)`, `abs(x)`, `sqrt(x)`, `log(x)` and `exp(x)`. These formulas cannot run JavaScript. Example formulas include `longestGapS / 3600` for outage hours, `contactS / 60` for minutes and `max(0, contactS - 15 * passes) * 2` for a simple volume estimate at 2 MB/s with an aggregate 15 s per contact overhead. Set a unit label and a threshold in the formula’s units.

Variables are `coveragePct`, `contactS`, `longestGapS`, `meanRevisitS`, `p95RevisitS`, `firstAccessS` (delay from start), `passes`, `maxSimultaneous`, `meanPassS`, `shortestPassS`, `longestPassS`, `geometricS`, `sensorS`, `daylightS` and `windowS`. Missing observations, undefined revisits, and division by zero are unavailable. A statistic uses valid locations. The requirement denominator includes all selected locations, and the report separately identifies the valid fraction. Missing spacecraft data can bias results and disables coverage differences.

### Trades and reproducibility

An interactive sweep accepts 2–24 distinct values. Vary sensor half-cone, elevation mask, required count, fleet size, orbit model, circular altitude, inclination, sample step or grid spacing. Each case starts with the same reference snapshot. Orbit sweeps change all selected designed spacecraft, excluding ascent cases. Fleet size selects the first N objects in scenario order. Sample step trades require sampled mode. For several independently varying parameters use a script.

In an A/B comparison, each custom figure uses B’s formula and units on both sets of events. Deltas require comparable windows and complete data. Maps match grid bounds, or point coordinates and heights. Satellites match by ID. Reports expose the affected geometry and settings so you can inspect other differences.

The verifier checks every interval boundary exactly. Derived area, percentage and average fields may differ by 10⁻⁹ absolute plus 10⁻¹² relative across math libraries. The UI identifies floating-point agreement separately from an exact match. CSV numeric columns use up to 12 significant digits for fractional values. The JSON report retains full numerical precision.

## Local scripting

Use Node.js 22 or later in this project. Run `node examples/analysis.mjs` for a complete offline example. See [analysis.mjs](analysis.mjs), [a custom condition example](examples/analysis.mjs) and [the trade example](examples/ocean-trade.mjs). The scripts use the same core implementations as the web application. Times are Unix milliseconds in UTC. Positions use km, velocities km/s, angle outputs degrees, and intervals include the start and exclude the end.

```js
import { loadScenario, runStudy, runSweep, conditionIntervals, intersect, minDuration } from './analysis.mjs';

const project = loadScenario('output/Atlantic-scenario.json');
const { figures } = runStudy(project, 'ocean');
console.table(figures.map(({figure, value}) => ({ metric:figure.name, value })));

const q = { record:project.records[0], target:project.targets[0],
  start:project.start, end:project.end, stepSeconds:10 };
const high = conditionIntervals(q, s => s.look.elevation - 10);
const dark = conditionIntervals(q, s => -6 - s.look.sunElevation);
const lit = conditionIntervals(q, s => s.solarClearanceDeg - s.solarRadiusDeg);
console.table(minDuration(intersect(high, dark, lit), 60000));

for (const { value, result } of runSweep(project, 'ocean')) {
  console.log(value, result.meanCoveragePct);
}
```

Use `createStateEvaluator` for repeated queries, `stateAt` for a single instant, `scalarSamples` for streamed time traces and `sampleScalar` for a full array. An evaluator exposes TEME and ECEF states, subpoint, solar geometry and optional target look angles, range and range rate. Callbacks can use arbitrary local JavaScript and other evaluators. Return a continuous signed margin with nonnegative meaning true for boundary refinement. Boolean callbacks can miss a complete event between samples. Callbacks must be synchronous and independent of evaluation order. Combine intervals with `union`, `intersect` and `minDuration`. Export the computed arrays yourself for custom traces. Scenario and coverage JSON store declarative objects and numerical reports, never callback source.
