# Nebula Space Systems mission engineering roadmap

16 December 2026 · Planning review · [Sortable backlog](MISSION-ENGINEERING-BACKLOG.csv)

This document preserves the original planning review. For the subsequent browser implementation, see the [working exercise](MISSION-ENGINEERING.md) and [status of each backlog item](MISSION-ENGINEERING-STATUS.md).

**Start by making one spacecraft behave consistently across the existing tools.** A design decision should be traceable from a user need to a physical installation, an executed mission, a delivered result and the evidence behind the margin. Keep Live Explorer independent. Make these capabilities available inside Studio with GUI editors, reusable analyses, exports and local browser computation.

## What the audit found

| Evidence in this project | Why it changes the priority |
|---|---|
| [Tidewatch](PROJECT-GUIDE.md) found 100% opportunity, 84.98% photographed and 48.62% delivered on time in one fleet study. | Coverage alone can select the wrong design. Define the product and deadline before ranking spacecraft. |
| [Meridian](MERIDIAN.md) recovered uninterrupted fixes by adding a second antenna in a four-hour synthetic Sun-pointing run. | That trade still needs mass, power, heat, calibration, timing, processing and delivery costs before it supports a hardware choice. |
| [Spacecraft systems](SPACECRAFT-SYSTEMS.md) simulates physical power, attitude, thermal and fuel state. Mission replay preserves the original thrust even during a power shortfall. [Delivery](public/delivery.mjs#L142) uses its own constant recharge model. [RF allocation](RF-OPERATIONS.md) has separate energy and storage limits. | Keep quick planning assumptions explicit. A coupled run needs one authoritative state for each shared resource. |
| [PNT](PNT.md) can copy an oscillator specification into RF, producing a separate random realization. [Time transfer](PNT-TRANSFER.md) assumes the timestamps are immediately available at final reception. | A precision timing budget must follow the actual clock, antenna, link, packets and correction history. Two identical clock models can represent separate devices. |
| [RF](RF-SYSTEM.md) already supports antennas, interference, electronics, spectra, receiver allocation, observations and trades. [Detection and false alarms](public/rf-operations-model.mjs#L488) are configurable probabilities. The I/Q example is a test tone. | The next question is whether simulated or measured receiver performance supports the assumptions behind a mission trade. |
| [Orbit fitting](ESTIMATION.md) uses positions. [GNSS](PNT-GNSS.md) solves sampled code and rate measurements. [Receiver observations](RF-OPERATIONS.md) include differences for simulated sources. | Establish a shared measurement model and uncertainty treatment before building multi-receiver estimation. |
| [Validation](VALIDATION-DASHBOARD.md) replays fixed reference cases. [Versioned projects](PROJECT-LIBRARY.md) depend on separately retained external inputs. | Reproducing a benchmark and verifying a specific mission requirement require separate evidence. |

This review uses local implementation, documentation and recorded experiments. Existing case numbers are historical results with their original assumptions. No new simulation campaign or compliance assessment was performed for this roadmap.

## What to build first

Use one end-to-end example to decide which features deserve greater fidelity. Extend **Meridian** with the **Aurora** spacecraft model, **Sable** simulated calibration beacons and **Tidewatch** delivery tracking. The following is a proposed acceptance exercise.

1. **Define the service.** A requested observation must arrive before its deadline and satisfy its timing and quality limits. Keep the population of requests fixed across designs. Show both the fraction of requests that pass and the quality distribution among the successful deliveries.
2. **Build the minimum shared model.** Install one battery, panel, clock, GNSS receiver, RF payload, recorder and downlink on the same spacecraft. Link one requirement to a verified output with a source revision. Reuse current models wherever they suffice.
3. **Run nominal and stressed cases.** Compare the existing single and dual antenna options. Add a moving panel, eclipse, clock holdover and a missed ground contact one at a time. Rerun the combined case. Show when each device is powered, what it measures, which bytes fit and why each job succeeds or fails.
4. **Explain the decision.** From a failed requirement, jump to its exact event, plot resources and uncertainty, show the 3D attitude, inspect the contributing measurements and change one design input. A new clock or recorder may be more valuable than another antenna. Choose only after the comparison.
5. **Verify independently.** Reconcile energy, propellant and bytes. Check event boundaries with smaller steps, compare against independent references, and rerun with withheld calibration data. Confirm that a previous result becomes stale after a relevant edit. Export the comparison with inputs, assumptions, margins and unresolved issues.

The first release needs a narrow implementation of **01–07, 09–10 and 16**. It can use a simple quality score and existing synthetic observations. It need not wait for waveform simulation, advanced orbit determination or a new optimizer.

## Where the tools should live

| Studio workspace | User action |
|---|---|
| Mission | Define needs, scenarios, mission phases, operating modes, requirements, allocations and verification methods. |
| Spacecraft | Assemble parts, place them in 3D, connect ports, declare which hardware is shared and inspect budgets by mode. |
| Operations | Edit commands and constraints. Overlay the planned timeline, achieved state and onboard estimates. Show the reason for rejected work. |
| Analysis Workbench | Choose a quantity, event, observation, product or requirement. Use it in a graph, map, report, estimator or trade through the same selector. |
| Verification | Compare baselines, inspect margins and confidence, review evidence and unresolved assumptions, and export the design review package. |

Keep specialist editors under the relevant objects. A receiver can own a calibration and point to a shared clock. A coverage definition can count any qualifying product. Users should be able to replace the RF payload with a camera without rebuilding the scheduler or requirements.

## Prioritized backlog

**Connect** joins capabilities that currently keep separate state. **Extend** adds depth to an existing feature. **Build** introduces a missing general workflow. Dependencies refer to the minimum useful part of the listed items. Numbering identifies work and does not imply a fixed development schedule. Each linked file is the starting point for the work.

### Shared mission model

First priority for every mission type. Reuse the existing object graph, quantity explorer, reports, event timing and worker infrastructure.

#### M01 · Requirements and mission outcomes

Extend · [Current foundation](PNT.md)

Record stakeholder need, operational scenario, parent, owner, allocation, quantity, units, statistic, applicable population, limit, waiver and verification method.

**Acceptance check** — A 95th-percentile timing requirement passes on valid samples while a separate availability requirement fails. Missing data cannot turn either green.

#### M02 · Spacecraft product tree and interfaces

Connect · [Current foundation](COMPONENTS.md)

Give each installed part a unique identity and a versioned library definition. Connect mechanical, electrical, thermal, data, timing and RF ports. Save interface agreements and show incompatibilities.

**Acceptance check** — Install two receivers of one type. Change one serial calibration without changing its twin. Catch a missing clock, incompatible bus and duplicate power load.

#### M03 · Common geometry and moving parts

Connect · [Current foundation](PNT-POSE.md) · Depends on M02

Use a frame tree with units, mounts, articulation, mass properties and selectable physical surfaces. Reuse transforms across graphics, power, attitude, sensors, GNSS and RF. Keep visual scale independent.

**Acceptance check** — Turn one hinged panel. Its shadow, generation, inertia, blockage and rendered pose change together. A zero-angle case reproduces the fixed installation.

#### M04 · Mission phases and operating modes

Connect · [Current foundation](SCHEDULING.md) · Depends on M02

Add a graphical state machine with entry conditions, commands, minimum durations, concurrency, transition delays, hysteresis, overrides and failure recovery. Track requested, achieved and estimated states separately.

**Acceptance check** — Force a low-charge event during an observation. Trace the exact transition, cancelled work, recovery and resume time, including simultaneous events.

#### M05 · Shared flight and resource simulation

Connect · [Current foundation](SPACECRAFT-SYSTEMS.md) · Depends on M03, M04

Use one time history per physical battery, heater, recorder, processor, propellant tank, actuator and radio. Exchange achieved thrust and attitude with the orbit and operations solvers. Keep a clearly labeled quick planning mode.

**Acceptance check** — In eclipse, limit available power. Verify no solar recharge in full shadow, energy and fuel closure, reduced impulse when appropriate and updated downstream contacts.

#### M06 · Technical budgets and margins

Build · [Current foundation](MODEL-INPUTS.md) · Depends on M01, M02

Roll up current best estimates, allocated limits, growth, reserve and uncertainty for mass, center of mass, inertia, power, energy, heat, pointing, data, processing, timing, link margin and propellant by mode and mission phase.

**Acceptance check** — Show launch, nominal, peak, contingency and end-of-life budgets. Navigate from a negative margin to its contributors without counting shared equipment twice.

#### M07 · Configuration, evidence and review

Extend · [Current foundation](VALIDATION-DASHBOARD.md) · Depends on M01, M02

Add semantic revision diffs, impact analysis, immutable run manifests, checksums for inputs, model versions, seeds and solver settings. Connect mission requirements to analysis, inspection, test and demonstration evidence.

**Acceptance check** — Edit one antenna. Only dependent evidence becomes stale. Open a frozen baseline in another browser, replay its references and produce a traceability matrix.

#### M08 · Client-side scaling and model reuse

Extend · [Current foundation](COMPUTE.md) · Depends on M02

Make long cases resumable in chunks with saved solver state, event boundaries, deterministic random streams, local out-of-core storage and bounded memory. Publish typed model inputs and outputs to the GUI, workers and scripting interface.

**Acceptance check** — Interrupt a long multi-spacecraft study during a contact. Resume offline, compare with uninterrupted results, measure peak memory and verify zero analysis uploads.

### Navigation, RF and SIGINT simulation

Start shared clocks and observations alongside the foundation. Keep three selectable levels of detail for the payload. Use fast link statistics for broad sweeps, timestamped observation events for mission studies, and short synthetic or authorized bench sample windows for receiver validation. Every level should publish the same product and resource fields.

#### M09 · Shared clocks and timing distribution

Connect · [Current foundation](PNT-TRANSFER.md) · Depends on M02, M04

Model physical oscillators, disciplined time, derived sample clocks and distribution paths. Expose temperature dependence, correlation, calibration, drift, holdover and steering. Couple time transfer to actual path availability, packet queues and latency.

**Acceptance check** — Inject a clock step once. Affected GNSS, receiver and product timestamps agree on the event. Independent clocks stay unchanged. A lost packet cannot correct the clock.

#### M10 · Measurement records and calibration

Connect · [Current foundation](RF-OPERATIONS.md) · Depends on M02, M09

Give observations separate sample, receipt and processing times, device and frame IDs, uncertainties, cross-correlations, flags, calibration revision and lineage. Separate simulated truth from estimator inputs.

**Acceptance check** — Replay with truth hidden. Results stay identical until the scoring step. A missing attitude or expired calibration produces an explicit quality flag.

#### M11 · Navigation, orbit and attitude estimation

Extend · [Current foundation](ESTIMATION.md) · Depends on M10

Add batch and sequential filters, smoothing, process noise, biases, residual checks and integrity monitoring. Combine range, Doppler, angles, GNSS and inertial measurements. Add precise GNSS products, carrier phase and multi-constellation options as needed.

**Acceptance check** — On held-out trajectories compare predicted confidence bounds with actual errors through outages, biased measurements and reacquisition. Replaying future data cannot change an earlier online solution.

#### M12 · Signal scenes and RF payload definitions

Extend · [Current foundation](RF-SYSTEM.md) · Depends on M02, M03

Represent synthetic signal families, activity histories, independent and common errors, background occupancy, overlapping sources and configurable payload processing modes. Keep truth labels available only for scoring.

**Acceptance check** — Repeat a seeded scene with overlapping fictional beacons, intermittent activity and quiet intervals. Verify expected units, times, powers and repeatability.

#### M13 · Receiver and waveform laboratory

Extend · [Current foundation](RF-ELECTRONICS.md) · Depends on M09, M12

Keep fast link and spectrum models for mission sweeps. Add optional short windows of complex samples, measured front-end and installed-array calibration, group delay, phase noise, channel correlation, quantization, clipping and temperature effects.

**Acceptance check** — For a controlled laboratory fixture, compare integrated spectrum, sample power, delay, distortion and noise with held-out reference values. Round-trip samples and metadata through SigMF.

#### M14 · Detection and signal characterization

Extend · [Current foundation](RF-OPERATIONS.md) · Depends on M10, M12

Support either declared performance curves or measured outcomes from synthetic and authorized laboratory samples. Represent signal descriptors, event association across receivers, class confidence, ambiguity, unknown classes and processing cost.

**Acceptance check** — Run a blind labeled test with quiet periods, overlaps and unseen classes. Report false alarms per hour, missed events, association errors, confusion matrix, confidence calibration and latency.

#### M15 · Multi-receiver estimation and observability

Build · [Current foundation](PNT.md) · Depends on M10, M11, M14

For simulated or authorized reference beacons, compare time and frequency differences of arrival (TDOA and FDOA) and angle observations. Account for orbit, clock, attitude, calibration and common errors. Report ambiguity and uncertainty regions over time.

**Acceptance check** — Withhold known beacon locations until scoring. Report availability, bias, error percentiles and empirical containment of stated confidence regions. A degenerate geometry must report an unresolved result.

#### M16 · Payload products and mission utility

Connect · [Current foundation](DELIVERY.md) · Depends on M01, M05, M10

Define any product by required inputs, valid quality, size, processing work, retention policy, delivery destination and deadline. Track raw data, features, estimates and reports separately. Support partial transfer and provenance.

**Acceptance check** — Follow one product from observation to receipt. Reconcile bytes, energy and compute time. A late, invalid or missing product cannot disappear from the requested population.

#### M17 · RF and SIGINT mission trade studies

Connect · [Current foundation](UNIFIED-STUDY.md) · Depends on M06, M09, M15, M16

Compare designs on usable observation coverage, delivered accuracy, freshness, continuity, false reports, resource cost and confidence. Include marginal value of an added satellite, antenna, channel or better clock.

**Acceptance check** — Use identical trials to compare clock, antenna and recorder alternatives. Show why better reception can leave on-time, quality-qualified delivery unchanged.

### Subsystems, operations and robustness

Choose the next model by the uncertainty most likely to change the design decision. Start uncertainty, budgets and failure cases early, then add detail where the existing approximations matter.

#### M18 · Attitude determination and control

Extend · [Current foundation](SPACECRAFT-SYSTEMS.md) · Depends on M03, M05, M10

Add gyro, star tracker, Sun sensor and magnetometer errors, estimator feedback, wheel geometry, momentum unloading, actuator failure, flexible jitter and sensor alignment budgets.

**Acceptance check** — Run a slew with one degraded wheel and a star tracker outage. Compare commanded, achieved and estimated boresight, settling time and payload quality.

#### M19 · Electrical power and thermal design

Extend · [Current foundation](SPACECRAFT-SYSTEMS.md) · Depends on M03, M05, M06

Support configurable circuits, voltage and current limits, inrush, converters, battery curves and degradation. Add thermal node networks, radiator views, eclipses, heater logic and component temperature limits.

**Acceptance check** — Reproduce measured or independently solved hot and cold cases. Explain a peak-current failure even when orbit-average energy has positive margin.

#### M20 · Propulsion and trajectory design

Extend · [Current foundation](MISSION-SEQUENCE.md) · Depends on M05, M06

Add tank and feed states, power-limited electric propulsion, finite-thrust steering histories, stationkeeping, injection dispersion, maneuver uncertainty and reserve planning.

**Acceptance check** — Reconcile trajectory, tank mass, impulse, power and heat over a multi-orbit transfer. Cross-check against an independent trajectory solution and halve the integration step.

#### M21 · Structures, mechanisms and integration

Build · [Current foundation](SPACECRAFT-SYSTEMS.md) · Depends on M02, M03, M06

Add physical envelopes, deployment sweeps, clearance, alignment tolerances, launch loads, modal and vibration response imports, harness estimates, electromagnetic compatibility and test limits. Link detailed external analyses to the installed parts.

**Acceptance check** — Find a panel collision, trace a vibration-induced pointing error and flag a revised component whose qualification evidence no longer covers its loads.

#### M22 · Environment, radiation and design life

Extend · [Current foundation](RADIATION-EFFECTS.md) · Depends on M03, M06, M19

Tie dose, displacement damage, single-event rates and shielding to actual part locations and histories. Include charging, atomic oxygen, contamination, micrometeoroids, debris and end-of-life performance. Track provenance and applicability of each model.

**Acceptance check** — Compare two shielding and orbit options on mass, dose, upset rate, degraded power and mission availability. Verify a held-out device response and mark missing data unknown.

#### M23 · Instrument performance and other payloads

Extend · [Current foundation](INSTRUMENTS.md) · Depends on M03, M16, M18

Add optical resolution, radiometry, lighting, noise, blur, motion smear, pointing uncertainty and georegistration. Allow user-defined scientific instrument response functions, calibration cycles and quality metrics.

**Acceptance check** — Give two cameras identical access with different exposure or jitter. Only products meeting the same quality rule count toward completed coverage.

#### M24 · Avionics, software and onboard processing

Build · [Current foundation](SCHEDULING.md) · Depends on M04, M05, M16

Model task periods, deadlines, processor and memory budgets, buses, buffering, storage wear, compression, time tagging, watchdogs and reset behavior. Allow recorded software traces.

**Acceptance check** — Overload the processor during acquisition. Reproduce dropped work, backlog, recovery, energy use and product latency against a known event trace.

#### M25 · Fleet operations, networks and ground segment

Connect · [Current foundation](DOWNLINK.md) · Depends on M04, M05, M16

Unify planning with execution. Add compatible concurrent tasks, precedence, priority and interruption rules, station resources, crosslink routing, store-and-forward queues, weather, ground processing and replanning.

**Acceptance check** — Cancel a booked contact mid-transfer. Replan the remaining bytes across a relay or later station. Verify no double booking or duplicate delivered bytes and explain missed deadlines.

#### M26 · Uncertainty, sensitivity and robust design

Extend · [Current foundation](LAB-TRADES.md) · Depends on M01, M07, M08

Extend paired trials to arbitrary correlated distributions, common and per-unit errors, time-varying disturbances, sensitivities, convergence criteria and uncertainty on joint mission success. Rank feasible alternatives by cost, margin and risk.

**Acceptance check** — Recover a known covariance matrix. Compare rankings under common seeds and fresh seeds. Report confidence intervals and identify which uncertain input could change the decision.

#### M27 · Fault analysis and resilience

Build · [Current foundation](SPACECRAFT-SYSTEMS.md) · Depends on M04, M05, M07

Link failure modes and effects, fault trees, redundancy, common-cause failures, recovery policies and degraded modes to events. Separate validated rates from hypothetical faults.

**Acceptance check** — Lose a wheel, miss a pass and separately fail a shared clock. Show which redundancies survive and measure lost service, recovery time and residual risk.

### Lifecycle, integration and mission expansion

Bring cost, risk and review fields into the first requirements and budget editors. Expand them into dedicated workflows as users need them. Non-Earth missions are optional.

#### M28 · Flight software and mission rehearsal

Build · [Current foundation](VALIDATION-DASHBOARD.md) · Depends on M04, M07, M24, M25

Add simulated telemetry, command and event dictionaries, procedure timelines, onboard autonomy, ground operator views and software-in-the-loop replay. Allow bench trace imports without needing live hardware.

**Acceptance check** — Run commissioning, an anomaly and safe-mode recovery against synthetic telemetry. Compare expected versus observed events and attach the replay to the test record.

#### M29 · Lifecycle, conjunctions and fleet maintenance

Extend · [Current foundation](ESTIMATION.md) · Depends on M11, M20, M26

Support relative motion, formation maintenance, deployment and replenishment, orbit lifetime, disposal reserves and conjunction screening with explicit covariance quality. Separate screening results from decision-grade evidence.

**Acceptance check** — Replay a published conjunction test and compare closest approach and uncertainty. If covariance is missing, withhold probability claims. Examine end-of-life reserve across uncertain drag histories.

#### M30 · Program planning, cost and risk

Build · [Current foundation](PROJECT-LIBRARY.md) · Depends on M01, M02, M06, M07

Tie recurring and nonrecurring cost, supplier lead times, maturity, work packages, schedule dependencies, risks, mitigations and verification readiness to hardware alternatives.

**Acceptance check** — Compare one high-performance vehicle with a smaller fleet at identical service goals. Show launch, replacements, ground operations, schedule uncertainty and open risks.

#### M31 · Interchange and multi-user reviews

Extend · [Current foundation](PROJECT-LIBRARY.md) · Depends on M02, M07

Connect requirement and architecture exchange, tracking and conjunction messages, ephemeris covariance, test data, CAD and engineering tools. Add field-level merge, review comments and redacted packages with external dependency checks.

**Acceptance check** — Round-trip declared units, frame, time scale, IDs and uncertainty. Flag unsupported fields and conflicting edits. Verify that a sanitized export omits private data and reports what was removed.

#### M32 · Beyond Earth orbit

Extend · [Current foundation](GEOGRAPHY.md) · Depends on M03, M08, M20

When needed, extend non-Earth two-body geometry to multi-body propagation, body-fixed frames, terrain, illumination, communications delays, lunar coverage and cislunar navigation.

**Acceptance check** — Cross-check a lunar reference trajectory, eclipse and station contact against an independent ephemeris before reusing any Earth-based coverage metric.

## Acceptance rules for every capability

- **GUI and composability.** Every material assumption is inspectable, editable, documented with units, usable in a trade, and recoverable from a saved project. Show which choices are fixed inputs, live references, estimated values or snapshot data. Keep the scripting and GUI representations consistent.
- **Computational scope.** Run analyses in browser workers. Use WebAssembly after profiling, decimate only display output, stream long histories and preserve events at chunk boundaries. Keep fast and coupled runs visibly distinct. Support cancel, resume and local replay with inputs pinned. Test offline and inspect network traffic for analysis uploads.
- **Validity.** Report failed, unavailable, stale and waived separately. Define whether denominators count requests, elapsed time, samples, area or trials. Include every eligible request in the overall success rate. Report missing references and the range over which each model was checked.
- **Evidence.** Test analytic cases and conservation, compare with independent implementations, and separately test physical prediction on held-out data. Record the uncertainty of the reference. Use actual component measurements before making hardware-specific accuracy claims. [Meridian](MERIDIAN.md) is an example of numerical validation with shared synthetic inputs.
- **Independent checks in the right place.** External tools may supply frozen reference files for development. Production scenarios should run locally with no external analysis service. Native AE9/AP9 remains dependent on obtaining appropriate model access and usage permissions. [Current environment import and port status](RADIATION-EPHEMERIS.md).

## Engineering references

- Structure allocations and verification records around the examples in the [NASA Systems Engineering Handbook, appendices D and E](https://www.nasa.gov/reference/system-engineering-handbook-appendix/). For ownership, interfaces and technical budget reports, use the corresponding annexes in [ECSS system engineering general requirements](https://ecss.nl/standard/ecss-e-st-10c-rev-1-system-engineering-general-requirements-15-february-2017/).
- Define the intended use and evidence needed for each model using [NASA's Standard for Models and Simulations](https://standards.nasa.gov/standard/NASA/NASA-STD-7009). These references guide the proposed design. Formal compliance would require a separate assessment.
- Compare coupled dynamics and control examples against [Basilisk](https://avslab.github.io/basilisk/examples/index.html). Use [NASA's small satellite simulator](https://software.nasa.gov/software/GSC-17737-1) as a reference for software rehearsal, and [NASA's ground data systems and mission operations survey](https://www.nasa.gov/smallsat-institute/sst-soa/ground-data-systems-and-mission-operations/) for the ground workflow.
- Use the [SigMF specification](https://sigmf.org/) for complex sample files and metadata. Select and test explicit message versions and supported fields from the [CCSDS publications catalog](https://ccsds.org/publications/allpubs/) for mission interchange.
