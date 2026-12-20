# Validation dashboard

Open **Analysis → Validation dashboard** in Studio. The dashboard reruns fixed cases using the current browser engine. Your open scenario and live satellite catalog do not participate in these runs. Choose **Orbit comparison** or **Accuracy & convergence** on the Checks tab when you want to evaluate your own data.

[Session validation plans](VALIDATION-AUTOMATION.md) use the same checks and limits through `of_controls`. Export the dashboard settings to share a profile. Repeated checks, retained history and baselines stay within the session that requested them.

## Current browser replay

The [model table](output/Accuracy/gui-f1d3462aefc54ae1986f71aef42159dd/models.csv) lists all 170 metrics, their units, sources, applicability and limits. Chrome ran the full dashboard in 73.265 seconds. It recorded 41,671 comparisons across 12 groups. All 131 configured checks passed. The remaining 39 measurements have no user requirement. [Download the full record](output/Accuracy/gui-f1d3462aefc54ae1986f71aef42159dd/full-record.json).

In **Checks**, select **Orbit accuracy by horizon** to compare four independent Orekit orbits at one, three and seven days. Under **Results**, select a signed radial, transverse or normal error and filter by vehicle. Signed plots display Studio minus reference and both sides of a visible limit. The summary applies absolute limits across all samples. The same components are available for all 66 historical forecasts. See [the campaign, drift diagnosis and reproduction guide](MODEL-ACCURACY.md).

The new reference digest scopes saved settings and history. A different bundle cannot silently inherit a prior tolerance, scheduled run or pinned comparison. Start with a new baseline when upgrading. Existing scenario files remain unchanged.

## Earlier browser run

The [full audit](output/Validation-dashboard/audit.json) completed in 62.825 s in a clean local Chrome session. All 99 gated metrics passed. Twelve forecast measurements had no user requirement. The 11 groups produced 40,921 comparisons. [Results view](output/Validation-dashboard/results.jpg) and [Swarm A selections](output/Validation-dashboard/forecast.jpg) show the live dashboard during this replay.

| Selected comparison | Worst absolute error | Published limit |
| --- | ---: | ---: |
| SGP4 total full shadow duration | 0.0161 s | 0.05 s |
| Two-body and J2 lighting edges | 2.158 ms | 10 ms |
| RF service edges | 0.898 ms | 1.5 ms |
| Perturbed TEME positions | 11.27 mm | 25 mm |
| Fleet GCRF positions | 4.54 mm | 20 mm |
| Station and camera edges | 0.990 and 0.997 ms | 1.5 ms |
| Seven-day navigation, laser-ranging and low-orbit positions | 574.50 m, 102.47 m and 73.78 km | Observed |

## Read the evidence

1. Choose **Quick** and run five groups. In Results, select **Reference frames → Position norm**. The plot shows the position difference at each reference case. Click a point, use the slider or press **Worst** to inspect the original vectors and residual.
2. Press **Pin baseline**. Open **Settings** and choose the regression allowance. Save, rerun and sort by **Increase / allowance**. The comparison uses the same metric, sample count, units, type and reference digest in each run. Unmatched rows have no change score.
3. Try a zero absolute limit for the position comparison. The current view immediately marks a failure. **Default** restores the published tolerance. History retains the verdict and threshold used when the computation finished.
4. Run **Flight data**, choose **Low-orbit forecasts**, then select the seven-day error. Filter by spacecraft and compare the largest error with the first day's errors. A requirement of 1,000 m tests the group peak across all starts. The spacecraft filter changes the graph and sample export only. Use **Default** to return to a neutral observation.
5. Use **Export metrics** for the filtered table. Use **Export samples** for the visible records or graph. These use the Studio export window. **Run record** from Results downloads the original JSON, including source hashes, policy, timings, worst cases, status, and full points where available. Export before starting the next full run if you need every sample.
6. Save your group selection, thresholds, comparison rules and label with **Export settings**. Imported settings always use manual execution until you explicitly opt in again.

## How the checks work

Each scalar comparison uses absolute error. Each three-component comparison uses the Euclidean norm of the difference. RMS and median are computed over those errors. The plot uses sample order. Adjacent samples can belong to different spacecraft or epochs. Full-precision current and reference values are available below the slider and in JSON.

| Outcome | Meaning |
| --- | --- |
| Pass | Every applicable limit is met. A passing run may still include unscored observations. |
| Outside limit | Peak error exceeds its absolute limit. Equality is accepted. Counts, states and identities require exact agreement. |
| Regressed | The peak increased beyond the pinned allowance with the regression rule enabled. An absolute failure takes precedence. |
| Observed | A measured forecast error has no absolute requirement. Supply a requirement to score it. An enabled regression rule can still detect an increase. |
| Incomplete | Cancellation, a worker error, invalid data, a missing group or a changed comparison count prevented a complete replay. An incomplete run cannot become a baseline. |

By default the permitted increase is 5% of the published numerical tolerance. For ungated measurements it is 5% of the pinned peak. For example, a 20 mm published limit and a 4 mm pinned peak give a change allowance of 1 mm. A peak above 5 mm flags a regression even if it meets the 20 mm limit. Setting the allowance to zero flags every increase. Changing an absolute threshold leaves the denominator of this rule unchanged.

### Coverage of the checks

| Group | Comparisons | Independent evidence or analytic control |
| --- | ---: | --- |
| Reference frames | 61 | [ERFA](validation/IAU-FRAMES.md) at six epochs, including frame rates |
| Geometry and eclipses | 2,271 | [Orekit](validation/README.md) two-body and J2 motion, access windows, lighting events, OMM/SGP4 full shadow duration |
| Receiver and spectrum | 980 | [Independent civil calibration pass](validation/RF.md), detuned control, 320 spectral bins and a 120 ms outage |
| RF path losses | 23 | [ITU-Rpy comparison points](tests/rf-environment.test.mjs), gas lines, liquid water, rain, scintillation |
| Spacecraft subsystems | 80 | Constant discharge, calendar fading, insulated heating, single-axis torque, ideal thrust and propellant mass |
| Coverage and trades | 1,018 | Orekit, 56 grid cells and nine trade alternatives |
| Advanced force model | 11,890 | [Orekit gravity, drag, radiation, Sun, Moon and orientation cases](validation/ADVANCED.md) |
| Fleet and delivery | 2,026 | [Three-spacecraft Orekit and Python campaign](validation/FLEET.md), maneuvers, states, access, footprint, image delivery, covariance |
| Navigation forecasts | 11,970 | GPS, Galileo, BeiDou, 35 starts |
| Laser-ranging forecasts | 5,472 | LAGEOS and Etalon, 16 starts |
| Low-orbit forecasts | 5,130 | Swarm and Sentinel-1A, 15 starts |

The three [forecast campaigns](validation/FORECAST.md) use postprocessed states, fixed physical parameters and 169 hourly positions per start. Each comparison uses the exact reference epoch. There are 11,154 distinct arc samples, including starts. The comparison totals also include repeated endpoint summaries, count checks and a separate numerical replay. Replaying the archived application error norm to within 0.05 m checks implementation stability. It says nothing about achieving 5 cm forecast accuracy.

The spacecraft subsystem controls last 60 s. They compare samples every 5 s against 60 W of constant load from 80 Wh, isolated heating at 60 W with 36,000 J/K heat capacity, 4% annual capacity loss at 298 K and 0.001 N·m about a principal axis with 9 kg·m² inertia. The thrust case starts at 100 kg, uses 2 N at 300 s specific impulse and checks mass flow and the ideal rocket equation. These are analytic controls, with no onboard telemetry or coupled hardware calibration.

## Automation and retention

- **Manual only** is the default. Opening a scenario allocates no validation worker under that setting.
- **Once per Studio session** starts a check when Studio opens in a fresh page. **On open and repeat** also checks after the chosen interval of 5 to 10,080 minutes. The interval restarts when a run finishes. A hidden tab or inactive Studio skips that tick. A closed page runs no checks. Each tab works independently, so use one monitoring tab to avoid overlapping runs or history writes.
- The worker can continue while the dashboard window is closed. Reopen it during a run to follow progress or press **Stop** to terminate the worker. Automatic completion posts a Studio status message.
- Local storage holds the policy. IndexedDB holds the latest complete sample set, the 1 to 30 most recent summaries (default 10), and one pinned summary. Older summaries preserve the recorded peak, RMS, median, worst sample and recorded outcome. They cannot reconstruct curves or recount samples under arbitrary new limits. Browser storage failures display a warning and leave in-memory computation usable.
- The reference digest identifies the packaged evidence. Label runs with the software version or test purpose when comparing releases. Browser history belongs to the current origin and profile. Export files for preservation across site changes or browser resets.

## Implementation and verification checklist

- [x] [Package](validation/build-dashboard.mjs) the frozen reference inputs and source hashes, checking embedded forecast and advanced-case digests.
- [x] [Verify](public/validation-worker.mjs) the reference SHA-256 in a module worker, with a tested local implementation for HTTP home-network sessions. The digest detects version mismatches. It cannot authenticate a compromised host.
- [x] [Recompute](public/validation-compute.mjs) all selected groups with production modules inside the browser. The server serves static assets. No scenario, sample calculation or validation result is posted.
- [x] [Reject incomplete inventories](public/validation-store.mjs) and nonfinite samples. Keep identities exact, separate measurement and solver residuals, and preserve the original policy during rescoring.
- [x] [Expose](public/validation-panel.mjs) group selection, filters, sorting, worst cases, plots, policy import/export, retention, scheduling, pinning and source evidence through Studio.
- [x] [Test](tests/validation-dashboard.test.mjs) hash verification, intentional position, lighting, link and identity errors, a flight arc, analytical controls, the grid trade, gate changes, opt-in scheduling, storage failure and hidden tabs.
- [x] [Exercise Studio in offline Chrome](tests/validation-dashboard.browser.mjs). Verify downloads, reloading, comparison after pinning, changing an actual limit, stopping a run, a corrupt fixture, narrow layouts and absence of calculation requests to the server.

### Reproduce the audit

Run these commands in PowerShell from the project root. The last command starts a temporary local test server on a random loopback port and a clean headless browser. Set `CHROME_PATH` if Chrome or Edge is outside a detected location.

```powershell
node validation/build-dashboard.mjs
node --test tests/validation-dashboard.test.mjs
$env:VALIDATE_FULL='1'
node tests/validation-dashboard.browser.mjs
```

Omit the environment setting in a fresh terminal to exercise only Quick and the dashboard interactions. The browser script leaves the downloaded run record and screenshots in `.orbital-cache/validation`. To intentionally package newly regenerated references, run `node validation/build-dashboard.mjs --write` after reviewing the independent products. Review the resulting SHA-256 and update the pinned digest and expected inventory together. A new digest isolates old settings and comparisons.

## What the evidence supports

This is a browser replay of independently generated reference cases, analytic checks and historical orbit products. It does not rerun Orekit or STK on arbitrary scenarios. Shared assumptions can conceal common physical errors. Retrospective forecast starts can contain knowledge unavailable at the time and overlap across dates. Their errors include model uncertainty, maneuvers and state estimation. They are unsuitable as confidence bounds or a certification of live TLE accuracy. Samples can miss narrow events. New object combinations, user expressions, cloud extrapolation, custom scheduling policies and measured antenna or spacecraft behavior require their own evidence.
