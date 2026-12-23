# Scientific Python in Nebula Studio

Use a native solver for a supported physical model. Use a report transform for a declarative filter, join, expression or reduction. Choose **Python** when the calculation needs custom logic. Studio can run the saved source in a browser with no local Python installation, Node installation or outside service. Imported projects contain data. Opening one does not start Python or restore a grant.

## A first calculation

Create a Python analysis with NumPy selected. Bind an input named `observations` with numeric `seconds` and `angle` columns in seconds and degrees. Declare three single-column scalar outputs named `intercept`, `slope` and `rms`. Use degrees, degrees per second and degrees respectively.

```python
import numpy as np

def analyze(inputs, parameters):
    series = inputs["observations"]
    t = column(series, "seconds")
    angle = column(series, "angle")
    valid = np.isfinite(t) & np.isfinite(angle)
    x, y = t[valid], angle[valid]
    if x.size < 2 or np.ptp(x) == 0:
        raise ValueError("Two distinct observation times are required")
    slope, intercept = np.polyfit(x, y, 1)
    residual = y - (intercept + slope*x)
    return {"intercept": intercept, "slope": slope, "rms": np.sqrt(np.mean(residual**2))}
```

For seconds `[0,1,2,3,4]` and angles `[11,11,14,15,19]`, the expected values are 10°, 2°/s and √0.8° (approximately 0.894427191°). Add cell checks with an absolute tolerance appropriate for the measurement. A passing check only establishes agreement for that case.

## What the script receives

- The function `analyze(inputs, parameters)` receives a dictionary of projected tables and a dictionary of validated parameter values. Each table has `columns`, `rows`, `quality`, `kind` and `shape`. Clocked inputs can include `time` and `epoch`. Read the declared units, frames and time basis before computing.
- `rows` contains aligned arrays. The corresponding `quality` entries are dictionaries keyed by column ID. Missing and excluded data retain their positions. The NumPy helper `column(dataset, id)` returns NaN for unavailable numeric readings and preserves valid zeros. For other types it returns object arrays with `None` for unavailable cells. Inspect the quality flags directly if the distinction matters.
- Return a dictionary containing exactly the declared outputs. Use a number, rectangular numeric array, NumPy array, or `{"rows": [[...]], "quality": [{"field": "excluded"}]}`. A multi-column result needs one cell per column in declaration order. Supply one quality record per row when setting flags. Return explicit flags to propagate exclusions. A NaN becomes an empty cell. Infinities and integers outside JavaScript's exact range are rejected.
- Keep plots and styling in Studio. A custom script returns data. The host validates output declarations, dimensions and quality before rendering or saving results. Output and logs may be read by a connected agent with appropriate access. Inspect the source before authorizing it, especially when it can read sensitive inputs.

## Batch, stream and study behavior

**Batch** passes all selected inputs at once. Use this mode for a global percentile or a fit to all observations. **Stream** reads one aligned input in stored page order and calls the same function once per page. Join different clocks first. Module globals and random sequences persist across pages in that run. Results concatenate in order. A page mean is generally different from a global mean. If using a rolling algorithm, account for page boundaries explicitly.

**Grid and Monte Carlo studies** require a finite plan with parameter choices or bounds, an objective and optional constraints. Referenced numeric columns must each have exactly one output row per case. Missing and excluded metrics make the case infeasible. The first feasible optimum wins a tie. A multicase study downloads and verifies its runtime pack once. Each independent case starts a fresh interpreter, including a fresh Python module namespace, builtins, filesystem and pseudorandom state. Cases run sequentially and reduce to a study table. Only the summary, inputs and recipe are retained. To inspect a detailed case, run the original analysis with that case's parameter values.

The study sampler seed controls parameter draws. Each case starts from the analysis seed for Python's `random` module and the legacy NumPy random API. For `np.random.default_rng`, supply an explicit seed yourself. Time, additional entropy sources and numerically unstable code can prevent exact repeatability. Replay uses saved inputs and checks the current environment lock. A changed runtime leaves saved results readable. It requires a new run and approval to compute in a changed environment.

The operator reviews the source, parameter values, input identities, runtime, seed and resource limits. For a study, the single consent also covers the declared case plan. Changes invalidate that consent. Every projected batch is checked against the approved sequence. Study summaries are staged privately. Denial, cancellation, invalid outputs, exhausted budgets and stale revisions discard staged work. A new run or replay requires a new operator decision. An agent has no approval field.

## Runtime pack and offline use

The checked-in [lock](public/science-python-lock.mjs) contains file sizes and SHA-256 digests. Pyodide 314.0.8 provides CPython 3.14.2. The available packages are NumPy 2.4.6, SciPy 1.18.0, pandas 3.0.2, python-dateutil 2.9.0.post0, pytz 2026.1.post1 and six 1.17.0. Dependencies resolve from the lock. Unsupported packages fail before startup. There is no automatic package install or silent fallback to native Python. An explicitly authorized external SDK run is a separate workflow and has a different trust boundary.

| Selection | Asset bytes | Estimated working memory for a tiny input and 8 MiB output |
| --- | ---: | ---: |
| Python runtime | 13,530,536 | 284 MiB |
| NumPy | 16,491,104 | 296 MiB |
| pandas and dependencies | 21,420,284 | 314 MiB |
| SciPy and dependencies | 30,520,854 | 350 MiB |
| All packages | 35,450,034 | 368 MiB |

Only selected assets are fetched, after approval. The static or disconnected site must serve the trusted JS modules, `/science-python-frame` as HTML and `/science-python/<sha256>.bin` as binary content. Keep the embedded frame policy and the approved relay script hash intact. Use the disconnected bundle with its local web server for air-gapped use. Browser cache eviction can require another fetch from that local server. A project alone does not embed the scientific runtime.

The host verifies assets before use with Web Crypto or, for trusted LAN HTTP without SubtleCrypto, a chunked local SHA-256 implementation. Transport security still matters. A malicious host that replaces both code and the lock can defeat these checks. Prefer HTTPS or a trusted loopback deployment.

## Isolation and resource controls

1. The host uses same-origin, credential-free, redirect-blocked requests for immutable runtime files. Packaged Python modules, wheels and transfers stay separate from the trusted worker source.
2. The broker opens a hidden iframe with only `allow-scripts`. The frame checks its opaque origin and exact restrictive policy before accepting any job payload. Only the hashed relay can run. The frame permits Blob workers and denies connections.
3. The disposable worker checks that the origin is opaque and a constant in-memory `data:` request is blocked before loading Pyodide. A console warning for that deliberate CSP check is expected. The probe never contacts a host. Worker APIs for external requests, child workers and cross-page communication are removed. During startup the loader can access only previously verified in-memory files. Python gets an empty JS global mapping. The worker has no DOM access or Studio credentials.
4. A dedicated channel only accepts expected control messages and bounded JSON result bytes. The relay rejects unsolicited or oversized responses. The host rejects unsafe field names and malformed envelopes. User source is compiled only inside Python in the worker.
5. Studio reserves one compute slot and memory **before** fetching runtime assets. The prompt uses an estimate from binary input sizes. Admission uses actual serialized bytes, selected pack sizes, output limits and stream headroom. Automatic reservations include the configured scratch allowance and respect the device cap. An explicit memory request is also capped by the device setting.
6. The loader narrows the maximum linear memory of its private in-memory Wasm copy before instantiation. A changed memory descriptor fails closed. The default output budget is at most 8 MiB for the entire run, including JSON envelopes and console text. Console capture is truncated at 16,384 characters. Studio's default execution timeout is 60 seconds for a single analysis and 600 seconds for a study, configurable through the job limits. Timing starts after queue admission and includes package fetch and setup.
7. Cancel or timeout stops further work. The reservation remains active while the relay terminates its worker. A 300 ms teardown deadline handles a stalled frame. Queued jobs can cancel immediately. A new run cannot reuse the abandoned interpreter.

Browser and JavaScript heap memory, graphics, operating-system overhead and garbage collection remain outside the Wasm linear memory ceiling. Resource estimates are planning aids. A browser cannot provide a hard process memory or CPU guarantee, and background timer throttling can delay a timeout. A trusted app build, an up-to-date browser and careful source review are required. This is a browser containment design, with testing in guarded Chromium. Browser exploits, side channels and hostile resource exhaustion are outside its assurance scope. No hardware stress campaign was performed.

## Maintainer reproduction

A normal build uses the checked-in pack. To reproduce it from upstream on a connected maintainer machine, run from the repository root in PowerShell.

```powershell
New-Item -ItemType Directory -Force .orbital-cache/science-python
npm.cmd pack pyodide@314.0.8 --ignore-scripts --pack-destination .orbital-cache/science-python
node hosting/science-download.mjs
node hosting/science-pack.mjs
```

The download script verifies the npm archive with its pinned SHA-512 and each original wheel with the SHA-256 in that archive's lock. The two standalone license texts also have pinned hashes. The pack script runs offline after bootstrap. It also regenerates the iframe HTML and CSP hash. After editing the relay, rerun the pack script and rebuild the static and disconnected outputs together. Review any lock changes. The current pack metadata digest is `12a35c77428f15542cef54207bff5fea32232cb93b0b64f15d15f4d545273ab9`. The runtime environment adds the dependency set, frame and trusted bootstrap source to its identity.

See the [distributed notices](data/science-python/LICENSE.txt). The Pyodide distribution reports MPL-2.0. The CPython license is included. Each original wheel contains its own license in its ZIP metadata, including the library-specific notices shipped with that wheel. The generated notices map package names to immutable filenames. For upstream behavior see [Pyodide deployment](https://pyodide.org/en/stable/usage/downloading-and-deploying.html), [the JavaScript API](https://pyodide.org/en/stable/usage/api/js-api.html), [workers](https://pyodide.org/en/stable/usage/webworker.html) and [MDN on worker content security policy](https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API/Using_web_workers#content_security_policy).

## Verification

Run the Node checks serially. Run one guarded browser test at a time.

```powershell
node --max-old-space-size=192 --test --test-concurrency=1 tests/science-python.test.mjs tests/science-execution.study.test.mjs tests/science-study.test.mjs tests/science-session.test.mjs tests/compute-budget.test.mjs
node tests/science-python.browser.mjs
```

The guarded loopback test blocked external traffic. It verified opaque worker origin, blocked network and IndexedDB, missing policy rejection, corrupted asset rejection, denial before downloads, unsupported packages, output and memory limits, timeout, both forms of cancellation, cleanup and the LAN hashing fallback. NumPy, SciPy and pandas yielded residuals `[1,-1,0,-1,1]`, RMS 0.8944271909999159° and two masked samples. One three-page stream produced running sums 6, 24 and 35. A two-case study returned 10 and 20 with separate interpreters and identical replay data. The complete guarded test process tree peaked at 934.8 MiB private memory in the recorded run. This includes the browser and harness.
