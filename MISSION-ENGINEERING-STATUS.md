# Mission engineering implementation checklist · first ten phases

**Historical snapshot.** See the [current twelve-phase checklist](MERIDIAN-SYSTEMS.md) and the [updated Meridian results](MISSION-ENGINEERING.md). The later revision adds mandatory engineering checks, a coupled fleet option, advanced dynamics, batch recovery and other capabilities listed here as follow-up work.

[Open the example](http://127.0.0.1:4173/?studio=integrated) · [Guide and results](MISSION-ENGINEERING.md) · [Original backlog](MISSION-ENGINEERING-BACKLOG.csv) · [Original acceptance exercises](MISSION-ENGINEERING-ROADMAP.md)

This review separates the working scope of the ten phases from the broader roadmap. Each row has a usable implementation and a remaining acceptance test or extension. No row claims flight qualification, standards compliance or complete equivalence to another engineering suite.

## 1 · Requirements, budgets and configuration

[Program tests](tests/engineering-program.test.mjs) · [Revision evidence](output/Engineering/meridian-redesign-review.json)

| ID | Implemented | Remaining work |
|---|---|---|
| M01 | Parent, owner, allocation, method, time and mode windows, statistics, evidence, waivers and missing-value states | Formally link multi-level stakeholder needs to multiple analyses and evidence documents |
| M06 | Growth, reserve, uncertainty and direct configuration limits for resource budgets | Allocate roll-ups between subsystems with shared uncertainty and sign-off |
| M07 | Input and metric digests, affected requirements, immutable baseline copies, change list, stale external evidence | Pin all external model data and executable builds for long-term archival replay |

## 2 · Physical installation

[Installation checks](tests/engineering-qualification.test.mjs) · [Vehicle checks](tests/engineering-vehicle.test.mjs) · [Rendered geometry](output/Engineering/geometry.png)

| ID | Implemented | Remaining work |
|---|---|---|
| M02 | Installed IDs, replaceable loads, spares, power rails, thermal links and pairing of specific interfaces | Versioned vendor part library with general typed ports and per-serial calibration |
| M03 | Body geometry, hinged panel, inertia, shadows, antenna blockage and time-dependent pose preview | General joint and frame tree with the same calibrated geometry for every sensor and the large globe model |
| M21 | Deployment sweep, obstacle checks, lumped loads, modal response, mounting stress and interference margins | Import CAD, measured transfer functions and structural test data. Predict flexible motion and contact dynamics |

## 3 · Coupled flight

[Flight and resource tests](tests/engineering-mission.test.mjs) · [Independent reconstruction](validation/engineering-independent.py)

| ID | Implemented | Remaining work |
|---|---|---|
| M04 | Ordered mode table, dwell, overrides, hysteresis, faults and achieved event log | Graphical statechart editor and concurrency across independent state machines |
| M05 | Shared battery, thermal, fuel, bus, CPU, link and data histories. Achieved thrust modifies the trajectory | Bring standalone quick planners under the same state model when high fidelity is selected |
| M18 | Single-axis controller with wheel, gyro, tracker, pointing error and faults | Three-axis rigid-body dynamics, vector sensing, momentum unloading and measured control disturbances |
| M19 | Solar incidence, occlusion, finite electrical capacity, load priority and connected thermal nodes | Calibrate cell aging, battery chemistry, thermal contacts and surface properties against physical data |
| M20 | Finite burn windows, propellant limits, differential gravity and export of achieved state | Reintegrate the full selected force model after every maneuver and validate long-arc targeting |

## 4 · Time and navigation

[Navigation regression tests](tests/engineering-navigation.test.mjs) · [Signals and timing guide](ENGINEERING-SIGNALS.md)

| ID | Implemented | Remaining work |
|---|---|---|
| M09 | Shared oscillator, drift and thermal response, GNSS steering, packet latency, holdover and injected phase steps | Multi-clock distribution network and timestamp exchange through each real transport queue |
| M10 | Tagged synthetic observations, quality flags, clock uncertainty and labeled bench CSV | Reusable measurement archive with full covariance, device history and calibration validity periods |
| M11 | Nine-state orbital filter, rejection and reacquisition, integrity scoring, bounded smoothing and optional maneuver telemetry | Raw carrier phase, multi-constellation and inertial fusion, plus independent held-out flight data |

## 5 · Payloads and controlled signals

[Payload tests](tests/engineering-signals.test.mjs) · [Numerical reference](validation/engineering-signals-reference.py)

| ID | Implemented | Remaining work |
|---|---|---|
| M12 | Fictional beacons, occupancy, interference power, activity, noise and overlap experiments | Validate a broader set of calibrated multi-source bench conditions |
| M13 | Configurable complex samples, quantization, clipping, noise and SigMF output | Measured front-end transfer functions and full metadata import round trip |
| M14 | Synthetic and imported labeled calibration windows, held-out classification, ambiguity and confusion matrix | Independent held-out laboratory data over receiver operating conditions |
| M15 | Virtual local planar calibration geometry with error trials and independent numerical fits | Replace the separate virtual geometry with synchronized known calibration trajectories. Validate covariance on held-out truth |
| M16 | End-to-end request, capture, quality, processing, storage, receipt, reason and deadline accounting | Generalize to custom multi-stage products, value decay and repeated visits |
| M23 | Radio, optical and science branches share resources and delivery accounting | Instrument-specific calibrated responses and independently validated observation quality |

## 6 · Onboard software and rehearsal

[Task and procedure model](public/engineering-avionics.mjs) · [Fault and replay tests](tests/engineering-mission.test.mjs)

| ID | Implemented | Remaining work |
|---|---|---|
| M24 | Fixed-priority CPU tasks, bus throughput, memory, watchdog, reset and recovery | Measured timing traces, per-core execution, interrupt handling and protocol simulation |
| M28 | Telemetry-conditional actions, alarms, procedure checks and imported CSV tolerances | Flight binary execution, device emulation and hardware-in-the-loop tests |

## 7 · Fleet and ground segment

[Fleet tests](tests/engineering-fleet.test.mjs) · [Terminal study](output/Engineering/shared-terminals.csv)

| ID | Implemented | Remaining work |
|---|---|---|
| M25 | Shared terminals, queues, preemption, handovers, outage overrides, relay buffers and recorder limits | Feed ground contention back into attitude, energy and thermal state. Support different vehicle designs within one fleet and arbitrary routing |

## 8 · Design trades and resilience

[Paired draws](output/Engineering/paired-trials.csv) · [Numerical cases](output/Engineering/mission-comparison.csv)

| ID | Implemented | Remaining work |
|---|---|---|
| M17 | Grouped changes across payload, clocks, service criteria, processing and shared ground resources | Validate modeled costs and service limits with measured component alternatives |
| M26 | Bounded grid and Latin hypercube designs, paired uncertainty draws, grouped random factors, correlations, Wilson intervals and Pareto flags | Assess convergence, interaction effects, rare-event uncertainty and optimization under validated constraints |
| M27 | Component and rail outages, resets, contact interruption, clock faults, standby units and lifetime sampling | Common-cause event dependencies, repair and formally reviewed failure trees |

## 9 · Environment, lifetime and program

[Lifecycle and screening scope](ENGINEERING-PROGRAM.md) · [Physical assumptions](ENGINEERING-VEHICLE.md)

| ID | Implemented | Remaining work |
|---|---|---|
| M22 | Exposure histories, shielding response inputs, six directions, degradation, component dose limits and service age | Connect measured radiation environments, validated transport and device testing. Zero dose is the default assumption |
| M29 | Simplified decay and disposal, reserve, encounter-plane probability and replacement assumptions | Validated covariance propagation, catalog conjunction screening, reentry and fleet replenishment scheduling |
| M30 | Cost, activity dependencies, schedule estimates, reliability, common-cause risk allowance and mitigations | Actual quotes and lead times, resource leveling and coupled cost and schedule uncertainty |
| M32 | Separate circular lunar geometry and illumination screen | Independent reference ephemerides and multi-body trajectory, terrain, communication and navigation validation |

## 10 · Browser execution and exchange

[Chrome workflow](tests/engineering.browser.mjs) · [Scenario round trips](validation/engineering-release.mjs)

| ID | Implemented | Remaining work |
|---|---|---|
| M08 | Client worker, cancel, single-run checkpoint, local resume, retained-sample controls and Workbench publication | Stream complete histories to bounded local storage and resume interrupted trade batches |
| M31 | Scenario, definition, full and redacted review packages, program merge conflicts, formatted tables, SigMF and telemetry exchange | External architecture and requirements interchange, schema negotiation and real-time multi-user review |

## Decisions to make before relying on a result

- [ ] Scope the service denominator, sampling step and allowed missing data. Rerun edge cases with a smaller step.
- [ ] Replace placeholder hardware, ground capacity, clock, calibration, exposure, duty cycle and cost assumptions.
- [ ] Add all critical installation checks as explicit requirements. Review the output for unknown, stale, waived and failed evidence.
- [ ] Check correlated uncertainties, common failures and sensitivity to service delays. Add more trials until intervals support the decision.
- [ ] Verify the accepted configuration against independent measurements with stated uncertainty. Archive the full private evidence package and model versions.
