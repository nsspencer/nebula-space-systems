# Independent validation of the Studio examples

The [Meridian coverage campaign](MERIDIAN.md) checks 12 J2 spacecraft, two simultaneous-access rules, and sampled and event-based results at all 64,800 global cell centers against Orekit.

The [Sable RF campaign](../output/Sable-validation/README.md) checks two receive arrays, three station budgets, both Doppler models, 57,044 coverage cells and all 20 archived designs. [Interactive report](../output/Sable-validation/index.html).

The [fleet campaign](FLEET.md) compares three advanced spacecraft, both stations, a camera group, grazing passes and initial uncertainty against Orekit. A separate calendar checks the resulting captures and deliveries. [Adaptive radio validation](../DOWNLINK.md) uses an analytical equatorial pass.

The [Tidewatch check](TIDEWATCH.md) compares a complete advanced mission against Orekit, including two impulses, 3,564 camera intersections, 830 daylight windows and six station passes. [Open the offline report](../output/Tidewatch-validation/index.html).

For measured prediction errors across 16 real spacecraft, see [the ESA precise orbit campaign](FORECAST.md) and [interactive report](../output/Orbit-forecast/Validation.html).

For the separate high-fidelity propagation campaign with gravity, drag, solar pressure, third bodies and Earth orientation, see [Advanced numerical validation](ADVANCED.md).

The original GUI exports are in `inputs/`. They contain synthetic orbit definitions and approximate public ground locations. None of the original results are overwritten. The [interactive comparison](../output/Validated-studies/Validation.html) and [updated studies](../output/Validated-studies.zip) use the revised solver.

## Repeat the comparison offline

From the project root with Node dependencies installed, run

```sh
node validation/compare.mjs
node --test tests/orekit-validation.test.mjs
node validation/report.mjs
```

These commands recompute the Studio side and check it against `orekit-reference.json`. The report script writes HTML and signed errors to `output/Validated-studies/`. The comparison fails on mismatched event counts, time stamps, cell selection, or errors outside the thresholds at the end of `compare.mjs`. The tests use the recorded reference so they work without Python, Java or network access.

## Recompute the independent references

The run used Java 17, Python 3.13, Orekit 13.1.9, Hipparchus 4.0.3, Skyfield 1.55, SciPy 1.18.1 and the JPL DE440 and DE421 ephemerides. Set JAVA_HOME to the JDK directory. In an isolated Python environment, install the validation dependencies and download the [official Orekit dataset](https://gitlab.orekit.org/orekit/orekit-data). On Windows use curl.exe for the download.

```sh
python -m pip install orekit-jpype==13.1.9.1 skyfield==1.55 skyfield-data==7.0.0 scipy==1.18.1
python -c "from pathlib import Path; Path('.orbital-cache').mkdir(exist_ok=True)"
curl -fL https://gitlab.orekit.org/orekit/orekit-data/-/archive/main/orekit-data-main.zip -o .orbital-cache/orekit-data.zip
python validation/orekit-reference.py .orbital-cache/independent.json
node validation/studio-results.mjs .orbital-cache/studio-after.json
python validation/check-lighting.py --studio .orbital-cache/studio-after.json --detail .orbital-cache/skyfield.csv --max-error 0.01
python validation/check-lighting.py --csv validation/inputs/Lighting.csv
```

Run the following to compare the current code to the fresh Orekit reference without replacing the recorded file.

```sh
node --input-type=module -e "import {readFileSync} from 'node:fs'; import {check,compare,studio} from './validation/compare.mjs'; const m=compare(studio(),JSON.parse(readFileSync('.orbital-cache/independent.json'))); console.log(m); check(m)"
```

The Orekit script reads the original authored elements and targets, the geometry CSV's UTC column for sample instants, and the two recipe axes. No calculated Studio positions, masks as evaluated over time, interval edges or output values enter the reference solution. The example constraints and grid shape are explicit in the script. The JSON metadata records SHA-256 hashes for the leap seconds and DE440 kernel. The download on the main branch can change. Call the generator without a path only when deliberately replacing the saved benchmark.

## Assumptions and limits

- The original two-body cases use Orekit Keplerian propagation. J2 cases use Cartesian Dormand–Prince 8(5,3) with a maximum step of 20 s and [J2OnlyPerturbation](https://test.orekit.org/site-orekit-latest/apidocs/org/orekit/forces/gravity/J2OnlyPerturbation.html). Constants are 398600.4418 km³/s², 6378.137 km equatorial radius and unnormalized J2 of 0.00108262999. A separate synthetic SGP4 case checks the scripting API.
- Earth rotation uses TEME to GTOD without EOP to match Studio's UTC-based GMST. WGS84 elevation, slant range and range rate use Orekit TopocentricFrame. All intervals use an independent five-second mesh and Brent refinement. A search for local maxima catches narrow positive lobes. These settings are specific to these cases.
- The [Orekit eclipse detector](https://test.orekit.org/site-orekit-latest/apidocs/org/orekit/propagation/events/EclipseDetector.html) uses DE440 and WGS84. A second implementation uses [Skyfield with DE421](https://rhodesmill.org/skyfield/planets.html), SciPy DOP853, and nearest-tangent minimization. It compares 60 s and 15 s integration limits. A geometric Sun in TEME of date and a solar radius of 695700 km define the matched test. Apparent position and a fixed epoch frame are separate sensitivity checks. The optical transmission of the atmosphere and the brightness distribution within partial shadow are outside this benchmark.
- Grid comparisons use the specified cell centers and spherical strip area weighting. The midpoint case is measured separately from refined timing. Neither analysis integrates over the interior of a cell. The noise floor of millisecond time stamps and approximate solar and terrestrial models limits precision.
- The validation does not test full-force propagation, drag, future Earth orientation, real observation residuals or operational prediction accuracy.

## Rebuild the example bundle

Run the browser workflows in `tests/field-journey.browser.mjs`, `tests/derived-journey.browser.mjs`, `tests/coverage-refinement.browser.mjs` and `tests/trade-journey.browser.mjs` with Node and Chrome. They create fresh exports in isolated profiles. Capture the JSON output from the following Skyfield command as UTF-8 in `.orbital-cache/skyfield.json` before assembling the bundle.

```sh
python validation/check-lighting.py --csv .orbital-cache/field-lighting.csv --detail .orbital-cache/skyfield.csv --max-error 0.01 > .orbital-cache/skyfield.json
node validation/report.mjs
node validation/studies.mjs
```

The assembler checks the orbital elements, stations, archived lighting, trade results, approach samples and refined coverage. It refreshes the retained point history in the copy. The original sampled project is unchanged.
