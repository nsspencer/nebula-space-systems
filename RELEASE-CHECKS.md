# Nebula Space Systems release checks

Run from the installation directory with the existing npm dependencies, Node 22 and a local Chrome, Edge or Chromium installation. Set `CHROME_PATH` to the executable if discovery fails. The gate uses fresh headless profiles and ephemeral offline loopback servers. Leave the LAN service running.

```powershell
npm run test:release
```

The command prints an evidence directory under `output/Release`. Open its `summary.json` to see the OS and processor, initial memory availability, UTC timestamps, individual commands, durations, exit codes, unit counts and navigation percentiles. Every invocation uses its own directory. The runner stores a SHA-256 map of application, test and tool source files in `sources.json`. It compares the map again at the end. Repeat the run if `changedSources` is nonempty. That check covers top-level source files in the root, public, examples, tests and validation directories plus npm manifests. It excludes data feeds and installed dependencies.

## What gates a release

1. The runner launches every `tests/*.test.mjs` file with four Node test processes at a time. `npm test` runs just this stage.
2. The server must return the expected JavaScript bytes and media type over HTTP for each top-level public module. This detects missing static asset registrations even when Node imports work.
3. The runner launches the following workflows sequentially. Each starts in a separate process with its own profile, server and catalog cache.

| Workflow | Evidence |
| --- | --- |
| Engineering scenario | A new Pacific relay inherits the 24-hour study and Honolulu. Check example isolation and hardware setup. |
| Engineering navigation and sequence | Exercise bulk property updates, requirements, station configuration and sequence integration. |
| Installed equipment | Verify the shared mount, phase centre and oscillator in navigation and engineering. |
| Access boundaries | Compare script results with the visible table and CSV, including clipped periods and missing data. |
| Coastal mission | Build the imaging mission from scratch, run phasing and camera trades and reconcile the chosen orbit, area and fuel. |
| Mission targeting | Check an infeasible target, adjust bounds, apply the correction, reopen and solve again. |
| Coverage journey | Create geometry, compute figures, export and reopen the study. |
| Coverage contributors | Inspect a blocked sensor case, the vote and the individual contributor changes. |
| Published quantities | Compose an RF and clock expression, test the dimensional guard, plot a measurement from an open study, close its source and verify the retained publication. |
| Specialist exports | Separate original engineering, audit, trade and projection manifests. Check empty reports. |
| Mission sequence | Exercise a 250,000-pass preview cancellation, page through 1,025 executed segments and save the design. |
| PNT checkpoint | Pause a Monte Carlo study and compare the resumed trial table with a fresh run. |
| RF spectrum | Browse a waterfall bin, verify the CSV revision and check small-screen settings. |
| RF study | Replay Aster, accept and cancel a large run, reproduce the five-case uncertainty study and verify the shared-input trade. |
| RF operations | Test large-run warnings, optional calibration products, schedules, paired study, observations and Workbench replay. |
| RF export | Verify typed exports, shared constraints, calibration plots, schedule, equipment, spectrum and validation reference. |
| Annual controls and GMAT checks | Open the independent reference checks in the browser. Inspect their comparison results and numerical tolerances. |
| Client compute | Stop the HTTP server and disable browser networking before the first radiation calculation. |
| Live navigation | Search, change persistent layers, visit Studio, fly to the ISS and test the sky and compact layouts with synthetic inputs. |
| Catalog freeze | Preview a captured ISS record, reject an update, reopen it offline and recompute a report. |
| Extension schema | Review a measured provider, cancel and retry, generate a standalone script, remove the original inputs and compare replayed intervals. |
| Portable project | Verify private and public packages, clean import of a large attachment, tampering and recovery after interrupted saves. |
| Frame metadata | Export orbit, Earth-fixed map packets and frame metadata with and without pinned Earth orientation values. |
| Resolution | Check how changing the search step affects intervals, feasibility and ranking with fixed output sampling. |
| Experiment | Pause and transfer a two-variable study. Compare resumed results with scripted cases and promote a design. |

Use the full command before releasing. Look for `completed: true`, `fullRelease: true`, `gates: "pass"`, empty `changedSources` and the full workflow list. Review any skipped tests. A partial run, a simulated viewport, or a passing example alone provides limited evidence. This gate exercises regression behavior and does not establish physical accuracy.

For a focused rerun, use `npm run test:release -- --profiles=rf-study,rf-operations,rf-export`. Names are browser test filenames without `.browser.mjs`. The runner records `fullRelease: false` and omits other checks and timing for that run.

## Failure handling

Each attempt folder includes `run.log`. Browser workflows record version and viewport in `browser.json`. The multi-profile experiment keeps a separate subdirectory for each session. A test error after page setup also triggers a best-effort screenshot and Playwright trace. Look for `failure.jpg` and `failure.trace.zip`. Keep these local because recordings can contain full request and page content. A launch failure, renderer crash or forcibly stopped process can leave the log as the only evidence.

Trade-field checks verify a unique accessible button name and the visible text, including “Mean anomaly” and its unit. On a rename, compare the expected name, match count and printed choices against the intended UI. A search failure should never silently select another field.

For diagnostic retries run `npm run test:release -- --retry`. Only failed correctness checks repeat, once, in a separate folder. The original failure still produces a failing exit status. Resolve it and rerun the entire command against a stable build. A missing asset produces a separate routing failure with the module name and response status.

## Navigation benchmark

The full run includes five independent profile pairs after correctness checks. For more samples run the benchmark alone.

```powershell
$env:ORBITAL_NAV_PAIRS = '30'
npm run test:navigation
Remove-Item Env:ORBITAL_NAV_PAIRS
```

Each pair opens a fresh browser and measures elapsed time from navigation until the orbit phase is visible, then waits eight seconds before timing a reload. The clock excludes process launch and settling. “Cold” describes a fresh browser process and profile. “Warm” describes a reload within that process. Playwright routing disables the browser HTTP cache for both, and the OS and local server may retain data. This measures the readiness milestone, not final terrain or texture delivery. The fixture uses 37 synthetic objects, a fixed desktop viewport and no tracing. See `navigation-1/navigation.json` for browser settings, individual DOM and orbit times, in-document timing entries and failures.

Set `ORBITAL_NAV_SETTLE_MS` to `0` to stress reloads during initial rendering. Report that case separately. In an initial diagnostic run, the document arrived in 6 ms but resource loading began at 7,470 ms during immediate reload. A separate pair with eight seconds of settling began loading resources at 17 ms. This observation motivated separate conditions and does not establish a specific cause.

The summary uses nearest-rank p50 and p95 over successful samples. With five samples, p95 is the maximum. Compare like hardware, load and sample counts. Failed cold loads skip the corresponding reload. Inspect failure counts and pair counts before interpreting timings.

There is no performance threshold in the correctness gate. An incomplete benchmark sets `navigationComplete` to false and prints a warning. The standalone benchmark exits unsuccessfully for missing runs. Navigation has a 45-second timeout, independent of routine control waits.
