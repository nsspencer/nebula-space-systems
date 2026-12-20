# Browser computation and benchmarks

Open **Analysis → Utilities → Computation & benchmarks…** to tune coverage jobs in this browser. **Automatic** is a good starting point. For a specific mission, choose its grid on the Benchmark tab and run three rounds before changing defaults.

## Shared computation budget

**Engine** sets a total worker count and an estimated memory budget for active analysis. **Active jobs** shows this tab’s requests, their priority, queue status, granted and requested slots, progress when available and estimated working memory. On browsers supporting module SharedWorker, tabs on the same origin and in the same storage partition share admission decisions. Only scheduling numbers and identifiers cross the boundary. In private or unsupported contexts each tab uses a local queue. Separate hostnames or browser profiles have independent budgets.

Automatic mode leaves one logical CPU for rendering where possible. With at least two slots, a batch can use all but one. Orbit inspection, previews, linked map frames and similar interactive queries take priority at the next admission. Running calculations keep their grants. Reducing the budget takes effect at the next submission. Oversize requests run alone at minimum width. Large jobs retain their original time, space and sampling resolution.

Memory is an estimate for simultaneous calculations. Grid estimates include the upper contact-density forecast and kernel buffers. Other workers have planning allowances. Cached results, warm modules, inactive workers, scene textures, browser processes, graphics drivers and transient clones can raise total use above the setting. Live drawing, weather, imagery decoding and catalog updates stay outside the analysis queue.

- Choose **Pause** on a retained parameter study, then **Resume** in Parameter study. Completed cases survive hiding the window, navigation and a browser restart if the scenario and its checkpoint were saved. A changed scientific input or design invalidates reuse.
- Choose **Stop** on coverage, then run the same definition again with grid checkpoints enabled. Committed blocks with matching inputs are reused. A stopped partial block is recomputed.
- Choose **Pause** in **Positioning, navigation & timing** during a study, Monte Carlo ensemble or comparison. The next receiver checkpoint releases the worker and its queue slot. Choose **Resume** in the same window to continue in a new worker. **Cancel run**, changing input, closing the PNT window or reloading discards the checkpoint. The Stop action in Active jobs cancels the run.
- Other **Stop** actions end the request. Use the engineering panel’s checkpoint controls for a resumable engineering run. Temporary jobs can be started again in their original tool.

Browser scripts can call `getCompute()`, `putCompute({...getCompute(),totalWorkers:3,memoryMiB:1536})` and `scheduleJob({label,desired,workerMiB,interactive,cancel})` from `/compute-settings.mjs`. Await the returned ticket’s `ready` for the actual slot count, skip zero, report `progress(fraction)` and call `release()` in a finally block. For single-request workers use `budgetWorker(url,label,options)`. Inspect `currentJobs()` from `/compute-queue.mjs` and use an entry’s `stop()` to cancel. The `orbital-jobs` window event coalesces changes.

Use `checkpoint(project)`, `validateCheckpoint(project,data)` and `restoreCheckpoint(project,data)` from `/studio-jobs.mjs` for trusted study recovery. Each returns a Promise. Validate before accepting an imported private package. Restoration requires an unused project ID. Validation checks scenario inputs, design, measurements, case IDs and the deterministic adaptive search path. A matching structure cannot prove the original measurements are authentic. Recompute an untrusted experiment from its recipe.

### PNT checkpoints

PNT checks for pause requests between 64-epoch receiver blocks. Clock and transfer preparation, final summaries and individual solver calls can delay a pause. A short run may finish first. Resuming regenerates the deterministic clock and transfer inputs, restores acquisition and clock-fit state and skips solved receiver epochs. Completed trial and comparison summaries survive. The open window retains the rows and tracking history in memory. Copying that state between workers and the page can temporarily increase memory use. Saving an edited scenario or a draft does not include this in-memory checkpoint.

Scripts can iterate `pntExecution(project, workspace, satelliteLibrary, {compare})` from `/pnt-model.mjs`. At a yielded boundary, keep `structuredClone(step.value.checkpoint())` and pass it to a new iterator as `{compare, saved}`. The iterator returns the result and inspection function on completion. Use only checkpoints from that local run. The exact input check rejects stale settings but cannot authenticate altered rows. See the [receiver and trial replay tests](output/Device-followup/PNT.md).

### Mixed load measurements

Run `node tests/compute-budget.browser.mjs` to repeat the plain HTTP two-tab test. See [the recorded measurements](output/Compute-budget/combined-load.json) and [desktop](output/Compute-budget/desktop/jobs.jpg) and [phone-sized](output/Compute-budget/phone-emulation/jobs.jpg) windows. Each test combines a 12-vehicle, 7,200-center refined eight-hour grid, continuous orbit analyses, 80 browser keydown events, a second queued tab, GUI cancellation and an exact JSON comparison after tile recovery.

| Profile | Input dispatch p95 | Stop click to Promise rejection | Peak page JS heap | Highest sampled browser private memory | Reused pairs | Equal to fresh |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| Windows desktop, Chrome 159 | 8.1 ms | 0.6 ms | 124 MiB | 2,387 MiB | 39,936 | Yes |
| Same machine, phone layout and 4× CDP CPU throttling | 5.2 ms | 2.0 ms | 82 MiB | 1,419 MiB | 54,528 | Yes |

Input delay measures the event timestamp to capturing handler. It excludes paint. Cancellation measures API acknowledgment and excludes operating system reclamation. Page heap was sampled on animation frames. Windows private bytes sum process samples before, during and after cancellation, including the rest of the browser. These are observed peaks. The phone profile uses the desktop CPU and GPU. Physical phone and battery testing remain open.

## Pilot checklist

- [x] Expose the numerical engine, concurrency, working buffers, state reuse, checkpoint budget and independent replay through the GUI.
- [x] Apply changes to the next job. Keep the current job on a stable snapshot and preserve the scientific scenario when moving it to another device.
- [x] Accelerate midpoint elevation scans and refined event detection with double-precision WebAssembly SIMD. Keep the original JavaScript solver available.
- [x] Use a conservative WebGL 2 candidate screen on supported devices when explicitly selected. Keep all accepted contacts subject to the original double-precision calculations.
- [x] Partition large coverage tiles and independent design cases across browser workers. Keep adaptive optimizations sequential.
- [x] Pass the numerical policy into grid-dependent Workbench previews, reports, timeline maps, coverage convergence and parameter studies. Preserve the existing solver for named points.
- [x] Show actual execution, reuse, settings, counts and fallback reasons. Distinguish newly computed cases from resumed results.
- [x] Test cancellation, unsupported accelerators, exact interval boundaries, storage recovery, exports, mobile layout and real desktop Chrome execution. Keep all job data in the browser.

### Choosing settings

| Control | Default and range | Effect |
| --- | --- | --- |
| Coverage accelerator | Automatic, WebAssembly SIMD, JavaScript reference or GPU prefilter + CPU | Automatic chooses SIMD for scans of 32 or more samples. Smaller scans use JavaScript. Selecting SIMD explicitly removes the size threshold. |
| Parallel execution | Automatic, parallel when possible or one worker | Automatic splits sufficiently large refined tiles. Single-worker mode also serializes parameter studies. |
| Workers per job | 0, or 1–8 | Zero uses up to four reported logical CPUs, leaving one free when possible. Manually setting a higher value can increase memory use and slow small studies. |
| Trade cases per worker | 16, range 1–1,024 | The scheduler requests roughly this many independent cases per worker, subject to the worker limit. Each worker runs its own grid solves locally. |
| Coverage centers per tile | 512, range 32–4,096 | Upper bound for streamed and synchronous coverage chunks. The planner also caps work by asset count. Workbench maps can use their own spatial subdivisions. |
| Grid checkpoints | 96 MiB, range 0–512 | IndexedDB pruning target for streamed coverage tiles. Zero bypasses reads and writes. Clear grid checkpoints removes saved grid work after confirmation. Saved studies have separate storage. |
| Kernel scratch per worker | 32 MiB, range 1–128 | Budget for accelerator data. Exceeding it selects a local fallback. Inputs, outputs, state readers, JS allocations, driver memory and browser overhead are additional. |
| Exact state cache per worker | 8,192, range 0–65,536 | Maximum additional off-grid positions per refined reader group, divided among assets. Zero disables reuse. Cache keys use exact UTC milliseconds. |
| Retain recent jobs | 20, range 0–100 | Trims local summary history when applied. Zero clears and disables it. |
| Audit every grid tile | Off | Independently recompute grid contacts in JS, including any reused grid checkpoints. A difference aborts that grid calculation before committing the suspect tile. Expect extra time and memory. |

**Apply** persists the policy for this origin. If browser storage is unavailable the current tab retains it in memory. Opening the same installation by a different hostname starts with that origin’s preferences. **Defaults** loads the defaults into the controls, then **Apply** commits them. Grid checkpoint settings do not erase archived study results. Run a new study to time a new solve. Open timeline maps keep their original workers until reopened.

**Job history** shows counts for new asset–cell pairs, restored pairs, audited pairs, reused states and worker count. A “check” counts one coarse time sample for one asset and grid location. SIMD and GPU counts include rejected and surviving samples. CPU verification of surviving GPU candidates is part of the GPU + JS path. Off-grid searches, named points, report assembly and other model calculations are separate from these counters. A cancelled job may stop before the worker can return counters. Fully restored studies are labeled **Saved cases**. Settings, timing tables, charts and local history can be exported through the common export dialog. History stores execution summaries without scenario geometry.

## What runs where

| Work | Where it runs |
| --- | --- |
| Scenario propagation, orbit displays, access, coverage, RF, trades, reports and visualization | Browser JS, workers, WASM and supported GPU paths. The numerical fallback is local. |
| Radiation studies | A browser worker integrates AE8/AP8 along the trajectory, folds spectra through shielding, computes device effects and assembles export files. Imported spectra enter at the transport stage. |
| Live sky, clouds and lightning | The browser validates orbital states, estimates optical coverage and motion, assembles Earth textures, calibrates sensor measurements and associates overlapping lightning detections. |
| Application and feeds | The LAN host serves application modules, static model tables and imagery. It polls providers, validates and merges records, decodes and resamples sensor files, compresses and caches inputs and announces revisions. |
| Optional official AE9/AP9 flux generation | Outside the web application. The [AFRL file exchange](RADIATION-EPHEMERIS.md) uses a separate Windows program. No browser-native IRENE build or host-side IRENE service is included. |

**A disconnected calculation is distinct from starting the site offline.** Opening a tool can require loading its worker and data files. Live updates and previously unseen imagery require a connection. Once Radiation shows **Browser ready**, the open tool can run and rerun with the host disconnected. Closing the tool terminates the worker and frees its model memory. Open the tool again while connected to reinitialize it.

### Browser verification

The [disconnected regression](tests/client-compute.browser.mjs) imports seven ideal vehicles and one catalog vehicle, waits for the local worker, takes Chromium offline and closes the test HTTP server **before the first run**. It checks dose, half-step refinement, WASM SGP4, the map, changed shielding, cancellation and rerun, local spectrum import, ZIP generation and CSV export. One load of the belt maps supported all the runs. The 550 km, 53° example returned 3.237 krad(Si) at 2.54 mm and 0.8779 krad(Si) at 5 mm under the same three-year projection. No uploads or additional solver requests were recorded.

The [catalog test](tests/catalog-client.browser.mjs) also computes a new frame after disconnection. [Cloud tests](tests/cloud-worker.browser.mjs) exercise the available cached observations, and [lightning tests](tests/lightning.browser.mjs) compare worker output and the in-page fallback. Run these independently from the project root.

```powershell
node tests/client-compute.browser.mjs
node tests/catalog-client.browser.mjs
node tests/cloud-worker.browser.mjs
node tests/lightning.browser.mjs
```

### Execution details

The host serves static modules, the WASM kernel and the usual app data feeds. The browser computes the analysis. Interactive studies post structured data to local Web Workers. They have no server-side solver option, background compute service or upload step. Workers use ordinary messages and private memory, so plain HTTP on a LAN does not require cross-origin isolation or shared memory.

- **Midpoint coverage** packs adjacent times into two double-precision lanes and returns a compact visibility bitset. The CPU applies instrument geometry, daylight, spacecraft lighting, intersection rules, voting and delivery. The solver uses the selected midpoint step and clips the last step to the requested end.
- **Shared horizon screening** groups up to 16 neighboring grid centers for low orbits. A conservative bound rejects a pair of timestamps only when the satellite is below the horizon for every center at both times. Each remaining sample retains the full double-precision elevation test. Wide groups, distant orbits, small scans and low scratch budgets can use the original scan. Unconstrained coverage decodes contiguous contact runs directly from changes in the visibility bits.
- **Refined coverage** computes double-precision elevation margins at the existing 10-second search samples. Retained anchors preserve the endpoints, sign changes, turning points and their neighbors. The original extrema and crossing searches evaluate actual states at candidate times. Cached positions are never interpolated.
- **GPU midpoint screening** uses a worker-owned OffscreenCanvas and a WebGL 2 integer framebuffer. Position components are rounded to kilometers and unit-normal components to multiples of 1/4096. For spacecraft components within ±100,000 km and site components within ±10,000 km, the dot-product error in scaled units is at most `3 × (4096 + 110000 / 2) = 177288`. The absolute sum is bounded by `3 × 110000 × 4096 = 1351680000`, which fits a signed 32-bit integer. Only rays below −180,000 are discarded. Every other candidate runs through double-precision elevation and constraint checks. This proof relies on the solver's nonnegative elevation floor.
- **Scheduling** keeps the coordinator as a computing worker. It distributes contiguous slices of missed grid tiles and assembles the results in their original order. Only the coordinator commits grid checkpoints. Automatic coverage parallelism begins at 60 billion asset–cell milliseconds in refined mode, subject to tile size, job type and available workers. A failed helper causes local replay. Adaptive searches depend on earlier cases and stay serial.
- **Availability** depends on WASM SIMD support, GPU integer precision, texture dimensions, context availability and memory. Each kernel runs a known-answer startup test. Unsupported or failed GPU execution falls back to SIMD where available, then JS. Refined timing always uses the CPU. Physical input errors still surface in the solver.

The new acceleration covers the grid search and state reuse. Propagation, high-level scientific models, final event refinement, independent RF studies and rendering retain their own implementations. Matching the JS reference checks numerical equivalence for the app’s model. It does not independently establish physical accuracy, remove sampling error or guarantee detection of events outside the existing search assumptions.

### Sampled grid performance

Run `node validation/coverage-kernel.mjs` for the [contact benchmark](validation/coverage-kernel.mjs). Eight spacecraft in two planes at 600 km and 53° inclination cover 64,800 centers on a 1° globe, using a 5° minimum elevation and a 60-second midpoint step. The script checks complete contact rows against the unfiltered SIMD scan. Times are medians of five runs on the development computer. They include interval creation and exclude setup, voting, checkpoint storage, report assembly and rendering.

| Duration | Geometric contacts | Unfiltered SIMD | Grouped SIMD |
| --- | ---: | ---: | ---: |
| 2 hours | 185,364 | 76 ms | 30 ms |
| 24 hours | 2,096,762 | 801 ms | 206 ms |

The [kernel regressions](tests/coverage-kernel.test.mjs) exercise grazing contacts, poles, longitude wrap, clipped final samples, voting inputs, timing gates and memory fallback. A seven-day run at a five-second step has 120,960 sampled times per complete orbit record. Each worker needs about 3.014 MiB of accelerator scratch for the indexed scan or 2.783 MiB for the unfiltered scan. Lower budgets fall back to the JavaScript reference with the same contacts. Orbit arrays, saved contacts, figures and other browser allocations need additional memory.

## Reproducible browser measurements

On **Benchmark**, select a sampled world grid, a refined world grid or an existing coverage definition with a grid. Choose **Available engines** for a device comparison or **Current controls only** to compare the selected configuration with JavaScript. Run 1–7 rounds. **Stop** terminates the worker. A result with an exact match and no reported fallback offers a **Use** button to copy the tested engine settings. Choose **Apply** to persist them.

Benchmark size is limited to 20,000 grid centers and 200,000 asset–cell pairs, or 20,000 pairs for refined timing. The existing scientific workload limits still apply. Benchmarks bypass saved grid tiles and the audit switch. Each timed result is compared in full with a separately computed JS reference after the timer stops. Timings include runtime creation, propagation, helper startup, transfers between workers and result assembly. They exclude UI rendering and export. Execution order rotates each round.

Two runs on December 16, 2026 used headless Chrome 159.0.8154.107 on Windows with 16 reported logical CPUs. Each run used medians of three rounds. The test constellation has two planes with two spacecraft each, circular 600 km two-body orbits, 53° inclination and 10° phase. The window starts on April 1, 2026 at 00:00 UTC and lasts three hours. The 5° world grid has 2,592 centers and 10,368 asset–cell pairs. The elevation floor is 5°. Tiles hold up to 512 cells. Three workers are requested for the pool. Every timed result matched the unaccelerated calculation in both runs.

| Workload | Engine | Initial median | Initial speedup | Repeat median | Repeat speedup |
| --- | --- | ---: | ---: | ---: | ---: |
| Sampled, 5 s | JS reference | 164.6 ms | 1× | 144.3 ms | 1× |
| Sampled | SIMD, one worker | 55.3 ms | 2.98× | 47.5 ms | 3.04× |
| Sampled | SIMD, three workers | 197.2 ms | 0.83× | 184.5 ms | 0.78× |
| Sampled | GPU + CPU | 65.4 ms | 2.52× | 79.1 ms | 1.82× |
| Refined, 10 s search | JS reference | 1,534.1 ms | 1× | 2,259.7 ms | 1× |
| Refined | SIMD, one worker | 670.1 ms | 2.29× | 973.5 ms | 2.32× |
| Refined | SIMD, three workers | 434.4 ms | 3.53× | 697.8 ms | 3.24× |

There were 22,394,880 midpoint checks and 11,207,808 coarse refined checks per run of each engine. Worker setup and transfer overhead outweighed the gain for this sampled grid. Automatic mode therefore favors a single SIMD worker for sampled jobs. The GPU remains opt-in. Device, scene complexity, browser, thermal state and competing work affect elapsed time. The timings apply to these workloads only.

The [initial measurements](validation/compute-20261216.json) and [repeat measurements](validation/compute-replay-20261216.json) include all rounds, engine labels, counts and audited executions. The repeat also contains a six-case study, its full checkpoint replay and a Workbench comparison.

### Verification checklist

- [x] Confirm the WAT source reproduces the shipped kernel byte for byte.
- [x] Compare bits at exact thresholds, grazing passes, odd sample counts, 32-bit boundaries and clipped windows. Check 200 deterministic turning-point sequences including flat stretches.
- [x] Compare complete sampled and refined results with mounted sensors, lighting, partial steps and sensitivity. Verify synchronous policy restoration, malformed binaries and low scratch budgets. Inject a corrupt result and confirm the audit blocks its commit.
- [x] Launch the application with an offline server, open the computation window from Utilities, change settings, export and reload. Run and stop the benchmark, check both synthetic grids and select a newly created scenario grid.
- [x] Verify a live Workbench report on the same worker after switching between WASM and JS. Each processed 38,880 samples and audited 486 asset–cell pairs. The series matched.
- [x] Run a six-case parameter study with three workers and two cases per worker. Audit 2,430 asset–cell pairs. Compare every ranked row with an independent serial solve. Replay all six saved cases and verify the history label.
- [x] Force an HTTP 404 for the kernel and verify local fallback. Test the GPU and parallel refined paths with 7,200 audited pairs each. Check history, desktop and 390-pixel layouts. Confirm no study uploads.
- [x] Repeat with a simulated plain-HTTP LAN hostname on loopback and verify the browser reports an insecure context. This exercises browser origin restrictions. Network latency and phone hardware were outside this test.
- [x] Run 63 focused unit and regression checks and the six Chrome workflows below. The browser tests use isolated offline servers and temporary profiles.

### Rebuild and test

The precompiled kernel ships with the app. Only the optional source rebuild needs WABT. From the project root using Node 22 and PowerShell, install the pinned builder into the project's build cache and compare the output.

```powershell
npm.cmd install --prefix .orbital-cache/compute-build --cache .npm-cache --ignore-scripts --no-fund --no-audit wabt@1.0.37
node validation/build-compute.mjs --check
```

Omit `--check` to regenerate `public/compute-kernel.wasm` after editing `validation/compute-kernel.wat`. The GUI tests require the project's existing Playwright dependencies and Chrome or Edge. Set `CHROME_PATH` if the executable is in a nonstandard location.

```powershell
$names = 'coverage coverage-assets coverage-stream coverage-parameter-study compute-engine spatial-scale precision refined-coverage studio-jobs trades unified-study tidewatch-grid'.Split(' ')
$tests = $names | ForEach-Object { "tests/$_.test.mjs" }
node --test @tests
node tests/compute-engine.browser.mjs
node tests/coverage-stream.browser.mjs
node tests/coverage-refinement.browser.mjs
node tests/studio-spatial.browser.mjs
node tests/studio-jobs.browser.mjs
node tests/unified-study.browser.mjs
$env:TEST_LAN = '1'
$env:ROUNDS = '1'
node tests/compute-engine.browser.mjs
```

The dedicated GUI test writes screenshots, JSON exports and timing evidence under `.orbital-cache/compute-verification` in the project. The original test records above are separate from that scratch directory.

## Mixed workloads

### One device run

1. On the local network, [open the 4,480-vehicle device test](http://127.0.0.1:4173/?studio=device-test) directly on the hardware being measured. This opens **Mixed load** with cancellation and replay enabled. For a different scenario, open a 3D view and choose **Utilities → Computation & benchmarks → Mixed load**, then **Add comparison map** and enable **Check cancellation and resume**.
2. In **Workload and display settings**, match the display refresh target to the device. Use the same numerical settings across devices. Under **Device, memory and power** optionally record model, GPU, installed memory and power mode. For a discharge test, unplug the device and enter its starting battery percentage.
3. Choose **Run mixed load**. The device test adds a comparison map automatically. Keep this tab visible. Tap the instructions, move the pointer or press an arrow key throughout both passes. The cancellation check runs automatically. **Stop mixed load** ends the whole exercise early.
4. If you entered a starting charge, enter the ending percentage. Choose **Save measurements** for the JSON and **Save OEM** for the warm export. Keep each run separately. The report contains your optional notes and browser details. The exercise leaves orbital data unchanged. An added comparison becomes part of the layout.

The scenario supplies the two viewers. The calculation workload is a reproducible fixture. Defaults run a seven-day advanced 550 km orbit with drag, 48×48 gravity, Sun, Moon, tides and radiation pressure. The worker encodes a GCRF OEM at 60 s. A separate worker runs four hours of refined coverage for 12 spacecraft on a 3° grid. Both use the configured device budget. A single available slot can serialize these jobs. Cold creates fresh calculation workers. Warm reuses their modules and a private tile cache bounded by the selected cache budget. The installed app, GPU and browser caches can already be warm on either pass.

The optional third pass starts fresh workers. At the first useful grid tile the page requests cancellation of both jobs. It then restores committed grid rows into a new worker, finishes the grid and compares its SHA-256 with the uninterrupted cold result. This uses private in-memory checkpoints. Restart recovery from browser storage is covered by [the separate two-tab test](#mixed-load-measurements). A single-tile grid or disabled checkpoints can prevent a replay. The report gives the reason.

### Reading the report

- Check `hidden`, `comparisonFrames`, `overlapMs` and event counts. The grid and export workers record `startedAt` and `finishedAt` in milliseconds on a common time origin. Their intersection gives elapsed overlap, including any waits inside either task. It excludes page delivery delay and cannot prove simultaneous CPU execution.
- `p95InputMs` measures trusted pointer, keyboard and wheel input from event creation to page dispatch. `concurrentP95InputMs` includes events created during worker overlap even when the page receives them later in that pass. Events still queued at pass end can be missed. Neither interval includes paint. With few events the nearest-rank p95 can be the maximum. No input gives a null reading. Older exports without `overlapMs` classified overlap by arrival of messages at the page.
- `firstTileReadyMs` measures time until a full preview is ready in the worker. `firstTileMs` ends when the page receives the actual tile. Each center carries latitude, longitude and coverage percentage as three 64-bit values. `firstTileExample` contains one delivered center, and `firstTileBytes` counts the numeric payload. The earlier benchmark sent only a center count.
- `cancellation.concurrent` indicates both starts were observed by tile readiness and both jobs were still pending at the page. Terminated workers have no final timestamps. `cancelMs` spans the abort request, rejection, local queue release and worker termination calls. Browser and OS resource reclamation can happen later. `identical` compares cold and warm grid and OEM hashes. `cancellation.identical` compares the recovered grid to cold. Confirm both cached and newly computed pairs in `cancellation.resumed`.
- Missed refreshes are estimated from animation-frame intervals against the selected display rate. Compare `graphicsStart` and `graphicsEnd` for resolution, detail and renderer counts. Heap samples cover the main page where supported. Browser-reported memory may be approximate. Page transfer uses Resource Timing and excludes worker fetches and downloads. OEM bytes count the encoded file separately.
- Browser battery drop is recorded per pass only when discharging throughout. Manual before and after readings under `operator` span the entire exercise, including recovery. They remain separate from browser readings, which may be unavailable over local HTTP. A zero change can reflect gauge resolution. Repeat or extend the workload before drawing conclusions.

### Scripts and verification

Use the same options in a browser module with an active Studio workspace.

```js
const {activeComparisons} = await import('/studio-scene.mjs')
const {runMixed} = await import('/mixed-load.mjs')
const scenes = activeComparisons()
if (!scenes.panes.length) scenes.add('new-map', 8)
const controller = new AbortController()
const {runs, identical, cancellation, oem} = await runMixed({
  scenes, days: 7, stepSeconds: 60, hours: 4, spacing: 3, fps: 60,
  measureCancellation: true, labels: {device: '', memory: '', power: ''},
  signal: controller.signal, onProgress: console.log
})
```

Set `ORBITAL_TEST_OUTPUT` to a fresh directory before running `node tests/mixed-load.browser.mjs`. Optional `MIXED_DEVICE`, `MIXED_MEMORY` and `MIXED_POWER` environment values populate the corresponding notes. On Windows add `--gpu-counters` to sample dedicated and shared bytes for the isolated Chromium GPU process when accessible. The report includes per-pass peaks from samples inside each pass. A separate `stop-input.json` records the trusted pointer event through Stop acknowledgment and the jobs remaining in the page registry. Add `--emulate-phone` for a narrow desktop stress test. Add `--trace` for diagnostics only, as snapshots can distort timing.

See the [device measurement follow-up](output/Device-followup/Measurements.md), [earlier cancellation and replay results](output/Device-checks/README.md) and [initial mixed-load runs](output/Mixed-load/README.md). A physical lower-memory phone, integrated graphics and battery discharge still require direct measurements.
