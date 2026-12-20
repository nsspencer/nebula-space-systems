# Tidewatch with Advanced propagation

[Open in Studio](http://127.0.0.1:4173/?studio=tidewatch-advanced) · [Explore the comparison](http://127.0.0.1:4173/tidewatch-validation.html) · [Offline report](../output/Tidewatch-validation/index.html) · [Editable scenario](../output/Tidewatch-advanced.json)

## Design and independent calculation

This is the selected design from the [original J2 study](../TIDEWATCH.md). I kept the epoch, transfer target, spacecraft, camera, region and station constraints. The study covers 15 December 2026 at 00:00 UTC to 17 December at 00:00 UTC. The comparison tests this one design. It does not rerank the original trades.

The initial circular TEME orbit has 475 km altitude, 97.55° inclination, 285° RAAN, zero argument of perigee and 270° mean anomaly. The 145 kg spacecraft starts with 18 kg of propellant and 230 s specific impulse. An impulse targets the next apogee at 530 km above the equatorial reference radius. A second impulse at this event removes radial speed and sets the instantaneous circular speed. Both calculations account for mass loss. The camera uses LVLH pointing with rectangular half-angles of 3° along track and 20° across track.

The [Orekit calculation](tidewatch-orekit.py) defines this mission directly in SI units. It transforms the initial elements to GCRF, integrates the Cartesian equations with Orekit 13.1.9, brackets the first impulse between 5 and 15 m/s and uses an Orekit apsis detector and Brent root solve. It determines both impulses independently. No Studio burn vectors, states, pass times or camera axes enter that calculation. [Studio](tidewatch-studio.mjs) rebuilds the exported scenario through the production vehicle builder and numerical propagator. The JS engine executes in the browser. Python and Java are external checks only.

The matched runs use EGM96 degree and order 48, DE440 solar and lunar gravity, NRLMSISE-00 drag, solar pressure with Earth occultation, relativity, and a degree-two elastic solid Earth tide with k₂ = 0.30. I used the Studio defaults for the hypothetical spacecraft's unspecified drag and optical properties. Both areas are 1 m², Cd is 2.2 and Cr is 1.3. The reference uses Orekit gravity harmonics, its own tide calculation with matching Love numbers, direct DE440, and IERS 2010 simple EOP in ITRF. Studio uses an independent gravity gradient, a closed-form elastic tide, the compressed ephemeris and its IAU rotation implementation. UTC dates and observer coordinates match between calculations. The stored Earth orientation and CSSI space-weather data for these dates are predictions. Hashes and shared environmental rows are in the [reference file](tidewatch-reference.json).

## Findings and corrections

| Quantity | Studio | Orekit with matched forces |
| --- | ---: | ---: |
| First impulse | 8.2888679021 m/s | 8.2888679020 m/s |
| Elapsed time to apogee | 2837.6504692 s | 2837.6504687 s |
| Circularization | 21.9971520129 m/s | 21.9971520131 m/s |
| Remaining propellant | 16.0660322750 kg | 16.0660322750 kg |
| Daylight area at 0.5° | 87.335119% | 87.335119% |
| Daylight area at 0.25° | 87.557616% | 87.557616% |
| Wallops access | 2256.385 s | 2256.384844 s |

- **Mass.** Switching a J2 sequence to Advanced could silently replace the 145 kg initial mass with 100 kg. The editor carries the sequence mass across. The saved design and its reimport retain that value and the predicted input tables.
- **Burns.** The moving TEME basis contributes a velocity term. Using that coordinate derivative to set physical circular speed produced up to 6.21 m drift. The solver now applies impulses and pointing using physical velocity on the date axes and restores the coordinate rate for propagation. It refines turning points within a millisecond, shortens integration spans for an event coast and corrects the final target residual. It records fractional timestamps in maneuver exports. The maximum sampled GCRF difference fell to 3.77 mm over 577 common UTC epochs, spaced 300 s apart. Comparing states at each solver's own burn epochs gave up to 4.07 mm separation, including the effect of the 0.53 µs event difference.
- **Camera.** The renderer had shortened the beam to avoid depth artifacts. That displaced projected rays at the wide edges by about 1.3 km. Depth bias now happens in the shader and the renderer includes all four corners. The [Orekit geometry check](tidewatch_geometry.py) uses CCSDS LVLH, a double-dihedral field of view and WGS84 intersections. Its 108 epochs include both coasts and regional passes. The maximum separation of 3,564 boresight, corner and boundary intercepts was 3.41 mm, RMS 1.77 mm. These are double-precision points before conversion to the GPU line buffer. Terrain, refraction, pointing error and visibility through clouds are excluded.
- **Coverage.** Both grids require daylight, at least 10° elevation and at least one imaging opportunity. Each location is compared by coordinate, interval count and every start and end time. At 0.5°, 105 of 120 centers qualified in 167 intervals. At 0.25°, 421 of 480 qualified in 663 intervals. All 830 intervals matched, including a 0.986 s event. The largest absolute boundary difference was below 1 ms. The two grids sample the same region. Area weights use full spherical cells selected by their centers. The difference of 0.2225 percentage points between grid resolutions is much larger than the cross-solver difference.
- **Wallops.** The hypothetical terminal is at 37.93° N, 75.47° W and zero ellipsoid height. The station mask is 10°, with a 60 s minimum duration. All six geometric contacts matched. The largest boundary difference was 0.978 ms. The timeline reports intervals to whole milliseconds. The exports now identify the actual rotation model. A radio link budget and scheduling are outside this check.

## Sensitivity and limits

At a 4 s Orekit step ceiling and 0.25 s camera search spacing, the reference changed by at most 0.79 mm in GCRF position relative to 8 s and 1 s. All cells retained their interval counts. Replacing only the Orekit elastic tide with its fuller IERS 2010 model gave up to 0.758 m sampled position difference and 0.681 m footprint difference relative to Studio. All contacts still matched with boundary differences below 1.08 ms. The apogee time moved by 0.268 ms, accounting for roughly 2 m of displacement when comparing each model at its own burn time. The production tide model remains a degree-two approximation. Earth orientation excludes subdaily tide corrections.

These are numerical consistency checks under shared inputs and mission assumptions. They do not measure prediction error against a real satellite, and agreement does not imply a millimeter-accurate orbit forecast.

## Results and replay

[Summary](../output/Tidewatch-validation/summary.json) · [Sensitivity](../output/Tidewatch-validation/sensitivity.json) · [Maneuvers](../output/Tidewatch-validation/maneuvers.csv) · [Flight samples](../output/Tidewatch-validation/states.csv) · [Footprints](../output/Tidewatch-validation/footprints.csv) · [Cells](../output/Tidewatch-validation/locations.csv) · [Imaging windows](../output/Tidewatch-validation/coverage.csv) · [Wallops](../output/Tidewatch-validation/wallops.csv)

In the CSV files, t and refT are seconds after epoch. The interval columns a and b hold Studio entry and exit seconds, c and d hold the Orekit values. Signed time differences use Studio minus Orekit in milliseconds. Footprint u and v are normalized tangent-plane coordinates. XYZ and refXYZ are ITRF meters. Velocity and impulse differences use m/s, fuel uses kg. The state differences are Euclidean norms.

Run these commands from the project root with the Node dependencies installed. The first uses the pinned reference, the second rebuilds the comparison and offline report from the production engine. The last two check the real GUI and report in local Chrome.

```sh
node --test tests/tidewatch-advanced.test.mjs
node validation/tidewatch-compare.mjs
node tests/tidewatch-advanced.browser.mjs
node tests/tidewatch-report.browser.mjs
```

For an independent rerun, use the [Orekit setup](README.md) and SciPy. Supply the matching Orekit data ZIP and [GMAT EGM96 coefficients](https://raw.githubusercontent.com/nasa/GMAT/main/application/data/gravity/earth/EGM96.cof) at `.orbital-cache/orekit-data.zip` and `.orbital-cache/gmat-egm96.cof`. Archive updates can change predicted inputs. Compare hashes before replacing the pinned reference. The alternate checks require the same source data.

```sh
python validation/tidewatch-orekit.py --out .orbital-cache/tide-repeat.json
python validation/tidewatch-orekit.py --max-step 4 --search-step .25 --out .orbital-cache/tide-fine.json
python validation/tidewatch-orekit.py --max-step 8 --tides iers --out .orbital-cache/tide-iers.json
node validation/tidewatch-sensitivity.mjs .orbital-cache/tide-fine.json .orbital-cache/tide-iers.json
```

Use `node validation/tidewatch-studio.mjs validation/tidewatch-reference.json --save` to rebuild only the editable Advanced export from the original selected design.
