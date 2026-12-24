# Scientific investigations in Studio

Open Custom analysis, select a definition, then expand Trade & uncertainty studies. The guided fields and the editable study specification describe the same operation. Select Estimate study before running. Save & run study evaluates the design. Save alone preserves the design in the project. The Execution tab estimates memory, reuses saved results and manages resumable checkpoints.

For MCP, start with `of_custom` mode `graph`, then `estimate` or `validate` with `id` and `study`. For a stored design use `useDefaultStudy:true`. Call `run`, wait with `of_wait`, inspect `of_results` and preview `retain`. Only commit the selected run against the same scenario revision. The study table records the parameter values, metrics and constraint results. `inspect` by run ID exposes saved settings and diagnostics.

## Reusable scoring

The primary objective chooses a direction and a numeric column, a statistic or a v2 workflow expression. Constraints support inclusive bounds on the same quantities. A feasible row needs valid values for every requested metric. The first feasible best row wins ties. One example minimizes a residual using a named workflow function and imposes a peak power limit.

```json
{
  "mode": "pattern",
  "count": 80,
  "variables": [{"id":"gain","min":0.5,"max":2}],
  "solver": {"xtol":0.00001},
  "functions": {"cost":{"params":["x"],"formula":"x*x"}},
  "objective": {
    "direction": "min",
    "unit": "m2",
    "expression":{"$call":"cost","args":[{"$ref":"outputs.error.residual"}]}
  },
  "constraints": [{"output":"trace","column":"watts","statistic":"max","max":25}]
}
```

`parameters.gain` gives the proposed case value. `outputs.error.residual` reads a one-row numeric output. `series.trace.watts` and `quality.trace.watts` expose arrays with nulls for unavailable measurements and separate quality flags. These use the workflow expression language with no side effects. Users must choose correct dimensions for custom expressions. Unit metadata on input columns and output values is checked, but algebraic dimensional inference is not performed for custom expressions.

For parameter estimation use the following objective on an aligned, five-sample series in metres.

```json
{"direction":"min","output":"position","column":"east","statistic":"rmse","reference":[-1,1,3,5,7],"weights":[3,2,1,2,3]}
```

Time alignment and unit conversion must be done before fitting. All reference arrays must have exactly one number per output sample. Zero weights exclude a sample. Invalid values make the score unavailable unless `missing` is explicitly set to `skip`. RMSE and MAE divide weighted errors by total valid weight. Maximum absolute error is unweighted.

## Interpretation

Use `additionalObjectives` to mark the nondominated feasible rows in the evaluated set. The adaptive optimizers search for the primary objective. Run a space-filling design to explore tradeoffs. The nondominated rows from a finite search cannot establish the full continuous Pareto front.

`diagnostics:true` enables the same descriptive statistics on legacy grids and Monte Carlo studies. Sample standard deviation, linearly interpolated quantiles, Pearson correlation and valid counts describe the actual evaluation set. Treat them as uncertainty estimates only under a justified sampling model. Missing values can bias these results. Independent uniform ranges and discrete equiprobable choices are built in. Transform the input variables when the intended distribution differs.

See [sampling](SCIENCE-SAMPLING.md), [optimization](SCIENCE-OPTIMIZE.md), [memory and Python grouping](SCIENCE-COMPUTE.md), [data](SCIENCE-DATA.md) and [dependencies](SCIENCE-GRAPH.md). Case generation, interpretation and validation run in the browser. Adaptive searches choose the next point from verified scores and require sequential feedback. Each independent Python case starts a fresh interpreter unless the user explicitly chooses vector grouping for a nonadaptive batch design.
