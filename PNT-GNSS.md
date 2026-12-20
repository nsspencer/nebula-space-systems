# Single-epoch GNSS in Studio

[Studio's PNT study](PNT.md) asks whether a receiver can estimate its position, velocity and time along a trajectory. Each sample simulates code and Doppler measurements, solves a fresh fix and compares the estimate with scenario truth. This is a civil design simulation. Availability counts solutions meeting the selected tracking and geometry requirements. See the [receiver hardware model](PNT-HARDWARE.md), [attitude conventions](PNT-POSE.md) and [Meridian comparison](MERIDIAN.md). It does not establish operational navigation integrity.

## Reading a result

- **Above mask** counts transmitters with valid states, a clear path and sufficient elevation. A spacecraft can see below its tangent plane. Try a negative mask to include those links. Earth still blocks paths through the ellipsoid.
- **Tracked** counts the signals retained by the receiver. When using geometry only, every qualifying line of sight is tracked. When using mounted antennas, acquisition and loss of lock also apply. Set a minimum signal count or maximum PDOP under GNSS to exclude weak geometries. A rejected fix can still have useful individual signals.
- **Used** counts measurements from distinct transmitters in a successful solution. Four independent directions are required. Four nearly coplanar directions can leave one coordinate effectively unconstrained. Fewer than four, singular geometry and failed convergence return an outage with a reason, zero used and null estimates. Any visible measurements remain available for inspection.
- **Error** compares an individual estimate to the known trajectory. Position and velocity errors are 3D lengths. Clock errors in the solver are signed estimate minus truth. The residual after applying a clock correction has the opposite sign at the fix.
- **Sigma** for a vector is the square root of the trace of its 3D covariance, a predicted 3D RMS. Clock bias and drift sigmas are scalar standard deviations. The numbers describe the specified error model. A single draw may exceed them.
- **DOP** describes geometry alone. Higher position DOP means greater amplification of equal, independent range errors. Horizontal and vertical DOP use local east, north and up. Time DOP is in range-equivalent units. Formal errors also account for unequal measurement quality. See ESA's [positioning error definitions](https://gssc.esa.int/navipedia/index.php/Positioning_Error).
- **Residual RMS** measures agreement with the fitted observations. With exactly four measurements a fit can have tiny residuals and substantial position error. Check the geometry and truth comparison as well.

## Constellation and geometry

The nominal source uses the 24 baseline slots, six planes, 26,559.8 km radius and 55° inclination of the [GPS Standard Positioning Service Performance Standard, fifth edition](https://www.navcen.uscg.gov/sites/default/files/pdf/gps/geninfo/2020SPSPerformanceStandardFINAL.pdf#page=48), Tables 3.2-1 and 3.2-3. Slot labels A1 through F4 identify synthetic transmitters. The operational fleet can include additional vehicles, as described by [GPS.gov](https://www.gps.gov/space-segment).

The slot phases start at GPS week 1930, corresponding to 2016-12-31 23:59:43 UTC in Table 3.2-1. Studio supplies an elapsed offset from that reference. The model approximates the repeating ground tracks of [Appendix A.2.4](https://www.navcen.uscg.gov/sites/default/files/pdf/gps/geninfo/2020SPSPerformanceStandardFINAL.pdf#page=83) using constant Earth spin, mean nodal regression of −0.0402° per day and a circular argument-of-latitude rate twice the magnitude of the Earth-fixed node rate. Velocities are analytic derivatives. The offset uses ordinary JavaScript UTC timestamps. Leap seconds, changes in Earth orientation and orbit maintenance are outside this approximation.

Scenario transmitters use their own ECEF state functions. Select them to study a proposed constellation. The experiment assumes each one transmits a compatible signal on a common system timescale. A missing state during signal flight removes that link from the sample.

For reception time t, the solver iterates the geometric light time τ until the residual is under 10 micrometres, with eight evaluations allowed. It evaluates the emitter at t − τ, rotates its position and velocity components through −ωτ about Earth's z axis and computes the path length in reception axes. Only the geometric range determines this delay. The code observable also contains receiver and transmitter clock errors. See ESA's [signal propagation and coordinate rotation](https://gssc.esa.int/navipedia/index.php/Satellite_Coordinates_Computation) and [IS-GPS-200N, Table 30-II](https://www.navcen.uscg.gov/sites/default/files/pdf/gps/IS-GPS-200N.pdf#page=185) for the rotation convention and spin value.

Elevation uses the geodetic normal of the [WGS 84 ellipsoid](https://earth-info.nga.mil/?action=wgs84&dir=wgs84). Azimuth increases clockwise from north. The occultation test checks the closest point on the link segment after scaling the ellipsoid into a unit sphere. It allows a small tangency tolerance and uses the lower endpoint as the limiting surface for sites below the reference ellipsoid. With a mounted receiver the solver next checks individual antenna masks, body boxes, transmit and receive patterns, polarization, power and tracking. Terrain and buildings are absent. The global elevation cut still applies, so lower it for a spacecraft looking toward the limb.

## Observation and fit model

In mounted mode, x and u in the following equations refer to the selected antenna phase center. The model adds the mounting point and rotated phase center offset to the position and adds the time derivative of that displacement to velocity. Light time is solved again for this phase center. Code delay adds a signed length to the code observable. The derivative of the carrier phase variation adds a signed rate to Doppler. The estimator uses only the mounting and calibration terms enabled in **Solution corrections**. Each accepted transmitter supplies one code and rate pair, including when multiple antennas track it.

Let s and v be the rotated transmitter coordinates and ECEF velocity components, x and u the receiver position and velocity, n the unit vector from receiver to transmitter, and c the speed of light. Differentiating the geometric delay gives the following model.

```text
rho      = |s - x|
factor   = 1 / (1 + n · (v + omega × s) / c)
rhoDot   = factor * n · (v - u)
code     = rho + c * (receiverBias - txClockError) + codeErrors
rate     = rhoDot + c * (receiverFractional - txDriftError) + rateError
Doppler  = -carrierHz * rate / c
```

Positive Doppler indicates approach when clock and measurement errors vanish. The correction factor accounts for the change in emission time and the rotation during signal flight. See ESA's [code-based positioning equations](https://gssc.esa.int/navipedia/index.php/Code_Based_Positioning_%28SPS%29) and the [GNSS-SDR observable conventions](https://gnss-sdr.org/docs/sp-blocks/observables/).

The fit assumes known transmitter time tags and corresponding navigation states. It holds those states fixed while iterating code-based position and receiver bias. The default start rounds the simulated receiver coordinates to a 10 km grid to select the local solution branch. An explicit initial position overrides it. The clock starts at zero. Updates must fall below 10 micrometres in combined position and clock-range units within 12 iterations. The velocity and fractional-frequency fit uses the resulting sightlines. The solver estimates both receiver clock terms freely. The source clock's uncertainty is not counted again as independent noise on each link.

Both fits use QR factorization by Givens rotations on rows scaled by inverse standard deviation. With zero variance throughout one block, the fit uses equal weights and zero measurement covariance. A Frobenius condition estimate of 10⁷ or above rejects the fit. This is a numerical guard. A study can impose much tighter error limits. The code covariance is R⁻¹R⁻ᵀ from the triangular factor. The rate covariance also propagates position uncertainty through the derivative of predicted range rate with respect to receiver position. DOP uses a separate unweighted matrix evaluated at the simulated geometry.

## Error budget

The following values are editable design inputs, with illustrative defaults. Each stochastic term is zero-mean Gaussian and independent across links and epochs. The stream is keyed by seed, elapsed time and transmitter ID. Replay, sample inspection and changes to the visibility of other signals preserve each draw.

| Option | Default | Meaning |
|---|---:|---|
| `maskDeg` | 5° | Minimum local elevation, from −90° to +90° |
| `carrierMHz` | 1575.42 | Carrier for conversion from range rate to Hz |
| `codeSigmaM` | 1 m | Code tracking error |
| `rateSigmaMps` | 0.05 m/s | Doppler tracking error expressed as range rate |
| `orbitSigmaM` | 0.8 m | Residual ephemeris error projected onto the range |
| `txClockSigmaNs` | 2 ns | Residual transmitter time error after correction |
| `txDriftSigmaPpt` | 5 parts per trillion | Residual fractional-frequency error |
| `atmosphereSigmaM` | 1 m | Zenith residual scaled by m = 1 / max(0.2, abs(sin elevation)) |
| `multipathSigmaM` | 0.5 m | Residual scaled by √m |
| `noise` | true | Disable to suppress draws while retaining formal uncertainty |

Independent contributions combine in quadrature. The elevation scaling is a bounded sensitivity assumption. Studio starts spacecraft studies with both environmental terms at zero and a −10° mask. Change them to explore other conditions. The model omits atmospheric ray tracing, orbit and clock error correlations, transmitter velocity errors, carrier phase ambiguity, relativistic corrections, tracking-loop dynamics and smoothing between samples. With antennas enabled, C/N₀ scales the independent code and rate tracking terms. Orbit, transmitter clock and propagation terms retain their separate uncertainties.

## Module interface

```js
import {solveGnssEpoch} from './public/pnt-gnss.mjs';

const fix = solveGnssEpoch({
  elapsedSeconds: 120,
  receiver: {position: [6378137, 0, 0], velocity: [0, 0, 0]},
  clock: {biasS: 2e-6, fractional: 1e-9},
  seed: 59,
  options: {maskDeg: 10},
  includeObservations: true
});
```

All states use Earth-fixed XYZ metres and metres per second. The optional `satellites` array accepts entries with a unique `id` and a synchronous `stateAt(elapsedSeconds)` function returning `{position, velocity}` or null. The first signal can be emitted before elapsed time zero. Omitting the array uses `nominalGnssSatellites(0)`. Pass an offset in seconds to that factory to shift the reference epoch. An empty array intentionally produces an outage.

`positionCovariance` and `velocityCovariance` are 4 × 4 arrays in ECEF order with a final clock coordinate in seconds and seconds per second, respectively. `observations` includes the rotated transmitter state, angles, light time, geometric range and rate, synthetic code and Doppler, residual transmitter clock terms, measurement sigmas and signed post-fit residuals. By default the array is empty to reduce the cost of long histories.

## Verification

Run `node --test tests/pnt-gnss.test.mjs`. The tests differentiate satellite positions and signal ranges independently, check the sign and size of Earth's rotation correction, solve noiseless ground and moving receivers, and exercise the orbital limb and geometry outages. A zenith ray plus four equally spaced rays at 30° gives the analytic checks HDOP² = 4/3, VDOP² = 5 and TDOP² = 2. Two 512-seed ensembles compare observed RMS with the propagated covariance, including a case where all velocity error comes from code-based position uncertainty. These checks establish internal consistency under the stated assumptions. No measured GNSS tracking data is used.
