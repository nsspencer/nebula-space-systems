# Nebula Space Systems implementation ledger

The December 16 product audit in output/Product-audit supplies the baseline. Keep the audit snapshot intact. Resume from unchecked gates and the evidence log below. An implementation alone does not close a rank.

## Current state on 17 December 2026

[Acceptance table](output/Release/Acceptance.md) · [GUI missions](MISSION-MATRIX.md) · [User guide](README.md) · [STK gap assessment](STK-GAPS.md) · [Client compute audit](output/Release/Client-side.md)

All 30 ranks have implementation and regression evidence. 28 named acceptance exercises have evidence at the scope described in the table. The two hardware-dependent ranks remain open. Use [the device workload](http://127.0.0.1:4173/?studio=device-test) and [measurement protocol](COMPUTE.md#mixed-workloads) on a physical phone and integrated graphics next. Compare hashes before and after detail reduction and interruption, and measure charge loss while disconnected from power. The available desktop had a discrete RTX 3060. Keep genuine hardware reports separate from emulation.

The first-use observation was performed by a fresh agent with no script. Monitor evidence includes two virtual displays in Chrome and a physical Windows desktop with one active monitor. Accuracy reporting includes over-budget checks. None of these status labels certifies operational accuracy, STK equivalence or human usability.

## Architecture and execution

Keep scenarios and workspace data, the lab-engine graph and studio-registry, local solver workers, and the live viewer. Start with immutable computed inputs at the Studio result boundary. Extend registry references across specialist tools before adding providers. Extract schema and identity helpers without renderer dependencies. Bind reports and scripts to the same run. Migrate legacy projects losslessly. Keep calculations browser-side, the installation and caches on H:, and the LAN service intact.

Phases are workstreams. Execute by dependency waves, with regression infrastructure from day one. Require both GUI and script access, typed errors, supported units, saved project compatibility, and cancellation for expensive tasks. Record commands, paths, quantitative results, failed runs and missing external data or hardware. Never treat a mock, viewport simulation or an internal replay as independent evidence.

- [x] 01, 02, 03, 13
- [x] 04, 05, 07, 12
- [x] 06, 08, 09, 11, 14, 17, 18, 21, 22
- [ ] 10 physical phone performance and recovery
- [x] 15, 16, 19, 20, 23, 24, 25, 28, 29
- [ ] 26 lower-memory phone, integrated graphics and battery discharge
- [x] 27, 30

1. Integrity 01 02 03
2. Identity and dependencies 05 06
3. Workbench and providers 14 23
4. Mission execution 04 17
5. Navigation and properties 08
6. Linked products 09 24
7. Decisions and scheduling 07 15 16 27
8. Model fidelity 12 18 19 20 21
9. Client performance 10 26
10. Persistence and portability 11 22 25
11. Mission scope 28 29 30
12. Release validation 13

## Release missions

For each, start from an empty project through visible controls. Edit a dependency, inspect stale results, recompute, export and reopen offline. Reconcile inputs and outputs with scripted replay. Fix friction and keep regression cases. Use the prior audit cases as baselines.

- [x] LEO constellation coverage and service under concurrent load
- [x] Pacific GEO Honolulu relay, 10° then 89°
- [x] HEO Arctic telemetry at Longyearbyen
- [x] Polar McMurdo and dateline grid
- [x] Chesapeake imaging and camera sensitivity
- [x] Navigation clock and antenna installation
- [x] Rendezvous sequencing and mass
- [x] Radiation shielding and source pedigree
- [x] Spacecraft systems and shared terminal scheduling
- [x] Moving civil relay with gaps
- [x] Lunar orbiter, station and eclipse

- [x] Set budgets before comparing to Orekit, GMAT or trusted independent data. Report residuals and supported regimes.
- [x] Run cold and warm tests, full suite, legacy projects, live navigation and home network checks. Document hardware limits.
- [x] Publish updated GUI and API docs, validation reports, benchmark deltas and fresh STK comparison with remaining gaps.

## Implementation gates

### 01 · P0 · Start from the active scenario

Requires —  
Inspect engineering-mission.mjs:18 · engineering-settings.mjs:55 · engineering.mjs:141

- [x] Offer Use scenario, Empty analysis and Example. Preselect the spacecraft, let the analyst assign sites by reference and show the time span and missing hardware before running. Label all example-derived results.
- [x] Integrate with the GUI, saved projects and scripting where applicable.
- [x] Add regression coverage for the finding. A one-day GEO relay opened a 14,400 s equipment template with Arc 1–5 and Sable sites. The warning is easy to leave behind by changing tabs. The resulting verification table grades example objectives.
- [x] Verify acceptance. Reopen Pacific relay. One 24 h arc, Honolulu offered, no fictional stations or requirements unless explicitly chosen. An unconfigured calculation shows missing inputs rather than a verdict.
- [x] Record evidence, limits and user documentation.

### 02 · P0 · Correct the source of access boundaries

Requires —  
Inspect studio-manager.mjs:149–167 · orbit-analysis.mjs:165

- [x] Classify scenario, custom interval and missing-data cuts before claiming a physical crossing. Keep simultaneous actual limits and unresolved coincidences distinct.
- [x] Integrate with the GUI, saved projects and scripting where applicable.
- [x] Add regression coverage for the finding. The GEO CSV assigns both ends of a continuous 86,400 s contact to line of sight and elevation. The algorithm matches coincident timestamps even when the search window clipped every gate.
- [x] Verify acceptance. Test always visible, pass entering before start, exit after stop, true simultaneous limits, custom periods and a gap. Screen and CSV must agree to the millisecond.
- [x] Record evidence, limits and user documentation.

### 03 · P0 · Bind every export to its computed revision

Requires —  
Inspect studio-manager.mjs:99–119 · studio-export.mjs

- [x] Add an explicit Export last run action when edited, with saved input summary and a machine-readable manifest. Give current, stale, frozen and unavailable states distinct treatment throughout Studio.
- [x] Integrate with the GUI, saved projects and scripting where applicable.
- [x] Add regression coverage for the finding. I changed the mask from 10° to 89°. The warning correctly flagged old results. CSV still exported the original 24 h pass with no mask, revision or stale flag. Recomputing gave zero contacts.
- [x] Verify acceptance. Change mask, epoch and parent orbit. The user can identify the original values, event settings and revision from the file alone, including a zero-row result. Default export never implies uncomputed edits.
- [x] Record evidence, limits and user documentation.

### 04 · P1 · Share one maneuver timeline across engineering and trajectory design

Requires 01  
Inspect engineering-orbit.mjs:39–55 · mission-sequence.mjs · engineering-rehearsal.mjs

- [x] Keep authored commands separate from executed events. Add a read-only trajectory replay first, then a compatible command adapter with an explicit fidelity report. Reject double thrust and unsupported events before starting.
- [x] Integrate with the GUI, saved projects and scripting where applicable.
- [x] Add regression coverage for the finding. Campaign rejected a spacecraft with a valid orbit raise and instructed me to remove its sequence and use Operations → Burns. Default Studio mode can use the trajectory, but this does not establish a common mass or command history.
- [x] Verify acceptance. Run the same impulse, finite burn and event-terminated coast through a supported adapter. Compare event IDs, UTC, frame, mass, Δv and final state with declared tolerances. Unsupported conversions leave the original intact.
- [x] Record evidence, limits and user documentation.

### 05 · P1 · Extend the object registry to cover specialist studies

Requires 01  
Inspect studio-registry.mjs:1–21 · lab-engine.mjs · engineering.mjs · pnt.mjs · radiation.mjs

- [x] Add typed references to scenario objects, owners, units, versions, validity, coordinate frames and upstream dependencies to the current registry. Use adapters for each domain.
- [x] Integrate with the GUI, saved projects and scripting where applicable.
- [x] Add regression coverage for the finding. The Studio registry is a read-only graph projection. Mission engineering, PNT, RF and radiation also maintain their own settings and result structures. Publishing bridges exist but are not uniform.
- [x] Verify acceptance. Changing one site or antenna identifies every dependent result across tools. Duplicating or deleting it produces a preview. Frozen evidence remains reproducible.
- [x] Record evidence, limits and user documentation.

### 06 · P1 · Use a common effective-constraints inspector

Requires 05  
Inspect studio-catalog.mjs:217 · definitions.mjs:478 · coverage.mjs:816 · engineering-ground.mjs

- [x] Show inherited, overridden, ignored and unsupported constraints before each solve. Reuse one horizon provider for access, pointing, coverage, RF and scheduling. Keep terrain and refraction optional with model and data age.
- [x] Integrate with the GUI, saved projects and scripting where applicable.
- [x] Add regression coverage for the finding. Access composes endpoint masks and range. Named-target coverage optionally inherits station limits. Engineering can use horizon profiles. A user can get different times while selecting the same physical site.
- [x] Verify acceptance. Use a synthetic east ridge, range cutoff, terrain hole and moving asset. Identical settings yield matching windows across modules or explain a documented approximation.
- [x] Record evidence, limits and user documentation.

### 07 · P1 · Expose outcome sensitivity in ordinary analysis

Requires 03  
Inspect studio-precision.mjs · studio-manager.mjs:118 · lab-trade-panel.mjs

- [x] Make the existing precision checks available next to rankings and report headers. Separate search cadence, sample cadence, spatial resolution, event tolerance and input uncertainty.
- [x] Integrate with the GUI, saved projects and scripting where applicable.
- [x] Add regression coverage for the finding. The winning optical design moved 0.2225 percentage points on finer spacing. Refinement exists, but a single ranked value can obscure a marginal decision.
- [x] Verify acceptance. Automatically flag a pass/fail flip and a rank reversal under half steps. Include the changed cells, cost and original settings in exports. Do not silently rerun expensive jobs.
- [x] Record evidence, limits and user documentation.

### 08 · P1 · Replace the wall of tabs with task and object context

Requires 01,05  
Inspect engineering.mjs:31 · studio-browser.mjs · studio-properties.mjs · studio-layout.mjs

- [x] Keep the live globe. Add an object breadcrumb, settings summary, searchable property tree and editable matrix for multi-selection. Show the referenced object and jump back to it.
- [x] Integrate with the GUI, saved projects and scripting where applicable.
- [x] Add regression coverage for the finding. Mission engineering shows eleven main sections and eleven Mission subsections. Operations → Stations and the scenario tree can describe different sites. Find setting helps only when the name is known.
- [x] Verify acceptance. At laptop width, assign the existing station, change duration, find a failed requirement and return to the same selection with keyboard and pointer. Measure first-time completion without a script.
- [x] Record evidence, limits and user documentation.

### 09 · P1 · Link results, graphs and maps to the same run

Requires 03,05  
Inspect studio-monitor.mjs · studio-chart.mjs · engineering-dashboard.mjs

- [x] Make each series identify run, time domain, data quality and reference orbit. Extend linked brushing to map cells, report rows and engineering telemetry. Distinguish zero, unavailable and excluded.
- [x] Integrate with the GUI, saved projects and scripting where applicable.
- [x] Add regression coverage for the finding. Linked charts and windows work. Engineering has separate plots and publication commands. A time selection does not itself identify planned versus achieved geometry.
- [x] Verify acceptance. Select an outage on one plot and reveal the same interval and contributing stations in a table and map. Preserve channel style, filters and zoom when inputs refresh.
- [x] Record evidence, limits and user documentation.

### 10 · P1 · Coordinate local computation across tools

Requires 05  
Inspect compute-settings.mjs · studio-jobs.mjs:1–75 · engineering-batch.mjs · coverage-stream.mjs

- [x] Introduce a scenario-wide job registry and per-device CPU and memory budget. Give user interaction priority over batch work. Reserve capacity for live rendering and expose cancel, checkpoint and resume consistently.
- [x] Integrate with the GUI, saved projects and scripting where applicable.
- [x] Add regression coverage for the finding. 28 modules contain worker constructors. Trade jobs, coverage, engineering and PNT can launch independent work. This is a coordination risk, not a measured memory leak.
- [ ] Verify acceptance. Under simultaneous grid, propagation and GUI work, measure 95th percentile input delay, peak memory and cancellation time on desktop and an actual phone. Verify numerically identical resumed output.
- [x] Record evidence, limits and user documentation.

### 11 · P1 · Make a portable project survive large studies

Requires 03,05  
Inspect scenarios.mjs:225–281 · studio-jobs.mjs:1–45 · validation-store.mjs

- [x] Keep small JSON compatible. Add a manifest plus separate content-addressed binary chunks for samples, environment and optional checkpoints. Provide export size, privacy and missing-file previews.
- [x] Integrate with the GUI, saved projects and scripting where applicable.
- [x] Add regression coverage for the finding. Scenario JSON is checked against a 32 × 1,048,576 JavaScript string units, despite the MB label. Several tools use independent IndexedDB stores. A draft, an archived result and a resumable job have different lifetimes.
- [x] Verify acceptance. Round-trip a project larger than the current limit in a clean browser. Test quota failure, altered chunk, interrupted write and public export with private locations omitted. Never erase the last good copy.
- [x] Record evidence, limits and user documentation.

### 12 · P1 · Establish an accuracy envelope per model

Requires 03  
Inspect ENGINEERING-CAMPAIGN.md · output/Orbit-forecast/Readme.md · orbit-estimation.mjs · forces.mjs

- [x] Split errors by integration, forces, time standards, EOP, initialization and spacecraft assumptions. Maintain held-out LEO, HEO, MEO and GEO references with versions and reproducible settings.
- [x] Integrate with the GUI, saved projects and scripting where applicable.
- [x] Add regression coverage for the finding. The prior deterministic two-burn Orekit comparison reached 2.16 m at day 30 and 1.064 km at day 365. A synthetic fit near zero is a consistency test. Neither establishes general prediction accuracy.
- [x] Verify acceptance. Publish RTN errors, timing differences, convergence and data gaps at fixed horizons with signed acceptance budgets. Investigate unexplained drift before labeling a use case validated.
- [x] Record evidence, limits and user documentation.

### 13 · P1 · Make browser checks part of the release process

Requires —  
Inspect tests/coastal-mission.browser.mjs:128 · tests/live-navigation.browser.mjs:88 · package.json

- [x] Add stable semantic selectors plus visible-label checks, capture failure traces, and separate deterministic correctness gates from resource-sensitive timing checks. Preserve first failures when retrying.
- [x] Integrate with the GUI, saved projects and scripting where applicable.
- [x] Add regression coverage for the finding. The imaging test still searched for Anomaly after the interface specified Mean anomaly. Live reload exceeded 12 s once. package.json has no single test command.
- [x] Verify acceptance. One documented command runs unit tests and isolated mission smoke tests. A changed label produces a focused accessibility failure. Report navigation percentiles and the cold/warm test environment.
- [x] Record evidence, limits and user documentation.

### 14 · P2 · Make quantities universally reusable

Requires 05  
Inspect analysis-providers.mjs:45 · studio-registry.mjs:127 · pnt-results.mjs:73 · component-catalog.mjs

- [x] Expose every supported output through a single searchable provider catalog. Include units, interpolation, domain, source revision, type and live versus frozen behavior.
- [x] Integrate with the GUI, saved projects and scripting where applicable.
- [x] Add regression coverage for the finding. The builder supports formulas, dimensions, intervals, templates and measured series. Domain outputs still use different publication paths, with sampled provider limits.
- [x] Verify acceptance. Create a custom quantity from an RF field, timing uncertainty and an access interval without editing code. Use it in a chart, threshold, spatial result and objective. An invalid unit fails before execution.
- [x] Record evidence, limits and user documentation.

### 15 · P2 · Unify experiment definitions and result promotion

Requires 05,10,11  
Inspect definitions.mjs:26 · lab-trade.mjs:18 · engineering-trades.mjs · studio-optimizer.mjs

- [x] Share typed parameters, constraints, objectives, seeds and revision records. Stream large designs in batches and estimate cost. Keep specialized samplers. Allow promotion as a separate scenario with an explicit diff.
- [x] Integrate with the GUI, saved projects and scripting where applicable.
- [x] Add regression coverage for the finding. Legacy coverage sweeps cap cases at 256. Workbench uses 2,048 or 8,192. Engineering has a separate path-based design language. The same term can mean different settings.
- [x] Verify acceptance. Run one common two-variable study in the UI and script API, pause after a batch, resume in a clean session and compare feasible fronts and replayed designs.
- [x] Record evidence, limits and user documentation.

### 16 · P2 · Make opportunity, collection and delivery unmistakable

Requires 06,07  
Inspect coverage.mjs · figures.mjs · delivery-coverage.mjs · studio-spatial.mjs

- [x] Carry denominator, area weights, threshold, valid time, simultaneous-asset rule, stage and missing-data policy into every legend and output. Display the per-cell contributor chain.
- [x] Integrate with the GUI, saved projects and scripting where applicable.
- [x] Add regression coverage for the finding. The imaging contact-count objective means area meeting at least one opportunity. The separate archived fleet example shows 100% geometry and 54.07% timely delivery. These are different studies.
- [x] Verify acceptance. Compare geometric, simultaneous, collected and delivered area in linked panes on the same inputs. Reconcile a chosen cell to contacts and transfers. Repeat across a dateline polygon and a polar grid.
- [x] Record evidence, limits and user documentation.

### 17 · P2 · Broaden the mission sequence solver

Requires 04,12  
Inspect mission-sequence.mjs:154 · mission-targeting.mjs · mission-target-editor.mjs

- [x] Add reusable targeting profiles, linked vehicle states, path constraints, scaling diagnostics and multi-arc shooting for supported Earth regimes. Present the supported envelope in the editor.
- [x] Integrate with the GUI, saved projects and scripting where applicable.
- [x] Add regression coverage for the finding. Nested blocks, first-stop events, differential correction and bounded infeasibility passed. Mission sequences enforce bound Earth orbits and an apogee-radius envelope.
- [x] Verify acceptance. Target a civil rendezvous with terminal position and velocity constraints, recover from a poor initial guess and disclose residuals, constraint violations and mass balance.
- [x] Record evidence, limits and user documentation.

### 18 · P2 · Surface time, frame and environment provenance

Requires 03,12  
Inspect design.mjs:55 · orbit-exchange.mjs · iau.mjs · orbit-inputs.mjs · forces.mjs

- [x] Show source frame, axes, epoch, units, transformation chain, leap seconds, EOP span and fallbacks at import and in reports. Consolidate overlapping time conversion helpers after golden tests.
- [x] Integrate with the GUI, saved projects and scripting where applicable.
- [x] Add regression coverage for the finding. Cartesian states support multiple frames. The direct ephemeris choice says TEME, while comparison and exchange offer additional formats. Forecast replay depends on exact data coverage.
- [x] Verify acceptance. Round-trip a GCRF orbit and an ITRF station through the GUI, script and file paths. Force missing EOP and ensure any approximation is explicit. Check a leap-second boundary.
- [x] Record evidence, limits and user documentation.

### 19 · P2 · Extend estimation beyond reference-position fitting

Requires 12,18  
Inspect orbit-estimation.mjs · orbit-exchange.mjs · ESTIMATION.md

- [x] Add typed range, range-rate and angle observations, measurement biases, process noise, robust weighting, sequential updates and residual diagnostics for civil tracking data.
- [x] Integrate with the GUI, saved projects and scripting where applicable.
- [x] Add regression coverage for the finding. The fit and held-out replay work with precise Cartesian positions. The delivered tool is not a general tracking-data processing and covariance calibration suite.
- [x] Verify acceptance. Use independent station measurements. Report normalized residuals, rejected observations, prediction bounds and held-out containment. Keep ODTK comparisons separate from core STK.
- [x] Record evidence, limits and user documentation.

### 20 · P2 · Share installed equipment and time references

Requires 05,14  
Inspect rf-equipment.mjs · rf-antenna.mjs · pnt-hardware.mjs · pnt-pose.mjs · engineering-signals.mjs

- [x] Publish physical phase centers, attitude law, polarization, frequency reference, oscillator profile and timing calibration by stable ID. Mark assumptions, replacement profiles and calibration validity.
- [x] Integrate with the GUI, saved projects and scripting where applicable.
- [x] Add regression coverage for the finding. Adaptive RF replay and navigation exercises passed individually. Clock versus position metrics moved in opposite directions. An antenna, its mount and its reference clock must remain identifiable across studies.
- [x] Verify acceptance. Move a receiver and rotate a panel once. Only affected link, clock and navigation results become stale. Compare a synthetic reference link and calibrated delay history with independent values.
- [x] Record evidence, limits and user documentation.

### 21 · P2 · Separate environment source from shielding response

Requires 03,12  
Inspect radiation-irene.mjs · radiation-transport.mjs · RADIATION-IRENE.md

- [x] Show environment pedigree, validity dates, percentile, shielding geometry, dose convention, interpolation and unmet data dependencies on every result. Keep any future licensed native kernel optional.
- [x] Integrate with the GUI, saved projects and scripting where applicable.
- [x] Add regression coverage for the finding. The browser computes shielding and effects locally. Native IRENE AE9/AP9 environment generation remains external. The browser fixture includes synthetic paired files.
- [x] Verify acceptance. On a common trajectory compare spectra before dose. Match a trusted response curve at several depths and reject an altered trajectory. Report residuals and design-use limits.
- [x] Record evidence, limits and user documentation.

### 22 · P2 · Separate data contracts from UI and solver imports

Requires 05  
Inspect architecture.json · scenarios.mjs · workspace-model.mjs · trajectory.mjs · lab-engine.mjs

- [x] Move pure schema, unit and identity logic into low-dependency modules. Introduce a worker protocol and adapters incrementally. Guard new dependency edges and track startup bytes.
- [x] Integrate with the GUI, saved projects and scripting where applicable.
- [x] Add regression coverage for the finding. Static inventory found a 23-file mutually reachable group when literal dynamic imports are included. This indicates change coupling. It does not establish a runtime cycle failure.
- [x] Verify acceptance. A read-only scenario inspection runs without loading the renderer or propagation solver. Compare scenario hashes before and after migration and publish eager versus lazy import counts.
- [x] Record evidence, limits and user documentation.

### 23 · P2 · Give scripts and the GUI the same extensibility contract

Requires 14,22  
Inspect analysis-api.mjs:106–153 · studio-script.mjs · analysis-providers.mjs · PYTHON.md

- [x] Version schemas for unit-aware typed calculation, event and data-source providers. Use isolated browser workers with memory, execution and network controls. Generate editable commands from common GUI actions.
- [x] Integrate with the GUI, saved projects and scripting where applicable.
- [x] Add regression coverage for the finding. Object commands, local Python, external expressions, measurements and scenario replay exist. New native operations still involve the built-in catalog and evaluators.
- [x] Verify acceptance. Register one domain extension without modifying core UI. Validate units, time validity, errors, cancellation, deterministic replay and safe viewing when the provider is unavailable.
- [x] Record evidence, limits and user documentation.

### 24 · P2 · Preserve analysis context across windows

Requires 09,10  
Inspect studio-monitor.mjs · studio-camera.mjs · studio-scene.mjs · SEPARATE-WINDOWS.md

- [x] Extend the document abstraction to maps, interval lists and diagrams. Store named workspaces per task. Add an optional timeline of camera keyframes and explicit dropped-frame feedback.
- [x] Integrate with the GUI, saved projects and scripting where applicable.
- [x] Add regression coverage for the finding. Detached 2D and 3D views, charts, tables and shared time worked. There are two comparison slots and six external windows. Some outputs stay in the main UI.
- [x] Verify acceptance. Reopen a saved workspace with linked maps, stations, charts and an independent camera offset. Preserve selection, filters and clock. Test popup denial and monitor changes.
- [x] Record evidence, limits and user documentation.

### 25 · P2 · Make the live-to-analysis handoff auditable

Requires 03,11  
Inspect server.mjs:520–624 · orbit-catalog.mjs · weather-tracker.mjs · studio.mjs

- [x] Provide a freeze-selection preview with element epoch, observation time, weather age, extrapolation, missing layers, orientation data and a refresh diff. Keep pinning explicit.
- [x] Integrate with the GUI, saved projects and scripting where applicable.
- [x] Add regression coverage for the finding. The navigation replay used synthetic catalog entries. It passed on retry. A visually current globe and a frozen analysis can have different epochs, weather or element age.
- [x] Verify acceptance. Capture a live selection, update the catalog and reopen the project offline. The saved trajectory stays identical while the user can inspect a proposed refresh.
- [x] Record evidence, limits and user documentation.

### 26 · P2 · Benchmark mixed workloads and mobile hardware

Requires 10,13  
Inspect tests/fleet-render.browser.mjs · tests/wide-reports.browser.mjs · tests/coverage-stream.browser.mjs

- [ ] Create repeatable cold and warm benchmarks with a real device matrix. Report p95 interaction delay, dropped frames, JS and GPU memory, transfer volume, time to first useful tile and battery impact.
- [x] Integrate with the GUI, saved projects and scripting where applicable.
- [x] Add regression coverage for the finding. The 4,480-object test is a simple two-body draw test with a bounded pick-label pool. The wide report used 72 satellites. These do not show combined load at maximum fidelity.
- [ ] Verify acceptance. Run on a lower-memory phone, integrated graphics and desktop. Include a long advanced arc, active coverage, two viewers and export. Report data precision before and after adaptation.
- [x] Record evidence, limits and user documentation.

### 27 · P2 · Expose scheduling quality and alternatives

Requires 05,16  
Inspect delivery-coverage.mjs · engineering-service.mjs · DELIVERY.md · SCHEDULING.md

- [x] Give policies a common input and feasibility ledger. Add small exact reference cases, bounds and conflict explanations. Keep scheduling distinct from geometric access.
- [x] Integrate with the GUI, saved projects and scripting where applicable.
- [x] Add regression coverage for the finding. The delivery model includes finite contacts, storage and resources. Its documented greedy policy has no global optimality guarantee. Engineering provides additional scheduling policies.
- [x] Verify acceptance. Compare two competing spacecraft and a shared terminal with an enumerated small reference. Show why a task was skipped, remaining capacity and the consequence of changing priority.
- [x] Record evidence, limits and user documentation.

### 28 · P3 · Broaden moving-platform behavior selectively

Requires 05,06  
Inspect studio-registry.mjs:17 · GEOGRAPHY.md · engineering-orbit.mjs:17

- [x] Start with a reusable moving-platform state interface and attitude history. Select aviation, maritime or ground dynamics only after identifying a user and reference data.
- [x] Integrate with the GUI, saved projects and scripting where applicable.
- [x] Add regression coverage for the finding. The tree supports spacecraft, locations, routes, regions and devices. A waypoint route does not supply aircraft performance, ship dynamics or a full mobile reference-frame model.
- [x] Verify acceptance. A moving civil relay follows a time-tagged route, respects gaps, supports mounted devices and participates in access, links and trade studies.
- [x] Record evidence, limits and user documentation.

### 29 · P3 · Make central body an explicit product decision

Requires 12,18,22  
Inspect orbit-inputs.mjs:34,117–120 · mission-sequence.mjs:154 · orbit-moon.mjs

- [x] If cislunar demand warrants it, separate body, surface, ephemeris, gravity, clock and frame services before adding a lunar mission wizard. Preserve Earth projects unchanged.
- [x] Integrate with the GUI, saved projects and scripting where applicable.
- [x] Add regression coverage for the finding. Orbit entry assumes a bound Earth trajectory. Rendering the Moon or using lunar gravity does not enable lunar-centered mission design.
- [x] Verify acceptance. A lunar orbiter, surface station, Earth relay and eclipse sequence match an independent reference within predeclared budgets across frame transitions.
- [x] Record evidence, limits and user documentation.

### 30 · P3 · Scope additional sensor and radar families explicitly

Requires 14,20  
Inspect component-catalog.mjs · studio-devices.mjs · rf-equipment.mjs · RF-PHYSICS.md

- [x] Decide which civil sensing questions warrant support, such as altimeter performance. Define sensor-specific calibration and acceptance data before building additional editors.
- [x] Integrate with the GUI, saved projects and scripting where applicable.
- [x] Add regression coverage for the finding. The current RF, optical and sensor models are extensive. The reviewed catalog did not establish a general radar-system workflow comparable with the documented optional STK module.
- [x] Verify acceptance. An independently benchmarked civil instrument can reuse existing geometry, uncertainty, reports and installation models. Claims are restricted to the tested instrument.
- [x] Record evidence, limits and user documentation.

## Earlier evidence log

The entries below follow discovery order. The latest verification section at the end supersedes early pending items.

- Initial inspection completed. 30 audit titles matched the portable report. The archived baseline counted 933 passing Node tests.

- 02 verified. `node tests/access-boundaries.browser.mjs` checked continuous, custom, unavailable, simultaneous, range and empty cases against command output and UI to 1 ms. See public/access-boundaries.mjs, ANALYSIS-API.md and STUDIO.md.
- 03 in progress. `node validation/audit-missions.mjs` passed fresh Pacific, Arctic and polar GUI missions without solver requests. See output/Integrity. The edited relay export kept its 10° revision, then 89° returned a new zero-row export. `node --test tests/run-manifest.test.mjs tests/studio-export.test.mjs` passed 11/11 including epoch-only lunar state cache invalidation. Verify frozen reports and remaining specialist exporters. Preserve the legacy plain-data CSV option for existing workflows.

- 01 passed. See MISSION-ENGINEERING.md, tests/engineering-scenario.browser.mjs and output/Engineering-scenario. Pacific relay used Honolulu for 86,400 s. Verified missing hardware, explicit example selection, zero invented objectives. 195 engineering tests passed before later changes.
- 04 shared execution under validation. See tests/engineering-sequence.browser.mjs and tests/engineering-sequence.test.mjs. Five command GUI replay and double-thrust rejection exercised.
- 05 registry integration covers workspace studies. tests/specialist-registry.test.mjs passed station, antenna, frozen record and unrelated radiation checks. tests/specialist-registry.browser.mjs passed preview and linked receiver selection, screenshots in output/Registry. Remaining work includes linking more specialist output histories and verifying frozen evidence with real samples.
- 06 station profile controls and shared elevation, profile and range calculations added. tests/shared-horizon.test.mjs passed synthetic east ridge with 2 ms tolerance, SI unit direction checks, missing terrain and route rejection. Confirm moving route windows, device inheritance, RF, transfer and scheduling cases.
- 07 see LAB-TRADES.md and output/Resolution/imaging-refinement.json. Analytic GUI case exposed one threshold flip and two reordered designs. Tidewatch case 12 retained rank at 87.33511878974% and 87.55761553458% area.
- 13 see RELEASE-CHECKS.md and output/Release. 950 Node tests and 7 smoke workflows passed at an intermediate snapshot. Source fingerprint changed during development. Repeat release command on stable source before sign-off.

- 03 and 05 frozen evidence. tests/studio-data.browser.mjs saved and reopened an actual frozen report and compared downloaded manifests exactly after inserting hardware, adding data and detaching the results panel. Workspace overlay revisions exclude per-capture timestamps. A linked rendezvous reference joins the graph.
- 04 passed. See MISSION-ENGINEERING.md and output/Engineering-navigation/engineering-tests.txt. 211 Node tests, five-command Chrome case, archived Meridian replay and adapter comparisons passed.
- 08 tests/engineering-navigation.browser.mjs passed both keyboard and pointer round trip from EPS-01 to Hilo at 1366 × 768. 2.147 s scripted interaction including weather archive attachment. Unscripted first-use time remains unmeasured.
- 10 common admission and checkpoint APIs in progress. Seeded and optimized study replay passed through JSON and portable files. Mixed workloads and actual-device evidence still needed.
- 11 passed. See PORTABLE-PROJECTS.md, tests/portable-project.test.mjs, tests/portable-project.browser.mjs and output/Portable/result.json. A clean Chrome context verified a 36,361,362 byte file. Two storage failure simulations preserved the prior copy. A separate binary state test exercised 17,000 rows. This is not a peak memory bound.
- 12 see MODEL-ACCURACY.md, VALIDATION-DASHBOARD.md and output/Accuracy. Verification of 41,671 comparisons in Chrome, 131 gates plus 39 descriptive observations. Four synthetic Orekit holdouts reached 0.11343 m maximum GCRF discrepancy at day 7. Real HEO and equatorial GEO holdouts unavailable. Annual transverse residual 1,063.875 m is still open. SRP strongly affects 90-day results. No general flight accuracy claim.

- 03 and 05 user-facing export and dependency checks now include frozen specialist channels. See RESULT-PROVIDERS.md, tests/published-quantities.test.mjs and tests/installed-equipment.test.mjs. The Access acceptance case passes. Extend provenance to any remaining standalone exporter as those screens are exercised. Quick CSV uses a revision in the filename.
- 06 passed the shared station regression. tests/shared-horizon.test.mjs 5/5. Matching RF, device, scheduler windows and moving route Access vs Coverage within 2 ms. Browser runs passed for instrument-chain, schedule, specialist-registry, coverage-journey. Engineering uses integration ticks. Apparent lift is a fixed profile adjustment.
- 10 desktop evidence at output/Compute-budget/combined-load.json. Mixed 7,200 × 12 job, 80 keydowns, 8.1 ms p95 dispatch, 0.6 ms stop to rejection, 124 MiB page heap. Second-tab and identical resume replay passed. Mobile emulation does not satisfy physical-device gate.
- 14 custom quantity GUI and scripted acceptance passed with a published PNT series, live RF delay and access interval. tests/published-quantities.browser.mjs and output/Published-quantities. The first attempt incorrectly excluded all cases. After the fix three feasible designs at 3, 5, 10 degrees gave 5.08238, 3.73123, 3.32906 ms. Independent summation of sampled pass values agreed within 1e-9 ms. Unsupported dimensions failed before calculation. Full cross-domain provider inventory still needs review.
- 15 see LAB-TRADES.md and output/Experiment/trade.json. 6 designs restored, 58 resumed, 64 clean script cases. Exact comparison of measured values, ranks and 38 feasible Pareto cases. Final summarization and ranking still hold rows in memory.
- 17 see MISSION-TARGETING.md and output/Mission-rendezvous. Initial 61.2593 km and 38.9285 m/s errors, terminal residual 0.02197 m and 3.36e-6 m/s. Two-body Orekit 13.1.9 and SciPy solution differences 8.43e-6 m/s and 2.76e-7 kg. J2 and advanced shooting closure internally tested.
- 18 see ESTIMATION.md and output/Tracking-validation. tests/frame-metadata.browser.mjs used a blank leap-boundary scenario, forced missing EOP, 11 GCRF states and a Svalbard station. Round-trip differences under 4e-9 m. Leap label :60, station displacement and ITRF realization offsets are outside this implementation.
- 19 GUI four-station Orekit synthetic measurements. 8 of 8 injected outliers rejected, 298/316 held-out observations inside 1.96 sigma, normalized RMS 1.021. Actual station logs pending.
- 20 see output/Installed-equipment, tests/installed-equipment.*. LVLH installation, phase center, offset, delay and calibration validity exercised. Receiver publication revisions change when moving the panel but remain identical for dormant local oscillator edits. Synthetic characterization only.

- 09 tests/station-investigation.browser.mjs, engineering-investigation.test.mjs, published-quantities.test.mjs and studio-data.browser.mjs passed. A 61,049 s NorthPole repair, 17 sites, 228 MB from 53,675 transfers for the year. Verified interval sum against a separate integration. See output/Station-service, RESULT-PROVIDERS.md. Raw log absence is explicit.
- 19 independent synthetic calibration across 64 trials. Mean NEES 6.024, containment 94.94 percent. See ESTIMATION.md. This does not substitute for station logs.
- 21 output/Radiation-pedigree, RADIATION-IRENE.md, RADIATION-EPHEMERIS.md. 49 tests, browser shift rejection and recovery. 1,408 integrated channels across 11 cases against native IRBEM, worst absolute error relative to signal 0.16884% electrons and 0.30710% protons. SHIELDOSE-2 max 0.20402% at five depths. External IRENE generation.
- 22 ARCHITECTURE-BOUNDARIES.md and output/Import-audit. 20 serialization hashes unchanged for 10 projects. No cyclic module group at audit snapshot, inspector loaded no renderer, propagator or analysis API. Full Studio eager bytes increased slightly.
- 24 tests/task-workspaces.browser.mjs, studio-monitor.browser.mjs, studio-workspace.test.mjs. Three concurrent secondary views, popup refusal, clock, restored table filter, keyframes, station map and diagram detach/resize/dock. See output/Task-workspaces and SEPARATE-WINDOWS.md. Actual monitor hot-plug not measured.
- 26 COMPUTE.md and output/Mixed-load. 4,480 objects, 3D plus 2D, 10,081-state advanced OEM, 86,400 pairs. Desktop RTX 3060 cold/warm p95 14/16.1 ms. First useful tiles 623.9/39.1 ms. 390×844 4× CPU slowdown p95 71/54.4 ms with 220/205 missed refreshes. Exact hashes in all passes. This is software emulation. Actual mobile, integrated GPU, and battery data pending.

- 16 output/Coverage-stages, DELIVERY.md. Tidewatch linked stage percentages 100 / 100 / 100 / 86.711 / 54.075. Dateline 120-cell area with one vs two votes 70.049 → 47.544%, polar 57.235 → 36.235%. Chrome checked linked contributors and transfer accounting.
- 23 EXTENSIONS.md, examples/cryocooler.extension.json, tests/extension-schema.browser.mjs, output/Import-audit/Cryocooler-commissioning-2zEZR6. Typed declarative series, calculation and event worker. Validity, unit errors, cancellation and offline replay. Memory admission estimates are distinct from an OS heap quota.
- 25 LIVE-CAPTURE.md, tests/catalog-freeze.test.mjs, tests/catalog-freeze.browser.mjs. Archived ISS 25544, 1,441 matching vectors after portable reopen. Live selection, changed catalog, canceled refresh, offline chart. See output/Catalog-capture/replay.json. Differences at two check times 1.11483 and 0.70129 km between sets, not measured errors.
- 27 DELIVERY.md, SCHEDULING.md, output/Dispatch/README.md. Chrome priorities 9 versus 1 with 8 s of shared capacity. Four enumerated subsets, best 9. Agreement on 24 independent slot cases. Exact reference scope is fixed exposure and one terminal. 32 × 170 workload also passed.
- 28 GEOGRAPHY.md, validation/mobile-platform-orekit.py, output/Moving-platform. A ship with deck offset and 2200 MHz horn loses contact in a recorded track gap. Eight epochs compared to Orekit 13.1.9 and SciPy. Largest position residual 2.71e-9 m, velocity 2.62e-8 m/s and axis 9.08e-16. Kinematic route, no hydrodynamics.
- 29 LUNAR.md, tests/lunar.browser.mjs and --earth, output/Lunar-validation. 722 samples and 56/56 contacts, max errors 5.92 mm GCRF, 17.13 mm TEME, 0.957 ms time vs Orekit after correcting coefficient precision. Spherical Moon, approximate combined partial shading, no 3D lunar terrain, transfer targeting or delayed RF.
- 30 CIVIL-ALTIMETER.md, validation/civil-altimeter-orekit.py, output/Civil-altimeter. From-scratch 13.6 GHz installation, 11 report epochs, 3 uncertainty levels, 16 independent rays, largest absolute differences 1.83e-8 m range, 1.89e-8 m recovered height. Geometry and measurement equation only.

## Latest verification · 17 December 2026

- **01–07 and 09.** The navigation, provenance, property inheritance, common event, sensitivity and linked-result workflows passed the audit exercises. The [ranked review](output/Release/Acceptance.md) links each test and residual limitation. Browser tests used populated scenarios, edits, empty results and missing inputs. A 15-case Chesapeake study promoted design 12. Independent summation of 105 imaged cells among 120 gave 87.335118789743% versus 87.335118789738% reported. Grid refinement changed that to 87.557615534585%. The map now exports its coverage basis. The regression reads the named area and metric columns to retain the original check.
- **08.** [Unscripted first use](output/First-use/README.md) took 165.77 s including deliberation, input calls, 53 sampling waits and screenshots at 1366 × 768. Success exposed wrong default station selection and ambiguous durations. The editor now follows the selected point, labels run and scenario spans separately and finds “minimum battery”. tests/engineering-navigation.browser.mjs covers the keyboard and pointer return with two stations.
- **10 and 26.** [Updated mixed-load measurements](output/Device-followup/Measurements.md) supersede worker-overlap and tile timings in the earlier desktop baseline. Actual desktop p95 during simultaneous computation was 21.0 ms cold, 13.0 ms warm. The visible Stop button released both tasks in 8.4 ms. [PNT pause and resume](output/Device-followup/PNT.md) matched the full run across 48 trials. A physical lower-memory phone, integrated graphics and charge loss while discharging are still unmeasured.
- **11, 13, 22, 23 and 25.** [Browser/server boundary review](output/Release/Client-side.md) covers 31 request sites and 15 route checks. [Listener probe](output/Release/listeners.json) returned 200 and response bodies for 13 resources on both loopback and the LAN host. [Final deployment](output/Release/live-modules.json) matched all 296 served module hashes against the release on both listeners. All 598 page and module requests passed. A separate non-host LAN device was unavailable. The live catalog is explicitly versioned when brought into Studio. Legacy saved designs, large scenario packages and declarative extension tests are included in the linked evidence.
- **12.** [MMS-1](output/HEO-check/README.md) actual HEO errors 8.64 / 30.07 / 84.08 m. [Eight actual near-equatorial GEO tracks](output/GEO-check/README.md) at days 1, 3 and 7, 23/24 within predeclared limits. C62 at day 7 missed by 20.268 km across an undocumented gap. 24 GUI checkpoints agreed with the browser script to 0.49 mm. [GMAT and matched Orekit controls](GMAT-CHECKS.md) 120/120 within budget and 156 diagnostic values. The [annual investigation](output/Annual-controls/README.md) tightened eclipse stepping and fixed ignition interpolation for new campaigns. Original 32 historical states reproduced exactly. Day-seven two-burn residual against 5 s Orekit fell from 319.28 to 3.66 mm. The [quarter-second reference](output/Annual-controls/deep/convergence.csv) disagrees by 83.126 m coast and 46.014 m with two burns after one year. Both missed 25 m with this unsplit reference. See the [corrected comparison](output/Annual-resolution/Orbit-forecasts.html) for the daily drag diagnosis and the repeat with unchanged budgets.
- **14.** [Catalog inventory](output/Published-quantities/inventory.json) checks 35,695 rows over 740 owner/partner selections, 10,585 distinct bindings counted per project and 79 operation types across six projects. Numeric values in standard exports can become frozen series, preserving units and missing values. [Direct study checks](output/Provider-check/README.md) cover ten windows, original sample times, conversion and saving a reusable output. Additional tabular values can be published explicitly. tests/published-quantities.browser.mjs also exports a filtered list. Streamed reports, paged plots, checkpoint restoration, large formula and multiple hardware tests passed. See [providers](RESULT-PROVIDERS.md) and [exports](STUDIO-EXPORT.md).
- **15–18, 20, 21 and 27.** [Constellation builder](CONSTELLATIONS.md) generated 12 independent objects, with the same script output. 777,600 pairs and two voting rules tested. [Mission matrix](MISSION-MATRIX.md) records blank-project navigation, shielding and shared scheduling plus RF tests. The Kestrel exercise streamed 51,429 rows on LAN and 1,443 to browser-private disk, with zero partial bytes retained after cancellation. The OS file picker was not tested. The prior solver, time, event and decision results remain in the evidence log above.
- **19.** The [LAGEOS-2 study](TRACKING-LAGEOS.md) used 42 training and 11 held-out station normal points. No points rejected. All 11 inside nominal 95% limits under conservative assumptions. Held-out RMS worsened from 1.175 to 1.198 m. This completes the independent measurement exercise without claiming an accuracy gain.
- **24.** [Real desktop](output/Physical-displays/desktop-nLB1jR/evidence.json) and [two virtual displays](output/Physical-displays/virtual-ZV1jV9/evidence.json) exercised window bounds and screen changes, 3840 × 1600 to 1440 × 2560 and back, plus popup denial. Linked selections, camera offsets and clock seek were checked. A physical monitor cable was never disconnected during this test.
- **28–30.** The moving relay, independent lunar geometry and civil altimeter comparisons are scoped to the cases above. [Remaining gaps](STK-GAPS.md) distinguish a route from flight dynamics, lunar lighting from cislunar targeting, and a tested sensor equation from general radar fidelity.

- **Stable release.** [Summary](output/Release/2026-12-17T07-58-29.510Z-UPh6ui/summary.json) and [source hashes](output/Release/2026-12-17T07-58-29.510Z-UPh6ui/sources.json). No changes detected during the run. 1,109 tests, 296 HTTP module checks, 27 Chrome workflows and five cold/warm pairs passed. p95 readiness 3,204 / 1,763 ms. An earlier traced run caught two test harness errors, fixed by using named CSV columns and starting one trace per browser context. No budgets were relaxed. See the [interactive evidence index](output/Release/Orbital-Field-Review.html).

- **Hardware follow-up.** [Local device export comparison](output/Release/Orbital-Field-Review.html#devices) and [reproduction notes](output/Device-checks/README.md) support both profiles needed to close 10 and 26. The review interface passed browser tests on 390 px and 1350 px layouts, including import, invalid file rejection, recovery hash comparison, filters, reset and link verification. No attached physical phone, integrated graphics adapter or discharge observation was available in this session. Keep both gates open until those data exist.

## December 17 follow-up

- [x] **03 and 09**. Separate solve-time inputs from subsequent edits and identify empty reports, audits, projections, archived runs and quick downloads. [Specialist export checks](output/Provenance-followup/README.md) list the exercised formats and outstanding native-format checks.
- [x] **06 and 16**. Expose effective site constraints, contributor rejection and simultaneous votes. [Coverage review](output/Coverage-followup/EVIDENCE.md) includes the Chesapeake, polar, dateline and blocked pointing cases. Older archives may need recomputation.
- [x] **14 and 19**. Bind study outputs without first saving a separate report. [Ten browser windows](output/Provider-check/README.md) and [script and time tests](tests/study-outputs.test.mjs) cover the catalog, reuse, NA gaps, exact ephemeris samples and unit conversion. Generic table columns can still require an explicit selection.
- [x] **17**. Stream nested repeat definitions, estimate retained memory, cancel large previews, page histories and use indexed playback. [Sequence evidence](output/Provider-check/README.md#repeated-segments-and-thrust) includes mass accounting over eight days of continuous thrust. [Independent polar integration](output/Provider-check/polar-comparison.json) agreed within the declared position and velocity tolerances at 1,234 epochs. Full playback still stores the history.
- [x] **10**. Match [48 resumed timing trials](output/Device-followup/PNT.md) to a fresh execution and release the worker slot when pausing. Checkpoints live inside the open window. Other short-lived tools can still require restarting.
- [ ] **10 and 26**. Collect a lower-memory physical phone run and an integrated-GPU run with measured battery discharge. The [updated desktop benchmark](output/Device-followup/Measurements.md) measures actual worker clocks and first tile receipt. The [report](output/Release/Orbital-Field-Review.html#devices) can inspect local exports. Desktop emulation cannot establish hardware acceptance.

## December 17 · replay, recovery and exchange

- [x] **03 and 18**. Correct OEM comment placement and add GUI and scripting access for CZML, AEM and Earth orientation selection. Verify orbit and attitude files in Orekit, CZML in CesiumJS, and signal data with the SigMF reader. [Measured exchange errors](output/Exchange-followup/Validation.md) include both the missing-EOP control and the supplied-EOP correction.
- [x] **05, 14 and 23**. Replay a selected object with the authored inputs, clock, grouped channels, station limits and archived publications. Test conflict and membership checks, keep measurement gaps through JSON, and check report values across independent calculation instances. [GUI, unit and 528 saved-object checks](output/Recipe-followup/Verification.md) exercise eleven projects.
- [x] **07 and 15**. Separate the event-search cadence from output sampling for restricted objectives in the editor, scripts, checkpoint compatibility and CSV. [Verify a ranking change](output/Experiment-followup/EVIDENCE.md) and resumption with 64 designs. Applying checked settings edits the draft without starting a study.
- [x] **11**. Reject contradictory archive and privacy declarations, check the index against its preview and recover an otherwise valid project without an incompatible checkpoint only with consent. [Portable archive trials](output/Portability-followup/Verification.md) include clean-profile and interrupted-write checks.
- [x] **13 and 16**. Expand release coverage to 27 GUI exercises. Remove the 64-definition and 64-height caps and verify the [large definition and height fixtures](tests/analysis-recipe.test.mjs). Available memory and JavaScript array representation still apply.
- [ ] **10 and 26**. Obtain the two genuine device profiles. [Phone setup and local file comparison](output/Release/Orbital-Field-Review.html#hardware) provide the benchmark URL and a QR code. This host has only the RTX 3060, no discharging battery and no accessible physical phone browser. Desktop emulation does not satisfy these checks.

### 2026-12-17 · Forecast follow-up, rank 12

- [x] Retain the original 25 m and ±20 ms synthetic screens. [Separate midnight and illumination effects](output/Annual-resolution/Orbit-forecasts.html) in Orekit. Both one-year replays passed, including the 0.225 s cross-check. [Checks and limitations](output/Annual-resolution/README.md).
- [x] Integrate to maneuver starts, preserve legacy saved settings, avoid epoch rotation noise and use separate accelerations on each side of a date boundary. Test forward and backward time, eviction and replay.
- [x] Compare [prior-only calibration](output/Flight-followup/README.md) on 43 archived forecasts. Re-run from fixed starts in the browser. Six week-ahead errors worsened. Keep the correction subject to review.
- [x] Check [BeiDou C62](output/GEO-followup/C62.html) with independent navigation data, flag reference gaps and expose an explicitly separate reforecast from new data. Keep the 20.268 km seven-day failure.
- [x] [1,122 unit checks](output/Release/2026-12-17T13-22-51.740Z-aNo86Y/summary.json), [seven targeted browser workflows](output/Release/2026-12-17T13-22-51.756Z-q6cC8C/summary.json), annual GUI exports, estimation, calibration and [local network deployment](output/Release/2026-12-17T13-22-51.740Z-aNo86Y/live-modules.json).
- [ ] Actual maneuver history across the C62 gap, blind trials on new time periods and spacecraft-specific drag and attitude histories would improve flight validation. Physical device testing remains deferred at user request.

### 2026-12-17 · Shared engineering API goal

The [automation and analysis roadmap](AUTOMATION-ROADMAP.md) tracks the new goal. Its checks are separate from the prior 30-item acceptance review. Start with the shared browser contract and controlled local MCP access, then extend object, analysis, report and scripting coverage.
