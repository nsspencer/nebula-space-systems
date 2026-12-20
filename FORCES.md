# Advanced force model

The [precise orbit comparison](output/Orbit-forecast/Validation.html) measures position error on real spacecraft after 1, 3 and 7 days. See [forecast methods and limitations](validation/FORECAST.md). The separate v2 [Orekit comparison](output/Advanced-validation/Validation.html) shows position and velocity differences in 19 cases. [Reproduce the checks](validation/ADVANCED.md) or import an example from [Scenarios](output/Advanced-validation/Scenarios/).

Open **Scenarios → Design spacecraft**, choose a circular, elliptical, Keplerian or Cartesian orbit and set **Propagation** to **Advanced · force model**. Existing orbits keep their saved model. The new option starts from osculating elements at the design epoch. Imported TLE and OMM trajectories retain SGP4.

## A first experiment

1. Create a one-day scenario and choose the **Low Earth** preset. Select **Advanced**, leave the gravity field at **EGM96 · 48 × 48** and enable atmospheric drag.
2. Enter a mass and projected areas. The constants shown in the fields are example assumptions. Use **Fetch CelesTrak** under **Space weather** for daily environment inputs, or select **Import CSV** with a saved table. Repeat under **Earth orientation & accuracy** to set Earth orientation parameters.
3. Open **Orbit uncertainty**, specify one-sigma position and velocity errors per initial Cartesian axis, choose a horizon and click **Estimate spread**. A worker calculates position and velocity RMS at the selected offset from the orbit epoch.
4. Save and open an access or coverage study. Pin the result, edit the spacecraft and disable drag. Run the same study again to inspect changes in the predicted event times.

All orbit views and studies use the same propagated state. The full numerical model is most useful for a small fleet. A long first seek can be slower than subsequent seeks as the integrator fills the selected time span.

## Physics and inputs

| Input | Interpretation |
| --- | --- |
| Earth gravity | Point mass or a rotating EGM96 field truncated at degree **and** order 2, 4, 8, 12, 24, 36 or 48. This includes longitude-dependent terms. The advanced 2 × 2 option differs from the simpler zonal J2 orbit. |
| Integrate in fixed inertial axes | Keep the numerical axes fixed at the epoch, then rotate states and their derivatives to TEME of date for calculations and display. Enabled on new designs. |
| Solid Earth tides | Leading elastic degree-two response to the Sun and Moon with a common Love number of 0.30. This is separate from the direct third-body gravity switches. |
| Relativity | First post-Newtonian Schwarzschild correction from Earth. |
| Nadir beam power | Net radiated power in watts directed toward Earth. The recoil points away from Earth and is zero by default. |
| Solar and lunar gravity | Differential acceleration on the spacecraft relative to Earth, including acceleration of the origin. Each body can be switched independently. |
| Solar pressure | A constant projected area and reflectivity, 4.56 μPa at 1 au and inverse-square scaling. Apparent overlap of a finite solar disc with the WGS84 limb in the plane of centers attenuates pressure in penumbra and turns it off in umbra. |
| Empirical solar pressure | Seven optional residual accelerations in nm/s² at 1 au, added to the area model and subject to eclipse and distance scaling. Use D0, Y0, B0, Bc, Bs, D2c, D2s in that order. D points toward the Sun, Y follows D × position and B follows D × Y. Phase starts at the in-plane Sun projection. Leave these at zero unless estimated from tracking for this convention. |
| Atmospheric drag | NRLMSISE-00 effective mass density, including anomalous oxygen, against a rigidly co-rotating atmosphere. Uses drag coefficient, projected area in m² and mass in kg. A separate density multiplier enables sensitivity studies. The effective density applies in full through the [1,000 km model ceiling](https://ccmc.gsfc.nasa.gov/models/NRLMSIS~00/). By default its boundary value tapers to zero over 1,000–1,050 km. Enable **Extrapolate above 1,000 km** only to compare with software that evaluates NRLMSISE-00 above the supported range. |
| Space weather | Prior-day observed F10.7, centered 81-day observed F10.7 mean in solar flux units and daily Ap. A fixed set of assumed indices is available without a network connection. |
| Earth orientation | New designs use [IAU 2006/2000A](validation/IAU-FRAMES.md). Pin daily UT1−UTC in seconds and polar motion and celestial pole corrections in arcseconds. Four consecutive days allow cubic interpolation. The first and last available intervals use linear interpolation. |
| Relative tolerance | Dimensionless local integration control from `1e-12` to `1e-7`, default `1e-10`. Component scales include absolute floors of 1 km and 0.001 km/s multiplied by that tolerance. |
| Maximum step | 30–240 seconds, default 90. The adaptive solver can take shorter steps. |
| Uncertainty | Independent isotropic one-sigma initial errors in metres and m/s. Central finite differences with paired perturbations of 1 m and 0.001 m/s estimate a first-order Cartesian state transition. The RMS shown is the square root of the sum of the three component variances. |

The embedded [NRLMSISE-00 model](https://nom.esa.int/models/nrlmsise-00) is initialized on the first atmospheric calculation. Effective density follows [GTD7D](https://pynrlmsise00.readthedocs.io/en/latest/reference/_nrlmsise00.html), adding the anomalous oxygen contribution to the binding's GTD7 output. The simple daily Ap mode is used. No winds, measured attitude history, panel self-shadowing or material degradation are modeled.

### Environment data

The [CelesTrak data page](https://celestrak.org/spacedata/) provides the **SW** and **EOP** CSVs. The importer follows the [space weather format](https://celestrak.org/spacedata/SpaceWx-format.php) and [Earth orientation format](https://celestrak.org/spacedata/EOP-format.php). Fetching through the local web server sends a request for a whole public table. The browser retains only rows around the epoch. No spacecraft state or observer coordinates are needed for the request.

The editor reports how many pinned daily rows are forecasts or estimates. Even an observed day can use a centered solar flux mean containing forecast days. Fetching again replaces the table in the editor. Saved projects replay their numerical values without an automatic refresh. Offline, import the original CSV or choose **Use constants**. The table must include the orbit epoch. Space weather also needs the previous day's observed flux. A partial table clips the available orbit to its date range. The last Earth orientation row is held through the end of its UTC day.

## Scripting

```js
import * as library from 'satellite.js';
import { createVehicle } from './public/vehicles.mjs';
import { satelliteRecord, stateAt } from './public/astro.mjs';
import { orbitUncertainty, PRECISE_FORCES } from './public/forces.mjs';

const epoch = Date.UTC(2026, 1, 10, 17);
const vehicle = createVehicle({
  kind: 'ideal', name: 'Research', epoch, perigeeKm: 550, inclination: 51.6,
  propagator: 'advanced',
  forces: {
    ...PRECISE_FORCES, sun: true, moon: true, srp: true, drag: true,
    massKg: 100, dragAreaM2: 1, srpAreaM2: 1, cd: 2.2, cr: 1.3,
    f107: 150, f107a: 150, ap: 4, rtol: 1e-10, maxStepSeconds: 90
  }
}, library);
const orbit = satelliteRecord(vehicle, library);
const later = epoch + 3600000;
const state = stateAt(orbit, later, library);
const estimate = orbitUncertainty(stateAt(orbit, epoch, library), epoch, later, vehicle[16].forces);
console.log(state.position, estimate.positionRmsM);
```

New advanced designs use **Advanced · Numerical v3** with `iau: true`, fixed integration axes, 48 × 48 gravity, solid Earth tides and relativity. Drag requires explicit configuration. Scripts can omit the entire `forces` object for these defaults, or spread `PRECISE_FORCES` before overriding individual fields. An explicit settings object retains legacy defaults for omitted fields to preserve earlier studies. The provider remains v2 when all v3 options are off and gravity is at most 12 × 12. Editable v1 orbits use v2 when opened. Frozen report data retains the original provider. The optional `extrapolateDrag` flag defaults to false. The normalized `record[16].forces` settings include solver controls and initial uncertainty. Use `parseEnvironment(csv, 'weather', epoch)` or `parseEnvironment(csv, 'eop', epoch)` from `public/force-editor.mjs` to prepare optional `weather` and `eop` arrays. Each contains rows of UTC midnight milliseconds, three numbers and an OBS, EST or PRD flag. Weather values are prior-day flux, 81-day mean and Ap. Earth orientation values are UT1−UTC, x and y. Daily EOP can append DPSI and DEPS, then DX and DY in arcseconds. Modern calculations prefer DX and DY. With only three EOP values they use the theoretical pole. The 6 × 6 covariance returned by `orbitUncertainty` uses SI units in x, y, z, vx, vy, vz order.

### Earth-fixed analysis

For Advanced spacecraft, `createStateEvaluator(record, target)` and `stateAt(record, time, target)` in [analysis.mjs](analysis.mjs) apply the same Earth rotation model to ECEF position and velocity, WGS84 subpoint, target azimuth, elevation, range and range rate, and local Sun elevation. Scalar samples and custom conditions inherit those corrections. The TEME result and solar-disc geometry stay in the inertial frame.

For direct conversion, both [analysis.mjs](analysis.mjs) and [public/forces.mjs](public/forces.mjs) export `temeToEarthFixed(teme, timeMs, forces, library)`. Pass a state with a `position` vector and optional `velocity` vector, UTC milliseconds, the spacecraft’s normalized `forces` object and the satellite.js library. Vectors are objects with x, y and z components in km or km/s. The selected rotation includes the time derivative of the axes. For explicit ITRF use `temeToItrf(teme, timeMs, forces)` in `public/forces.mjs`. Both converters reject times outside the pinned table. The historical implementation retains [GMST82](https://celestrak.org/publications/AIAA/2006-6753/AIAA-2006-6753-Rev1.pdf) for earlier projects.

The component evaluator exposes EOP-specific position, velocity, range, range rate, azimuth, elevation and access operations. Advanced Cartesian ECEF input and editor frame changes use the selected Earth orientation for both position and velocity. Scenario map positions, tracks, quick access, coverage and station–spacecraft calculations now use the paired orbit’s pinned Earth orientation when available. Zero offsets in the modern model assume UT1 equals UTC and zero polar motion. Review mixed settings in **Analysis → Accuracy & convergence**. See [frame validation](validation/IAU-FRAMES.md) for the measured differences.

## Numerical method and verification

- The model uses µ = 398600.4418 km³/s² for compatibility with the other designed orbits. The [EGM96](https://www.ngdc.noaa.gov/mgg/gravity/1999/document/html/egm96a.html) expansion uses a 6378.1363 km reference radius. The 1,222 fully normalized coefficient pairs through degree 48 come from [NASA GMAT’s EGM96 file](https://raw.githubusercontent.com/nasa/GMAT/main/application/data/gravity/earth/EGM96.cof). Run `python validation/build-gravity.py` to verify the source hash and regenerate the table. The Cartesian gradient stays finite at the poles.
- The solar and lunar gravitational parameters follow [JPL's astrodynamic parameters](https://ssd.jpl.nasa.gov/astro_par.html). The advanced force model uses a compact [DE440](https://ssd.jpl.nasa.gov/planets/eph_export.html) extract from [Orekit data](https://gitlab.orekit.org/orekit/orekit-data). The browser decodes one 16-day block at a time. The modern model uses GCRF to TEME rotations. Astronomy Engine supplies fallback vectors outside the excerpt. Cubic interpolation uses hourly TEME samples. Solar illumination reports use Astronomy Engine's geometric Sun and share the WGS84 limb geometry with radiation pressure.
- The adaptive advancing scheme follows [Dormand–Prince 8(5,3)](https://unige.ch/~hairer/software). The numerical tableau agrees with [SciPy DOP853](https://docs.scipy.org/doc/scipy/reference/generated/scipy.integrate.DOP853.html). Integration proceeds outwards from the epoch in either time direction. Queries interpolate the accepted states with a quintic using endpoint position, velocity and acceleration. The solver limits the angular span near perigee, splits at daily input boundaries and refines shadow transitions. Queries never reset the solution to an interpolated state.
- In each direction the orbit keeps up to 12 recent pages of 512 accepted steps, about 481 KiB of dense data. A sparse checkpoint records the state, derivative, illumination and next adaptive step at every page boundary. A seek into an evicted interval resumes from that checkpoint and reconstructs at most one dense page. The first seek into unexplored time still integrates through the intervening arc. These checkpoints live in memory for the lifetime of the orbit. Long arcs and repeated scans of cold pages take additional CPU time.
- Run `node --test tests/forces.test.mjs` for independent EGM96 fixtures, the point-mass limit, atmospheric benchmark, finite solar shadow, tolerance sensitivity, sky positions of the perturbing bodies, uncertainty and pinned replay. The gravity fixtures use SciPy associated Legendre functions with spherical derivatives and separate rotation matrices. At the one-day test state the position agreed within 1 cm. The test compares the same gravity field in independent implementations. It does not establish real spacecraft position accuracy.
- Run `node tests/force-editor.browser.mjs` with local Chromium to exercise the editor, the WebAssembly model, table loading, uncertainty worker, phone layout and reopening saved settings. Its environment inputs are fixed test rows.

## Scope

The advanced option supports osculating perigee altitudes of at least 150 km, apogee radii up to 150,000 km and epochs from 1990 through 2100. **Numerical arc from epoch → Automatic** computes states as requested. This also applies to older designs without an explicit arc. New designs start at their selected epoch or insertion. To limit integration on either side of the epoch, choose a preset or enter a positive whole number of days under **Custom limit**. Scripts can set `forces.arcDays` or omit it for automatic operation.

Pinned environment tables limit the orbit to their overlap. The editor sizes automatic table imports to the scenario around the orbit epoch. Refresh pinned tables after extending a scenario. Scripts should pass the required number of days as the fourth argument to `parseEnvironment`, which defaults to seven. Longer arcs can accumulate forecast errors. See [mission sequence and arc checks](MISSION-SEQUENCE.md). Propagation stops if an accepted step approaches a radius of 6378.137 + 120 km. There is no ascent or reentry physics.

With `inertialAxes` enabled, the integration uses the orientation of TEME at epoch. The modern fixed-axis solver samples the IAU 1976/1980 orientation hourly with cubic interpolation. Historical solves retain their Astronomy Engine rotation. Disabling the switch reproduces v2, which ignores changes in those axes. The DE440 time argument uses the historical UTC leap table from the end of 1989 and holds the last known TT−UTC offset for future dates. UTC timestamps cannot represent a leap second itself. The extract begins 28 December 1989. Backward propagation near the start of 1990 can use the Astronomy Engine fallback. Ocean tides, frequency-dependent solid tides, subdaily Earth orientation tides, thermal recoil, winds and unmodeled maneuvers are omitted. Force-model error, environmental uncertainty, sensor calibration and catalog age are outside the initial-state spread estimate. This model is intended for exploratory civil orbit studies.

## Third-party software

[Digital Arsenal nrlmsise-00 1.0.10](https://www.npmjs.com/package/nrlmsise-00/v/1.0.10) packages the NRLMSISE-00 model in WebAssembly. The browser-compatible copy in `public/nrlmsise.mjs` contains the Apache 2.0 license and change notice. The embedded binary is unchanged. The host wrapper removes Node filesystem setup and instantiates the embedded module synchronously on demand. The source archive's SHA-512 integrity value is `MusZlaRIlmCWasRNEXpIYpGj7nU2L2h+ttqOkXP1HgRHp/Xg1dpTmTFJmzIN1epGkBYbb6nDkzrSd3iAMaEJaw==`.
