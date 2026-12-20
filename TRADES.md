# Constellation design and trade studies

Use **Scenarios → Coverage → Trade study** to explore how orbit geometry and sensor settings change contact time, gaps and spacecraft count. A case is one set of inputs evaluated over the definition’s UTC window. The original scenario stays editable.

## Try a six-case study

1. Open a scenario with a target. For a first run, use a one-hour window, targets only, one required spacecraft and a 90° nadir half-cone.
2. Open **Trade study** and choose **Try a shell study**. The builder creates one, two or three planes, with either two or four spacecraft per plane. Each case replaces the asset selection with a simulated constellation. No existing spacecraft are needed.
3. Choose **Run trade**. The preset maximizes mean coverage and minimizes spacecraft count. It limits feasible designs to ten spacecraft. The twelve-spacecraft case still runs so you can see what the limit excludes.
4. The top-ranked feasible case opens first. Select a scatter point or row to inspect its map, coverage curve, contributing spacecraft and intervals. Use **Pin run** to keep an individual report for comparison. **Trade CSV** downloads the case table, including unrounded parameter values.
5. Choose **Open case** to switch to a separate scenario containing the actual orbit records, targets, time window and study settings from that case. Save it to keep the new scenario. The case starts at the beginning of the analysis window. Its coverage definition has no pending sweep.

The shell uses circular orbits at a shared UTC epoch. Ascending nodes are evenly spaced over 360°, starting at 0°. Within each plane, the satellites have equal mean-anomaly spacing. The phase setting adds the indicated degrees of mean anomaly for each successive plane. Every member is propagated independently using the chosen model. A single plane has no interplane offset. Equatorial planes or special phasings can yield coincident trajectories. A count of distinct simulated IDs does not guarantee physical separation.

Without the shell builder, orbit parameters apply to all selected designed spacecraft without ascent data. Altitude requires circular orbits. **Fleet size** uses the first N selected records in scenario order. Other coverage settings, such as elevation and pointing constraints, also work with catalog spacecraft.

## Design methods

| Method | Parameter field | Interpretation |
| --- | --- | --- |
| Full grid | 450, 550, 650 | All combinations, in the order entered |
| Latin hypercube | 450..650 | A seeded draw in every equal-probability stratum of each dimension, independently shuffled across dimensions |
| Monte Carlo | 450..650 | Independent, seeded uniform draws with replacement |

Sampled designs also accept lists of discrete choices, including the gravity models two-body, j2 and j3. Lists assign equal probability to each choice. Integer ranges include both endpoints. To explore a 550 km design under ±10 km uncertainty, enter 540..560. This represents one uncertain altitude shared by the case. Independent spacecraft errors, observation covariance, correlations and orbit determination are outside this model. Reusing the seed, method, dimensions in order and sample count reproduces the same draws. Small ensembles can miss extremes.

Use up to eight varying parameters, four objectives, eight feasibility limits and 256 cases. Each case must fit the usual study limits, including 48 spacecraft, a valid simultaneous count and the point or grid computation budget. A shell parameter listed as a variable overrides its fixed builder value. If a combination is invalid, correct it before running. Start with short windows for regional studies. **Cancel** stops the active calculation.

## Reading the result

- **Gold** marks the feasible Pareto frontier. Another tested feasible case dominates a design when it is at least as good on every objective and strictly better on one. Removing the first frontier and repeating defines subsequent fronts. Within a front, the first objective breaks ties, followed by later objectives and original case order. Identical objective values share a front. The best tested design depends on this ordering, the search domain and the sample.
- **Cyan** shows other feasible designs. **Coral** marks excluded cases. The table lists failed limits, missing metric values and incomplete orbit data. Points without a numeric plotted value remain in the table. Cases with identical X and Y can overlap.
- Mean coverage weights grid cells by area or named points equally. Worst gap is the longest gap across those locations, including window edges. Mean eclipse is the average total time in full eclipse per spacecraft. Figure objectives use the selected statistic. A figure with a threshold also offers the percentage of the region or targets meeting that threshold.
- Change X or Y to explore trade-offs. The line connects the frontier when the two chart axes are the two selected objectives. P05, median and P95 use nearest-rank percentiles across complete cases with defined Y, including those beyond feasibility limits.
- **Parameter sensitivity** plots conditional means of Y across the same complete cases. More than eight distinct numerical settings are grouped into six ordered bins. Δ shows the largest minus the smallest group mean. Other variables can contribute to a difference. Use a controlled grid to isolate an effect.

## Run from Node

Run the following as an ES module from the repository root. The same coverage implementation and figures evaluate browser and Node cases.

~~~js
import * as satellite from 'satellite.js';
import { createScenario } from './public/scenarios.mjs';
import { coverageDefinition } from './public/definitions.mjs';
import { solveTrade, tradeProject, tradeCSV } from './public/trades.mjs';

const start = Date.UTC(2026, 2, 20, 12);
const project = createScenario({
  name: 'Shell study', start, end: start + 3600000,
  targets: [{ label: 'Example', latitude: 38, longitude: -77 }],
});
const definition = coverageDefinition({
  name: 'Coverage and fleet size',
  figures: [{ id: 'gap', metric: 'longestGapS', statistic: 'max' }],
  sweep: {
    method: 'latin', samples: 20, seed: 42,
    constellation: { altitudeKm: 550, inclination: 53, phase: 25, propagator: 'two-body' },
    dimensions: [
      { parameter: 'planes', min: 1, max: 3 },
      { parameter: 'perPlane', values: [2, 4] },
      { parameter: 'altitudeKm', min: 540, max: 560 },
    ],
    objectives: [
      { metric: 'meanCoveragePct', direction: 'max' },
      { metric: 'spacecraft', direction: 'min' },
    ],
    constraints: [{ metric: 'spacecraft', relation: 'lte', threshold: 10 }],
  },
});
const { cases, rows, pareto, stats } = solveTrade(project, definition, satellite);
console.table(pareto.map(({ index, parameters, meanCoveragePct }) =>
  ({ caseNumber: index + 1, ...parameters, meanCoveragePct })));
console.log(stats);
if (rows[0].feasible) {
  const candidate = tradeProject(project, cases[rows[0].index]);
  console.log(candidate.name, candidate.records.length);
}
console.log(tradeCSV(definition, rows));
~~~

Use **tradeDesign** for just the vectors, **tradeCases** for resolved inputs and **tradeSummary** for each coverage result. **rankTrade**, **tradeSensitivity** and **tradeStatistics** also accept summaries for streamed workflows. Pass the ranked rows to **tradeStatistics** for the feasible count. The legacy single-axis form with parameter and values still works. The extended form supports meanCoveragePct, longestGapS, spacecraft, meanEclipseS, figure:ID and satisfied:ID as objectives or limits.

The case table contains numeric mission outcomes and figure names. Share it only when those are suitable for the recipient. To transfer the full definition and coordinates, opt in to private data during scenario export.

Run **node --test tests/trades.test.mjs** for numerical checks and **node tests/trades.browser.mjs** for the offline Chromium workflow.
