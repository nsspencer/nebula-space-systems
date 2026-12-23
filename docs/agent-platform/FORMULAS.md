# Custom calculations in Studio and MCP

`of_workflow` version 2 accepts reusable, data-only functions. Run the same JSON in Studio's Workflow editor or send it as `document` with `mode: "validate"`, then `mode: "start"`. Poll `mode: "status"` with the returned `id`. When complete, request `mode: "result"` with the same `id` and a `step` name. Results use the usual response envelope, so read the value at `data.data`.

## Calibrate a telemetry series and plot it

This self-contained workflow needs read and run grants. It builds a typed table with one missing reading, checks that the entire table fits on one page, converts valid samples to power, and sums their values. The second table is ready to plot. Use the sum to check the sample values. Computing energy would also require a time interval and a policy for missing samples.

```json
{
  "version": 2,
  "name": "Calibrate telemetry",
  "parameters": {"gain": 0.5},
  "functions": {
    "calibrate": {"params": ["raw", "gain"], "formula": "max(0, raw * gain)"},
    "powerRow": {"params": ["row", "factor"], "value": {
      "seconds": {"$ref": "row.seconds"},
      "watts": {"$call": "calibrate", "args": [{"$ref": "row.raw"}, {"$ref": "factor"}]}
    }}
  },
  "steps": [
    {"id": "source", "tool": "of_design", "wait": true, "args": {
      "sources": [{"id": "telemetry", "dataset": {
        "version": 1,
        "columns": [{"id": "seconds", "unit": "s"}, {"id": "raw", "unit": "1"}],
        "rows": [[0, 8], [1, null], [2, 12], [3, 14]]
      }}],
      "spec": {"version": 1}
    }},
    {"id": "page", "tool": "of_results", "args": {"job": {"$ref": "source.data.id"}, "count": 100},
      "assert": {"$op": "eq", "args": [{"$ref": "response.data.next"}, null]},
      "message": "The table has more pages. Increase count or process it with of_transform."},
    {"id": "valid", "value": {"$op": "filter", "args": [
      {"$ref": "page.data.rows"}, {"$op": "isFinite", "args": [{"$ref": "item.raw"}]}
    ]}},
    {"id": "series", "value": {"$op": "map", "args": [
      {"$ref": "valid.data"}, {"$call": "powerRow", "args": [{"$ref": "item"}, {"$ref": "parameters.gain"}]}
    ]}},
    {"id": "check", "value": {"$op": "reduce", "args": [
      {"$ref": "series.data"}, 0, {"$op": "add", "args": [{"$ref": "acc"}, {"$ref": "item.watts"}]}
    ]}},
    {"id": "plot", "tool": "of_design", "wait": true, "args": {
      "sources": [{"id": "calibrated", "dataset": {
        "version": 1,
        "columns": [{"id": "seconds", "unit": "s"}, {"id": "watts", "unit": "W"}],
        "rows": {"$ref": "series.data"}
      }}],
      "spec": {"version": 1},
      "view": {"name": "Calibrated power", "x": "seconds", "series": ["watts"], "columns": {"watts": {"stroke": "points"}}}
    }}
  ]
}
```

The `series` step should contain 4, 6 and 7 W at 0, 2 and 3 seconds. The `check` step should return 17. Use the `plot` step's job ID at `data.data.id` with `of_results`. For SVG export with the export grant, use `of_stream` with `mode: "start"`, `format: "svg"` and `job` set to that ID.

In a live session with write permission and Follow agent enabled, append this step to show the result. Points leave the missing reading visible as a gap.

```json
{"id":"show","tool":"of_view","args":{
  "window":"plot","jobId":{"$ref":"plot.data.id"},
  "x":"seconds","series":["watts"],"stroke":"points","title":"Calibrated power"
}}
```

## Define a reusable function

Save the workflow JSON with its `functions` object and replace `parameters` for each run. A function has an ordered `params` array and exactly one body.

- A `formula` uses the Workbench scalar grammar. Supply numeric inputs explicitly, including `t` if used. Angles are in degrees. `pi` is built in. Comparisons yield 1 or 0. A missing input used in the calculation or an undefined result yields null. The units of these raw values are up to the author.
- A `value` can construct records and arrays, call other functions or return a scalar. A function can read its parameters and any local loop bindings. Pass workflow values such as `parameters.gain` as arguments. Workflow data containing `$ref`, `$op` or `$call` stays literal when read.
- Use `{"$call":"name","args":[...]}` anywhere a version 2 expression is allowed, including tool arguments, assertions and projections. Calls bind their arguments in order. Unknown functions, cycles and hidden references fail validation even in unused branches.

## Operations on JSON values

Write an operation as `{"$op":"name","args":[...]}`. Argument names in this table show their order.

| Operation | Arguments | Result |
| --- | --- | --- |
| `map` | array, expression | One projected value per input, in order. |
| `filter` | array, boolean expression | Original items whose test is true. |
| `reduce` | array, initial, expression | Fold left with the previous value in `acc`. An empty array returns the initial value. |
| `range` | start, stop, step | Samples from start up to the exclusive stop. The step can be negative and must be nonzero. |
| `slice` | array, start, end | Zero-based slice with exclusive end. Negative indices count from the end. |
| `concat` | first array, second array | A new array in input order. |
| `get` | record or array, key | The named own field or null if absent. Useful for column IDs containing dots. |
| `coalesce` | value, fallback | Evaluate the fallback only when the value is null or absent. |
| `isFinite` | value | True only for a finite number. |
| `length`, `sum`, `mean` | array | Count, total, or arithmetic mean. Filter missing values before numeric reductions. |
| `at` | array, index | Item at an in-range, zero-based integer index. |

The bodies of `map`, `filter` and `reduce` see `item` and zero-based `index`. The innermost loop supplies those names. To retain an outer row, pass it to a function under a different name. Use `{"$ref":"item.raw"}` for a record, or `{"$ref":"item.0"}` for its first array cell. A missing `$ref` raises an error. Use `get` to handle absent fields.

Other operators include `if`, `and`, `or`, `not`, `eq`, `ne`, `lt`, `le`, `gt`, `ge`, `add`, `sub`, `mul`, `div` and the Workbench numeric functions such as `sqrt`, `pow`, `hypot`, `clamp`, `mod`, `sin`, `atan2`, `log` and `exp`. Numeric operators require finite inputs and results. Workflow tests require booleans. Use `gt` or `eq` to turn numeric flags into tests. `if`, `and` and `or` skip unnecessary branches.

Workflows accept up to 64 named functions, 32 parameters per function and 4,096 characters per formula. Each expression has a budget of one million evaluation units including visited nodes, array processing and formula text. Expression nesting is limited to 96 levels. Constructed function and array results allow up to one million expanded values and eight million characters of keys and strings. Process large inputs with the typed tools below.

## Keep units and large tables in Studio

- For full typed jobs, use `of_transform` with `spec.derive` to calculate unit-checked columns. The same specification works in `of_design` with Workbench requests, datasets or completed jobs. Discover the syntax and examples with `of_catalog` section `transform`. The pipeline supports time alignment, filters, grouping, aggregates, sorting, projection and unit conversion. Use `of_query` for statistics or downsampling.
- For a persistent Workbench calculation, use `of_catalog` section `operations` with `id: "calculate"`. Insert a `component` with `op: "calculate"`, a `refs` map of variable names to graph IDs, and `params` containing `formula`, `unitPolicy: "checked"` and `unit`. Use `of_commands` preview, review the changed objects and commit at the same revision. Run the new ID with `of_run`. Command documents also support separate command functions with `params` and `commands`.
- For an existing result, replace the example's source step with an appropriate job or use its job ID directly in `page`. Inspect `of_results` for column IDs, row shape, units, quality flags and the `next` cursor. An `of_results` call returns one page. When creating a new dataset from raw rows, explicitly supply any needed units, frames, quality and provenance.
