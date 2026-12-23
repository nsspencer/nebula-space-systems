# General-purpose scientific analysis in Nebula Studio

Baseline review on 23 December 2026 at 87685550405fcce7fb1f7b87164c7a898bc99b8d. The goal is an analyst-owned, portable investigation. An agent can propose new computations and construct views. A human can disconnect, inspect old runs, change parameters, compare and rerun. Keep the default path local to the browser. No deployment, paid services or hardware stress tests.

## Execution order and acceptance

Check marks refer to the local acceptance tests below. Phases 1, 2 and the isolation prototype in phase 4 ran in parallel. Phase 3 used the dataset contract, with the work integrated in phase 6 before generalizing to studies.

- [x] **1. Source authorization and scientific fidelity**. Consolidate same-project checks on job consumers. Require explicit historical selection. Validate code, parameters, environment, input bindings and content separately from style. Exercise foreign and stale jobs, zero vs missing vs excluded through publication, unit/frame/UTC retention and concurrent operator edits.
- [x] **2. Durable typed data** (1). Encode bounded, digest-checked pages. Round-trip scalar, series, vector, matrix, arbitrary array, interval, event, geographic grid and mixed table. Preserve gaps, reasons, order, units and clocks. Freeze a native job, close its session, reopen in a fresh context, replot without recomputing. Test corruption, cancellation and storage errors.
- [x] **3. Analysis objects** (1, 2). Versioned definition, named ports, typed parameters, validation cases, immutable run history and separately editable views. Reject cycles and invalid bindings. Test independent branches and downstream-only staleness, edits, undo and stale commits.
- [x] **4. Isolated execution**. Prove NumPy in a disposable worker inside an isolated origin under restrictive CSP. Verify no network, app storage, credentials or direct mutations. Transfer projected approved data only. Bind operator consent to exact code, data, packages, parameters and bounded sweep. Test tampering, import without execution, rejection, disconnection and forced cancellation. Keep Python disabled when isolation cannot be established.
- [x] **5. Runtime delivery and budgets** (4). Verify pinned runtime and scientific package digests for static, local and disconnected builds. Cold and warm NumPy, SciPy and pandas. Reserve memory before startup, estimate allocations, bound output and diagnostics, report progress and release reservations on every outcome. Reject incompatible packages and timeouts.
- [x] **6. Shared automation** (1–5). Workflow v2 jobs, MCP, WebMCP, discovery, bridge, SDK and GUI use the same contracts. Native solvers and declarative composition stay preferred. Verify preview, approval, run, cancellation, stale revisions, history, references and recovery without auto-replay.
- [x] **7. Studio editor** (3, 6). Dockable editor, searchable quantities, input binding, generated controls, inspectable code, diagnostics, progress, output preview and comparison. Exercise keyboard and narrow displays. Verify operator control during agent sessions.
- [x] **8. Native presentations** (2, 6, 7). Use existing charts, editable traces, table/report tools, downloads, dashboards, timeline and 2D/3D geographic layers. Compare across retained runs after disconnect. Changing presentation must not change numerical identity.
- [x] **9. Composition** (3, 6–8). Use outputs for Workbench, conditions, coverage, trade studies, optimization and uncertainty. Exercise vectorized, streaming and batch execution against independent control cases. Compare masks and convergence. No interpreter per rendered frame or grid cell.
- [x] **10. Sharing** (2, 3, 6). Versioned .ofp sections and checksums. Orbit-only excludes code and private data. Results-only includes selected frozen outputs. Reproducible export saves source, bindings, data, parameters, environment locks, seeds and output evidence. Test GUI and headless restore without Python loaded, no grants or execution, compatibility and corrupted inputs.
- [x] **11. Library and SDK** (3, 5, 6, 10). Save reusable definitions with input roles and validation evidence. Separate review and independent validation. Authorize external Python explicitly. Compare the same definition with local SDK and embedded interpreter. Prove normal use needs no server compute or user Python installation.
- [x] **12. Acceptance campaign** (all). SDK notebook elevation P5/P50/P95 absolute tolerance 1e-10 degree. Fit [11,11,14,15,19] for seconds 0..4, intercept 10, slope 2, residuals [1,-1,0,-1,1], RMS sqrt(0.8). Test real GUI and agent-driven missions across multiple domains, adverse cases above, offline and legacy regressions. Record commands, measured results, limitations and remaining gaps.

## Design and evidence ledger

- **Baseline.** Workflow v2 already supports dependency-ordered tool jobs. The shared session retains job IDs temporarily. Its source-only freshness shortcut needs a definition check. Agent result tabs close on disconnect. Report inputs use immutable chunks, while published columns can collapse different quality states into NA. OFP1 has verified chunk deduplication. Its scenario reader reconstructs approved fields and allocates a new project ID on import. Preserve these boundaries explicitly.
- **Runtime review.** [Self-hosting and package files](https://pyodide.org/en/stable/usage/downloading-and-deploying.html), [JS interface](https://pyodide.org/en/stable/usage/api/js-api.html), [worker interruption](https://pyodide.org/en/stable/usage/keyboard-interrupts.html), [Python compatibility](https://pyodide.org/en/stable/usage/wasm-constraints.html), [worker CSP](https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API/Using_web_workers#content_security_policy), [opaque origins](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/sandbox), [static asset limit](https://developers.cloudflare.com/pages/platform/limits/). Interrupt buffers need special headers. Termination must work independently. Never infer a hard process memory guarantee from browser estimates.
- **Test procedure.** Use bounded Node heaps and serial test concurrency. Only one guarded browser at a time on Windows. Keep run-specific logs under output, with durable summaries here. Before continuing, inspect git status and the latest evidence. Treat unverified items as open.

### First integrated build

- **1–3.** Targeted regression suite for permissions, result channels, metadata, quality, publication and legacy workflows passed 109 tests. New science-session tests reopen retained values from a serialized project, reject cycles, fail closed without local approval, invalidate dependent results, and check worker counts on style changes. The new Workbench bridge strips the native container label before freezing a typed input. A real report originally failed here with an unsupported data kind.
- **4–5.** Guarded Chrome ran the bundled NumPy, SciPy and pandas distributions using the disconnected CSP. Origin and API probes, denial before download, missing dependencies, invalid package digest, timeout, cancellation, budget failures, output validation, stream backpressure and a clean subsequent run passed. Latest stream and grid run peaked at 919.5 MiB of private job memory. Two independent interpreters returned scores 10 and 20, replayed with identical output identity and one approval per study. See tests/science-python.browser.mjs.
- **6, 7, 12.** A paired stdio MCP connection to a running local Studio created the look-angle project, requested approval, exercised denial, then ran NumPy over the 361-sample elevation channel. P5, P50 and P95 were −84.35449309019546°, −53.68013632543187° and 14.45685332932113°. Maximum absolute error was 0° against the local SDK fixture. The post-disconnect editor opened the retained output without a Python download. The full Studio test below extended the handoff to editing and comparison.
- **8–11.** Coverage test with a custom frozen time series, threshold and condition reduced a two-minute pass from 100% to 50% within 0.01 percentage point. A two-epoch grid supplied coordinates to native map readers. Five portable tests, six planner tests, four Python SDK tests and strict TypeScript compilation passed in targeted runs. The final regression and packaging checks below supersede these early results.

### Local acceptance on 23 December 2026

Use [the Studio guide](docs/SCIENCE.md) for the operator workflow and [the SDK guide](docs/EXTERNAL-SCIENCE.md) for agent handoff. These are synthetic tests of the scientific workspace. Agreement on a check does not validate an arbitrary model.

| Phase | Evidence and observed behavior |
| --- | --- |
| 1 | `tests/science-session.test.mjs`, `tests/result-channel.test.mjs`, `tests/report-input.test.mjs`. Foreign, stale and unapproved inputs were rejected. Changing an upstream calculation invalidated its dependents while the other branch remained current. Zero, missing and excluded remained distinct. A simulated quota error left the previous revision intact. A concurrent operator edit rejected a pending commit and survived retry. |
| 2 | `tests/science-data.test.mjs`, `tests/science-portable.test.mjs`. Checked binary pages, shape, axes, units, frames, time and corruption. Restored a retained result into a fresh session with zero solver calls. Dashboard style edits did not increment the solver count. Checked the projected size before expanding coordinates for a view. |
| 3 | `tests/science-session.test.mjs`, `tests/science-workflow.test.mjs`. Rejected cycles and invalid columns. A two-step chain evaluated both definitions initially and reused the matching upstream result on the next run. Historical runs retained their actual parameters. Verified live review, branch merge and undo boundaries. |
| 4–5 | `tests/science-python.browser.mjs` and `tests/science-python.test.mjs`. See [runtime evidence](SCIENCE-PYTHON.md#verification) for network and origin restrictions, clean restart, streaming, cancellation and budget checks. A declined request fetched zero package files. The complete pinned pack is 35,450,034 bytes and individual packages load on demand. |
| 6–7 | `tests/science-studio.browser.mjs` used a real local stdio MCP connection, checked response schemas and submitted a Python definition. An operator declined and then approved separate runs. After disconnect, the operator edited and reran a fit, compared retained runs and attempted to overwrite a different ID across a tab change. Studio refused that overwrite. `tests/science-disconnected.browser.mjs` opened the full UI, created a project, docked the editor and ran from the keyboard at 440 px width. The WebMCP test exercised registration, grants, execution and revocation through a simulated host. |
| 8 | `tests/science-power.browser.mjs` and `tests/science-map.browser.mjs`. The power trace returned 24 W at 30 s in Workbench. Saved a template, restyled a trace and opened its native report graph. A two-epoch imaging grid colored 14 of 16 samples and 7 of 8 at the selected time. Toggled the globe overlay, inspected the map and verified both quality states in the downloaded JSONL. |
| 9 | `tests/science-coverage.test.mjs`, `tests/science-execution.study.test.mjs`, `tests/science-study.test.mjs`. A time-series gate changed native coverage from 100% to 50% within 0.01 percentage point. The constrained grid selected threshold 2 with three eligible measurements. Seeded sampling, replay, infeasible cases and cancellation were exercised. The three-page Python stream returned running sums 6, 24, 35. |
| 10 | `tests/science-offline.browser.mjs` used the actual static and disconnected bundles and CSP, with the live viewer startup omitted for the archive fixture. Saved and restored a masked seven-row fit via OFP1 and IndexedDB. Opening fetched no runtime. Explicit approved replay reproduced the original rows. Orbit-only excluded scientific data. Results-only kept one selected output and no source, grants or run history. Shared clocks derive from valid released cells only. The separate disconnected GUI check loaded the full app. |
| 11 | `sdk/test_science.py` exercised the local terminal challenge, reviewed source, environment and revision checks, output validation, cancellation and return to Studio. Nine Python tests and five SDK transport/preflight tests passed. Generated TypeScript bindings matched the registry and passed strict compilation. A native power study fetched no Python packages. |
| 12 | Local NumPy and embedded NumPy agreed on P5/P50/P95 of all 361 look-angle samples. Maximum absolute discrepancy was 0° at tolerance 1e-10°. The five-point fit gave 10 + 2t and RMS 0.8944271909999159°. Sensor tracking, power, Earth observation, coverage and disconnected calibration used independent test inputs. |

**Build and regression evidence.** Production, static, public Pages staging and disconnected builds passed locally. The public candidate audit checked 1,205 files, 125 models and 50 archive members. The disconnected verifier checked 1,221 files totalling 437,899,806 bytes, SHA-256 `38b94a6f30875d3ebbffd64230e9eac9dc762c5ad55d02352e6ee996091b9d9c`. The first broad run detected a stale static copy of `science-model.mjs`. Rebuilding all targets and rerunning passed 323 of 323 selected tests across 57 files. The broader suite includes the science tests. Peak private memory of each guarded test process tree was 1,534.7 MiB for tracking, 1,325.4 MiB for power, 1,315.5 MiB for imaging, 601.7 and 602.2 MiB for static and disconnected archive checks, and 1,597.9 MiB for the full disconnected app.

**Release follow-up.** The [architecture checks](docs/SCIENCE-DATA.md#compatibility-check) now pass with no missing imports or static or dynamic cycles. All ten reference scenarios are in the repository. Both current serialization and 20 historical export hashes are checked. The expanded suite passed 336 tests in 60 files and the updated Pages audit checked 1,206 files. Production CI runs the architecture, feed mode, provenance and scientific analysis tests before publication.

**Reproduce locally.** Run from the repository root with dependencies and fixtures available. Run the browser commands one at a time. Use a fresh local directory for a new disconnected build.

```powershell
npm.cmd run test:science
node sdk/generate.mjs --check
node --max-old-space-size=192 --test --test-concurrency=1 sdk/test.mts sdk/preflight.test.mjs
python -B sdk/test.py
python -B sdk/test_science.py
npm.cmd run build:production
npm.cmd run build:static
$cases=Get-ChildItem tests -Filter '*.test.mjs' | Where-Object { $_.Name -match '^(architecture|solar-provenance|site-mode|science.*|agent.*|automation-.*|workflow-.*|portable-project|result-channel|command-catalog|report-.*|operation-inventory|ai-.*|compute-queue|mcp-coverage|published-quantities|studio-report-export|studio-export|studio-data-tools|studio-views-plot|extension-.*|bridge-transport|disconnected|static|hosting|analysis-api|plot-statistics|lab-trade|studio-library)\.test\.mjs$' } | ForEach-Object { $_.FullName }
node --max-old-space-size=192 --test --test-concurrency=1 --test-reporter=spec --test-skip-pattern="stress test|hardware probe|long duration stress|million-row" $cases
$env:NEBULA_VERIFY_SCHEMA='yes'
node tests/science-studio.browser.mjs
node tests/science-power.browser.mjs
node tests/science-map.browser.mjs
node tests/science-python.browser.mjs
$env:SCIENCE_STATIC='.orbital-static'
node tests/science-offline.browser.mjs
Remove-Item Env:SCIENCE_STATIC
$env:SCIENCE_BUNDLE='.orbital-cache/science-local-review'
node --max-old-space-size=192 hosting/disconnected.mjs build --out $env:SCIENCE_BUNDLE --personal
node --max-old-space-size=192 hosting/disconnected.mjs verify --from $env:SCIENCE_BUNDLE
node tests/science-offline.browser.mjs
node tests/science-disconnected.browser.mjs
```

**Scope and limitations.** No deployment, charges, real production data changes or hardware stress tests. The browser checks used guarded Chromium. Third-party WebMCP host compatibility and other browser engines need separate verification. A Wasm cap and queue reservation cannot impose a hard limit on all browser memory. Local external Python runs with the user's OS privileges. Results-only strips coordinate vectors and provenance for privacy. Use a reviewed full project for reproducibility or explicit latitude, longitude and UTC columns for a shareable map. Workbench publication is a frozen snapshot. The optimizer selects among evaluated feasible cases. No global optimum or scientific validity is implied.

### Production verification after release approval

[GitHub Actions run 51464210787](https://github.com/nsspencer/nebula-space-systems/actions/runs/51464210787) published `23b3a8e` on 23 December 2026. Cloudflare reported that commit as the production deployment. The hosted editor, analysis session, static feed reader, sandbox document, package lock and MCP bridge matched the local Pages build byte for byte.

The opt-in guarded browser check ran a synthetic study on [the live site](https://www.nebulaspacesystems.com/?mode=analysis&tool=agent). It compared the download and published checksum with the local bridge before starting a stdio MCP session. The test exercised denial before runtime downloads, explicit approval, calculation, retention, MCP reopen, disconnect, access revocation and GUI inspection. All 15 MCP replies passed schema checks. The three percentiles matched independent local NumPy on the 361 elevation samples with 0° maximum absolute discrepancy. The verified run peaked at 1,148.5 MiB private memory including the harness.

The live viewer starts an independent cloud worker when applying a shared scenario. The test blocks background catalog updates and scan metadata probes for NASA and EUMETSAT so they cannot affect the synthetic study. Other unexpected external requests fail the test. No user profile, stored credentials or live mission data are required. This checks the stdio bridge and browser session directly. It does not use a third-party model.

To repeat on Windows with the optional [schema validation cache](BRIDGE.md) installed, run the following in a fresh PowerShell session from a matching checkout.

```powershell
$env:NEBULA_VERIFY_SCHEMA='yes'
$env:NEBULA_SCIENCE_LIVE='yes'
node tests/science-studio.browser.mjs
```
