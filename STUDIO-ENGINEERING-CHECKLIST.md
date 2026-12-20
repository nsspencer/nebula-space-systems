# Studio engineering acceptance checklist

[Project guide](PROJECT-GUIDE.md) · [Open Studio help](http://127.0.0.1:4173/?studio=aurora&tool=guide) · [Earlier design study](STK-PARITY-STATUS.md)

Each section lists the delivered behavior, its verification and its limits. Recorded on December 16, 2026.

## 1. Object model

- [x] Inventory every object class in the scenario, including nonnumeric settings, exposed quantities, units, reference frames, valid ranges and timestamps.
- [x] Use stable object and property IDs. Identify declared inputs, dependents, ownership and provenance. Make missing dependencies visible.
- [x] Browse, search, inspect and edit via the GUI. Retain the specialist property editors for domain validation.
- [x] Connect physical inputs and outputs to the same reusable analysis path. Make imports, saved studies and exported schema agree.
- [x] Test model edits, invalid references, selection, duplicate display names, undo, redo, deletion and persistence.

Open [Quantity explorer](http://127.0.0.1:4173/?studio=aurora&tool=explore) or select an object and press **Ctrl+Shift+Q**. [Properties](output/Studio-engineering/model-browser.jpg) shows the schema. [Connections](output/Studio-engineering/lineage.jpg) follows direct and indirect dependencies in either direction.

The [registry](public/studio-registry.mjs) reads the active graph, views and saved analyses. The [schema tests](tests/studio-schema-units.test.mjs) check units across 298 numeric parameters in the 133-operation catalog. [Explorer tests](tests/studio-explore.test.mjs) cover duplicate names, property drivers, broken references, public export omissions and full round trips. The [object menu](tests/studio-shell.browser.mjs) and [model input](tests/model-inputs.browser.mjs) tests cover edits, history and deletion guards. In a separate audit, 475 authored numeric input values in Aurora, Kestrel and Tidewatch agreed with evaluated values at the starting time.

Only declared settings and graph relationships can be traced. A raw string, window preference or list need not be a numerical quantity. Specialized editors continue to enforce object-specific rules. Inputs with no meaningful physical unit are identified separately.

## 2. Analysis and visualization

- [x] Pick fields from a common catalog and compose them into time histories, tables, XY plots, histograms, statistics and events.
- [x] Reuse fields in spatial analyses, condition and interval construction, study objectives and constraints. Explain which inputs each destination requires.
- [x] Drive display properties from calculated values and synchronize results with the timeline.
- [x] Expose units, range, sample interval, gaps, styling, export behavior, reusable configurations and missing-data handling.
- [x] Test on real scenarios and independent numerical examples, including changing the source and reopening the result.

Try [time and distribution charts](output/Studio-engineering/distribution.jpg), [XY comparisons](output/Studio-engineering/scatter.jpg) and [objectives](output/Studio-engineering/explorer-trade.jpg). The [GUI replay](tests/studio-explore.browser.mjs) runs and exports plots, saves and reopens a definition, launches a study, pins a condition, applies a marker binding and creates a map. [Workspace tests](tests/studio-workspace.test.mjs) compare linked reports, figures and grids with separately defined graph components. [Plot tests](tests/studio-views-plot.test.mjs) check discontinuities, isolated samples, empirical distributions and large plots.

Time series use a scalar, vector component, magnitude or event flag. A geographic map needs a point that the calculation can vary. A study needs an editable upstream input. Instantaneous, report-sampled and interval-wide summaries have distinct meanings. Distribution statistics weight finite samples equally. Drawing may reduce the number of visible points while export retains full sample rows. Marker bindings cover color, size, labels, visibility and highlighting.

## 3. Spacecraft engineering

- [x] Simulate physical attitude response, inertias, actuators and limits.
- [x] Couple generation, load profiles, energy storage, efficiency, state of charge and degradation.
- [x] Model multiple thermal nodes, radiative and conductive exchange, illumination, eclipse and internal dissipation.
- [x] Track thrust, fuel and mass using explicitly defined assumptions. Include vehicle geometry and environmental interactions.
- [x] Expose inputs and outputs to the GUI, scenario storage and analysis. Verify against analytic cases, conservation laws and step refinement.

See the [systems checklist and assumptions](SPACECRAFT-SYSTEMS.md), [analytic and conservation tests](tests/vehicle-systems.test.mjs), [browser replay](tests/vehicle-systems.browser.mjs) and [sample scenario](output/Spacecraft-systems/Orbit-lab.json). The model offers 106 settings and 83 scalar result choices plus vector axes. The 95-minute sample reached 58.77426% minimum charge versus 58.77649% at the finer step. The [exported results](output/Spacecraft-systems/metrics.html) include energy and attitude diagnostics.

The engineering run reads the scenario trajectory. Its independent thrust command affects subsystem estimates only. Use a mission sequence for a trajectory change. The environmental and equipment models have no measured flight calibration. The solver caps a single run at 600,000 steps and 24,001 records.

## 4. Client computation

- [x] Profile representative real workloads. Compare scalar, accelerated and parallel paths under the same inputs.
- [x] Implement WebAssembly numerical acceleration, worker parallelism, and an appropriate GPU path where the precision and runtime justify it.
- [x] Make execution choices, resource limits, fallback and cancellation clear. Never send a job to a server.
- [x] Check edge cases, numerical differences, repeatability and performance on the available hardware. Report limitations and regressions.

Use [Computation & benchmarks](http://127.0.0.1:4173/?studio=aurora&tool=compute). The [settings and benchmark record](COMPUTE.md) links the [kernel tests](tests/compute-engine.test.mjs), [Chrome checks](tests/compute-engine.browser.mjs), [first run](validation/compute-20261216.json) and [repeat](validation/compute-replay-20261216.json).

On this machine the sampled scan ran 2.98–3.04× faster using SIMD. Refined searches ran 3.24–3.53× faster using three workers. The tested intervals and values matched the serial reference. Additional workers slowed simple sampled scans. Optional GPU screening still requires CPU confirmation. Browser limits, data size and other applications affect timing. These figures apply only to the measured coverage workloads.

## 5. Continuous independent validation

- [x] Supply frozen references with provenance, scope, configuration, units and limits.
- [x] Run local comparisons against current outputs, with configurable tolerances, missing-data handling and per-case diagnostics.
- [x] Support repeat checks, comparison to earlier runs, regression history, filters, exports and a repeatable automated check.
- [x] Verify passing, failed and unavailable states, and separate matched-model checks from measured prediction errors.

See [Validation dashboard](VALIDATION-DASHBOARD.md), [saved reference evidence](output/Validation-dashboard/audit.json), [integrity tests](tests/validation-dashboard.test.mjs) and [browser replay](tests/validation-dashboard.browser.mjs). The full desktop and LAN replays covered 40,921 comparisons across 11 groups. All 99 gated metrics passed. Twelve observed forecast errors were left without a threshold. A deliberately zeroed tolerance produced the expected failure. The test also exercised missing or invalid evidence, pinning, cancellation, history and export.

The references include independent Orekit and ERFA solutions, published precise trajectories and analytic cases. Common assumptions can hide physical errors. These are frozen references. Automatic repeats run only with an active Studio session and explicit opt-in. Independent validation of a new user mission still requires suitable reference data.

## 6. Professional workspace

- [x] Make the main workflows discoverable, searchable and keyboard accessible. Offer contextual guidance and actions.
- [x] Make docking, sizing, tiling, saved layouts, workspace recovery and independent monitor views predictable.
- [x] Provide reusable templates, scenario library access, guides and examples from the GUI.
- [x] Test desktop and narrow screens, detached windows, synchronization, browser restrictions and scenario changes.

Use **Ctrl+K** for commands and objects, **?** for contextual instructions and **F1** for shortcuts. [Desktop guide](output/Studio-engineering/guide-start.jpg) · [Phone guide](output/Studio-engineering/guide-mobile.jpg) · [Docked tools](output/Studio-engineering/both-tools.jpg) · [Template gallery](output/Studio-engineering/template.jpg) · [Portable layout](output/Studio-engineering/review.layout.json).

The [workspace replay](tests/studio-workspace.browser.mjs) checks search, keyboard use, tool placement, tiling, restoration, template creation, renaming, independent copies, deletion, import and a 390 px viewport. The [separate windows guide](SEPARATE-WINDOWS.md) and [browser test](tests/studio-monitor.browser.mjs) document independent cameras, linked tables, chart exports, time synchronization, blocked popups, changed inputs and cleanup.

Named layouts remember tool placement. Docked core managers can reopen. Other tools wait until requested. Full templates contain private inputs. Projects and templates belong to this browser profile and site address. Popup placement is manual. Two comparison cameras and six separate windows are supported. Keep the main tab visible. Physical monitor arrangement and other browsers remain unverified.

## Integration acceptance

- [x] Run the existing regression suite and new targeted tests. Record actual commands and outcomes.
- [x] Use the browser to construct or extend missions through the GUI. Inspect results, exported data, reimported settings and network activity.
- [x] Serve and recheck the updated app on the existing home network. Preserve existing projects, caches and example links.
- [x] Compare each requirement with evidence, record unresolved limits, and keep open items visible.

The final `node --test tests/*.test.mjs` run passed **571 of 571 tests**, with zero skipped or cancelled. The checks below ran separately in headless Chrome. They used synthetic scenarios, temporary browser profiles and controlled catalog responses. They did not change the observer, replace user projects or clear the host cache.

| Verification | Command or test group | Observed result |
| --- | --- | --- |
| Full LAN replay | Set `$env:RF_HOST='http://127.0.0.1:4173'` and `$env:VALIDATE_FULL='1'`, then run `node tests/studio-engineering.browser.mjs` | Passed in the served app. Full validation took 60.615 s. All seven command links, input/output frame labels and linked report statistics worked. |
| Final LAN check | With the same host and full replay flag unset, run `node tests/studio-workspace.browser.mjs`, `node tests/studio-explore.browser.mjs` and `node tests/studio-engineering.browser.mjs` | All passed after the final metadata changes. Quick validation covered 3,415 comparisons across five groups. The harness rejects non-read requests and requests for remote study execution. |
| GUI regression | Run `node tests/NAME.browser.mjs` for studio-shell, studio-style, model-inputs, studio-spatial, studio-data, studio-report-export, studio-library, studio-export, studio-units, studio-scenes, calculation-builder, calculation-library, workbench, workspace, workflow-acceptance and studio | All 16 passed. Included selection, charts, undo, reports, file revisions, cameras, instrument studies, unit handling, timeline and linked calculations. |
| Domain checks | See the linked systems, monitor, compute and validation tests above | Verified numerical controls, exports, window behavior, browser fallback paths, independent reference replay and study resumption. |

The local server still provides the application, feed preparation, caches, reference files and imagery. Interactive analysis stays in the browser. The LAN host responded to both the application and catalog checks after a guarded restart. The tests isolate analysis from changing live feeds. They do not determine the freshness of a particular weather scan or catalog record. This checklist covers the six upgrades. Direct licensed STK parity, operational certification, hardware-in-the-loop testing and cross-browser qualification remain outside the evidence.
