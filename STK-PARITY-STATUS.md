# Studio acceptance record

The [project guide](PROJECT-GUIDE.md) covers the live viewer, Studio and prediction errors. See the [engineering acceptance record](STUDIO-ENGINEERING-CHECKLIST.md) for the subsequent object, analysis, spacecraft, computation, validation and workspace upgrades.

[Open the Tidewatch fleet study](http://127.0.0.1:4173/?studio=tidewatch-fleet-study) · [Open on this computer](http://127.0.0.1:4173/?studio=tidewatch-fleet-study) · [Portable scenario and results](output/Tidewatch-fleet-study.json) · [Original roadmap](STK-PARITY.md)

The five constellation milestones and seven follow-up engineering checks have working implementations within the limits below. The original [36 workflow items](STUDIO-IMPLEMENTATION.md) remain individually documented. This record describes tested behavior in Nebula Space Systems. No licensed STK installation or exported STK reference was available for a direct product comparison.

## Try the acceptance mission

From **File → New / Open** choose **Tidewatch fleet study**. The map shows the baseline simulation. Select **Images** to inspect capture times, downlink attempts, partial transfers, arrival times and lost opportunities. Select **Analysis → Parameter study** for the archived alternatives. **Run study** recomputes the six designs on the client. Pin case 2, then select case 1 to see how a design can pass the area objective and exceed the fuel budget. **Open as scenario** makes a separate editable project.

[Baseline map](output/Tidewatch-fleet-map.jpg) · [Image ledger](output/Tidewatch-fleet-ledger.jpg) · [Controls and limits](output/Tidewatch-fleet-plan.jpg) · [Case comparison](output/Tidewatch-fleet-results.jpg)

The example uses three advanced-propagator spacecraft, two impulses per spacecraft, three mounted cameras and a 48-hour window starting December 15, 2026 UTC. I chose Inuvik as the second terminal alongside Wallops and added a 15-minute Wallops reservation to test delayed delivery. The stations, operating constraints and availability are simulated. The deadline is 1,800 seconds from exposure end to receipt of the complete image.

| Area-weighted fraction of the Chesapeake grid | Baseline, 1° | Baseline, 0.5° | Cases 1 and 6, 0.5° |
| --- | ---: | ---: | ---: |
| Geometric opportunity | 100% | 100% | 100% |
| Daylight sensor opportunity | 100% | 100% | 100% |
| Collected | 86.71% | 84.98% | 90.93% |
| Delivered on time | **54.07%** | **48.62%** | **90.93%** |

The 1° baseline produced 29 candidate images. Thirteen were acquired, ten arrived in full and one transferred 2,022,000 bytes before expiry. Five completed images used a later Inuvik contact. A frame shared by multiple cells consumes resources once. The [scheduling policy](DELIVERY.md) is greedy. An independent network implementation reproduced the fixture, including all 11 transfers.

Four of six designs met the limits. Cases 1 and 6 tied at **96.76%** delivered area on the 30-center grid. Their longest first receipt took 721.331 s, they consumed 5.4516 kg across the fleet and their lowest remaining reserve was 15.8948 kg. Case 2 also achieved 96.76% but consumed 7.6077 kg against a 6.1 kg limit. Maximum latency excludes undelivered cells. The [six trials](UNIFIED-STUDY.md) demonstrate a constrained search with a fixed budget. Global optimality and grid convergence remain unproven.

The [resolution replay](validation/tidewatch-resolution.json) held the designs fixed and used 120 centers at 0.5°. At that spacing the baseline delivered 35.68% using 60 s samples, 64.13% using 10 s samples and 48.62% with refined events. Short opportunities and the grouping of overlapping exposure windows affect the schedule. Use refined events and repeat at smaller spacing before relying on a ranking.

## Constellation checklist

| Roadmap item | Evidence and boundary |
| --- | --- |
| 1. Model inputs | [Properties and formulas](MODEL-INPUTS.md) expose units, frame, constraints, availability and uses. [Chrome](tests/model-inputs.browser.mjs) checked a drag-area calculation, edit, undo, redo, export, reimport and study. Frozen or manual views retain their refresh policy. |
| 2. Reusable calculations | [Tests](tests/model-inputs.test.mjs) cover vehicle, boresight and station inputs, compatible substitutions, constraints, maps, chart values, saved display bindings and study results. Rebinding one camera configuration across spacecraft differs from selecting separate mounted instruments. |
| 3. Combined assets | [Coverage rules](COVERAGE-ASSETS.md) support group, chain, sensor and spacecraft membership, distinct vehicles, simultaneous counts, required assets and per-cell diagnostics. [Independent circular geometry](tests/coverage-assets.test.mjs) tested three fields on two vehicles to 2 ms. The [GUI check](tests/coverage-assets.browser.mjs) also reopened a frozen study. |
| 4. Linked collection and delivery | [Scheduling tests](tests/delivery.test.mjs) cover battery, storage, reservations, slew, settling, rates, expiry, delayed reception and partial images. [Studio](tests/tidewatch-fleet.browser.mjs) exercised the editor, map, ledger, CSV and replay. The supported sequence is observation, storage and transfer. |
| 5. One design study | [GUI study](tests/unified-study.browser.mjs) varied fleet altitude, maneuver target, drag coefficient, camera angle and downlink rate, compared an excluded case to a feasible one, promoted the case and reproduced the saved results in a fresh browser. [Both entry points](tests/portable-study.browser.mjs) expose the same baseline and archived cases. |

## Engineering checklist

| Capability | What was checked | Limits that still matter |
| --- | --- | --- |
| [Trajectory design](MISSION-TARGETING.md) | [Competing stops, repeated segments, bounded correction](tests/mission-targeting.test.mjs) and [infeasible diagnostics in Chrome](tests/mission-targeting.browser.mjs). Solved altitude, inclination and local solar time together under two-body, J2 and Advanced. | Eight controls and twelve goals. Events must be bracketed. Local time uses the geometric Sun and instantaneous orbit. |
| [Attitude and sensing](ATTITUDE-HISTORY.md) | [Slew and settling gates](tests/attitude-history.test.mjs), keep-out angles, file playback and [3D status synchronized with timeline](tests/attitude-history.browser.mjs). | Kinematic attitude. Wheel saturation, torque and actuator dynamics remain outside the model. |
| [Objects and environment](GEOGRAPHY.md) | [Route and area reuse](tests/geography.test.mjs), lines, time-varying volumes, frame projections, lunar orbit closure and missing environmental data. [Editor checks](tests/geography.browser.mjs) reopened the definitions. | The main globe and native coverage are Earth-centered. Other-body orbits are two-body calculations. Sourced cloud fraction and terrain inputs require declared validity. The weather overlay cannot supply historical observations. |
| [Communications](DOWNLINK.md) | [Independent pass calculation](tests/downlink.test.mjs) gave 1,823.933891 MB versus 1,823.932672 MB integrated by Studio. [Chrome](tests/downlink.browser.mjs) checked interference causing zero service despite geometric access. | Model assumptions include supplied patterns, losses, weather and modem thresholds. An installed system requires calibration. |
| [RF laboratory](RF-LAB.md) | [Browser](tests/rf-study.browser.mjs) checked the analyzer, reference replay, five power cases, maps, reports and array trade. [Independent Python comparison](validation/RF.md) covered 320 bins, a 120 ms outage and receiver interval edges within 0.9 ms. | The original benchmark covers direct paths and ideal filters. |
| [Shared RF systems and seven-phase acceptance checks](RF-SYSTEM.md) | [GUI replay](tests/rf-equipment.browser.mjs) exercises a shared receiver, filtered interference, three operating cases, observation analysis, a front-end trade and a regenerative chain. [Path checks](tests/rf-environment.test.mjs) include independent ITU-Rpy fixtures. | Synthetic observations, user-supplied masks and hardware data, approximate electronics, atmosphere and resource allocation. Hardware calibration and matched STK comparison remain open. |
| [Scale](COVERAGE-SCALE.md) | [CPU, memory and accuracy benchmarks](validation/coverage-scale.mjs), [cancel, reload and tile reuse](tests/coverage-stream.browser.mjs), [linked Workbench grids](tests/spatial-scale.test.mjs) and [8,192-case study](tests/large-studies.test.mjs). | Up to 256 assets, 512 points or 65,000 grid centers subject to separate work budgets. Native tiles persist locally. Workbench uses bounded session memory. Cache overhead can outweigh cheap sampled runs. |
| [Automation and interchange](ANALYSIS-API.md) | [Commands](examples/tidewatch-commands.json) rebuilt the GUI model from scratch. [Windows and Linux](validation/portable-study.json) matched on the input hash, 18 interval boundaries and 108 comparisons. [Provider and exchange tests](tests/analysis-api.test.mjs) cover additions without core changes. | The Linux virtual machine ran on the same physical host. The API supports bounded expressions, local data and selected orbit and attitude formats. Native STK projects and arbitrary executable plug-ins remain unsupported. |
| [Independent evidence](validation/FLEET.md) | Orekit 13.1.9 comparison of 147 states per frame, six burns, 72 station contacts, 114 camera windows, 80 daylight windows, six grazing passes and six misses. Maximum position difference 3.757 mm. Largest interval edge difference 0.997 ms. [Fixtures](tests/fleet-reference.test.mjs) also cover uncertainty and missing inputs. | Matched-model agreement only. [Precise ephemeris comparisons](validation/FORECAST.md) address flight prediction accuracy separately. More independent contention and mission-class cases would improve confidence. |

## Original Studio acceptance checks

The [workflow review](STK-WORKFLOW-REVIEW.md) defines the ten checks. The [implementation record](STUDIO-IMPLEMENTATION.md) maps the 36 detailed items to their code. The following tests exercise the main workflows in combination.

| Review areas | Regression evidence |
| --- | --- |
| 01–03. Workspace, object tree, properties | [Shell](tests/studio-shell.browser.mjs), [documents and access](tests/architecture.browser.mjs), [library](tests/studio-library.browser.mjs), [settings](tests/studio-style.browser.mjs) |
| 04–05. Providers and Workbench | [Data](tests/studio-data.browser.mjs), [units](tests/studio-units.browser.mjs), [builder](tests/calculation-builder.browser.mjs), [defaults](tests/calculation-defaults.browser.mjs), [reuse](tests/calculation-library.browser.mjs) |
| 06–08. Reports, access and views | [Linked plots and timeline](tests/architecture.browser.mjs), [independent camera panes](tests/studio-scenes.browser.mjs), [duplicate X values and filtered paths](tests/workflow-acceptance.browser.mjs) |
| 09–10. Coverage and studies | [Spatial figures](tests/studio-spatial.browser.mjs), [coverage refinement](tests/coverage-refinement.browser.mjs), [orbit and mask sweep](tests/studio-architecture.test.mjs), [case promotion](tests/lab-trade.browser.mjs), [job restoration](tests/studio-jobs.browser.mjs) |

In Aurora, the contact checks cover a sunlight intersection, 60 s minimum duration, five-second reports, 10° and 20° masks, refined peaks, another vehicle, CSV and reopening saved views. Two chart points at 20.00° selected 08:41:46.757 and 08:47:04.758 UTC separately. The second GUI exercise combined charge below 95% with eclipse. The 15 orbit groups totaled 15,889.565 seconds, matching the timeline. The test verified the restricted path on the map and restoration of the full path and static markers.

## Recheck locally

The regression campaign passed 440 JavaScript tests, 14 Python tests and 40 distinct Chrome workflows after fixes. The launcher and direct link also opened successfully through the home-network address. Both used fresh profiles and loaded the simulated study with analysis uploads blocked.

Run the model suites from the application directory. The browser checks use a local server, clean Chrome profiles and synthetic inputs. See the linked guides for individual test commands, fixture regeneration and tolerances. The commands below select the end-to-end checks.

```sh
node --test tests/*.test.mjs
python -m unittest discover -s tests -p "test*.py"
node tests/architecture.browser.mjs
node tests/workflow-acceptance.browser.mjs
node tests/portable-study.browser.mjs
node tests/unified-study.browser.mjs
node validation/fleet-compare.mjs
node examples/replay-study.mjs --from-commands
```

<details>
<summary>All 40 Chrome workflows checked</summary>

Use `node tests/NAME.browser.mjs` for one entry. The full checks can take several minutes and some regenerate demonstration screenshots.

[architecture](tests/architecture.browser.mjs) · [studio-shell](tests/studio-shell.browser.mjs) · [studio-data](tests/studio-data.browser.mjs) · [studio-scenes](tests/studio-scenes.browser.mjs) · [studio-style](tests/studio-style.browser.mjs)

[studio-spatial](tests/studio-spatial.browser.mjs) · [studio-units](tests/studio-units.browser.mjs) · [studio-library](tests/studio-library.browser.mjs) · [studio-jobs](tests/studio-jobs.browser.mjs) · [calculation-defaults](tests/calculation-defaults.browser.mjs)

[calculation-library](tests/calculation-library.browser.mjs) · [calculation-builder](tests/calculation-builder.browser.mjs) · [coverage-journey](tests/coverage-journey.browser.mjs) · [coverage-refinement](tests/coverage-refinement.browser.mjs) · [workbench](tests/workbench.browser.mjs)

[station-coverage](tests/station-coverage.browser.mjs) · [scenarios](tests/scenarios.browser.mjs) · [studio](tests/studio.browser.mjs) · [lab-trade](tests/lab-trade.browser.mjs) · [coverage-assets](tests/coverage-assets.browser.mjs)

[geography](tests/geography.browser.mjs) · [downlink](tests/downlink.browser.mjs) · [model-inputs](tests/model-inputs.browser.mjs) · [mission-targeting](tests/mission-targeting.browser.mjs) · [attitude-history](tests/attitude-history.browser.mjs)

[unified-study](tests/unified-study.browser.mjs) · [coverage-stream](tests/coverage-stream.browser.mjs) · [atlantic](tests/atlantic.browser.mjs) · [tidewatch-fleet](tests/tidewatch-fleet.browser.mjs) · [tidewatch-advanced](tests/tidewatch-advanced.browser.mjs)

[mission-sequence](tests/mission-sequence.browser.mjs) · [analysis-api](tests/analysis-api.browser.mjs) · [portable-study](tests/portable-study.browser.mjs) · [workflow-acceptance](tests/workflow-acceptance.browser.mjs) · [mission-studio](tests/mission-studio.browser.mjs)

[trade-journey](tests/trade-journey.browser.mjs) · [studies](tests/studies.browser.mjs) · [trades](tests/trades.browser.mjs) · [grid-timeline](tests/grid-timeline.browser.mjs) · [instrument-chain](tests/instrument-chain.browser.mjs)

</details>

## Beyond this roadmap

The next decision is which analysis domain needs operational depth. For Earth imaging, prioritize resolution convergence, independently checked scheduling under contention, measured atmospheric and terrain inputs, calibrated sensor performance and controlled comparisons with licensed reference exports. Other substantial projects include navigation accuracy, conjunction assessment, aircraft and maritime dynamics, full non-Earth mission design and broader file interchange. Each needs its own reference cases and acceptance thresholds.
