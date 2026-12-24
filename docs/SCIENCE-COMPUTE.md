# Scientific Python execution

Choose the computation mode on the Custom Analysis definition. All three modes use the local consent dialog, the pinned Pyodide packages and the same typed report schemas. An agent can prepare or request a run. The operator reviews and allows it in Studio.

| Mode | One call receives | State and output |
| --- | --- | --- |
| Batch, the default | All projected inputs and ordinary scalar parameters | One fresh interpreter per case. Return typed columns or N-dimensional numeric arrays. |
| Stream | One projected input page and ordinary scalar parameters | An interpreter and PRNG persist through all pages of one case. Start fresh for each case. Returned rows concatenate in page order. |
| Vector study | Whole projected inputs and parameter lists for one group | A fresh interpreter per group. Each declared output must supply one row per case. |

## A vectorized trade

Set `engine` to `python`, `mode` to `batch`, `vectorBatch` to an integer of at least two and include `numpy` in packages. Declare a numeric parameter `current` in amperes and a scalar output `loss` with one numeric column `power` in watts. This example computes the loss in a 2 Ω load.

```python
import numpy as np

def analyze(inputs, parameters):
    current = np.asarray(parameters["current"], dtype=float)
    return {"loss": 2 * current**2}
```

For a grid with currents `[0, 1, 2]` and width two, Studio calls the function with `[0, 1]` followed by `[2]`. A minimum-loss objective reports 0 W, 2 W and 8 W and selects case 1. A normal Run or validation uses the exact same function with one-element lists. A current of 3 A gives 18 W.

All declared parameters are lists, including constants and strings. Studio supplies two additional lists.

- `parameters["__caseIndices"]` contains zero-based study indices. Resuming after the first two cases starts at index 2.
- `parameters["__caseSeeds"]` repeats the unsigned analysis seed for every case. This preserves common random numbers when a case initializes its own generator. The separate study seed controls parameter sampling. To obtain repeatable independent draws across different group widths, construct a per-row generator using `np.random.default_rng([seed, index])`.

Batching is explicit because rows can influence each other inside user code. Reductions over a whole group and the default random stream may change with group width. Use scalar execution for independent interpreter isolation. Streaming and vector grouping are mutually exclusive. A large group can increase memory use.

Return a one-dimensional list or array for each single-column output. A multi-column output takes the form `{"rows": [[0, "idle"], [2, "on"]], "quality": [{}, {}]}`. Include every port. Supply exactly as many rows as the actual group length, including the last short group. No implicit broadcasting, padding or reshaping occurs. Every field is type-checked before any case in the group reaches the study reducer. Missing and excluded objective values retain their quality flags. Only the study summary is retained. An ordinary run retains its typed output snapshots.

## Execution and recovery

The operator sees the entire parameter plan, seed, input digests, projection, source, output schemas, timing and memory allowance. A second deterministic walk compares every packet with the approved case order and parameters. The broker checks the serialized byte size before transfer. One run shares a total time and output allowance across groups and pages.

Checkpoints are aligned to completed groups. An interrupted group must run again. A resumed run requests fresh approval for the remaining cases and uses their original global indices. The retained prefix stays in the summary. Changing code, group width, parameters, data or environment invalidates that checkpoint.

## Working memory

The estimate reads input manifests and selected axis metadata. It does not decode report pages, load packages or start an interpreter. Unresolved Workbench quantities can leave a preview incomplete. Execution repeats the estimate against the resolved projection before consent.

The plan accounts for the largest packet, including field names, quality entries, escaped text, coordinates, source and parameter lists. A small first page cannot reduce the reserved size for a larger later page. Additional allowances cover JS row expansion, encoded input and output pages, page writers and the retained study summary. The broker adds the pinned package data, Wasm memory and transfer buffers, then checks the local compute allowance and reserves worker memory through teardown. Automatic mode includes configured scratch space when available. Python's own Wasm memory maximum is bounded, subject to its 4 GiB address space.

The stream writer awaits the binary encoder and configured cache writes before accepting another output page. Discarding the old JS rows keeps the active window small. The portable project still retains base64 pages and the study summary in memory. Browser heap use, GC timing, Python temporaries and other tabs cannot be predicted exactly. An estimate cannot guarantee that a device will have enough memory. If admission fails, project fewer columns, use streaming for page-local calculations, reduce vector width or reconsider the output allowance. Declare known output shapes so Studio can reserve row storage before unpacking the result.

## Evidence

- `node --max-old-space-size=192 --test --test-concurrency=1 tests/science-memory.test.mjs tests/science-python.test.mjs tests/science-execution.study.test.mjs` exercises packet sizing, approval, resumed grouping, output validation, binary backpressure, stale boundaries and the existing broker and study checks. The dispatch integration test replaces only the interpreter boundary.
- `tests/science-resume.browser.mjs` exercises a real NumPy study in Studio. With two groups and three cases, the objective values are 1, 5 and 11. The test declines resume, approves it again, verifies the same rows and runs a single-case preview with value 16.
