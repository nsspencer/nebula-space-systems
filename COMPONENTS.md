# Mission components

A component computes a value from named inputs at an instant or across a UTC time window. A recipe, the graph editor and a saved scenario all refer to the same IDs. Use `operations` in [component-catalog.mjs](public/component-catalog.mjs) to inspect parameter defaults, bounds, units, selectable values and allowed input types.

## Try a pass prediction

Run this from a Node ES module in the project root. The example spacecraft is a simulated circular orbit.

```js
import * as library from 'satellite.js'
import * as astronomy from 'astronomy-engine'
import { createScenario } from './analysis.mjs'
import { createEvaluator, instantiateTemplate } from './public/components.mjs'

const start = Date.UTC(2026, 11, 15)
const project = createScenario({
  start,
  targets: [{ id: 'site', latitude: 40, longitude: -35 }],
  records: [{ kind: 'ideal', id: '3000000010', name: 'Explorer',
    epoch: start, perigeeKm: 650, inclination: 50, raan: 30, anomaly: 0 }]
})
const pair = { satellite: 'sat:3000000010', point: 'point:site' }
const nodes = instantiateTemplate('pass', pair, 'dusk')
nodes.push({ id: 'el', name: 'Elevation', op: 'elevation', type: 'scalar',
  refs: { from: pair.point, to: pair.satellite }, params: {} })
const objects = new Map(nodes.map(node => [node.id, node]))
const ev = createEvaluator({ project, library, astronomy, objects })
console.log(ev.at('el', start))
console.log(ev.intervals('dusk-access'))
console.log(ev.intervals('dusk-pass'))
const sites = [{ latitude: 38, longitude: -34 }, { latitude: 39, longitude: -34 }]
console.log(ev.spatial('dusk-access', pair.point, sites, start, project.end, 10, 'coverage'))
```

For a project with stored nodes, pass `buildGraph(project).objects` from [lab-engine.mjs](public/lab-engine.mjs). The evaluator also creates native objects for `sat:<record ID>`, `point:<target ID>`, `sun`, `moon` and `earth`. Supply Astronomy Engine for lunar positions. Treat an evaluator's inputs and returned vectors as read-only. Build a fresh evaluator after changing graph data.

`validateComponent(node, objects)` checks typed references, option values, ranges, formulas and frame eligibility. `componentUnit(id, objects)` propagates vector labels and derivative and integral units. Addition, subtraction and comparison reject different known units. Battery input expects watts. Use **Convert units** to adapt scalar inputs. Formulas also offer [checked units](#formula-units) with automatic scaling and dimensional validation.

## Reusable templates

`instantiateTemplate(key, bindings, prefix)` returns ordinary editable nodes named `prefix-suffix`. Use a unique prefix for each instance. Each node holds its own parameters. Keep related gains, frequencies and other shared physical settings synchronized when editing a template.

| Key | Binding IDs | Output suffixes |
| --- | --- | --- |
| `pass` | satellite, point | `access` above 10°, `sun`, `day`, `night`, `visible`, `dark` and `pass` lasting at least 60 s with station Sun below −6° |
| `crosslink` | satellite, peer | `distance`, `clearance`, `los` |
| `ric` | satellite, peer | `offset`, `x`, `y`, `z` in the first spacecraft's local frame |
| `attitude` | satellite, point | `command`, `limited`, `error`, `rate` |
| `power` | satellite | `sun`, `normal`, `watts`, `charge`, `low` at or below 20% |
| `radio` | satellite, point | `loss`, `margin`, `times` above 10° with nonnegative margin |

## Geometry and frames

Use integer Unix milliseconds throughout. `at(id, time)` returns a number, a boolean, a three-element vector or `null` when unavailable. Positions are km, velocities km/s, angles degrees. A positive range rate means increasing separation. Three-vectors share TEME axes. `vector` computes destination minus origin at the same instant. `velocity` is inertial. `groundVelocity` applies the Earth rotation derivative and expresses the result on TEME axes. Use `ev.transform(v, { from: 'TEME', to: 'ECEF', time })` to rotate the components into Earth-fixed axes. This operation rotates vectors without moving origins or differentiating coordinates.

The local orbital definitions use unit radial R, unit orbit normal N along r × v, transverse T = N × R and unit velocity V. The [Orekit local orbital frame definitions](https://test.orekit.org/site-orekit-13.1.4/apidocs/org/orekit/frames/LOFType.html) and [a.i. solutions attitude frames](https://www.ai-solutions.com/_help_Files/attitude_reference_frames.htm) explain the differing LVLH conventions.

| Frame | X | Y | Z |
| --- | --- | --- | --- |
| TEME | Propagator X | Propagator Y | Propagator Z |
| ECEF / ITRF | Greenwich equator | 90° E equator | North pole |
| GCRF / EME2000 | Geocentric celestial basis | Right-handed Y | Celestial north |
| ENU | East | North | WGS84 local up |
| RIC | R | T | N |
| LVLH, CCSDS | T | −N | −R |
| VNB | V | N | V × N |

`ev.axes(id, frame, time)` gives the three basis vectors in TEME. Supply `object` to `transform` for local frames or distinct `fromObject` and `toObject`. Station geometry and ECEF follow the paired orbit. Explicit ITRF uses IAU 2006/2000A. GCRF and EME2000 use the full IAU 1976/1980 TEME convention, with a three-axis bias for GCRF. The Cartesian editor differentiates the rotation for velocities. See [frame validation](validation/IAU-FRAMES.md). The Moon uses a geocentric equator-of-date position aligned by sidereal rotation. Sun and Moon quantities support visualization and preliminary analysis. The model omits light travel time and refraction.

Checked expressions can convert units, but changing the unit does not rotate an axis. Studio rejects combinations of recognized coordinate components in different frames, for example a TEME X coordinate and a GCRF X coordinate. Resolve both vectors in a common frame before extracting components. Use **Scalar** for measurements independent of axes. For a custom or unrecognized imported context, review the axes, reference object and epoch yourself.

`los` tests the finite segment against a WGS84 ellipsoid. `clearance` reports signed distance after scaling the polar direction to equatorial radius. `access` checks elevation at each ground endpoint, or ellipsoid visibility between spacecraft, with an optional maximum range. Zero disables the range cap. Azimuth increases clockwise from geodetic north. Azimuth near zenith can be unstable. Local terrain, buildings and antenna patterns require additional constraints.

### Earth orientation parameters

Advanced trajectories can pin UT1−UTC in seconds and polar motion xp, yp in arcseconds as constants or a daily table. Use the Earth orientation operations to apply these corrections during coordinate conversion. Every spacecraft uses its own force model settings. With zero constants the model assumes UT1 equals UTC and polar motion is zero. Standalone ground vectors use the first available corrected model when its dates cover the query. The Accuracy tool warns about conflicts. Align the models when comparing absolute coordinates. The model omits terrestrial realization differences and subdaily tidal corrections.

| Operation | References | Parameters and output |
| --- | --- | --- |
| `eopPosition`, `eopVelocity` | `satellite` | Choose `axis` x, y or z for Earth-fixed km or km/s. Velocity includes rotation and daily orientation rates. |
| `eopElevation`, `eopAzimuth` | `from` ground point, `to` spacecraft | Local look angles in degrees |
| `eopRange`, `eopRangeRate` | Same station and spacecraft | Slant range in km and radial rate in km/s |
| `eopAccess` | Same station and spacecraft | Elevation `mask` in degrees and optional `maxRangeKm` |

These channels use the shared [Earth-fixed conversion](public/forces.mjs) and retain the analysis bounds of the pinned data. The correction does not supply a complete high-precision reference frame or improve the source ephemeris.

## Formula units

**Scalars → Convert units** creates a reusable scalar from a single input. Pick a compatible unit from the suggestions or type a compound label. The preview shows the scale and blocks incompatible choices. In a script, use `op: 'convertUnit', refs: {value: 'distance'}, params: {unit: 'm'}`.

The **Formula units** menu works for custom formulas and the one- and two-variable functions. **Manual** keeps raw numeric inputs, preserving previous formulas and custom labels. **Checked** (`unitPolicy: 'checked'`) scales inputs to metres, kilograms, seconds, degrees, kelvins and bits. Leave the output blank for an inferred unit, or request a compatible output. For example, adding 1 km to 250 m returns 1250 m or 1.25 km if you choose km. A speed in km/s multiplied by `t` gives a displacement in metres. A power in kW multiplied by `t` gives joules and can be reported in Wh.

In checked mode, use an explicit `1` for dimensionless inputs. A blank input label is unknown. Numeric literals are dimensionless. Zero works with any linear unit in a sum, comparison or conditional. For a nonzero physical threshold use a named constant with its own unit. The builder flags incompatible terms, branches, logarithms and trigonometric inputs before execution. The trig functions interpret angles in degrees, including degree literals. An input labeled `rad` is converted automatically. For arc length use `radius * rad(angle)`, which explicitly converts an angle to its dimensionless radian value.

Supported scales include lengths, speeds, accelerations, angles, frequencies, areas, power, energy, mass, pressure, force, data rates, percentages and ppm. Combine symbols with `*`, `·`, `/`, parentheses and integer powers, such as `kg·m²/s³` or `(km/s)^2`. Powers in the resulting dimensions must be integers. Dimensioned bases need literal exponents. The [unit table](public/studio-units.mjs) is case-sensitive. Checked mode cannot validate the truth of a declared label or distinguish quantities with identical dimensions. Use manual formulas for logarithmic units such as dB, temperature offsets and custom scales.

## Scalar formulas and events

Use `calculate` with named scalar references. In the [builder](STUDIO.md#calculation-builder), each variable name corresponds to a key in `refs`. Its value is a component ID. For example, `refs: {dist: 'distance', speed: 'range-rate'}` and `params: {formula: 'if(speed < 0, dist / abs(speed), 0)', unit: 's'}` yield a time scale for closing motion. Existing `formula` and `expression` operations retain their one- and two-input names.

Names are case-sensitive and start with a letter, followed by letters, digits or underscores, up to 32 characters total. Flat sums and products evaluate iteratively. Split nested expressions deeper than 128 levels into named intermediate steps to protect the parser stack. Use `t` for seconds from scenario start, `pi`, parentheses, `+ - * / ^` and comparisons `< <= > >= == !=`. Comparisons yield 1 or 0. `if(test, yes, no)` evaluates only the chosen branch. An unavailable upstream input still makes the calculation unavailable. Expressions can use trigonometry, powers, logarithms, rounding, `clamp`, `min`, `max`, `mod` and `hypot`. See `formulaFunctions` for names and argument counts. Trigonometry uses degrees. `log` and `ln` are natural logarithms. `atan2` takes y then x. `clamp` takes value, lower and upper. Undefined results return `null`. Property access and executable source are excluded.

`intervals(id, start, end, stepSeconds)` returns ordered half-open windows `[start,end)`. Primitive conditions use signed margins and the same crossing and extrema search as the point access solver. The default bracket is 10 s. Reduce the step and check convergence for narrow cones, brief gaps, discontinuities or rapidly oscillating formulas. Refined timestamps have millisecond resolution. Ephemeris accuracy and missed substep events remain separate limits.

`and`, `or`, `minus` and `not` operate on interval sets. A missing measurement stays unknown under negation. `bridge` joins short gaps within available data. `minDuration` and `trim` act on complete scenario events before clipping a subwindow. `window` uses seconds from scenario start. Instant evaluation of duration-based filters uses a 10 s bracket. The evaluator limits a primitive search to 250,000 brackets.

`grid(id, pointId, sites, time)` temporarily substitutes each WGS84 site in input order. Each site contains latitude and longitude in degrees with optional `heightKm`. `spatial` accepts the same first three inputs, followed by start, end, step in seconds and statistic. For scalars it takes midpoint samples for min, max or a time-weighted mean over valid samples. For events, `coverage` uses percent of the full requested elapsed time, `duration` and `longestGap` are in seconds and `count` counts clipped contacts. Missing event data anywhere in the requested window returns `null` for that site's statistic. `intervalSets(id, stepSeconds)` exposes the full project intervals where the event is true (`yes`) and where its value can be determined (`known`). The work estimate is capped at five million site-samples, including integration steps.

## Pointing, lighting and power

`pointing` supports target tracking, geocentric nadir, Sun tracking, velocity alignment and holding the initial target direction. `bodyAxis` aligns body +Z to the command, projects a reference into the perpendicular plane to define +X and rolls about +Z. A degenerate basis returns `null`. `attitudeRate` measures the shortest three-axis rotation between samples. `slewRate` measures the boresight alone. `slewTime` assumes rest-to-rest triangular or trapezoidal angular motion and adds settling time. `rateLimited` takes bounded great-circle steps toward the latest command. These kinematic estimates omit inertia, actuator saturation history and disturbances.

Lighting events use Astronomy Engine’s geometric Sun in TEME of date and the WGS84 limb in the plane of the Sun and spacecraft. During a partial shadow, the exposed fraction uses projected disc overlap with the local angular limb radius. The power model uses [1361 W/m² at 1 au](https://earth.gsfc.nasa.gov/climate/projects/solar-irradiance/science), inverse-square distance, projected front-face area, efficiency and exposed fraction. It omits reflected light, atmospheric transmission, panel temperature and self-shadowing.

`battery` subtracts constant load, multiplies surplus power by charge efficiency or divides the deficit by discharge efficiency, integrates in Wh and bounds charge to 0–100%. `integral` accumulates scalar-seconds. Midpoint steps start at the first shared time of the input histories. Missing data stops a history. Halve the integration step to estimate discretization error. The evaluator limits each history to 250,000 full steps.

## Communications

The model follows [ITU-R P.525](https://www.itu.int/rec/R-REC-P.525-5-202411-I/en) for free-space loss and a [thermal-noise satellite link budget](https://indico.esa.int/event/571/attachments/7211/13612/An%20End-to-End%20GEO%20Satellite%20Links%20Simulation.pdf#page=3). Frequency is entered in MHz, power in watts, gains in dBi, additional losses in dB, noise temperature in K and bit rate in Mbit/s.

- Free-space loss is 20 log₁₀(4πdf/c) dB with consistent distance and speed units and f in Hz.
- Received power in dBW adds both gains to transmitter power in dBW and subtracts path and other losses.
- C/N₀ in dB-Hz subtracts 10 log₁₀(kT) from received power. Eb/N₀ then subtracts 10 log₁₀(bit/s).
- Margin subtracts the required Eb/N₀. First-order Doppler shift is −f times range rate divided by c.
- Budget scalars are available even during obstruction. Use `link` to require simultaneous access and nonnegative margin. Weather, fading, pointing losses and implementation losses need appropriate input allowances.
