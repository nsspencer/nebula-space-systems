# Seven days ahead

Open [the interactive report](../output/Orbit-forecast/Validation.html). Choose a campaign, select a spacecraft row and move the slider through the 169 hourly samples. Use the checkboxes to isolate individual curves and the component menu to see the direction of the error. To replay an orbit in Studio, open an exported JSON file from Scenarios. Files ending in `-fit.json` include estimated force parameters. The scenario contains the forecast and its initial conditions. The independent comparison lives in the report.

## What the numbers measure

These are retrospective tests of the Advanced numerical propagator, starting from postprocessed precise orbit solutions. The comparison evaluates 66 starts across 16 spacecraft. It covers 198 endpoints and 11,154 hourly comparisons including the start. Each arc runs without orbit updates. At 24, 72 and 168 hours the score is the Euclidean distance between the predicted and reference Earth-fixed positions at exactly the same UTC instant. No alignment or interpolation of the reference is performed.

The initial solutions can themselves incorporate observations taken after the start. The exercise assumes these unusually good states were available at epoch. It ignores publication latency. It does not measure live TLE, SGP4 or onboard navigation accuracy. Differences include reference uncertainty, velocity estimation, force and orientation errors, spacecraft assumptions and any unmodeled maneuvers. Results are sample statistics, with correlated dates and some overlapping arcs. They are unsuitable as formal confidence bounds.

| Spacecraft | Starts | Mean height, km | Day 1, m | Day 3, m | Day 7, m | Worst day 7, m | Previous day 7 median, m |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Swarm A | 4 | 474 | 626.8 | 6,302 | 26,990 | 73,776 | 27,349 |
| Swarm B | 4 | 509 | 278.6 | 3,636 | 18,265 | 46,077 | 23,272 |
| Sentinel-1A, 2019 | 3 | 697 | 1.78 | 38.6 | 198.9 | 214.0 | 1,984 |
| Sentinel-1A, 2024 | 4 | 697 | 68.4 | 1,419 | 4,198 | 9,175 | 4,684 |
| LAGEOS-1 and 2 | 8 | 5,839 | 2.07 | 7.11 | 17.1 | 44.8 | 127.6 |
| Etalon-1 and 2 | 8 | 19,124 | 8.21 | 27.1 | 64.3 | 102.5 | 262.6 |
| GPS IIF | 12 | 20,183 | 3.56 | 13.7 | 31.9 | 131.2 | 335.3 |
| Galileo FOC | 12 | 23,222 | 8.96 | 32.7 | 244.3 | 449.4 | 229.5 |
| BeiDou-3 inclined geosynchronous | 11 | 35,786 | 40.1 | 123.7 | 309.7 | 574.5 | 730.9 |

The day columns show medians with fixed spacecraft properties, before fitting any extra parameters. For even sample counts the median averages the middle pair. Height is mean geocentric radius minus 6,378.137 km from the sampled products. The studies do not compare identical spacecraft at different heights, so differences cannot be attributed to altitude alone.

The model reduced the error in 62, 56 and 55 of 66 matched comparisons. The first 51 March starts informed development. The 15 June starts used the same class assumptions and fitting rules without adjustment. On June alone the updated model improved 15, 12 and 10 of 15. At seven days the three June Galileo forecasts, Swarm B and Sentinel-1A got worse. The prior numerical model agreed exactly with the frozen pre-change March position-error norms when replayed.

## What changed in Studio

- The former solver integrated directly in TEME of date as though its axes were constant. The updated solver freezes the integration axes at epoch, transforms the forces at each step and includes the frame rate in both velocity conversions. The public state remains in TEME of date.
- The comparison uses [NASA GMAT’s EGM96 field](https://raw.githubusercontent.com/nasa/GMAT/main/application/data/gravity/earth/EGM96.cof) through 48 × 48 for low orbits, 24 × 24 for LAGEOS and 12 × 12 for the higher spacecraft. The baseline uses the former maximum 12 × 12 throughout. The update adds a degree-two elastic Earth tide, the Schwarzschild correction and idealized radial recoil for Earth-pointing antennas. These changes are tested together. The comparison does not isolate the benefit of each term.
- Both solvers use the same seed, daily environmental assumptions, Sun and Moon, finite-disk shadow and projected areas. Drag is enabled for Swarm and Sentinel. New Advanced designs default to the precision settings at 48 × 48, with drag and antenna power left for the user to specify. Old explicit settings keep their previous values. Use the exported scenarios to reproduce the exact campaign configurations.

## Reference data and forecast cutoff

- [ESA Swarm reduced-dynamic center-of-mass products](https://swarm-diss.eo.esa.int/#swarm/Level2daily/Latest_baselines/POD/RD) for A and B use SP3xCOM_2_ baseline 0203, IGS20. The extractor converts GPS time to UTC, checks the supplied velocity against a position derivative and retains 15-minute states. See the [precise orbit method](https://doi.org/10.1007/s10291-018-0746-6).
- [Sentinel-1A precise orbits in 2019](https://step.esa.int/auxdata/orbits/Sentinel-1/POEORB/S1A/2019/03/), [March 2024](https://step.esa.int/auxdata/orbits/Sentinel-1/POEORB/S1A/2024/03/) and [June 2024](https://step.esa.int/auxdata/orbits/Sentinel-1/POEORB/S1A/2024/06/) supply Earth-fixed UTC positions and velocities. The 15-minute samples use the central portion of each daily file. All 10-second quality flags are checked. The 2019 arcs overlap and have no maneuver flags. Each 2024 arc crosses multiple DEGRADED-MANOEUVRE windows, which can also lower the reference quality. Markers show the first flagged sample in each window. Flags are neither precise burn times nor measured velocity changes. The predictions do not replay those burns.
- [ESA laser-ranging orbits](https://navigation-office.esa.int/products/slr-products/) are retrospective v90 weekly SP3 estimates for LAGEOS and Etalon in ITR20, retained every 30 minutes with UTC velocities. Overlapping midnight samples use the newer arc. The extractor checks position continuity and the velocity scale.
- [ESA final multi-GNSS orbits](https://navigation-office.esa.int/products/gnss-products/2305/) provide 5-minute terrestrial positions in ESA0MGNFIN. The test uses G03, G08, G09, E02, E04, E05, C38, C39 and C40. [The June archive](https://navigation-office.esa.int/products/gnss-products/2318/) lacks C38 in the June 14 solution, so only its June trial was excluded. The two remaining BeiDou spacecraft and C38 are inclined geosynchronous. No equatorial geostationary satellite was tested.
- For Swarm and GNSS the start is 11:59:42 UTC, corresponding to 12:00:00 GPS time with an 18-second offset. Laser-ranging starts use 12:00:00 UTC. Dates are March 10, 17 and 24 and June 10 of 2024. Sentinel-1A starts at 12:00:02 UTC on March 19, 22 and 24 of 2019, March 9, 16 and 23 of 2024 and June 10 of 2024.
- GNSS starting velocity uses only the last 25 positions ending at the start. A one-sided degree-nine polynomial least-squares derivative over two hours removes nominal Earth spin before differentiation and returns the derivative in the Earth-fixed frame. The other products include velocity. No later positions enter either initial velocity or the earlier-tracking experiment.
- [Orekit data](https://gitlab.orekit.org/orekit/orekit-data) supplies Earth orientation and CSSI weather. Only complete days ending before the forecast start enter the forecast. UT1−UTC and polar motion project linearly from the last two daily records. Celestial pole corrections remain fixed. The last daily F10.7, trailing 81-day mean flux and trailing seven-day mean Ap are held constant. These persistence estimates do not reconstruct operational forecasts. Historical observed weather with a centered flux mean appears only as a separate hindsight curve for March Swarm.

## Spacecraft and unresolved errors

Swarm physical inputs use [ESA SC_xDYN data](https://swarm-diss.eo.esa.int/#swarm/Level1b/Latest_baselines/SC_xDYN) from March 1, before the tests. The assumed masses are 383.661 and 414.086 kg, projected drag areas 1.118 and 1.151 m², nominal solar areas 3.62 and 3.42 m² and reflectivity 1.3. Sentinel uses a simplified 2,200 kg geometry with 5.57 m² for drag, 40 m² for sunlight and reflectivity 1.2. See [Sentinel geometry](https://adgeo.copernicus.org/articles/50/87/2020/adgeo-50-87-2020.pdf#page=6). Low orbits use a constant drag coefficient of 2.2. These are modeling assumptions. The largest error was Swarm A from March 17 at 73.776 km, of which −73.775 km was along track. The March hindsight weather run still leaves substantial errors. The data cannot uniquely separate atmospheric density, winds, changing effective drag and attitude, or other disturbances.

The sphere models use [ESA laser-ranging parameters](https://navigation-office.esa.int/products/slr-products/esa.dsc). For navigation satellites the reference information includes [IGS spacecraft metadata](https://files.igs.org/pub/station/general/igs_satellite_metadata.snx), [GPS pressure models](https://adgeo.copernicus.org/articles/55/33/2021/adgeo-55-33-2021.pdf#page=9) and [BeiDou pressure studies](https://www.mdpi.com/2072-4292/14/6/1460). Nominal solar accelerations at 1 au are 108, 114 and 80 nm/s² for GPS, Galileo and BeiDou, with assumed net nadir powers 240, 265 and 310 W. They approximate spacecraft behavior without measured attitude or transmit histories. All parameters, including individual masses, are in the exported files.

The separate tracking experiment holds the initial state fixed and fits residuals at the preceding 24 hourly epochs using backward propagation. It estimates an area multiplier for drag in low orbit or solar pressure for BeiDou. GPS and Galileo use seven regularized [empirical solar pressure terms](https://satkit.dev/guide/ecom/) added to the simple area model. The linearized fit uses a nominal 0.20 m position weight and coefficient prior scales of 20, 3, 5, 5, 5, 5 and 5 nm/s². Model choices were explored on March data. The fit skips laser-ranging spheres and prior days with flagged maneuvers.

The combined seven-day Galileo median worsened from 229.5 to 244.3 m without a fit. Prior tracking brought this to 24.5 m and reduced the BeiDou median from 309.7 to 48.4 m. June Galileo alone improved from 320.7 to 23.3 m with the prior fit. Fitting can also hurt, as seen for Swarm A and some GPS arcs. Studio supports the fitted coefficients, but does not automatically retrieve or fit prior tracking.

## Files and reproduction

Summary.csv includes combined, March and June medians and maxima. A blank group statistic means at least one trial lacks that calculation. Checkpoints.csv and Hourly.csv include the reference XYZ in metres, elapsed hours, cumulative flag-window count and residuals for each available model. Positive signed components mean prediction minus reference along outward radius, transverse direction and orbit normal. The directions use reference Earth-fixed position and velocity with nominal Earth rotation added back. The 3D norm is independent of the chosen basis.

References contains the reference extracts, the source URLs and SHA-256 digests inside the product JSON, and both full-precision forecast result files. Times are UTC Unix milliseconds in JSON and ISO UTC in CSV. Each forecast series stores 3D distance, radial, along-track and orbit-normal residuals in metres in that order. The ZIP omits raw source archives and the Studio runtime.

From the project root with Node dependencies installed, the following commands use the saved reference extracts offline. Campaign commands refresh the scored JSON files. The browser check needs a local Chromium installation.

```sh
node validation/forecast-campaign.mjs
node validation/forecast-campaign.mjs --june
node validation/forecast-report.mjs
node --test tests/precise-forecast.test.mjs
node validation/check-forecast-browser.mjs
```

To re-extract the data from ESA, run the following with Python 3.10+ and curl. The Swarm parameter step also uses NumPy and cdflib. The last two commands use the same Orekit JPype and archive setup as validation/README.md. Compare digests before replacing reference solutions if the upstream products change.

```sh
python validation/truth-science.py
python validation/swarm-parameters.py
python validation/truth-sentinel.py
python validation/truth-sentinel.py --2019
python validation/truth-slr.py
python validation/truth-gnss.py
python validation/truth-june.py
python validation/truth-environment.py
python validation/truth-environment.py --june
```
