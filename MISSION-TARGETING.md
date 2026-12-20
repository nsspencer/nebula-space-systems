# Earth mission targeting

## Reproduce the inspector rendezvous

1. Create a 90-minute project. Insert a circular two-body **Research lab** orbit at 550 km, 51.6° inclination, RAAN 100° and anomaly 0.1°. Save it. Add an **Inspector** in the same plane, 540 km, anomaly 0°, at the same epoch.
2. Enable **Mission sequence** on Inspector. Set 100 kg initial mass, 20 kg propellant and 310 s specific impulse. Add an initial impulse with RIC components [−25, 10, 10] m/s, two 900 s propagations, then [0, −10, −5] m/s. The deliberately poor initial guess tests recovery.
3. Open **Set goals**, choose **Research lab** as the reference spacecraft and select **Rendezvous profile**. This replaces the draft targeting settings. Review both impulses, the six goals, the minimum osculating perigee and the interior shooting boundary. Use **Export profile** to reuse the controls, goals, tolerances and reference. **Import profile** also accepts a correction export. Choose new control and reference IDs if the destination uses different segments or vehicles.
4. **Solve goals** runs in a dedicated browser worker. Use **Stop** to abandon a search. Review measured values, deviations, worst path samples, continuity errors, propellant, Δv, active bounds and scaling diagnostics. **Apply solution** is enabled only after the uninterrupted physical replay and independent arc joins pass. The draft does not replace the saved trajectory until the spacecraft is saved. Reopening and solving again evaluates against the current reference trajectory.
5. Raise the perigee limit to 600 km to reproduce the infeasible case. The design starts below that altitude. **Export correction** records the best candidate's residuals and violations even if it fails.

## Modeling assumptions

**Supported dynamics.** These are bound Earth orbit sequences, with minimum osculating perigee of 120 km for two-body and zonal models, 150 km for advanced forces and maximum apogee radius of 150,000 km. Force tables and trajectory validity apply. A linked vehicle can use any supported Earth trajectory covering the required UTC times. The reference remains independent. A rendezvous matches simultaneous geometric states. Collision safety, approach corridors, communication delays, docking mechanics, maneuver execution uncertainty and fuel-optimal arrival require separate analysis.

**Goals and paths.** Relative X, Y, Z and velocity components subtract the reference state from the controlled spacecraft on TEME axes at each requested epoch, with the advanced inertial rate convention applied. Position units are km and velocity units are km/s. The default goal tolerances are 1 m and 1 mm/s per component. Enter offsets for a displaced arrival. Repeated boundary goals refer to the last execution. Path constraints sample both ends of each selected segment and interior intervals starting at its own entry, including every repeat. They report maximum positive excess over a bound and compare it with the allowed excess. Events on shorter time scales can be missed. Compare finer sampling before using a result for design.

**Multiple shooting.** Every added boundary makes the subsequent arc's six Cartesian initial values independent unknowns. The six discrepancies from its entering state are divided by the position and velocity tolerances per axis. Epoch, propellant and accumulated Δv carry across the same commands. The solver uses bounded, damped least squares, finite differences and column normalization. The last Jacobian's numerical rank and predicted scaled response per perturbation help diagnose redundant or insensitive controls. The time resolution of duration inputs is 1 ms. Failure to improve does not prove global infeasibility. No independent state overrides enter the saved scenario. For narrow goals, tighten join tolerances and compare with a direct continuous solve.

## Browser module API

```js
import { rendezvousProfile, correctMission, correctionSize } from '/mission-targeting.mjs'
const profile = rendezvousProfile(inspector, lab[0])
profile.paths.push({key:'rangeKm', relation:'max', limit:100, tolerance:0.001, stepSeconds:10})
console.log(correctionSize(profile))
const answer = await correctMission(inspector, profile, satellite, console.log, project)
if (answer.success) console.log(answer.record, answer.mass, answer.continuity)
```

Pass the project's current records as the fifth argument when linking another spacecraft. Use a worker for long scripts. Project export with private data preserves profiles. The public copy strips profile titles and drops a linked profile when the reference ephemeris is omitted. Solved maneuver commands remain.

## Validation

Run `node --test tests/mission-rendezvous.test.mjs` and `node tests/mission-rendezvous.browser.mjs`. Evidence is in `output/Mission-rendezvous`. The end-to-end browser exercise builds both vehicles from scratch, rejects the impossible limit, imports a saved profile, solves, exports, applies, reopens and verifies a zero-iteration replay. During testing the browser rejects solver submissions.

The independent reference in `validation/inputs/mission-rendezvous.json` comes from `python validation/mission-rendezvous-orekit.py` using the Java and Python setup in [validation](validation/README.md). It propagates central gravity with Orekit 13.1.9. SciPy solves three departure velocity controls from zero against the laboratory position, then computes an exact arrival impulse in the local orbital frame. The initial axes coincide for this autonomous inertial test. No application trajectories or solved impulses are consumed. The root miss was 1.32 nm. The application's two-arc solve reduced a 61.259 km and 38.929 m/s miss in two iterations and 51 trial evaluations.

| Quantity | Absolute difference from independent reference | Regression ceiling |
|---|---:|---:|
| Departure impulse vector | 0.00001990 m/s | 0.00005 m/s |
| Arrival impulse vector | 0.00001971 m/s | 0.00005 m/s |
| Midpoint position | 0.01640 m | 0.10 m |
| Midpoint velocity | 0.00001390 m/s | 0.00005 m/s |
| Arrival position | 0.02197 m | 0.10 m |
| Arrival velocity | 0.00000336 m/s | 0.00005 m/s |
| Total Δv | 0.00000843 m/s | 0.00005 m/s |
| Final mass | 0.000000276 kg | 0.000002 kg |

Three-arc J2 and advanced cases also closed their internal goals and continuity checks in 75 evaluations. These are continuous replay checks. The independent transfer benchmark covers two-body dynamics only. The separate force and frame comparisons are documented in [advanced validation](validation/ADVANCED.md).
