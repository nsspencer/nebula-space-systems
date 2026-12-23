# Parameter studies with Custom Analysis

Use a study when a calculation returns one numeric score per case. In Studio open **Custom Analysis → Definition → Trade & uncertainty studies**. Declare the parameters and output columns on the definition. Enter the study specification, then choose **Save & run study**. For an agent, pass the same specification as `study` to `of_custom` in run mode. Define fixed values in the analysis before starting the study.

For example, suppose a sampling analysis returns an error in metres on `score.bias`, an equipment power level in watts on `budget.power` and a temperature in kelvin on `budget.temperature`. The following plan searches six designs. The first axis varies slowest.

```json
{
  "mode": "grid",
  "variables": [
    {"id": "gain", "values": [0, 2]},
    {"id": "step", "min": 1, "max": 5, "steps": 3}
  ],
  "objective": {"output": "score", "column": "bias", "direction": "min"},
  "constraints": [
    {"output": "budget", "column": "power", "max": 6},
    {"output": "budget", "column": "temperature", "min": 250, "max": 315}
  ]
}
```

## Sampling and interpretation

- A grid includes both endpoints. Integer spacing must be integral. For categorical choices, booleans, options or uneven spacing, provide a list of distinct typed values. Every choice and bound must be legal for its declared parameter.
- For Monte Carlo sampling, set `"mode": "monteCarlo"`, specify `count` and optionally an unsigned 32-bit `seed`, and remove the grid `steps`. Each parameter is drawn independently. Numeric ranges are uniform, integer ranges include both endpoints and explicit choices have equal probability. Repetition is expected. The plan uses Mulberry32, a 53-bit fraction for real values and rejection sampling for bounded integers. Each traversal restarts the sampler from the study seed, which defaults to the analysis seed. A script's own random behavior depends on its runtime and seed.
- The objective and each constraint must name a numeric field in an output containing exactly one row. Reduce longer histories in the calculation first. Bounds use the declared units and include equality. A missing or excluded score or constraint makes that case ineligible. Zero remains valid. The report retains the quality flags.
- The optimum is the lowest or highest feasible score among the evaluated cases. Exact ties go to the earliest case. An empty feasible set yields `best: null`. A finite sample cannot certify a continuous optimum or a probability of mission success.
- The result is a native typed table with `case`, each `param_<id>`, `objective`, numbered `constraint1` fields, `feasible` and `optimum`. Use the standard table, charts and export controls. A full [portable project](../PORTABLE-PROJECTS.md) keeps the study and input snapshots for replay.

## Lower-level API

```js
import {planStudy, summarizeStudy} from './science-study.mjs';
const plan = planStudy(definition, specification, {signal, maxBytes});
const result = await summarizeStudy(plan, cases(), {signal});
async function* cases() {
  for (const {id, parameters} of plan.cases) {
    const outputs = await evaluateApprovedCase(parameters, signal);
    yield {id, outputs};
  }
}
```

Here `evaluateApprovedCase` denotes the caller's authorized evaluator. Studio handles authorization, execution limits and persistence. The planner and reducer have no execution or approval capability of their own. The plan summary records the parameters, axes, count, seed, numerical definition key, result size estimate and plan digest.

The reducer accepts an iterable or async iterable of ordered case IDs and output dictionaries. Each referenced port may be a verified dataset snapshot, a scalar, a one-element array, or a one-row `{rows, quality}` value. Alternatively pass `{id, run, files}` for saved cases. This form checks the run digest, calculation key, parameter values and common bindings, environment and seed. The reducer rejects missing, duplicate, reordered or stale cases.

The Cartesian product is lazy. The reducer retains the full summary table and one case's metric data at a time. The default working estimate is limited to 32 MiB in the standalone planner. Studio supplies a device-dependent `maxBytes`. The runtime, input and result budgets are separate. Estimates do not guarantee an exact browser heap size. Abort the signal to stop planning or reduction. A cancellation discards partial output.

Run `node --test tests/science-study.test.mjs tests/science-execution.study.test.mjs` to exercise seed replay, constrained optimization, invalid inputs, cancellation, typed output, historical replay and execution admission.
