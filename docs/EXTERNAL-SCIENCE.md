# Scientific analysis from the SDKs

Start with a native Studio report. Reuse a declarative transform for a join, formula or grouped reduction. A browser Python definition uses the same input and output bindings. Choose **External** only when you need a trusted installation with a package or workload that does not fit the browser. It is optional. Ordinary Studio users need no Python installation.

## Use the shared command from an agent or notebook

The Python and TypeScript helpers wrap the same `of_custom` command available in Studio. Connect a [local SDK session](../sdk/README.md) with read and run access. Committing edits also requires write access.

| Operation | Python | TypeScript |
| --- | --- | --- |
| Browse and inspect | `client.custom("list")` | `await client.custom({mode:"list"})` |
| Validate without saving | `client.custom("validate", definition=d)` | `await client.custom({mode:"validate",definition:d})` |
| Review an edit | `edit = client.preview_custom("define", definition=d)` | `const edit = await client.previewCustom({mode:"define",definition:d})` |
| Commit after inspection | `edit.commit()` | `await edit.commit()` |
| Start a browser job | `client.custom_job("run", id="trend")` | `await client.customJob({mode:"run",id:"trend"})` |
| Open a saved output | `client.custom_job("open", runId=run_id, output="fit")` | `await client.customJob({mode:"open",runId,output:"fit"})` |

Browse and validate return the full revision and data envelope. The job helpers return a job for `wait`, `pages` or `rows`. Use `edit.review` to check an edit before committing it. The commit includes the exact previewed argument values and revision. This works for capture, define, retain, style and remove. Starting a browser Python job still requires its separate Studio review. A run is disposable until you retain it.

For arrays and grids, saved coordinate vectors require an explicit choice. Inspect them with `client.custom("inspect", id="geo", includeAxes=True)` for a dataset, or set `runId` and `output` instead of `id`. The response is bounded by `limits.outputBytes`. Add `includeAxes: true` to the **input binding** to supply those vectors to Python. The coordinates count against the input allowance and are part of the review digest. Otherwise the script receives only the original measurements, even when Studio shows extra coordinate columns in a table.

## Trusted local Python

**Local execution has your operating system permissions.** Review every line and each installed package. A local script could read files or use the network. Use the browser for untrusted work. The SDK has no service listening for Python requests, no automatic package installation, no automatic execution on opening a project and no stored permission. Neither an MCP argument nor the project can grant local approval.

Use an interactive terminal in the Python environment with your reviewed packages already installed. Python isolated mode ignores the user site and `PYTHONPATH`. An ordinary user-owned virtual environment is sufficient. This example assumes `client` is a paired Python SDK session. It uses a synthetic civilian telemetry dataset.

```python
from nebula.external import prepare

telemetry = {
    "version": 1,
    "columns": [{"id": "t", "unit": "s"}, {"id": "height", "unit": "m"}],
    "rows": [[0, 11], [1, 11], [2, 14], [3, 15], [4, 19]],
}
edit = client.preview_custom("capture", id="telemetry", dataset=telemetry)
print(edit.review)
# After reviewing the selection
edit.commit()

definition = {
    "version": 1, "id": "localFit", "name": "Independent linear fit",
    "engine": "external", "packages": ["numpy"], "seed": 0,
    "inputs": [{"id": "data", "dataset": "telemetry",
                "columns": ["t", "height"], "units": {"t": "s", "height": "m"}}],
    "outputs": [{"id": "fit", "kind": "table", "columns": [
        {"id": "offset", "unit": "m"}, {"id": "rate", "unit": "m/s"},
        {"id": "rms", "unit": "m"}]}],
    "checks": [{"output": "fit", "column": "rms", "expected": 0.8**0.5, "atol": 1e-10}],
    "source": """import numpy as np
def analyze(inputs, parameters):
    x, y = (column(inputs['data'], k) for k in ('t', 'height'))
    if not np.isfinite(x + y).all():
        raise ValueError('Review the gaps before fitting')
    rate, offset = np.polyfit(x, y, 1)
    rms = np.sqrt(np.mean((y - (rate*x + offset))**2))
    return {'fit': {'rows': [[offset, rate, rms]]}}
""",
}
edit = client.preview_custom("define", definition=definition)
print(edit.review)
# After checking the bindings
edit.commit()

plan = prepare(client, "localFit")
print(plan.review)
result = plan.execute()  # Requires a new confirmation at the terminal.
print(result.outputs["fit"]["dataset"]["rows"], result.evidence["checks"])
# Expect 10 m, 2 m/s and sqrt(0.8) m.
edit = result.preview_capture("fit", "localFitEvidence")
print(edit.review)
# After comparing the results
edit.commit()
job = client.wait(client.custom_job("open", id="localFitEvidence"))
page = next(client.pages(job))
saved = page["summary"]["table"]["run"]["metadata"]["external"]
```

The captured result is a named external dataset. A human can inspect it as a table, plot it or reuse it as a typed input without rerunning the script. Local evidence includes the source, definitions, package versions, environment fingerprint, input bindings and digests, parameter values, seed, verification checks and output digests. A passed check compares the selected cells only. It does not certify the method. The evidence records provenance supplied by the local SDK and is not signed by Studio.

To reproduce an earlier result, call `prepare(client, "localFit", replay=saved)`. This refuses changed code, inputs, parameters, worker or environment. It never recreates a deleted source. After another explicit confirmation, compare `repeated.evidence["outputDigests"]` with `saved["outputDigests"]`. Retain the definition and its input datasets in a private, full project when you want to reproduce an analysis later. Output metadata holds input hashes and references. It does not duplicate the input rows. Keep earlier inputs under distinct IDs when modifying data. Inspect the values and source before sharing any project containing local results.

## Execution and limits

- A saved definition must explicitly select `external` and batch mode. Inputs can bind a dataset, a native Workbench request or an already retained current analysis output. Only selected fields, their units and frame, the available UTC clock, shape and quality enter the local script. A numeric zero stays zero. Masked numeric values become NaN through `column`. The rows use null and the quality dictionary distinguishes `missing` from `excluded`.
- The SDK checks the revision before and after the local prompt. The prompt prints escaped text and requires the code derived from this plan. A pipe or redirected terminal fails closed. A fresh child process runs the exact reviewed bytes using isolated Python, a temporary working folder, limited environment variables, single-threaded BLAS settings and a timeout. It never receives the pairing connection or Studio credentials from the SDK.
- `prepare(..., input_bytes=..., output_bytes=..., timeout_seconds=...)` defaults to 8 MiB for each serialized data allowance and 60 seconds. The SDK checks the input while paging and validates the size, names, shapes, masks and scalar types of returned rows. Pass a `threading.Event` to `plan.execute(cancel=event)` for cancellation. The timeout and cancellation terminate the direct child. These controls cannot cap the resident memory, disk usage or subprocesses of trusted local code. Size workloads conservatively.
- One capture is one revision-checked dataset edit. A changed project invalidates uncommitted previews. The local adapter uses inline datasets and is subject to the connection's message size. Keep large outputs in the browser or reduce them before returning a small named result. For a multi-column result declare all columns together. A `run` request for an external definition never launches a process in Studio.
- Reproducibility checks the exact reviewed Python source and SDK worker, interpreter binary, declared distribution versions, and a digest of installed distribution names and versions. This is deliberately conservative. It cannot guarantee identical compiled dependencies, CPU arithmetic or deterministic behavior of arbitrary third-party code.

## Offline verification

Run `python -B sdk/test_science.py -v` with NumPy and Node 22.18 or newer installed. This substitutes a local test transport for the network and exercises the public Studio command handler and analysis worker. The test simulates terminal input only for the included synthetic programs. Run `node tests/sdk-notebook-reference.mjs` to emit the 361 elevation samples of the SDK notebook and the matching native percentiles. At a 10 second sampling step the 5th, 50th and 95th percentiles in degrees are approximately **−84.35449309019546**, **−53.68013632543187** and **14.45685332932113**. The test compares the results to independent NumPy with an absolute tolerance of 1e-10 degrees.
