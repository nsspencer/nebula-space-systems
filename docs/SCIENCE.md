# Custom Analysis in Studio

Use **Analysis → Custom Analysis** with an open scenario. The editor docks like the other Studio tools. Each saved definition appears in the **Custom Analysis** folder of the object browser. Use a native solver for built-in physics, a native transform for joining, filtering, deriving or aggregating tables, or a custom Python definition for other computations. No AI connection is required to work with a saved analysis.

Use the [editor](SCIENCE-EDITOR.md) to inspect an agent’s work. Review [dependencies](SCIENCE-GRAPH.md), [resource estimates](SCIENCE-COMPUTE.md) and [validation evidence](SCIENCE-VERIFICATION.md). Build [studies](SCIENCE-STUDIES.md), [share packages](SCIENCE-PACKAGES.md), [link figures](SCIENCE-FIGURES.md) or [exchange data](SCIENCE-EXCHANGE.md). The [automation guide](SCIENCE-AUTOMATION.md) covers the same operations for agents.

To see a complete investigation pass from an agent to a human, follow the [thermal clock example and validation campaign](SCIENCE-ACCEPTANCE.md).

## First investigation

1. Select **Fit example**. This adds a small synthetic dataset to the current scenario. Inspect the five observations, polynomial order, Python source, two output declarations and expected RMS.
2. Select **Validate** to check the definition, bindings and available dependencies without executing code. This structural check cannot establish the scientific validity of the source or run Python syntax checks. Select **Save & run** to add the definition and start a job.
3. Review the actual source, projected columns, package set, parameter values, memory allowance, timeout and output limit. Select **Allow this run** or **Decline**. Approval is local and specific to this request. A declined or failed run leaves the saved definition available for editing.
4. In **Results**, inspect the fitted values 10, 12, 14, 16 and 18. The data minus the fit should be 1, −1, 0, −1, 1, up to floating-point roundoff. The RMS should be 0.8944271909999159 degrees. Change the order to 2 and rerun. The original linear-fit check can fail on this new model. Inspect the two curves side by side with **Compare runs**.
5. **Inspect source** returns the original definition and parameters to the editor. Review them before saving over a newer definition. **Replay saved inputs** uses the old snapshots and environment lock even if the current project has changed. Every Python replay needs a fresh approval. A missing runtime leaves the archived values readable.
6. Select **Save** in the main Studio toolbar to persist the project in browser storage. For transfer or backup, choose the appropriate [portable project](../PORTABLE-PROJECTS.md) scope. **Save template** stores a reusable definition in the local Library. Rebind input roles in the new scenario and repeat numerical checks. Templates never grant permission to execute.

## Inputs and outputs

- Give each input a name. Bind a Workbench quantity or report, a frozen dataset, or a specific output of another definition. Search by name or ID. The columns field limits transfer. Advanced bindings can specify sampling cadence, units and frames. Include coordinate axes only if the script needs them.
- The transformation specification uses the normal report transform schema, with `{"$parameter":"threshold"}` allowed as a data value. A transform has one result. A Python script defines `analyze(inputs, parameters)` and returns a dictionary of declared outputs. Its `column` helper uses NumPy and treats missing and excluded numeric cells as NaN while preserving positions. Inspect the input quality map for the distinction. Return null with explicit flags for gaps.
- Use UTC milliseconds for time fields and declare the alignment clock separately. A duration is a number with a unit such as seconds. Explicit units and frames are checked at input. Convert incompatible values first. Never assume a unit tag proves an underlying computation used that unit.
- Scalar, series, vector, matrix, array, event, interval, grid and table outputs share the [paged dataset format](SCIENCE-DATA.md). Flattened fields can carry explicit shapes and coordinates. Stream mode processes pages of one input in sequence with a stable zero-based offset. For multiple clocks, align the tables before streaming.
- Checks compare a particular cell with an expected number using absolute and relative tolerances. An unavailable cell fails the check. A passing check is evidence for that case only. Custom results remain user calculations. Validate new physical models independently before using them in a design decision.

## Use the output elsewhere

**Table** and **Dashboard** open native result tabs. Save a preferred X field, main trace and stroke under **Dashboard defaults**. **Charts, maps & exports** opens the full Report Designer with frozen values. Choose **Run design**, then **Graph**, **Map**, **CSV**, **JSONL** or **Plot SVG**. For a geographic grid, declare latitude and longitude coordinates in angular units. Use the map controls to follow UTC and show the layer on the main Earth views. Select a time in the preview to seek the timeline.

**Publish a quantity to Analysis Workbench** can freeze a numeric row as a constant or a time-indexed column as measurements. Specify interpolation and maximum gap for a series. Use it in expressions, events and coverage constraints. Choose a live link to refresh from the upstream definition. Frozen snapshots stay unchanged. To recompute a connected chain, bind definitions directly to one another. Cycles are rejected. Eligible retained upstream calculations are reused. A display change leaves numerical identity intact.

In **Trade & uncertainty studies**, define a finite grid or seeded Monte Carlo sample with typed parameters, constraints and a scalar objective. **Estimate study** shows the planned case count and working data size. Ranking selects the best feasible evaluated case. No claim is made about unsampled designs. See [study examples](SCIENCE-STUDIES.md).

## Agent handoff

1. Inspect the current revision with `of_status`. Use `of_catalog` section `science` for complete examples including the native workflow v2 document. Prefer references over shipping large tables through chat.
2. Call `of_custom` with mode `capture` for frozen job data or inline observations. Use `define` to save a definition. Preview each edit, inspect the result, then use the same payload with the current revision and `commit:true`. A commit needs write permission. Validate with `mode:"validate"` and either the definition or its saved ID.
3. Start `mode:"run"` with a saved ID, optional typed parameters or a bounded study. Wait via `of_wait` and inspect `of_results`. Support cancellation with `of_job`. An agent cannot approve Python. Use `mode:"retain"` on the completed job to keep its entire newly evaluated chain. A session job by itself is temporary.
4. Use `mode:"list"` or `"inspect"` for source, output and dependency evidence. Use `"open"` with a dataset ID, retained run ID or completed custom job and an output ID to produce another normal typed job. Older same-project inputs require explicit historical selection. Pass the job to `of_design`, `of_publish`, `of_view` or `of_stream`. Studio can restyle charts without recomputing. To save dashboard defaults, use `mode:"style"` and the ID `output/ANALYSIS/OUTPUT` or `output/dataset/DATASET`.
5. Save the approved changes to the operator’s scenario before disconnecting. Session-only tabs are temporary. After disconnect, use the object tree or the Results tab. In a separate agent branch, review and merge the chosen definitions and results first.

See [browser Python and budgets](../SCIENCE-PYTHON.md), [workflow recovery](../BROWSER-WORKFLOWS.md) and [Python and TypeScript SDKs](EXTERNAL-SCIENCE.md). The optional external SDK runs trusted code under the local operating system account after explicit authorization. It is separate from the browser sandbox. Browser process memory, local storage and device performance still limit practical workloads. Binary pages and bounded batches reduce peaks, while retained projects and full JSON exports still require memory proportional to stored data.
