# Station holdout protocol · LAGEOS-2

## Fixed plan

Use the [Orekit 13.1 LAGEOS-2 test resources](https://github.com/CS-SI/Orekit/tree/13.1/src/test/resources/orbit-determination/Lageos2) on 13 February 2016. The CRD file contains actual laser normal points, and the SGF Consolidated Prediction Format file supplies a separate predicted orbit. Its last epoch is 23:55 UTC. Exclude all observations dated outside the prediction day before fitting. Train through 23:00 UTC and withhold both remaining Hawaii passes from the fit. No held-out observation determines an orbit, calibration parameter, outlier rejection, noise level or fit cutoff.

Use nominal-trajectory correction mode, the default initial position and velocity priors of 150 m and 0.05 m/s, process noise of 10⁻⁶, a 20 s integration step, Huber threshold 2.5, rejection threshold 6 and a fixed 10° elevation mask. Use 20 m as the scalar observation sigma from Orekit’s `od_test_Lageos2.in` for each station. Allow a 2 m constant bias prior for remaining station offsets. Report training updates, excluded and rejected rows, normalized residuals, held-out bounds and containment. Before inspecting results, use the following numerical screening thresholds.

- Require agreement within 5 mm between independent Orekit station-to-seed ranges and the browser's Earth-fixed range evaluation at the same UTC millisecond.
- Require at least 8 held-out normal points above the mask, RMS below 40 m and at least 80% of predictions inside ±1.96 combined standard deviations. Flag conservative intervals if the normalized RMS is small.

The observation sigma is a conservative orbit-fit weight used by the reference example. It exceeds the normal-point timing precision. This small correlated sample can exercise the estimator and uncover gross biases. It cannot establish covariance calibration, operational precision, absolute position accuracy or equivalence to a commercial orbit determination product. See [ESTIMATION.md](ESTIMATION.md) for the separate synthetic coverage experiment.

## Source preparation

The [offline fixture generator](validation/tracking-lageos.py) uses the Orekit 13.1 copies of [ILRS laser normal points](https://github.com/CS-SI/Orekit/blob/13.1/src/test/resources/orbit-determination/Lageos2/lageos2_20160214.npt), [SGF orbit prediction 5441](https://github.com/CS-SI/Orekit/blob/13.1/src/test/resources/orbit-determination/Lageos2/lageos2_cpf_160213_5441.sgf) and [station settings](https://github.com/CS-SI/Orekit/blob/13.1/src/test/resources/orbit-determination/Lageos2/od_test_Lageos2.in). The resource paths and SHA-256 hashes identify the source inputs in the [derived fixture](validation/inputs/tracking-lageos.json). These public test files are an archival copy. No claim is made that the originating stations or the ILRS certified this particular selection. The application never requires a network connection to these sites.

- Read the actual H4 calendar date per session, including uppercase and lowercase record identifiers. Of 95 normal points, 42 fall on February 11, 12 or 14 outside the selected prediction span. No data are discarded based on residual size.
- Interpret [CRD normal-point records](https://ilrs.gsfc.nasa.gov/docs/crd_v1.01.pdf#page=17) with event 2 as ground transmit time and a two-way time of flight. Use half the measured flight time multiplied by the speed of light as range. Approximate the bounce UTC by the light-time midpoint rounded to the nearest ms for the current tracking interface. No correction uses post-fit residuals.
- At each station evaluate the Orekit Mendes–Pavlis optical path delay using the nearest meteorological record in that session, nominal CPF elevation and the recorded laser wavelength. Subtract the [conventional 251 mm LAGEOS centre correction](https://ilrs.gsfc.nasa.gov/docs/1995/Eurolas_1995.pdf#page=36) from the modeled delay. The signed result adds to predicted centre range, since the measured laser return is to the reflector.
- Interpolate the 300 s Earth-fixed CPF samples locally with twelve knots. Convert positions and derivatives to TEME every 30 s using Orekit 13.1.9 and supply four daily EOP rows. The independent station comparison evaluates Orekit directly at each observation epoch, with the original geodetic station coordinates. The browser interpolates a separate 30 s ephemeris and computes station geometry in its own frame implementation.

The prediction mode receives the pre-existing CPF forecast over the holdout period. This is local correction of an independent forecast. It does not demonstrate that a fitted osculating state propagated alone would reach these accuracies. Station motion, loading and tides, site-specific reflector corrections, submillisecond transmit timing, full two-way light-time iteration and relativistic terms are outside this experiment. Do not use these residuals to infer geodetic laser precision.

## Results

The [browser exercise](tests/tracking-lageos.browser.mjs) created a blank scenario, inserted the prediction and three stations through the script console, loaded the station data and configured the real estimator through the GUI. The browser worker performed all filter updates and output exports. The [setup](output/Tracking-station/Lageos-station-holdout-0dSFxT/setup.jpg), [fit](output/Tracking-station/Lageos-station-holdout-0dSFxT/fit.jpg), [holdout bounds and residuals](output/Tracking-station/Lageos-station-holdout-0dSFxT/held-out.csv) and [score](output/Tracking-station/Lageos-station-holdout-0dSFxT/score.json) preserve the run.

| Station | Training points | Innovation RMS (m) | Normalized RMS |
|---|---:|---:|---:|
| YARL | 12 | 0.563 | 0.0183 |
| HA4T | 16 | 0.877 | 0.0175 |
| MATM | 14 | 0.458 | 0.0144 |

All 42 training observations updated the filter. None were excluded, downweighted or rejected. All 11 held-out HA4T measurements were inside the ±1.96σ observation bounds. Their RMS was 1.198 m, signed mean −1.134 m, largest absolute residual 1.702 m and normalized RMS 0.0401. Prediction half-widths ranged from 45.44 to 93.85 m. The original SGF forecast gave 1.175 m RMS, **about 2.3 cm better than the fitted correction**. The generous intervals and low normalized residuals suggest conservative weights. The fit screen now displays both errors and flags small normalized residuals for review. Neither the discrepancy nor the bounds were tuned away using these eleven observations.

The [regression](tests/tracking-lageos.test.mjs) agreed with Orekit station geometry to 1.407 mm across 53 epochs, passing the 5 mm target. It also shifted every holdout value by 5 km. Containment fell to zero while both fitted and final states stayed identical, confirming the holdout data never feed back into estimation.

To rerun, use `node --test tests/tracking-lageos.test.mjs tests/tracking-estimation.test.mjs` and `node tests/tracking-lageos.browser.mjs`. To rebuild the fixture put the three original files in `.orbital-cache/orekit-civil`, prepare the same Orekit runtime and data as `validation/advanced-orekit.py`, then run `python validation/tracking-lageos.py`.
