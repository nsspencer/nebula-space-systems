# Object commands and repeatable studies

Use **Utilities → Script console → Object example** in an analysis scenario. Run the generated document to register two synthetic power measurements and a new calculation. The sample at the midpoint should read **54 W**. Double-click the result in the tree and open **External provider** to change the expression, units, source revision or validity window. A formula of `0.5 * power` gives **30 W** at the same time.

Use **Load script** for a local JSON document or a traditional text recipe. The console accepts files up to 8 MB. Inspect unfamiliar files before running them. An accepted command document is a single undoable change in the browser. Include private analysis data explicitly when exporting a complete scenario for another session. That file also contains the targets, trajectories and measurements.

## One object model

The browser, the [Node entry point](analysis.mjs) and the [local Python bridge](orbital_field.py) share [the command interpreter](public/analysis-api.mjs), the native property declarations, instrument and access constructors and Workbench graph validation. No remote analysis endpoint is needed.

Each document contains `version: 1` and an ordered `commands` array with up to 512 entries. An optional `request` evaluates the resulting graph. All times are integer UTC milliseconds since 1970. Use the scenario's own dates.

```json
{
  "version": 1,
  "commands": [
    {
      "action": "insert", "kind": "provider", "id": "power",
      "spec": {
        "kind": "series", "name": "Bench power", "source": "Local calibration", "revision": "r1",
        "unit": "W", "frame": "Scalar", "from": 1797292800000, "until": 1797292860000,
        "interpolation": "linear", "gapSeconds": 65,
        "samples": [[1797292800000, 80], [1797292860000, 120]]
      }
    },
    {
      "action": "insert", "kind": "provider", "id": "usable",
      "spec": {
        "kind": "formula", "name": "Usable power", "source": "Efficiency model", "revision": "r1",
        "unit": "W", "frame": "Scalar", "from": 1797292800000, "until": 1797292860000,
        "refs": {"watts": "power"}, "formula": "0.8 * watts"
      }
    }
  ],
  "request": {"mode": "at", "id": "usable", "time": 1797292830000}
}
```

The command example above returns **80 W** in the Tidewatch window. The browser runs object commands in a local worker. Every edit validates before the next action, so insert dependencies first. A failed edit leaves the original project intact. A subsequent report calculation runs separately after commit.

| Action | Fields and behavior |
| --- | --- |
| `list` | Return IDs, object types and names. |
| `describe` | Supply `id` and optionally `partner`. Lists upstream inputs and consumers. Native objects expose properties, bounds, active status, units, frames and compatible fields. External channels include their portable definition and samples. |
| `insert` | Supply a new `id`, `kind` and object `spec`. |
| `replace` | Use the same keys with the existing ID and a complete definition of the same kind. The project revalidates users of the old value. |
| `set` | Supply `id` and a numeric `values` object such as `{"force_cd": 2.35}`. Uses the units from `describe` and rejects inactive fields and invalid ranges. |
| `remove` | Supply `id`. Remove dependent items before deleting their inputs. Edit owned instrument and access fields through the parent. |

| Kind | ID and specification |
| --- | --- |
| `vehicle` | A custom ID such as `sat:3000000701` and a [vehicle specification](public/vehicles.mjs) with `kind` equal to `ideal`, `tle`, `omm` or `ephemeris`. Use a string for an orbit file's `source`. |
| `ephemeris` | A custom satellite ID and inline `text` containing supported orbit data, optional `name`, `forces` for Earth orientation, and a zero-based `index` for a multi-arc file. |
| `point` | A key such as `point:station`, `label`, `latitude`, `longitude`, optional `heightKm`, `timeZone`, geometry and environment. |
| `component` | A local ID, published operation `op`, optional `name`, `refs` and `params`. See [the calculation catalog](public/component-catalog.mjs) or Python `Studio.schema()`. |
| `provider` | A local ID and a checked series or formula as shown above. |
| `device`, `access` | A local ID and the same [mounted instrument](public/studio-devices.mjs) or [access settings](public/studio-catalog.mjs) as the GUI. |
| `rfAntenna` | A local ID, `name`, `parent` spacecraft or point ID and an [antenna definition](RF-ANTENNAS.md) in `antenna`. |
| `rfLink` | A local ID, `name`, transmitting `from`, receiving `to`, [radio profile](RF-PHYSICS.md) and optional `gate`, `mask`, `maxRangeKm`, `seconds`. Use `profile.txAntennaId` and `profile.rxAntennaId` for shared objects. Insert or replace a direct path. Edit multiple alternative paths in the GUI. |
| `group`, `report`, `grid` | A local ID and a [Workbench collection entry](public/lab-model.mjs), omitting its ID. |
| `coverage` | A key such as `coverage:survey` and a [coverage definition](public/definitions.mjs) containing settings and figures. Native `assetIds` and `targetIds` use bare record IDs, while `settings.assets` uses graph IDs. |
| `reduction` | A local ID, `name`, [live source selectors](public/studio-links.mjs) in `live` and optional `event: true` for an interval reduction. |

The [Aster script](examples/rf-lab.mjs) constructs two antennas, three RF links, a report and a grid. A link with ID `uplink` exposes `uplink-path1` for route service and `uplink-path1-hop1-sinrDb` for the in-band ratio. Use the [budget field list](public/studio-link-budget.mjs) for other suffixes. A grid can specify `colorRange: [-15,18]` as a fixed display range. Export and reopen the [complete scenario](output/Aster-RF.json) to reuse its spectrum and RF study settings.

Choose a unique local key without a system prefix. The `request` accepts an object `id`, `mode` of `at`, `explain`, `intervals` or `run`, optional `time` and `stepSeconds`. The Node function returns the detached dataset and validated request. Python and the GUI also execute the request.

### Stateful spacecraft and payload control

Use `of_catalog` with `section: "guides", id: "behavior"` for the versioned program contract and five templates. Search examples for **coordinated survey** to get a complete mission. The [Behavior Workbench guide](BEHAVIOR-WORKBENCH.md) explains how to connect `behavior`, `behaviorMode`, `behaviorValue` and `behaviorDirection` components to spacecraft schedules, sensors and reports. The [command document](examples/behavior-survey.commands.json) and [saved scenario](examples/behavior-survey.scenario.json) exercise the same controller.

For Python controllers, call `of_catalog` with `section: "guides", id: "python-controller"`. Use the [example commands](examples/python-attitude.commands.json) with `of_commands`, then `of_custom` modes `controllerPlan`, `controllerRun` and `controllerApply`. The [Python controller contract](BEHAVIOR-WORKBENCH.md#python-controllers) describes approval, job results, feedback and replay.

### Conditional device pointing

In Studio, attach a sensor to a spacecraft and choose a named **Access reference**. Under **Pointing rules**, choose **Track when visible, otherwise nadir**. Enter the rate, acceleration, frame and tracking step under **Mount and tracking**. Add or reorder rules to respond to other Workbench conditions and intervals. **Pointing history** on the saved device compares the request with its physical motion.

For an agent, call `of_catalog` with `section: "guides", id: "pointing"`, then search `section: "examples", query: "sensor pointing"`. Use the returned scenario in a fresh workspace. Preview and commit the document with `of_commands` at the same revision, then run the report. On an existing spacecraft use its own IDs. To edit a device, inspect its current settings and send `editProperties` with the complete ordered list in `patch.settings.pointingRules`.

The [DC command document](examples/conditional-pointing.commands.json) uses a 20-minute scenario starting at UTC millisecond `1797292800000`. Its `camera` device uses the following settings.

```js
{
  law: "nadir", pointingRules: [{when: "@visible", law: "target"}],
  mask: 5, halfCone: 5, rateDegS: 3, acceleration: 1, limitFrame: "body", stepSeconds: 0.5
}
```

- First true rule wins. Each `when` accepts either `@visible` (geometric access with endpoint constraints, mask, range and configured horizon) or an independent Workbench condition or interval ID. Availability gates service separately. Do not use the sensor's own achieved access as a steering input.
- Give each rule a `law` or a `command` vector ID. The device-level `command` takes precedence over its fallback `law`. For multiple targets, create independent access events and line-of-sight vectors, then pair their IDs in rules. The device's own access channel always tests its named reference. The Workbench operation `selectDirection` also accepts `when`, `yes` and `no` references directly. An unknown condition or missing selected vector yields missing pointing.
- A free mount initializes at rest on its first valid command and integrates one continuous orientation across switches. Zero disables the corresponding bound. Both limits include roll. The free mount refines observed gate changes and splits at fixed window boundaries. Joint drives sample commands on their control clock. Use a step shorter than brief events, halve it and check convergence. Shared or recorded histories already supply their own command.
- `camera-rule` is one-based, with 0 for fallback. `camera-axis` is the actual boresight. For a limited mount, `camera-command-error` measures the boresight error in degrees and `camera-mount-rate` the angular speed in degrees/s. With acceleration enabled, `camera-mount-acceleration` gives the angular acceleration magnitude in degrees/s². The free mount reports the integrated segment value. `camera-angle` is the offset from the named target. `camera` reports achieved service.

For this synthetic circular two-body orbit the target clears the mask at +269.779 s, enters the camera cone at +291.692 s and drops below the mask at +888.974 s. The camera turns back to nadir. The [regression test](tests/conditional-pointing.test.mjs) checks the visibility boundaries against an analytical circular orbit and satellite.js look angles. The acquisition delay depends on the assumed controller, initial orientation, beam and limits.

### Access event boundaries

Replace `contact` with a saved access ID and run this in **Utilities → Script console** or pass the document to Python `app.commands(document)["result"]`.

```json
{"version":1,"commands":[],"request":{"mode":"intervals","id":"contact","stepSeconds":10}}
```

The output includes `yes` and `known` lists of half-open spans in UTC milliseconds for any condition or interval list. If omitted, the step uses the scenario event search cadence. For named access, `run` records computed inputs and the revision. `boundaries[i].start` and `boundaries[i].end` describe the corresponding `yes[i]` entry and exit. Their `label` is the same text as the Access table and CSV. Full metadata can contain station locations and vehicle data. Check this before sharing a command response.

| Boundary kind | Meaning |
| --- | --- |
| `scenario` | The search stopped at a scenario edge. This takes precedence when a custom edge is identical. |
| `period` | The custom analysis period clipped the result. |
| `unavailable` | Data ended or resumed. `missing` identifies unavailable gates. |
| `constraint` | One or more gates changed. `limits` lists their IDs and labels. A combined geometric gate can be limited by range. |
| `unresolved` | A gate and a data gap coincide, or the evidence does not isolate the source. Inspect `missing`, `limits` and `uncertain` where present. |

The search refines detected transitions on a 1 ms lattice. It can miss events between coarse samples. Different crossings assigned to the same millisecond cannot be ordered more finely. Additional intersection conditions are reported at the selected gate level. Inspect the component separately to examine nested logic. The legacy Python `app.intervals()` continues to return just the clipped windows.

Regression checks are in [the numerical suite](tests/access-boundaries.test.mjs) and [the browser comparison](tests/access-boundaries.browser.mjs).

### Python

```python
import json
from pathlib import Path
from orbital_field import Studio

case = json.loads(Path("examples/tidewatch-study.json").read_text(encoding="utf-8"))
commands = json.loads(Path("examples/tidewatch-commands.json").read_text(encoding="utf-8"))
with Studio() as app:
    app.create(**case["scenario"])
    app.commands(commands)
    windows = app.intervals("access-48fc0985271b", step_seconds=30)
    results = app.lab_trade(case["recipe"])
    check = app.replay_study("output/Tidewatch-fleet-study.json")
    print(len(windows), len(results["rows"]), check["matches"])
```

### Node

```js
import {readFileSync} from 'node:fs'
import {applyActions, createScenario, replayStudy} from './analysis.mjs'

const read = file => readFileSync(file, 'utf8')
const {scenario} = JSON.parse(read('examples/tidewatch-study.json'))
const document = JSON.parse(read('examples/tidewatch-commands.json'))
const {project} = applyActions(createScenario(scenario), document)
const check = replayStudy(read('output/Tidewatch-fleet-study.json'))
console.log(project.records.length, check.matches)
```

## Extension boundaries

- The [provider schema](public/analysis-providers.mjs) admits local numeric samples and expressions in the bounded Workbench grammar. It has no executable plug-in loader, network operation, external path field or dynamic JavaScript evaluation. Python callbacks run in the user's own Python process and remain outside this data format.
- Supply a source, revision, recognized unit, inclusive `from` and `until`, and a frame such as `TEME` or the default `Scalar`. Coordinate metadata identifies components. A units conversion cannot transform a vector between frames. Checked expressions reject known mixed frames and incompatible dimensions.
- Series contain strictly ordered pairs. Memory use scales with sample count. Choose `exact`, `hold`, `nearest` or `linear`. A positive `gapSeconds` caps interpolation between recorded samples. Zero permits any interior gap. Outside the sampled span or declared validity the value is missing.
- Formulas accept named scalar inputs and evaluate long sums and products iteratively. Recursive nesting has a 128-level stack guard. Time `t` is elapsed seconds, trigonometric functions use degrees, and dimensional calculations normalize quantities before converting the output. Use unit `1` for dimensionless inputs. Missing upstream values remain missing.
- This restricted interface cannot load general executable STK extensions. Its input limits also do not guarantee a CPU budget for an arbitrary collection of large analyses. The source and revision are user declarations without digital signatures.

## Orbit and attitude exchange

Select a spacecraft before opening **Script console**. Expand **Orbit export**, provide the object designator and maximum step in seconds, and choose **Export OEM**. The worker samples the intersection of scenario and trajectory windows at up to 50,000 steps including both endpoints. Node `orbitOem(project, id, {objectId, start, end, stepSeconds})` and Python `app.orbit_oem(id, object_id, step_seconds=60)` use the same routine. Use short steps around changes of motion. An ephemeris reimport preserves the sampled states and interpolates between them. Keep the full scenario to preserve maneuver and force-model definitions.

[Orbit exchange](public/orbit-exchange.mjs) reads and writes a limited Earth-centered KVN subset of [CCSDS OEM 2.0](https://ccsds.org/Pubs/502x0b1s.pdf#page=37) and [CCSDS AEM 1.0](https://ccsds.org/Pubs/504x0b1c1s.pdf#page=43). Export uses UTC, complete Cartesian states in km and km/s or scalar-last unit quaternions. `writeOrbitFile` can write multiple continuous arcs. Select each continuous input arc explicitly when several exist. SP3 positions missing velocity receive locally differentiated velocities for display and interpolation.

The attitude editor imports a quaternion-only AEM body history. `attitudeAem(csv,{name,objectId,epoch})` exports body-only active rotations from TEME-compatible CSV, accepting UTC timestamps or elapsed seconds from the supplied epoch. Body history export rejects nonzero hinge samples so articulation is never silently lost. The exchange tests cover quaternion order, rotation direction and time normalization. Full CCSDS message conformance, covariance preservation, XML and vendor-specific metadata remain outside this round trip.

## Reproduction evidence

The [saved GUI study](output/Tidewatch-fleet-study.json) supplied the original design and optimization setup. [Object commands](examples/tidewatch-commands.json) rebuild it from an empty scenario. The [window and study recipe](examples/tidewatch-study.json) contain no cached case measurements. The model includes three advanced spacecraft, rectangular instruments, two stations, an access relationship, a camera group and coverage with delivery limits.

```sh
node examples/replay-study.mjs
node examples/replay-study.mjs --from-commands
node tests/analysis-replay.mjs
node --test tests/analysis-api.test.mjs tests/orbit-estimation.test.mjs
python -m unittest discover -s tests -p test_analysis_api.py -v
node tests/analysis-api.browser.mjs
```

The first example also accepts a saved package path. Replays validate the packaged baseline and case measurements, rebuild ranks from them, recompute from inputs alone and compare the results. The separate two-process test compares normalized model hashes, sampled interval boundaries and case tables. Normalization excludes the random scenario ID, GUI pin marker, layout and display state. It includes the study recipe, targets, vehicles, constraints, analysis graph and coverage settings.

| Two fresh local Node processes | [Observed result](output/Tidewatch-replay.json) |
| --- | --- |
| SHA-256 of sorted analysis inputs | `d752500365ae8274de2053f171d90d739065bc13f9adc5e449a5342154985d69` in both |
| Interval edges with a 30 s search step | 18 of 18 identical to the millisecond, from six station passes and three full-window instrument availabilities |
| Baseline and six optimized cases | 108 comparisons per launch including five controls, four metrics, status and ranking fields plus window and case count |
| Maximum absolute difference from packaged GUI values | 6.82 × 10⁻¹³ in the original metric units |
| Maximum absolute difference between fresh runs | 0 |

Numeric acceptance is an absolute 10⁻⁹ plus 10⁻¹⁰ times the larger absolute magnitude. Window times, interval edges, missing values and discrete flags require exact equality. The GUI regression independently checks insertion, formula editing, worker OEM export and re-evaluation in a fresh browser context.

The [cross-platform replay](validation/portable-study.json) compared Windows Node 22 with Node 20 on Alpine Linux in a network-isolated Docker Desktop virtual machine on the same physical host. The guest rebuilt the model from commands. The input hash, all 18 interval edges and all 108 comparisons matched the Windows run exactly. The largest absolute difference from the stored Chrome values was 6.82 × 10⁻¹³. A second physical computer remains untested.

For another host, run `node examples/replay-study.mjs --from-commands` there and save the JSON output. On the first host use `node validation/check-portable-study.mjs path/to/guest-replay.json` to compare it with [the Windows run](output/Tidewatch-replay.json). For physical model tests see [the independent fleet comparison](validation/FLEET.md).

## Cross-tool dependencies and station limits

The Quantity explorer lists navigation studies, clock profiles, engineering, radiation and system preferences alongside graph objects. Open Connections for direct or transitive references. In Properties, Edit properties opens the specialist editor. Edit → Duplicate and Delete preview downstream references. Duplicating a station leaves existing studies on the original. Frozen reports retain their original data.

These version 1 commands work in the Script console and via applyActions. The constraints command replaces the endpoint limits, so provide every limit to retain. The same settings live under station Properties → Constraints.

```json
{"version":1,"commands":[
  {"action":"constraints","id":"point:station","values":{"mask":5,"maxRangeKm":1950,"horizon":{"profile":"0,0; 90,35; 180,0; 270,0","liftDeg":0}}},
  {"action":"impact","id":"point:station"},
  {"action":"inspect","id":"@engineering"}
]}
```

Replace the IDs with objects in your project. Use @pnt:<study-id>, @clock:<profile-id>, @radiation:<record-id> and @vehicleSystems:<record-id> for specialist entries. Inspect returns a configuration revision, validity, owner, references and unresolved IDs. Impact separates affected objects from saved frozen evidence. An object revision identifies configuration. A computed run revision additionally identifies solve settings.

Station masks use azimuth clockwise from north and linear interpolation through north. The effective floor is the largest of the study minimum, station minimum and obstruction profile reduced by any user-supplied constant apparent lift, bounded below by zero. Lift is a measured local approximation. No dynamic atmospheric bending is modeled. Access displays effective limits. Coverage named targets and delivery terminals apply station limits only with inheritance enabled. Grid cells never reuse a single station’s terrain. Profiles require a fixed point. Linked mission engineering stations apply the same constraints on the operational sampling clock, so short passes can be missed. ETOPO 2022 profiles are generated locally with 1° bearings and exclude nearby buildings. Rebuild after moving the site.

## December additions

The [constellation example](CONSTELLATIONS.md) uses the browser `applyActions` interface from `/analysis-api.mjs`. The [quantity catalog](RESULT-PROVIDERS.md) documents `providers`, `bindQuantity` and numeric column publication. See [authoring extensions](EXTENSIONS.md) for reusable typed scalar, series and event definitions, [capture and refresh](LIVE-CAPTURE.md) for repeatable live handoff, and [reference checks](GMAT-CHECKS.md) for independent cases. The [browser execution review](output/Release/Client-side.md) distinguishes the interactive runtime from optional developer command-line tools.
