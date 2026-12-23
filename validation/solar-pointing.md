# Optical Sun tracking

[Using this capability](../ATTITUDE-GUIDE.md#choosing-a-sun-reference) · [Offline checks](../tests/solar-pointing.test.mjs) · [Machine-readable fixtures](inputs/solar-pointing.json) · [Test output](../output/Attitude-program/solar/test.tap)

## Model

The [STK vehicle profile definitions](https://help.agi.com/stk/Content/stk/referenceframesvehicle.htm) describe solar spin with an apparent solar direction and a phase reference derived from ecliptic north. Nebula Space Systems uses the mean J2000 ecliptic pole and lets the analyst choose the solar convention. These tests establish the specified conventions. No direct STK comparison was run.

The original standard Sun uses the existing analytical ephemeris and TEME interpolation. The two new options use the [bundled DE440 extract](../public/force-data.mjs) where available, spanning roughly 1990 through 2100. The precision geometric direction subtracts the spacecraft position from the geocentric Sun at the observation epoch. The apparent result accounts for the motion of the Sun during photon flight and observer motion at reception. This is a reception calculation as described in [JPL NAIF's aberration guide](https://naif.jpl.nasa.gov/pub/naif/toolkit_docs/C/req/abcorr.html). The implementation uses a special relativistic direction transformation. SPICE's Newtonian stellar aberration convention can give slightly different values.

In the [client solver](../public/forces.mjs), solar positions and geocentric velocities are interpolated as a cubic Hermite curve in GCRF on five-minute knots. Velocity uses a centered 120-second half-step. A bounded 2,048-knot cache is shared by observers in a worker. The solar barycentric velocity from Astronomy Engine converts the relative velocity to Earth barycentric velocity. Add the spacecraft's physical inertial velocity in the same dated basis. Three iterations correct photon flight, approximating the Sun's barycentric drift as constant over that flight. All ray vectors are evaluated in the reception basis. Using geocentric solar positions at emission and then adding Earth velocity for aberration would double count observer motion.

The calculation uses no network or server computation. The analytical fallback outside DE440 is flagged by the Workbench condition. Testing the fallback at 2150 checks availability only. The following numerical tolerances apply inside the fitted interval. They exclude clock error, uncertain orbits, sensor calibration, solar structure and pointing control error. The model follows the disk center in vacuum. It excludes gravitational bending and delay, refraction, a spatially resolved photosphere, spacecraft flexure and off-center optical mounting parallax.

## Independent reference

[Generate the fixtures](solar-pointing.py) with Orekit 13.1.9, the local Orekit data archive and a JVM. The generator samples true anomalies 0°, 90°, 180° and 270° on 2016-06-20, 2024-03-20, 2026-12-21 and 2031-09-23. Each of five orbit families supplies 16 triplets at one-second spacing, 240 states total. The last family is a geocentric Kepler orbit at lunar distance. It exercises parallax and observer speed without constituting lunar trajectory verification.

The Python reference queries solar and terrestrial barycentric states directly in ICRF, solves the emission epoch using six full ephemeris evaluations, and transforms the incoming photon by splitting its momentum parallel and perpendicular to receiver velocity. Compare the resulting TEME optical ray with the actual programmed spin axis. Compare centered first derivatives of the two unit vectors in GCRF over two seconds. The underlying planetary ephemeris is shared, so this is an independent implementation check with matched input data. The rate comparison concerns the pointing axis, excluding spin about that axis.

| Orbit family | Optical offset range (arcsec) | Peak apparent direction error (arcsec) | Peak direction derivative difference (arcsec/s) |
| --- | ---: | ---: | ---: |
| Low Earth | 15.00–25.98 | 0.00003086 | 2.84e-10 |
| Geosynchronous | 18.57–22.42 | 0.00003084 | 2.91e-10 |
| Highly elliptical | 14.78–26.57 | 0.00003082 | 4.10e-10 |
| Retrograde, 98.6° | 15.98–25.07 | 0.00003080 | 3.29e-10 |
| Lunar distance | 19.44–21.53 | 0.00003081 | 4.35e-10 |

Maxima are rounded up. Limits are 0.0001 arcseconds for geometric and apparent directions, 0.00001 arcseconds/s for the derivative and 1 microsecond for light time. The worst geometric difference was 0.00003075 arcseconds and the largest delay difference was 0.101 microseconds. The tests check 2,400 illumination assignments over two hours, segment overrides, a finite burn, Sun targeting, custom alignment, default navigation geometry, protected directions, public and private scenario serialization, a singular constraint and cache boundaries. A ride and PNT comparison uses the vehicle's physical payload +Z and the receiver deck's −Z. In the sample without EOP, ordinary viewer rotation and the split-day receiver rotation differ by 0.000000027 degrees, within the 0.000001 degree shared-direction tolerance. Both are also checked against their own frame convention.

## Studio checks

[The browser campaign](../tests/attitude-profiles.browser.mjs) sets an apparent default at insertion, changes an eccentric spacecraft to precision geometric tracking through properties, and selects per-rule overrides. It checks saved settings, exports unit quaternions and plots the optical quantities. A [30-day transfer](../output/Attitude-program/solar/mission-studio.log) with advanced propagation verifies a saved segment override. [Protection mode](../output/Attitude-program/solar/attitude-protection.log) verifies the guard setting after reopening. The six-hour low orbit plot has 721 samples every 30 seconds, with [offsets](../output/Attitude-program/solar/solarAberration.json) between 16.45 and 25.48 arcseconds and [delays](../output/Attitude-program/solar/solarLightTime.json) between 490.661 and 490.707 seconds.

To reproduce, run the commands from the application directory. The first command is needed only to regenerate the independent data.

```text
python validation/solar-pointing.py
node --test tests/solar-pointing.test.mjs
node tests/attitude-profiles.browser.mjs
node tests/mission-studio.browser.mjs
node tests/attitude-protection.browser.mjs
```

## Browser timing and layout

A [local browser trial](../output/Attitude-program/solar/benchmark.json) evaluated 7,201 valid samples per case. Elapsed times were 53.5 ms for ideal geometric, 89 ms for apparent and 144 ms for limited tracking. Reading the last 500 samples in reverse took 6.7, 3.0 and 3.2 ms respectively. These are single-run measurements on this host. The [quantity explorer check](../tests/studio-explore.browser.mjs) also exercises chart controls at narrow width. The field list and plot scroll independently and the result scrolls into view after Run.
