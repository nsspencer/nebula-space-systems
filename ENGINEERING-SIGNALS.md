# Meridian navigation, timing and signal laboratory

[Open the integrated mission](http://127.0.0.1:4173/?studio=integrated) · [GNSS antenna model](PNT-HARDWARE.md) · [Clock conventions](PNT-CLOCK.md) · [Source](public/engineering-signals.mjs)

**PNT & signals** controls the installed navigation receiver, the spacecraft time reference, a simulated radio payload and a separate calibration bench. The mission worker performs these calculations in the browser. The laboratory exercises use synthetic data by default. You can supply a measured antenna response and labeled test windows from your own calibration bench.

## Follow an observation

1. Open **PNT & signals → Navigation** and review the installation. At zero pitch the body axes are forward, orbit normal and zenith. The receiver's zenith face rotates with the vehicle. **Spacecraft** sets the bus dimensions and moving panel geometry. **Navigation** sets the antenna layout, mounting distance, X displacement on the ±Z faces, phase center, signal thresholds and receiver limits.
2. In **Clock**, choose GNSS, ground transfer, both or free holdover. In **Operations**, review the ground stations and timing faults. The clock settings describe a single oscillator used by all consumers on this spacecraft. **Mission** controls timing packet availability and latency.
3. Run the mission. In **Results → Telemetry** compare raw clock phase, the GNSS clock observation, corrected clock error, frequency error, last correction age, tracked satellites and the GNSS position error. A missing position has no numerical error value. A receiver can also be operational during an interval when the separate payload is powered off.
4. Select **Products** and trace a missed request to its time and rejection reason. Check receiver power, signal visibility, installation blockage, pointing, reception, clock limits and recorder state at the same epoch.
5. Try **Operations → Faults** with the example clock step enabled. Inspect the first correction after the disturbance, then repeat on free holdover. Try the dual layout with the same seed. The moving panel can block different subsets of antennas as the vehicle turns.

## Model and limits

| Quantity | Meaning |
|---|---|
| Clock phase and rate | Nanoseconds and parts per billion. Temperature sensitivity, aging, white frequency noise, random-walk frequency noise and discrete phase steps affect a shared clock. The rate includes white noise averaged over the preceding mission step. |
| Clock correction | A two-state phase and frequency filter updates from available GNSS observations and acknowledged transfer packets. The aging term is modeled. The reported timing uncertainty excludes unknown thermal drift, step faults and residual calibration errors. A loss of clock power masks the usable output and inhibits reception. The underlying oscillator path continues through the outage. |
| GNSS | The [nominal 24-slot constellation and existing GNSS solver](PNT-GNSS.md) use the scenario epoch, ECEF state, achieved attitude, rotating lever arm, opaque bus and articulated panel. One measurement per transmitter is selected across the patches. The fix interval is a minimum spacing. The last solution status is held between attempts and its age is exposed. Automatic clock correction is causal. |
| Time transfer | The operational timeline gates the update on the station, powered link, availability and queue delay. At acknowledgement the filter receives a simulated phase observation with configurable bias and noise. This approximates the timing service. The separate [two-way PNT model](PNT-TRANSFER.md) provides detailed timestamp experiments. |
| RF reception | Each step tests the scheduled or best visible simulated site. The link uses free-space spreading, beam roll-off, panel blockage, losses, receiver temperature, interference power and bandwidth. Carrier-to-noise density excludes cochannel power. The signal-to-noise ratio includes that power. |
| Detection | A noncoherent energy test samples complex noise with the configured signal amplitude and detector sample count. A quiet positive decision increments false alarms. Only active detections produce radio observations. Rapid changes between discrete steps can escape observation. |
| Delay, frequency and quality | The code uses one-way range, radial speed, shared clock and rate, residual group delay and measurement noise. The noise scales with the inverse square root of linear signal-to-noise ratio relative to 10 dB. Quality is the modeled Gaussian probability that zero-mean timing error falls within the receiver limit. The request's absolute simulated clock error and the separate quality test both apply. Unmodeled biases can invalidate the formal probability. |

The clock noise path uses conditional Wiener bridges on a millisecond time grid. The phase realization at a fixed epoch is repeatable through intermediate activity boundaries. Changes in temperature, power, receiver cadence, the rate averaging interval or corrections can still change the observed result. A serialized checkpoint retains the trajectory, receiver locks, clock state and service history.

The integrated RF profile simplifies propagation and front-end electronics. Use [RF equipment and links](RF-SYSTEM.md) for detailed path component studies. The mission emulates a small number of controlled signals, with no live traffic acquisition, demodulation or identity inference.

## Onboard navigation and post-run smoothing

**PNT & signals → Filter** configures an independent orbital state estimate. **Results → Navigation filter** places the estimates, integrity flags and simulated errors on one timeline. In **Mission → Requests**, **Require fix** checks the GNSS receiver. **Require integrity** checks the live filter. The latter can allow observations during brief GNSS interruptions. Enabling both requires both tests to pass.

1. Start with the integrated Meridian example. In **Operations → Faults** add an enabled component outage targeting `receiver` at 500 s for 180 s. Preserve processor and oscillator power. Run and inspect **Navigation filter** around the outage.
2. Compare the last accepted update, estimate age, coasting uncertainty, protection radius and integrity status. Reduce **Max coast** to 60 s, keeping **Reacquire** at least as long. Check for a coast expiry even if the predicted error remains small. Enable the integrity requirement to see any affected requests.
3. Repeat with the processor or clock unpowered. Losing either clears the online estimate and terminates that smoothing segment. A fresh GNSS solution is required to initialize again.

The [filter](public/engineering-navigation.mjs) consumes a fresh estimated ECEF position, velocity and covariance only when the GNSS solver succeeds. It never reuses a held fix as a new observation. A nine-state extended Kalman filter propagates three components each of position, velocity and residual acceleration bias. It integrates rotating-Earth dynamics, central gravity and optional J2 with their variational equations. The model includes white acceleration forcing and a random walk in residual acceleration. The sensor covariance includes configurable noise floors, a scale factor on measurement standard deviations and a velocity-projected timestamp uncertainty. **Use impulse telemetry** supplies idealized ECEF maneuver increments from the simulated actuator at each interval. Disable it to test unmodeled burns.

**Innovation** is the normalized innovation squared over six measurement components. A value above the configured limit rejects that update and raises an alert. Set the limit to zero to disable this gate. **Protection** multiplies estimated three-axis position sigma by the chosen factor. A valid estimate requires the allowed coast age. Integrity also checks the protection radius, clock uncertainty and current innovation rejection. **Reacquire** discards a stale prediction so that a later measurement can start a new solution. No elapsed time since the previous solution exists on initial acquisition, so no innovation test can detect an erroneous initialization. The independent hazard score counts available retained epochs with an error above the alert limit while integrity was asserted.

The backward Rauch–Tung–Striebel smoother runs within independent windows. A zero window uses the entire continuous segment and consumes more memory. The default one-hour windows bound the stored forward covariance history. The live solver receives no future observations. Smoothing, evaluation against simulated truth and drawing estimates on the timeline never change earlier control decisions. The filter continues processing all epochs when telemetry is decimated. Availability and integrity percentages weight mission intervals by duration. Error percentiles and hazard counts use available retained epochs.

| Four-hour integrated simulation | Raw GNSS availability | Live estimate availability | Live position p95 | Smoothed position p95 |
|---|---:|---:|---:|---:|
| Default Meridian | 100% | 100% | 2.01 m | 1.11 m |
| 180 s receiver outage from +500 s | 98.75% | 100% | 2.04 m | 1.15 m |

These runs used the default two-body filter, idealized impulse telemetry, the same seed and every available mission row. The [nine navigation tests](tests/engineering-navigation.test.mjs) cover analytical equatorial coasts for both gravity choices, independent finite-difference covariance propagation, outliers, timing and power loss, command increments, truth isolation, sparse output, coasting, restart and recovery. Run `node --test tests/engineering-navigation.test.mjs` to reproduce the checks.

The covariance uses separate GNSS position and velocity blocks. Carrier ambiguities, inertial sensor mechanization, an operational protection-level algorithm and multi-satellite exclusion are outside this model. Formal protection radii under unknown faults can be optimistic. A simulated run with no observed hazards cannot establish flight integrity.

## Trace time from the oscillator to each instrument

In **PNT & signals → Distribution**, enable a shared trunk and separate GNSS, navigation and payload branches. Each path has nominal delay, calibrated delay, thermal coefficient and independent edge jitter. Values are in ns except the thermal coefficient in ns/K. A positive residual makes the local tag read ahead of the reference. The model treats the nominal minus calibrated setting as a signed readout error. Account for the sign of the actual transfer hardware when entering offsets.

1. Set clock discipline to free, zero the four jitter settings and thermal coefficients, then increase the trunk delay by 3 ns and the payload delay by another 5 ns. The RF tag rises 8 ns while the source oscillator remains unchanged. Use the branch error columns in Telemetry and compare `clockNs`, `navigationTagNs` and `rfTagNs`.
2. Enable GNSS steering. The GNSS measurement sees trunk and branch jitter. Oscillator steering reacts to both. At each measurement the corrected oscillator and the shared edge are correlated. RF tag variance is the sum of corrected clock, trunk and payload variances plus twice the corrected clock/trunk covariance. The corresponding rate covariance enters the first virtual bench receiver. One shared edge is drawn per simulation time. A checkpoint preserves the prior temperatures for delay-rate calculations.
3. Increase payload jitter independently or use a calibrated temperature coefficient. The payload branch sees the payload thermal node. Other branches use the clock node. A changing path delay adds a frequency error in ppb. Edge jitter affects phase tags only. Deterministic calibration offsets and thermal slopes remain separate from the random error budget.

An enabled navigation path also shifts a fix by minus estimated velocity times its timing error to first order. The navigation filter receives the resulting fix and the branch timing uncertainty. The filter does not see the simulated timing error. For large timing errors the linear displacement can be inaccurate. The model has no cable dispersion, oscillator hardware startup transient or packet timestamp protocol stack.

## Test observation integrity before clock steering

In **PNT & signals → Integrity**, select **Monitor**, **Reject** or **Exclude** and enable a synthetic, single-channel receiver fault. Set a slot or use **First tracked** to perturb the first tracked signal at each epoch. Set the onset, duration, code offset in metres and rate offset in m/s. The slot in `gnssFaultSlot` is simulation truth for scoring only. A specified slot outside the field of view causes no measurement disturbance. Fault injection also works with screening off.

The monitor sums squared post-fit code and range-rate residuals, each scaled by its measurement uncertainty. The approximate chi-square reference has 2 × (tracked signals − 4) degrees of freedom. The false alarm percentage is per fresh fix. **Monitor** reports the result and passes the observation on. **Reject** blocks failed measurements before clock steering and filter initialization. **Exclude** tries each single-channel removal independently, preserving the same measurement noise and acquisition decisions. It accepts only a unique, consistent re-fit with redundancy and allowed geometry. Monitor and exclusion use no fault labels. A four-signal fix has no residual redundancy. **Require redundancy** blocks it in the two gating modes. Screening at five signals can identify inconsistency, but exclusion requires at least six.

Inspect `gnssTailPct`, `gnssAfterPct`, `gnssExcluded`, `gnssBlocked` and `navIntegrity`. Alert counters count fresh tests only. An excluded signal reduces `gnssUsed` while the original tracked count is preserved. Rejected fixes can leave a coasting estimate available while suppressing integrity. This simulation assumes the nominal independent code/rate error model and linearized geometry. Common-mode errors can evade the residual test. The false alarm setting provides no certified system-level bound.

## Use a measured response

In **PNT & signals → Response**, retain **Analytic** for the legacy beam, select **Example** for a fabricated table or **Imported** for your own bench characterization. Tilt is measured from body −Z toward +X. Azimuth rotates the tilt toward +Y. The antenna stays at the nadir mounting point and rotates with the achieved attitude. Panel blockage is evaluated on the actual sight line. The model is axisymmetric and omits polarization coupling, cable dispersion and azimuthal sidelobes.

Use the exact CSV header `split,signalMHz,angleDeg,gainDbi,delayNs,sigmaNs`. The `fit` rows must form a complete frequency-by-angle grid, with at least two angles per frequency. One frequency is acceptable. Supply absolute gain in dBi, end-to-end group delay in ns and independent one-sigma delay uncertainty in ns. The separate radio loss setting remains active. Avoid counting fixture losses twice. The importer rejects repeated coordinates, including overlaps with `test` data. All test coordinates must be inside the measured grid.

The response interpolates linearly in angle and frequency, with gain interpolated in dB. Frequencies outside the table fail validation. Angles outside the table suppress observations and mark coverage unknown. **Fixed** subtracts the radio's fixed calibrated delay. **Table** subtracts the interpolated delay while retaining its random uncertainty. The radio quality percentage measures delay tolerance using Gaussian uncertainty and nominal residual path offsets. It cannot account for unknown steering biases or correlated hardware errors.

The results show input data, predicted responses and residuals. Only held-out `test` rows count toward RMS gain error, RMS delay error and 95% delay containment. The latter uses combined test and fit uncertainty assuming independence. With no holdout rows these statistics remain unavailable. A unique coordinate does not guarantee independent calibration. Use separate measurement sessions, record the test article and inspect the response evidence before trusting hardware margins.

### Meridian fault and calibration check

Enable Distribution, choose Example response and enable the default +300 to +420 s synthetic receiver fault. Run the four-hour mission once per mode with unchanged seed. The following measurements are reproducible examples from this configuration.

| Mode | Alerts | Exclusions | GNSS availability | Largest reported raw position error on an alert |
|---|---:|---:|---:|---:|
| Monitor | 12 | 0 | 100% | 26.70 m |
| Reject | 12 | 0 | 99.10% | No fix |
| Exclude | 12 | 12 | 100% | 2.77 m |

The three independent synthetic response checks gave 0.138 dB gain RMS and 0.268 ns delay RMS. The selected signal epoch changed to +600 s with the example response. In Exclude mode, fixed and table delay correction yielded virtual bench position p95 values of 11.98 and 11.94 m. This small change on one seed does not establish superiority. Use matched observations and multiple seeds in a trade.

Run `node --test tests/engineering-calibration.test.mjs` to repeat the [eight new checks](tests/engineering-calibration.test.mjs), including analytic timing covariance, holdout isolation, interpolation, measurement gating, acquisition replay and a serialized mission restart.

## Interpret the virtual bench

Open **PNT & signals → Lab**. The local receiver list defines a synthetic east/north plane in kilometres, with receiver heights in kilometres and velocities in metres per second. The stationary test source has two coordinates in metres on the plane. These coordinates generate measurements and score errors. The position estimator accepts only receiver geometry, observations, uncertainties, carrier frequency and estimator choice.

The fastest way to compare estimators is to keep the geometry and seed fixed and change the estimator. **TDOA** fits arrival-time differences, **FDOA** fits frequency differences, and **AOA** fits horizontal bearings. The combined choices fit multiple types together. **Joint** includes all three. Review **Beacon measurements**, **Position estimate** and **Position trials**.

- The selected flight epoch is the strongest detected signal. Its signal-to-noise ratio scales the measurement noise. The first virtual receiver uses its clock, timing covariance and available position and velocity uncertainties. The remaining receivers have independent reference errors. Without a detected epoch, Studio runs a standalone synthetic bench and leaves the mission's bench metrics unavailable.
- Trial one uses the selected clock realization. Subsequent trials draw independent receiver errors under the configured covariance. Every trial uses shared unknown emission time and frequency offsets. The estimator eliminates those nuisance parameters while retaining covariance between measurements. A large common offset should leave the differential fit unchanged.
- A solver searches from multiple fixed starting points, checks conditioning, and marks ambiguous and unobservable cases unresolved. These probes cannot prove that every possible branch was found. The reported 95% ellipse is a local linear approximation. Its angle is measured from east toward north. Position sigma is the square root of the sum of the two horizontal variances.
- Availability counts resolved trials over all attempted trials. Containment and error percentiles use the resolved population. Inspect both metrics together. The virtual formation has fixed local geometry and idealized velocities. It does not simulate multiple orbiting vehicles or establish geodetic location accuracy.

**I/Q samples** displays a short synthetic pilot or alternating calibration sequence with residual frequency shift, phase perturbations, noise, quantization and clipping. The reported effective sample SNR includes distortion relative to the ideal waveform. **SigMF archive** packages the JSON metadata and interleaved little-endian float32 samples in a local tar file following the [SigMF recording and archive format](https://sigmf.org/). The normalized values are dimensionless. This optional window is independent of the mission's energy decision.

## Calibrate and score the controlled window classifier

**PNT & signals → Classifier** controls a separate labeled bench test. The pilot frequency and complex sample rate follow **Lab**. The classifier uses scale-independent pilot correlations and a one-sample complex correlation. It learns one mean feature vector per known class. A window beyond the match limit from all prototypes is marked unknown. Match percentage expresses the distance to the rejection threshold. It is a similarity measure, with no probability calibration.

1. Use **Example CSV** for a reproducible template, or prepare authorized bench windows sampled at the same rate and pilot frequency. Use **Load calibration CSV**. Inputs are part of the saved configuration, so review the export scope before sharing a project.
2. The required CSV header is `window,split,label,i,q`. Use one finite complex sample per row, in acquisition order, with a simple alphanumeric window ID. Each window must have exactly the configured number of samples, a positive multiple of 16. The split is `train` or `test`. Known labels are `quiet`, `pilot`, `alternating` and `overlap`. The label `unknown` is reserved for test windows. The importer rejects malformed samples, conflicting labels, mixed splits and exact duplicate train/test windows. Separate measurement sessions are still necessary to avoid near-duplicate leakage.
3. The synthetic generator adds independent windows for each class. Set training per class and holdout per class to zero to evaluate only the supplied data. In this mode each known class needs training data, plus at least one held-out window across the test set.
4. In **Class matrix**, rows are true classes and columns are assigned classes. In **Class events**, inspect the distance, match score, source and latency. Test labels affect the scorecard only. Imported accuracy is reported separately in **RF bench**.
5. Event period and processing time describe a serialized bench queue. Processing load beyond 100% creates a backlog. This queue is separate from the mission recorder and computer. The false-alarm rate counts a known active report in a quiet test window, scaled to one hour of quiet windows at the configured cadence. Wilson bounds assume independent test windows.

## Validation

The [browser model tests](tests/engineering-signals.test.mjs) run with `node --test tests/engineering-signals.test.mjs`. The optional [independent comparison](validation/engineering-signals-reference.py) runs with `python validation/engineering-signals-reference.py` using NumPy and SciPy. Python is only used by this development check.

| Check | Recorded result |
|---|---|
| One synthetic clock step | 125 ns appeared in the GNSS clock estimate, RF delay and sample tag. No duplicate step occurred. |
| Oscillator diffusion | 1,500 seeded trials at two times yielded standardized second moment 0.987 and 95.1% within ±1.96 standard deviations. |
| Analytical cases | A linear-watt link calculation, symmetric four-receiver covariance and exact time, frequency and bearing solutions matched. A mirrored fixture was rejected. |
| Independent numerical reference | Ten fits across the standalone and integrated cases, each with all five estimators. Repeating the check with Distribution enabled, Exclude and the example fault, and Example response with Table correction gave ten additional fits. Across these runs the maximum position difference was below 0.007 mm. The largest ellipse semiaxis difference was below 0.001 mm. Python fitted explicit common offsets, used central differences and recovered covariance via singular values. |
| Archive and replay | Python's tar reader and NumPy recovered all 128 complex samples at exported precision. Restarting the integrated study from a JSON checkpoint at step 573 reproduced the final metrics and laboratory results. |
| Standalone synthetic bench | In 1,000 seeded joint trials, 95.3% of estimates were inside the nominal 95% confidence ellipse. |
| Integrated four-hour example | The strongest detected epoch was +9,010 s. The default joint test resolved 64 of 64 trials. Of these, 62 were inside the nominal 95% ellipse. The position error p95 was 11.66 m for that virtual bench. |
| Independent synthetic windows | 64 training windows and 160 held-out windows yielded 159 correct classifications. The Wilson interval for accuracy was 96.55%–99.89%. Zero false reports in only 32 quiet windows still allowed an upper endpoint of about 386 per hour at the configured one-second cadence. |

These checks establish numerical consistency under shared simulated measurements and assumptions. They provide no flight calibration, measured classification performance or validation of an installed spacecraft payload. Before using predictions for hardware sizing, compare representative operating conditions with independent hardware measurements and inspect the full uncertainty budget.
