# Clock comparison and holdover

[Studio PNT](PNT.md) compares the local clock with a reference clock. Positive phase means the local clock is ahead. Positive fractional frequency means it runs faster. The corrected phase is the time error that remains after subtracting the estimated local lead. A perfect transfer still follows any error in the reference itself.

## A bench experiment

Use the bench link with two ideal clocks, zero timestamp and calibration sigmas, a 20 ns common path bias and 6 ns forward-minus-reverse asymmetry. The readings illustrate why calibrating both directions matters.

| Mode | Measured local lead | Corrected error |
| --- | ---: | ---: |
| One-way | +23 ns | −23 ns |
| Two-way | +3 ns | −3 ns |

Next, choose an oscillator with nonzero frequency uncertainty. Schedule a 120 s link outage starting at 180 s, with an exchange every 60 s and samples every 10 s. The last pre-outage exchange occurs at 120 s. At 290 s the estimate has coasted for 170 s. At 300 s the link can update again. Set the outage to begin at zero to see an uninitialized clock.

## Exchange model

The reference transmits at event 1 and the local clock receives at 2. For two-way transfer the local clock replies at 3 after a known turnaround, then the reference receives at 4. Each row's epoch is the final reception. The bench has zero geometric delay and always has line of sight.

Each physical leg solves backwards for the emission time. Within the exchange the model extrapolates each endpoint linearly from its ECEF position and velocity at the row epoch. It rotates the emitter into the receiver's Earth-fixed frame over the light time, following [ESA's reception-frame equations](https://gssc.esa.int/navipedia/index.php?title=Satellite_Coordinates_Computation). The light speed is 299,792,458 m/s and the Earth rotation rate is 7.2921151467 × 10⁻⁵ rad/s. Each leg must clear the WGS 84 ellipsoid. The elevation mask applies at either endpoint up to 20 km in ellipsoidal height. This modeling choice permits orbital crosslinks below the local horizontal.

Let T1 through T4 be clock readings and F and R the forward and reverse geometric delays. The [one-way delay correction](https://tf.nist.gov/time/oneway.htm) and [two-way differencing principle](https://www.nist.gov/pml/time-and-frequency-division/time-distribution/two-way-satellite-time-and-frequency-transfer) give these observables in seconds.

    forward = T2 − T1 − F
    reverse = T4 − T3 − R
    one-way observable = forward
    two-way observable = (forward − reverse) / 2

The received timestamps include residual path errors after calibration. A common delay C and differential delay D give C + D/2 forward and C − D/2 reverse. Each includes a configured signed bias and an independent Gaussian error drawn once per run. The persistent one-sigma floor is sqrt(σC² + σD²/4) for one-way and σD/2 for two-way. Deterministic biases shift the residual and are excluded from the sigmas. Each timestamp adds independent Gaussian noise with variance V. Its contribution to observable variance is 2V one-way or V two-way.

## Filter and uncertainty

The Kalman filter tracks relative phase and two slow fractional rates. Separate rates allow for clock drift during propagation and turnaround. The clock model uses white and random-walk frequency noise with deterministic aging, following the phase and rate formulation in [NIST's JY1 paper, equations 1–5](https://tf.nist.gov/general/pdf/2910.pdf#page=2). The implementation here compares two devices directly.

For event offsets d1 through d4 relative to the row epoch, the clock phase contribution at each stamp is the row phase plus d times fractional frequency plus ½ d² times aging. The observation matrix for local-minus-reference phase, local rate and reference rate is [1, 0, −d1] one-way or [1, (d2 + d3)/2, −d1/2] two-way, with d4 = 0. Known aging is removed separately. The filter starts from the first successful exchange with the specified rate means and variances. It estimates the unknown phase from timestamps. The first innovation is undefined.

Over a gap of h seconds, each oscillator adds white FM phase variance qPhase × h and random-walk FM phase variance qFreq × h³/3. Its rate variance increases by qFreq × h, with phase-rate covariance qFreq × h²/2. The reference enters relative phase with a negative sign. The two oscillators evolve independently. The update uses Joseph form for numerical stability. The persistent calibration variance is added to reported phase uncertainty outside the filter so repeated exchanges cannot average it away.

## API and units

[`public/pnt-transfer.mjs`](public/pnt-transfer.mjs) exports `transferDefaults`, `normalizeTransfer(raw)` and `transferSeries(settings, times, localTruth, refTruth, localState, refState, localClock, refClock)`.

- Supply strictly increasing, nonnegative elapsed seconds and aligned truth arrays from [`clockSeries`](public/pnt-clock.mjs). Use independent seeds for the two clocks. Pass the corresponding oscillator settings as the final two arguments.
- Pass two functions of elapsed seconds returning `{position:[x,y,z], velocity:[vx,vy,vz]}` in ECEF metres and metres per second, or two nulls for the bench. A missing state blocks the link.
- Each scheduled exchange occurs at the first input sample on or after the due epoch. The schedule starts at the first sample. At most one exchange occurs per row. Use a sample interval that divides the exchange interval to represent every event exactly. The outage includes its start and excludes its end, evaluated at the row epoch.

| Setting | Default | Meaning |
| --- | ---: | --- |
| `mode` | `two-way` | `one-way` or `two-way` |
| `intervalS` | 60 | Positive seconds between scheduled exchanges |
| `turnaroundMs` | 1 | Local reply time in milliseconds for two-way exchange |
| `timestampSigmaNs` | 1 | Independent noise per stamp in ns |
| `pathBiasNs`, `pathSigmaNs` | 0, 1 | Signed common delay and its uncertainty in ns |
| `asymmetryNs`, `asymmetrySigmaNs` | 0, 1 | Signed forward minus reverse delay and its uncertainty in ns |
| `minElevationDeg` | 0 | Near-surface elevation cutoff from −90° to +90° |
| `outageStartS`, `outageDurationS` | 0, 0 | Elapsed start and duration of a planned transfer outage in seconds |
| `seed` | 43 | Unsigned 32-bit integer controlling calibration and timestamp draws |

Each returned row separates the following data.

| Fields | Interpretation |
| --- | --- |
| `t`, `rangeM`, `forwardS`, `reverseS`, `visible` | Row epoch, simultaneous separation in metres, path delays in seconds and geometric availability. The one-way reverse delay is null. |
| `attempted`, `updated`, `status`, `outage` | Scheduled opportunity, successful exchange, state and planned gap. States are `sync`, `tracking`, `blocked`, `outage` and `waiting`. |
| `initialized`, `holding`, `ageS` | Whether there has been a successful exchange, whether a gap currently prevents contact after initialization, and seconds since last update. |
| `stamps` | `t1S` through `t4S` are clock readings since the study origin. Use `t1OffsetS` through `t4OffsetS` relative to the row epoch for precise differences on long runs. Unused stamps are null. |
| `observableS`, `measuredS`, `innovationS` | Geometrically corrected difference, phase observation adjusted to the row epoch with predicted rates and aging, and discrepancy from predicted phase. Available only on updates. |
| `rawS`, `rawY`, `estimateS`, `estimateY`, `correctedS`, `correctedY` | Simulated differences, filter estimates, and raw minus estimated residuals. S means seconds and Y means fractional frequency. Multiply by 10⁹ for ns and ppb respectively. |
| `measurementSigmaS`, `calibratedSigmaS` | Per-exchange noise including calibration uncertainty, and the persistent component alone. |
| `sigmaS`, `sigmaY`, `covSY` | Phase and frequency standard uncertainties and covariance between phase and slow relative rate. Frequency uncertainty includes white noise over the readout gate. |

Estimates, residuals, age and filter uncertainties stay null until initialization. A blocked or planned gap after initialization propagates the last estimate and covariance. The physical clock histories remain free-running.

## Validation and limits

Run `node --test tests/pnt-transfer.test.mjs`. The tests include an analytic moving polar link, the first-order Earth rotation term, occultation, turnaround and aging, irregular sampling, holdover and a check that changing hidden clock truth during an outage leaves the correction unchanged. Across 1,500 seeded two-way bench realizations, the RMS phase residual divided by predicted sigma ranged from 0.990 to 1.020 at six epochs spanning updates and holdover. This checks internal statistical consistency for the tested settings.

Use short exchanges relative to changes in endpoint motion and clock rate. The model assumes known geometry, known aging and immediate availability of exchanged timestamps at final reception. It approximates within-exchange phase with the sampled rate and aging. It treats finite-gate white readout noise as independent when computing measurement and frequency uncertainty, ignoring overlap and phase correlations. This approximation matters most for overlapping gates or long exchanges. At the first row, earlier events are back-extrapolated from the initial states. The model excludes terrain, link budget, packet queues, clock steering hardware, explicit atmospheric propagation, ephemeris errors and relativistic clock-rate shifts. Path settings let the user study residual delay sensitivity. No external time service is contacted.
