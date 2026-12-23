# Attitude program validation

## Independent frames

The offline reference builder in validation/attitude-reference.py runs Orekit through orekit_jpype 13.1.9.1. It samples 12 true anomalies per orbit at 19-day increments beginning 2025-01-01 UTC. Elements are defined in GCRF. The three orbit cases are 7000 km semimajor axis at eccentricity 0.002 and inclination 98°, 42164 km at 0.0001 and 0.02°, and 26560 km at 0.72 and 63.4°. These are independent orientation checks, not propagated mission histories. The app reads no Python output at runtime.

Orekit rotates the position and physical velocity into TEME and independently rotates each local basis axis through GCRF into TEME. tests/attitude-orekit.test.mjs compares all three axes of each frame against the app using the arctangent of cross product magnitude and dot product. Absolute peak errors across all 36 states are in degrees.

| Nebula Space Systems | Orekit reference | Maximum | Tolerance |
| --- | --- | ---: | ---: |
| GCRF | GCRF to TEME | 3.82911e-9 | 1e-5 |
| LVLH | LVLH_CCSDS | 2.64932e-14 | 1e-9 |
| RIC | QSW | 4.48549e-14 | 1e-9 |
| VNB | VNC | 2.86414e-14 | 1e-9 |

The locally installed JDK was at C:\Program Files\Java\jdk-17.0.2. To rebuild with the local Orekit cache run the following from the workspace.

```powershell
$env:JAVA_HOME='C:\Program Files\Java\jdk-17.0.2'
python validation/attitude-reference.py
node --test tests/attitude-orekit.test.mjs
```

## Numerical and integration tests

- tests/attitude-program.test.mjs checks nonstandard body axes, RA/Dec, sorted fractional-time transitions, deterministic reverse queries, telemetry, Workbench, private exports, public redaction, reciprocal pointing, moving routes and CSV row continuity.
- A coarse 13-second rate-limited integration with a 90° command step at umbra entry previously risked slewing early. The solver now compares rule identity and refines detected switches. The regression requires no pre-entry rotation and 89° remaining at one second after entry for a 1°/s bound, within 0.002°. It uses the same illumination model as the app. It is not an independent eclipse timestamp comparison.
- tests/pnt-pose.test.mjs checks the receiver deck derivative on both sides of a 90° switch. tests/vehicle-systems.test.mjs checks the controller initializes on the measured bus instead of the nominal Sun law. A propulsion sequence remains an independent input.

## Browser campaign

tests/attitude-missions.browser.mjs drives a blank Studio scenario with three new spacecraft. It exports 6 h at 5 s cadence for each and checks all 12,963 quaternions have unit norm within 1e-10. The LEO imager uses nadir and velocity, the geosynchronous relay uses LVLH, and the high ellipse uses 3°/s spin, 25° cone and 0.1°/s precession. This verifies GUI creation, sampling and export. Independent dynamics and pointing accuracy for these missions remain open.

The same headless Chromium run sampled a separate 530 km, 53° spacecraft every second over two hours. A sunlight rule tracks the Sun and defaults to LVLH in shadow. The limited case used 2°/s, 0.5°/s² and a 1 s integration step. Times include the first attitude query and exclude graphics and file I/O.

| Mode | Valid samples | Forward elapsed | Last 500 in reverse |
| --- | ---: | ---: | ---: |
| Ideal | 7201 | 43.7 ms | 1.8 ms |
| Limited | 7201 | 91.6 ms | 2.9 ms |

These are single-run timings on this host. No hardware or large constellation performance claim follows. Raw outputs are in output/Attitude-program/attitude-missions. Set ORBITAL_TEST_OUTPUT to a writable output directory before running the browser scripts.

Also passed the attitude-program browser workflow using RA/Dec, eclipse spin, a station target and an estimated AEM download. The attitude-history, vehicle-systems, orbit-preview, rf-antenna, workspace and analysis-api browser workflows passed during development. An initial mission test addressed the wrong spacecraft name control. After correcting the selector all three exports passed.

## Boundaries

No executable STK comparison was performed. The frame results do not certify all STK profiles, Earth orientation, target feasibility, keep-out planning, full-orbit estimator accuracy or closed-loop fidelity. For the pending acceptance checks see ATTITUDE-ROADMAP.md.

## Paired browser download verification

The attitude-program browser workflow saves the estimated history in CSV and CCSDS AEM at 60 s spacing. The independent reader in validation/attitude-download.py uses Orekit to parse the AEM segment, matches every timestamp against its CSV counterpart and measures rotation distance. All 1,441 rows matched, with maximum time difference 0 s and maximum angular difference 0° as reported by the reader. Both tolerances are 1e-9 in the respective units. This checks exchange fidelity. It does not measure the accuracy of the estimator. See output/Attitude-program/attitude-program/orekit-check.json.

The full suite initially found a difference of about 7e-15 dB-Hz in one Meridian reception summary between the explicit LVLH receiver and the same Studio spacecraft. Both now derive the commanded axes in TEME before the deck and Earth-fixed transforms. The unchanged strict equality test in tests/meridian.test.mjs and tests/pnt-pose.test.mjs passed after the correction.

## Pointing schedules

The scheduler regression is tests/attitude-schedule.test.mjs. For independent event timing, it uses the Blue Ridge orbit and site from validation/inputs/Blue-Ridge.json. It runs the new assignment algorithm with a 30 s event search step and compares the individual eligible windows against the prior Orekit run in validation/orekit-reference.json. validation/orekit-reference.py uses a 10° station elevation threshold, an oblate Earth and Orekit's solar eclipse detectors. The timing comparison is against the fixture, with no direct STK execution.

| Event | Matched windows | Peak edge difference | Test bound |
| --- | ---: | ---: | ---: |
| Station visibility | 4 | 0.871 ms | 25 ms |
| Umbra | 16 | 2.132 ms | 10 ms |
| Sunlight | 15 | 2.158 ms | 10 ms |
| Penumbra | 30 | 2.158 ms | 10 ms |

The same tests exhaustively enumerate all 256 subsets in each of 120 seeded, eight-contact examples. Both objective functions matched the best feasible subset in every case with a fixed separation. This proves consistency for the tested whole-window model. It does not prove optimality for continuously movable observations, dynamic actuator limits or alternative slew paths.

A 90° attitude step with a 3°/s bus and a 20 s observation misses its required 12 s dwell without preparation. With 65 s of requested preparation, a preceding observation limits the available time to 40 s. The planner preserves that observation, flags a 25 s shortfall and the tracking check measures 18 s of continuous tracking after 2 s of settling. Another trial uses two separate telemetry fragments totaling over 5 s. Neither meets a 5 s continuous dwell and the check correctly rejects the observation.

A 2 × 2 pointing trade varied a station latitude and elevation mask. These rows are simulated command durations, not realized tracking durations or independent orbital truth. The baseline was the Blue Ridge data with the single contact rule. Each grid case also matched an independent reevaluation after promoting the design in the test with the three fallback lighting rules. The initial implementation discarded some target bindings when regenerating a vehicle for a trial. The repaired version rebinds against each trial's location and peer ephemerides and preserves the baseline.

| Latitude | Mask | Assigned seconds |
| ---: | ---: | ---: |
| 30° | 5° | 1837.460 |
| 30° | 25° | 573.459 |
| 70° | 5° | 3408.475 |
| 70° | 25° | 715.481 |

The Studio test in tests/attitude-schedule.browser.mjs creates a program in the Aurora scenario. A station rule with a 5° acquisition mask, 2° release hysteresis, 4 s delay and 40 s dwell competes with sunlight charging and an umbra mode with 75 s lead and 50 s recovery. Priority mode produces 32 assignments in 24 h. The test drags a window and switches to weighted time with a tracking check, then reloads the program, captures six Workbench access intervals, verifies persistence, cancels a dense run and checks the 390 px layout. The optimized and priority runs have different inputs and should not be treated as a direct objective comparison. The Workbench capture is explicitly a snapshot. Outputs are in output/Attitude-program/attitude-schedule, including schedule.csv, tracking.csv, trade.json and three browser screenshots.

## Live Workbench inputs and schedule reuse

In tests/attitude-schedule.test.mjs, the Blue Ridge Workbench access condition at 10° controls an aligned profile. The event search step is 30 s. Against the stored Orekit access fixture, four contacts match, with a peak edge error of 0.871 ms and RMS of 0.466 ms over eight edges. The test tolerance is 100 ms. This compares a stored independent timing reference. The orientation comparison at each contact midpoint is an internal consistency test against Workbench's named coordinate system with 32° roll. The frame, alignment vectors and the condition also work on detached spacecraft records.

A triangular expression reaches 70 at 70 s and drops below 65 just after 135 s. With a 3 s delay and a 5 unit release band the rule opens at 73,000 ms and ends at 135,001 ms. The opposite sense, a simultaneous condition, missing references and indirect feedback are regression cases. The Aurora browser workflow applies a 12° threshold and a 1.5° release band on top of an access condition and a live pointing vector. The full program returns 34 assignments over 62,443.918 commanded seconds, identical after reopening.

An initial three-case mask study reused a pointing plan across all cases. The shared trajectory cache now keeps the live attitude sampler specific to each case. The 5°, 25° and 85° masks yield distinct durations. Each value agrees with a fresh schedule after promotion within 1 microsecond.

The per-library plan cache uses the complete record, including the resolved Workbench dependencies. It evicts least recently used schedules with a 16 MiB estimated budget. Oversize schedules still compute. Tracking assessments and slew integrators stay local. A local Node run timed a cold plan at 10.73 ms and averaged 0.056 ms across 50 repeated cloned records. This is a small, warm-process timing, excludes UI and network work and does not imply the same improvement for a new scenario. See output/Attitude-program/live-debug.tap and links-tests.tap.

## Coupled dynamics and protection

### Reference generation

Run `python validation/attitude-dynamics.py` with local SpacePy 0.8, SciPy and ppigrf 2.2.0 available as described by the script. It regenerates the IGRF coefficient array and [reference inputs](inputs/attitude-dynamics.json). The application uses no Python, remote calculation or live field request. The offline field is based on the [IAGA/NOAA IGRF-14 model and coefficient tables](https://www.ncei.noaa.gov/products/international-geomagnetic-reference-field). The fixture builder reads the coefficients distributed with SpacePy. [Drake's rotational inertia documentation](https://drake.mit.edu/doxygen_cxx/classdrake_1_1multibody_1_1_rotational_inertia.html) describes physical inertia checks. [NASA's hosted spacecraft design reference](https://s3vi.ndc.nasa.gov/ssri-kb/static/resources/893422803-MIT.pdf#page=60) discusses magnetorquers and wheel desaturation.

### Quantitative checks

Run `node --test tests/attitude-protection.test.mjs`. Results from the local acceptance run are in [protection-tests.tap](../output/Attitude-program/protection-tests.tap).

| Check | Acceptance | Observation |
| --- | --- | --- |
| Free principal-axis spin | Absolute quaternion dot residual below 1e-11 | 6.66e-16 including reverse seeks at fractional sample times |
| Free asymmetric body with nonzero XY, XZ and YZ | Peak rate-vector error below 1e-6 °/s at 0.05 s and error ratio above 3.5 after halving step | 9.49e-7, 2.37e-7 and 5.93e-8 °/s at 0.2, 0.1 and 0.05 s |
| IGRF-14 field, 40 geographic vectors over 2000–2027 | Below 0.1 nT at calendar date vs ppigrf, below 1e-7 nT at matched interpolation fraction | 0.09077 nT and 9.02e-10 nT |
| Native IRBEM, internal field only | Explain differences over 1 nT | Up to 29.04 nT at degree 13. IRBEM's installed igrf.f uses NMAX = 10. Degree 10 ppigrf vs IRBEM peaks at 0.318 nT |
| Wheel unloading, 1,200 s | Drop at least 10 percentage points, verify dipole and power limits and energy within 1e-8 Wh | Peak wheel occupancy ends at 25.00% with unloading, 83.33% disabled. Incremental cell drain equals 0.49081 Wh of coil energy |
| Charge trip, fault preemption and recovery | Exact controller timestamps and conserved energy | Reserve at 22 s, higher priority fault at 31 s, reserve resumes at 42 s. Load off until 60 s |
| 0.5 s interruption inside 60 s search samples | 50 s continuous dwell must fail | 57.5 s total after settling, longest fragment 47.5 s |
| Three hardware cases and three threshold cases | Duration agrees with expected intervals and promoted hardware models | 11, 38 and 58 s of protection |

For torque-free spin the reference independently integrates Euler's angular-velocity equation via SciPy DOP853. The browser advances the inertial momentum and quaternion instead. The matrix diagonal is [8,9,6] kg·m² with XY = 0.65, XZ = −0.8 and YZ = 0.4 kg·m². Rates start at [1.2,−0.4,1.6] °/s. The 240 s case uses 25 comparisons. The irregular frame test and the spin test are independent of the electrical cases.

For the reported field comparison, reference samples include near-polar, equatorial, inclined and high-altitude locations. ppigrf interpolates by elapsed days between five-year epochs. The browser computes decimal year, then uses the secular variation in nT per year after 2025. The 2027 difference vanishes to numerical precision when matching interpolation fractions. Neither comparison measures the accuracy of actual magnetic storm forecasts. Numerical tolerances here are regression thresholds. No independent flight controller, hardware or STK validation of the entire coupled plant is claimed.

### Application and performance

The Aurora workflow in `tests/attitude-protection.browser.mjs` builds a 360 s Mission bus model with a 0.5 kg·m² XY term, initial X wheel momentum of 0.52 N·m·s, 6 A·m² maximum rod dipole, 1.8 W peak per rod and 20% charge. A 40% reserve threshold with a 3% release band and 15 s delay overrides 345 s of a planned survey. The [CSV](../output/Attitude-program/attitude-protection/protection.csv) distinguishes 360 s assigned from 15 s commanded and 0 s achieved within 1°. Save and reopen, worker refinement and GUI control persistence were exercised. See [magnetic controls](../output/Attitude-program/attitude-protection/magnetic.png), [protection settings](../output/Attitude-program/attitude-protection/guards.png) and [timeline](../output/Attitude-program/attitude-protection/overrides.png).

A 700-step Node timing measured 48.9 ms cold and 1.39 ms reusing a cloned record after transfer of the first run's typed buffers. The coupled cache uses a 48 MiB estimated budget per library instance, skips oversized runs, and makes private copies. This test does not establish frame-rate performance on phones or long-horizon runs.

## Scheduled slews and path clearance

[Node case source](../tests/attitude-transition.test.mjs) · [focused TAP](../output/Attitude-program/slew-tests.tap) · [Chrome case](../tests/attitude-transition.browser.mjs) · [export](../output/Attitude-program/attitude-transition/slews.csv) · [desktop](../output/Attitude-program/attitude-transition/sphere.png) · [phone layout](../output/Attitude-program/attitude-transition/mobile-sphere.png)

| Test | Acceptance | Result |
| --- | --- | --- |
| Constant rate, triangular and trapezoidal speed, jerk-limited, minimum time and quintic profiles | Endpoint and midpoint angle and duration within 1e-7 in degrees and s. 1001 samples of each within bounds. | Passed, including 10, 13 and 18.75 s for 120° turns with matching analytical inputs. |
| Off-axis Euler torque | Reconstruct each component from angular speed and acceleration at 1001 points. No excess beyond 1e-9 N·m. | Passed at principal inertias 12, 10, 5 kg·m² and torque limits 20, 10, 4 mN·m. |
| 120° command, 22° exclusion cone | Direct path rejected. Positive clearance on a separate 10 ms sampling grid. Analytic and sampled minimum within 0.001°. Body speed within 0.001°/s of the reported peak and below 12°/s. | 132.90377° via a stopped waypoint in 19.742 s. Analytic clearance 5.321642°, sampled 5.321644°. Quaternion chord speed 11.999988°/s. Protected X direction alone swept at up to 11.660519°/s. |
| Short windows | Enforce dwell after settling, skip infeasible fixed duration and hard starts | 10 s acquisition delay, 15 s usable. Rejected 16 s dwell. |
| Interior checks | Detect a 0.0001° fixed cone and a 0.005° moving cone crossing at 4.221 s with 1 s checks | The first moving test missed the crossing. Added bracketed extrema refinement and endpoint slope checks. Both cases now pass. |
| Realized violation | Verify telemetry separately from the safe command and remove invalid dwell | Full 110 s flagged. Neither assignment credited. |
| Workbench and case promotion | Compare intervals, derivatives, clearance and reloaded duration at 6 and 12°/s | Both promoted durations matched within 1e-7 s. |
| Browser | Resolve direct and avoidance routes, rotate, scrub, change axis, save, reopen, narrow layout and export | Passed at 1440×900 and 390×844. At the stopped waypoint 67.129 s, the preview showed 8° clearance. Minimum occurs elsewhere. |

One focused Node run took 3.08 ms for the first route and 0.138 ms on average over 50 independent cloned records. A changed component limit missed the cache and produced a longer route. The memory estimate covers nested phases and orientations in a 16 MiB per-library pool. Verification and servo state are separate. This measures a small deterministic fixture, not mission-scale throughput. These tests use analytical cases, Euler equations and numerical resampling. Independent STK and flight hardware comparisons of these routes remain open.

## Mechanical azimuth, tilt and roll

[Drive tests](../tests/gimbal.test.mjs) · [cross-consumer checks](../tests/body-motion.test.mjs) · [coverage](../tests/sensor-consistency.test.mjs) · [client commands](inputs/articulated-mount.commands.json) · [script test](../tests/gimbal-script.test.mjs) · [browser test](../tests/gimbal.browser.mjs)

The joint positions on a segment are quintic Bernstein polynomials. Derivative control points are adjacent differences multiplied by degree over segment duration. Each control polygon is checked against the position limits. One subdivision tightens the derivative envelope. The total angular bounds include transport of the downstream axes. For a joint with speed bound v, acceleration bound a and jerk bound j, and upstream bounds W and A in radians, the additional acceleration is bounded by a + vW. Additional jerk is bounded by j + 2aW + v(A + W²). Intercepts require a feasible braking continuation. The current segment remains available after an unsuccessful replan.

| Check | Outcome |
| --- | --- |
| Independent rotation sequence, finite differences of the full triad | Speed, acceleration and jerk within 3e-6, 5e-6 and 2e-4 in degrees and seconds at a 0.5 ms difference step. Includes nonzero simultaneous rates, accelerations and jerks. |
| Travel, cable wraps, singularity, locking, reversal | A wrap from +170° toward −170° selected +190° within travel. A request at 82° capped at 65° reported a 17° miss. A separate 40 s rapid reversal sampled every 10 ms reached 8.045°/s, 2.174°/s² and 1.946°/s³ or less. All component and total bounds held. Late and reverse seeks reproduced the samples. |
| Tracking | A prior 1°/s case retained 0.044° error at 40 s. Adding a velocity-matched intercept with a braking continuation reduced the error to below 1e-7°. A 2 h sinusoidal test at 1 s cadence had 0.00339° maximum error after ten seconds. A focused Node timing measured 254 ms for 7201 samples and 83 ms to recheck 55 saved epochs in reverse ([log](../output/Attitude-program/gimbal-tests.tap)). This excludes orbit and UI time. |
| Coverage and obstruction | A 5° body mask on a 600 km equatorial orbit split a pass at −8.150 s and +8.151 s relative to overhead. Both edges matched the independent sine-rule solution within 2 ms. Workbench initially interpreted a boolean as a nonnegative margin. With signed margins its intervals exactly match point coverage. Four grid cells at 0.5° spacing agreed within 2.001 s between refined and 1 s sampled integration. Only affected cells lost time. |
| Joint telemetry and link response | Matching camera and antenna geometry agreed within 1e-6 on reported channels and 1e-7° on boresight. Requested 48° with a 35° stop produced 13° miss. Three promoted tilt-limit trade cases reproduced 23°, 13° and 0° misses. A blocked transmit ray disabled service. RF replay now carries actual mount frames. Replayed and original link margin agreed within 1e-9 dB. Transmit- and receive-clock calculations agreed on corresponding endpoint tilts within 1e-6°. |
| Studio | Created a blocked nadir camera and retargeted it to North Atlantic. The [day-long report](../output/Attitude-program/gimbal/history.jpg) exported [2,881 samples](../output/Attitude-program/gimbal/mount.csv) at 30 s spacing. Tilt never exceeded 50°. The boresight was unreachable at 890 samples and 83 target rays were obstructed. These are sample counts, not durations or usable-pass counts. The reported speed reached 0.7551°/s at the export epochs. Peaks between those epochs can be higher. Reopened both [camera](../output/Attitude-program/gimbal/sensor.jpg) and [antenna](../output/Attitude-program/gimbal/mobile.jpg) and verified saved limits. |

The checks above are analytic, numerical and internal cross-consumer comparisons. They do not establish agreement with STK, Orekit or a flown mechanism. The hardware model excludes momentum coupling, shared actuator arbitration and swept-volume collisions.

## Moving-target handoffs and contact search

[Reproducible tests](../tests/attitude-transition.test.mjs) and [18-case output](../output/Attitude-program/handoff-tests.tap) cover timing, reachable routes, tracking and independent rotations. Existing projects preserve orientation-only handoffs. The new mode plans the commanded motion. Realized hardware behavior remains a separate check.

| Test | Evidence |
| --- | --- |
| Constant spin | 8°/s, 6°/s² and 12°/s³ require 2 s ramps sweeping 8° each under this polynomial law. The sampled law matched within 1e−7, and the 1 ms rate difference at all four joins was below 3e−6°/s. The 2 s settling interval received no dwell credit. |
| Nonparallel angular velocity and acceleration | A cone of 57°, spin of 8°/s and precession of 3°/s exercised both rotation factors. Central differences of sampled orientations and body derivatives differed from the analytic ramps by at most 7.40e−7°/s, 2.03e−6°/s² and 1.06e−6°/s³. Tolerances were 3e−6, 1e−5 and 5e−4 respectively. |
| Geographic tracking | Blue Ridge had four contacts at a 10° elevation mask. The largest adjacent 5 ms average rate difference at the eight joins was 0.00010659°/s against a 0.01°/s budget. This is a continuity test on the application trajectory. The independent contact times are checked separately. |
| Scheduling | On a 12-contact test, 18 candidate transitions gave a score of 121, identical to explicit enumeration of 2,048 subsets containing the high-weight starting contact. A separate unreachable 10-point window was replaced by a 9-point one, giving 35 instead of 26. The optimizer also recovered the correct selected attitude after random seeks. |
| Studio | In Aurora the 4°/s limit rejected the spin and precession request. At 12°/s the [3D inspector](../output/Attitude-program/attitude-transition/handoff.png) showed 8.92°/s 1 ms before acquisition. The [export](../output/Attitude-program/attitude-transition/handoff.csv) includes acquisition, settling and braking. A competing window weighted 0.98 won on time after settling, with a [score of 49.2](../output/Attitude-program/attitude-transition/optimized.png) versus 50 unconstrained. [CSV](../output/Attitude-program/attitude-transition/optimized.csv) lists the alternate. The original contact won on total value. Lowering the rate restored the alternate. Both handoff and optimization settings survived saving and reopening. |

### Independent LVLH derivative reference

[Offline builder](attitude-handoff.py) uses the local Orekit installation and data described above. Rebuild with `python validation/attitude-handoff.py` and run `node --test tests/attitude-transition.test.mjs`. With limited memory use `$env:OPENBLAS_NUM_THREADS='1'` before invoking Python. No reference library or file is used by the browser.

In each of the three orbital regimes above, start at true anomalies of 0°, 39°, 140°, 180° and 320° and propagate a Keplerian orbit in GCRF to 50 and 90 s. Supply only the five position and velocity samples at 125 ms spacing on the assigned side of each boundary to the browser library. The release stencil ends 1 ms before the boundary. Compare the resulting pose, body angular velocity and acceleration at the boundary with Orekit's LVLH_CCSDS transform of the complete position, velocity and acceleration at that exact time. [Reference fixture](inputs/attitude-handoff.json). Each row is a maximum over ten joins.

| Orbit | Axis error (°) | Rate error (°/s) | Acceleration error (°/s²) |
| --- | ---: | ---: | ---: |
| LEO | 5.27e−14 | 1.87e−12 | 3.29e−11 |
| GEO | 1.98e−14 | 9.56e−13 | 3.91e−11 |
| HEO | 1.26e−13 | 1.19e−12 | 1.07e−9 |
| Tolerance | 1e−9 | 1e−8 | 1e−8 |

This isolates frame construction and the derivative match from propagation and time-system differences. It does not independently validate the choice of ramp, vehicle response, tracking through a discontinuous mode switch, or the global optimum for general moving targets. Release derivatives use a local rotation vector with a 1 ms extrapolation. Tighten both the derivative and verification intervals and check convergence for high dynamics. The path search is conservative and finite.

## Articulated drive scheduling

[Model guide](../ATTITUDE-GUIDE.md) · [Scripted fixture](inputs/drive-schedule.commands.json) · [58 focused tests](../output/Attitude-program/drive-tests.tap) · [1,388 regression tests](../output/Attitude-program/drive-complete.tap)

The final Node run passed all 1,388 tests with zero skips in 138.34 seconds. The following are analytical and integration checks. The earlier Orekit comparisons cover spacecraft motion, and do not establish actuator fidelity.

- Check preparation on a 60° tilt with a 15°/s limit and 1.213 s settling. Check exact task boundaries, priorities, fixed joint branches, reverse queries and invalid links. Rule 41 survived reordering and a 3 s shift. Deleting the referenced rule produced a validation error.
- In an equatorial pass, a park request from 599.875 to 600 s interrupted the interval despite a 30 s Workbench step. Both Workbench and point coverage produced [590, 599.875) and [601.25, 610) seconds. This checks explicit schedule edges and settling. A sampled coverage raster can miss between-sample events.
- In RF timing tests, resolve a 125 ms interruption on transmit and receive clocks, accounting for light time. Check millisecond brackets at the physical transition. A 40 dB gain increase in replay could not restore unavailable service.
- In a 60 s spacecraft assignment with protection at 22 s, execution and tracked service ended at 22 s. The assignment remained until 60 s. Tracking included a 250 ms initial settle.
- A 30-day sparse calendar with 720 windows and a 0.5 s integration step made 50,403 command queries compared with 5,184,000 uniform intervals. One local Node run took 183.60 ms and 56 reverse seeks took 22.94 ms. These are host-specific measurements of the test fixture.

In Chrome, create a 15–300 s LVLH rule, a 22° camera reservation from 30–180 s and a higher-priority park task edited from 90–115 to 90–120 s. Save and reopen. Inspect [tasks](../output/Attitude-program/drive-schedule/tasks.jpg), [event lanes](../output/Attitude-program/drive-schedule/drive-lanes.jpg) and the [11-channel CSV](../output/Attitude-program/drive-schedule/drive.csv). The 2,881 samples at 30 s spacing show readiness at 30 and 60 s, a park command at 90 s, pointing outside tolerance at 120 s, readiness by 150 s and idle at 180 s. The 10.13 s preparation shortfall is a prediction, not a measurement of lost service. A [390 px view](../output/Attitude-program/drive-schedule/mobile.jpg) reopened the antenna linked to settled spacecraft tracking with an 8 s lead cap.

Drive schedule, gimbal, instrument chain and RF antenna workflows passed with compact imagery at startup after WebGL memory pressure. They exercised the normal application at desktop layout after startup. Coverage assets passed with default startup. Full-resolution desktop startup remains to be retested for the four workflows. The live renderer was unchanged. The same 51 client modules matched files on disk at localhost and the LAN host on port 4173.

Limitations include sampled servo readiness, approximate preparation, contention handled within one task calendar, no feedback of device losses into the spacecraft optimum and no swept mechanical collision model. See the [profile inventory](attitude-profile-matrix.md) for the separate profile validation work.

## Named profile geometry and rate campaign

Use the [fixture builder](attitude-profiles.py), [reference vectors](inputs/attitude-profiles.json) and [regression cases](../tests/attitude-profiles.test.mjs). The offline builder uses Orekit and Hipparchus. Production calculations execute in browser JavaScript. The [STK profile definitions](https://help.agi.com/stk/Content/stk/referenceframesvehicle.htm) specify the offset senses. The [NASA XPOP diagram](https://gipoc.grc.nasa.gov/pims/pimsdocs/public/ISS%20Handbook/hb_qs_vehicle_X-Axis_Perpendicular_to_Orbital_Plane_%28XPOP%29_Attitude.pdf) gives the noon and orbit normal sign conventions. See the [mapping](attitude-profile-matrix.md) for remaining differences.

Compare 13 laws at 48 state and time pairs on 20 March 2024. Each regime has 12 independent Keplerian geometries with varying node and anomaly. Rotate physical velocities as free vectors for inertial pointing, and differentiate Orekit coordinate positions over a five-point centered stencil at 1 s intervals for rotating-frame comparisons. Use Orekit IERS 2010 simple EOP and the same four daily orientation records in the browser code. The builder uses Hipparchus two-vector rotations and Orekit's WGS84 pointOnLimb and geodetic zenith. The JavaScript solver uses a scaled ellipsoid and tangency equation. Shared solar positions and states intentionally isolate attitude geometry from propagation and solar ephemeris errors.

| Regime | Largest error of any of the three axes (degrees) | Earth-relative velocity vector error (m/s) |
| --- | ---: | ---: |
| LEO | 6.66e−10 | 1.10e−7 |
| Near-stationary GEO | 1.016e−5 | 6.72e−7 |
| HEO | 1.13e−8 | 2.92e−7 |
| Retrograde | 8.08e−10 | 1.11e−7 |

Values are rounded upward. The test budget was 0.001° for the three Earth-relative laws, 0.000001° for the others and 0.00001 m/s for the Earth-relative velocity. The first limb comparison failed at 5.854e−6° because the ellipsoid pole was aligned with TEME Z. Constructing the tangent in the terrestrial frame and rotating the normal back reduced this to 1.070e−10°. At near-zero speed, a small error can still dominate the track azimuth. A surrogate tangent at zero speed is flagged explicitly.

Further checks cover profile offsets, remapping, the beta switch, XPOP, repeated and interrupted holds, inertial yaw, fixed Euler and quaternion inputs, signed angular rates, arbitrary coning directions, singular alignments, shared spacecraft and segment selection, and [scripted restoration](inputs/attitude-profiles.commands.json). Numerical agreement here does not establish equivalence to proprietary STK results, apparent solar direction, GNSS block maneuvers, actual spacecraft dynamics or a unique roll angle at a singularity.

### Profile test status

[95 focused checks](../output/Attitude-program/profile-final.tap) passed in a single Node process with a 72 MiB V8 old-generation limit. The vector-driven version of spin agrees with explicit nadir and solar spin across the same 48 states. The signed Workbench rates resolve a −1,800°/s command, a 0.000001°/s drift, a 90° estimation bias, an ideal rule change, and one-sided endpoints. A comparison against independent spacecraft angular-rate telemetry is still needed.

The earlier [serial regression log](../output/Attitude-program/profiles-complete.tap) reported a stale operation inventory and a process exit while testing a large portable project. After refreshing the inventory, the [ordinary heap replay](../output/Attitude-program/portable-recheck.tap) passed 6/6. The full [navigation milestone](../output/Attitude-program/navigation-final.tap) then passed 1,405/1,405 in 140.65 seconds with no skips. The original process exit cannot be attributed to a specific cause from that evidence.

The earlier Chrome attempt ran out of Windows commit headroom. Replaying the [workflow](../tests/attitude-profiles.browser.mjs) also revealed that the sticky footer could intercept a click on Add pointing rule after the list grew. The tab strip, fields and actions now scroll independently. Switching property pages returns the editor to its start. The test verifies each insertion, an open end in rule six, saved values and browser export. It created five spacecraft in a new six-hour scenario, reopened all 30 rules, and exported 4,321 unit quaternions per vehicle. This includes a [navigation spacecraft](<../output/Attitude-program/attitude-profiles/Navigation MEO.jpg>) with a modified beta threshold and IIR rate. The [browser log](../output/Attitude-program/attitude-profiles/regress.log) records 7,201 fresh solar profile samples in 50.4 ms ideal and 133.4 ms rate-limited, with 500 reverse reads in 3.2 ms and 3.3 ms on this machine. These are solver timings, without frame rendering.

Chrome also passed attitude-program, attitude-transition, attitude-schedule, attitude-protection, attitude-history, attitude-missions, gimbal, drive-schedule, instrument-chain and rf-antenna. The tests used a local application server with controlled catalog inputs and the production renderer. The [navigation comparison](gnss-yaw.md) covers the independent products, test budgets, remaining large differences and replay commands.
