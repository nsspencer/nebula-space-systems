# Meridian systems engineering checklist

[Run the exercise](MISSION-ENGINEERING.md) · [Earlier ten-phase scope](MISSION-ENGINEERING-STATUS.md) · [Packaged studies](output/Meridian-systems.zip)

A checked item has an implementation and a repeatable check in this project. An open item describes what would strengthen the evidence or extend the model. The vehicle, calibration sources, hardware and faults are synthetic. Treat results as preliminary design evidence.

## 1. Decision correctness

- [x] Separate the instantaneous processor peak from work averaged over the step. End processing when the job finishes. Share bus capacity and reserve processor time for flight tasks.
- [x] Preserve verification samples and extrema when thinning plotted history. Exclude failed, missing, stale or waived hard constraints from nominal Pareto eligibility.
- [x] Run 10, 5, 2 and 1 s plus 1-in-100 output. Review [audit rows](output/Engineering/resolution-audit.csv), [consistency tests](tests/engineering-consistency.test.mjs) and [decision tests](tests/engineering-decision.test.mjs).
- [ ] Establish per-metric tolerances for a real mission, especially timing percentiles and short events. A stable delivery count alone cannot verify the full simulation.

## 2. Installed hardware

- [x] Connect the configured navigation antenna layout to mass, position, power rail, thermal node, cost, life and failure assumptions. **Spacecraft → Patch** declares whether the first device is already in the receiver.
- [x] Exercise insertion, removal and repeat assembly. Verify the [installation and calculations tests](tests/engineering-design.test.mjs). Compare Flight against Single patch in [systems studies](output/Engineering/systems-studies.csv).
- [ ] Import surveyed geometry, bus interfaces and qualified vendor data. Existing installations are parameterized components. See [vehicle assumptions](ENGINEERING-VEHICLE.md).

## 3. Translational and rotational dynamics

- [x] Configure the trajectory and projected areas in **Mission → Orbit**. Propagate actual thrust with changing mass, attitude and available power. Retain a reference orbit for comparison and publish the achieved trajectory.
- [x] Check a coast and a variable-mass burn against single-arc runs in [systems tests](tests/engineering-systems.test.mjs). The 2,200 s coast differs by about 0.064 mm between restart and single-arc integrations.
- [ ] Compare synchronized force, area, mass and attitude histories against independent six-degree-of-freedom mission data. Current translation and rotation exchange state at interval boundaries. The single-arc comparison uses the same numerical engine.

## 4. Attitude control

- [x] Configure quaternion dynamics, initial angles, tracker exclusion, gyro limits, wheel capacity, panel motion, moving inertia, torque and thruster position. Review the wheel requirement and the 3D installation.
- [x] Check angular momentum, precession, tracker conditions and the original versus shifted mount. See [attitude methods](ENGINEERING-ATTITUDE.md) and [regressions](tests/engineering-attitude.test.mjs).
- [ ] Correlate wheel unloading, estimator errors and flexible modes against hardware. Rigid bodies and idealized steering remain assumptions.

## 5. Power, heat and environment

- [x] Configure battery degradation, internal resistance, installed loads, shadowed generation, node coupling and environmental heat. Inspect the minimum charge and peak temperature alongside delivered work.
- [x] Calculate shielded dose, refine the step, explicitly apply a rate, reject stale geometry or shielding and restore previous settings on detach. See [dose tests](tests/engineering-radiation.test.mjs) and [application limits](ENGINEERING-RADIATION.md).
- [ ] Correlate cell aging and thermal links. Use representative long exposure histories and detailed shielding before selecting parts. The bridge samples one Studio trajectory at a time.

## 6. Navigation and timing

- [x] Distribute an oscillator through calibrated timing paths. Configure receiver layout, measurement uncertainty, injected faults, monitoring and exclusion, filtering and smoothing.
- [x] Compare monitor and exclude decisions. Check the forecast and reconstruction separately in [navigation tests](tests/engineering-navigation.test.mjs) and [calibration tests](tests/engineering-calibration.test.mjs).
- [ ] Use measured oscillator, antenna and receiver logs to assess residual bias and statistical coverage under representative interference and outages.

## 7. Signal and receiver evidence

- [x] Import antenna gain, delay and uncertainty tables. Fit and test the response on separate data. Preserve the example table and synthetic laboratory workflow.
- [x] Exercise the CSV round trip, receiver timing, sample export and independent numerical fits. See [bench guide](ENGINEERING-SIGNALS.md) and [reference calculation](validation/engineering-signals-reference.py).
- [ ] Replace the synthetic inputs with characterized physical devices for engineering use. The local calibration geometry and idealized signal histories cannot establish operational performance.

## 8. Shared station and fleet simulation

- [x] Select fixed-flight replay or coupled direct-station scheduling, terminal policy, allocation interval, handover, outage, channel count, ground processors and member overrides.
- [x] Feed service grants back into vehicle state. Recompute each member’s checks after ground processing and propagate a failed partner into the fleet verdict. Reproduce checkpoint recovery, delivery changes and a deliberately failed second member. See [fleet checks](output/Engineering/meridian-network-checks.csv).
- [ ] Extend closed-loop scheduling to relays and intersatellite routing. Benchmark larger populations and long horizons. Ground processing is queued after transmission. See [scope](ENGINEERING-FLEET.md).

## 9. Calculations and design search

- [x] Compose telemetry and earlier calculated channels, check units, reduce by elapsed time or extrema and expose summaries as objectives. Withhold summaries if data are missing.
- [x] Run paired draws, grouped changes, sensitivity, confidence bounds and convergence checks. Distinguish the trial pass rate from study eligibility. Inspect [paired results](output/Engineering/paired-summary.csv).
- [ ] Establish realistic joint input distributions and adequate sample sizes for each tail probability. Finite design searches can miss superior designs.

## 10. Requirements and program decisions

- [x] Link requirements, budgets, hardware margins, verification records, failure modes, risks and mitigation. Support hierarchical decisions, waivers, revision checks and change impact.
- [x] Compare the reference, combined and reserved reviews. Inspect missing and changed evidence, budget links, counts-only disclosure and full review checksums. See [program rules](ENGINEERING-PROGRAM.md).
- [ ] Replace assumed failure rates, cost and schedule inputs with project data. Local review labels and hashes do not authenticate reviewers.

## 11. Analyst workflow

- [x] Open distinct flight, station and reference examples. Search for settings, select designs to edit, freeze and restore baselines, inspect violations, filter or sort tables, export results, publish quantities and insert an achieved orbit.
- [x] Use [Chrome automation](tests/engineering.browser.mjs) to run the LAN workflow, import projects, change hardware and calibrations, verify reports and exercise a narrow viewport.
- [ ] Validate the workflow with independent analysts and a wider set of accessibility and device configurations. The installation view shows attitude. Inserting an achieved orbit publishes translational state.

## 12. Browser execution and verification

- [x] Use browser workers for mission and study execution, deterministic trial ordering, configurable parallelism, cancellation and local checkpoints. Require matching inputs before resume. See [batch tests](tests/engineering-batch.test.mjs) and [operating limits](ENGINEERING-BATCH.md).
- [x] Run independent reconstruction of 20 four-hour cases with 640 checks. Separate offline verification scripts from browser mission computation. Replay saved studies after disabling network access in Chrome.
- [ ] Measure peak memory and completion times across larger fleets, longer horizons and low-memory devices. Detailed verification still retains selected full-resolution channels. Browser storage can be evicted.
