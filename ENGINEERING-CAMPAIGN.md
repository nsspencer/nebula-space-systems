# Meridian 01 · One year of trajectory validation

[Interactive chart](output/Meridian-Orbit/orbits.html) · [Independent comparisons](output/Meridian-Orbit/rows.csv) · [Controller results](output/Meridian-Orbit/controlCases.csv) · [Six-hour statistics](output/Meridian-Orbit/tracking.csv) · [Numerical sensitivity](output/Meridian-Orbit/convergence.csv)

**Keep the return burn if the objective is to stay near the original observing plan.** At day 30 it reduced separation from 1,182.908 km to 2.164 km. Two ideal burns still left 74.748 km of separation after a year. In a separate run with execution errors, feedback kept the vehicle closer to plan for most of the year at a substantial fuel cost. Whether the vehicle can afford that cost depends on its maneuver and disposal budgets.

![Meridian separation from plan and agreement with Orekit at seven milestones](output/Meridian-Orbit/orbits.png)

## How much did the orbit change?

The plan starts on 15 December 2026 at 00:00 UTC in a circular orbit 550 km above the equatorial reference radius, inclined 52°. All cases use the same initial state, 9.96 kg wet mass and nominal environment. The first burn starts at +2,490 s in the forward transverse direction. The second starts at +8,229 s in the opposite transverse direction. Each lasts 30 seconds at 0.05 N and 225 s specific impulse. The [one-burn](output/Meridian-Orbit/once.json) and [two-burn](output/Meridian-Orbit/trim.json) cases use exactly commanded thrust.

| Elapsed days | One burn, km | Two burns, km | Two burns with errors, km | Same errors with feedback, km |
|---:|---:|---:|---:|---:|
| 1 | 38.367 | 2.597 | 2.763 | 2.763 |
| 30 | 1,182.908 | 2.164 | 7.752 | 3.235 |
| 90 | 3,603.135 | 1.261 | 16.032 | 2.283 |
| 365 | 12,857.526 | 74.748 | 4.092 | 6.419 |

Each distance is the length of the position difference from the **uncommanded spacecraft at the same instant**. It is a straight line through three-dimensional space. At large phase differences this length can be far shorter than the arc along the orbit. No-burn, one-burn and two-burn runs use identical force settings. Remaining mass changes continuously during thrust, so equal durations in opposite directions need not cancel.

## Is feedback worth its fuel?

The [open-loop case](output/Meridian-Orbit/annual.json) and [feedback case](output/Meridian-Orbit/reserved.json) share seed 7031, 1% thrust dispersion and 0.2° pointing error per transverse component. Feedback uses 3 m position and 0.002 m/s velocity errors per local axis. At day 365 the uncontrolled spacecraft happened to be closer to plan. Sampling the full year gives a different decision.

| Six-hour samples over 365 days | Open loop | With feedback |
|---|---:|---:|
| Median separation | 17.163 km | 2.499 km |
| 95th percentile | 21.052 km | 6.255 km |
| Largest sampled separation | 21.117 km | 8.640 km |
| Samples above 8 km | 1,260 / 1,460 | 4 / 1,460 |
| Automatic correction commands | 0 | 287 |
| Additional executed Δv for corrections | 0 | 21.117 m/s |
| Remaining spacecraft mass | 9.95864 kg | 9.86379 kg |

These are sampled diagnostics from one paired trajectory experiment. Continuous extrema can be larger. The 8 km deadband applies to a predicted along-track error. A hard three-dimensional position limit would need a separate requirement. The controller traded approximately 95 g of additional propellant for lower typical separation. The last sample alone would conceal that trade. A different random seed can change both the correction history and the final offset.

In Studio, open **Mission engineering → Mission → Orbit** and choose **Campaign**. Use **Mission → Campaign** to set errors, seed, check interval, settling time, deadband and maneuver cap. Set impulses under **Operations → Burns**. The two case files for Studio are [annual](output/Meridian-Year/annual/scenario.json) and [reserved](output/Meridian-Year/reserved/scenario.json). Their additional network and payload settings matter in the end-to-end studies.

The orbit experiment checks every six hours. It steers predicted phase against the nominal trajectory over a 12-hour settling interval and limits each requested velocity correction to 0.25 m/s. The near-circular linear controller estimates mean drift from semimajor axis and assumes nominal thrust while sizing pulses. Durations are rounded down to milliseconds. The estimator here adds synthetic errors to orbital truth. It does not use the mission's GNSS filter. The orbit-only test assumes immediate actuator availability and exact check epochs. In integrated flight, the next available simulation step triggers a check, scheduled burns take priority, and mode logic, available power and propellant govern execution. These differences can change the integrated trajectory. The model cannot establish commandability of short pulses on real hardware.

## How closely did the solvers agree?

An [independent Orekit 13.1.9 harness](validation/meridian-campaign-orekit.py) constructed the initial orbit, forces and finite maneuvers from the physical definition. It used no browser-generated trajectory as an input. The comparator tested the plan and both deterministic burns. Closed-loop scheduling and stochastic errors were excluded from the independent comparison.

| Day | Plan position difference, m | One burn, m | Two burns, m | Two-burn velocity difference, m/s | Change from refining the browser solver, m |
|---:|---:|---:|---:|---:|---:|
| 1 | 0.217 | 0.241 | 0.257 | 0.00028 | 0.032 |
| 30 | 5.241 | 3.077 | 2.162 | 0.00303 | 1.374 |
| 90 | 66.171 | 40.447 | 29.827 | 0.03293 | 4.107 |
| 365 | 1,267.575 | 1,090.271 | 1,063.887 | 1.17263 | 18.246 |

These values compare simultaneous TEME position and coordinate-velocity vectors. After a year the browser's two-burn separation from its plan was 74.748 km. Orekit's was 74.951 km. Their separation magnitudes differed by 203.688 m and their relative position vectors differed by 204.080 m. The absolute position difference reached **1.064 km**. A looser initial comparison produced much larger differences. Regenerating the reference included a tighter integration tolerance and an explicit time derivative of Orekit's moving TEME position transform. The [coarse run](output/Meridian-Orbit/comparison-coarse.json) is retained for diagnosis. Both changes were made, so the improvement cannot be attributed uniquely to either one.

The default browser coast uses a relative tolerance of 10⁻¹⁰ and maximum step of 90 s. [Refining these to 10⁻¹² and 30 s](output/Meridian-Orbit/trim-tight.json) changed the day-365 position by 18.246 m. The refined result was 1,082.133 m from Orekit. That leaves a real unresolved difference between implementations. It is too large to claim metre accuracy in a year-long prediction. The [Orekit integration tolerances](https://test.orekit.org/site-orekit-13.1.2/apidocs/org/orekit/propagation/numerical/NumericalPropagator.html) set local error scales. A 10⁻⁸ m position input and 75 s maximum step in the reference do not establish global accuracy.

### Access and eclipses

The nominal uncommanded orbit was checked every 10 s through the first day, including both endpoints. Across 22 sites, both programs classified all 190,102 station-time samples identically, with 4,906 visible. At all 8,641 epochs they agreed on whether more than half the Sun was visible. The trapezoidal integral of browser minus Orekit illumination differed by 0.001332 s of equivalent full sunlight. The largest sampled Earth-fixed position difference was 1.251 m. These checks apply to the geometric elevation masks and the first day only. Neither short boundary crossings nor the weather, booking and terrain models are certified by that agreement. [Per-site evidence](output/Meridian-Orbit/comparison.json)

### Assumptions shared by both implementations

- EGM96 through degree and order 8, Sun and Moon differential gravity, simplified degree-two solid tides with a common Love coefficient of 0.30, and a Schwarzschild correction. Planetary positions come from [JPL DE440](https://ssd.jpl.nasa.gov/planets/eph_export.html).
- [NRLMSISE-00](https://ccmc.gsfc.nasa.gov/models/NRLMSIS~00/) density, fixed daily and mean F10.7 of 150, daily Ap of 4, drag coefficient 2.2 and effective drag area 0.15 m². Solar pressure uses 0.4 m² and reflectivity coefficient 1.3. These are fixed effective areas. Use the more expensive **Integrated** mode for time-varying projected areas.
- The independent solver uses GCRF internally, a GTOD terrestrial frame and WGS84 geometry. Its [constant thrust maneuvers](https://test.orekit.org/site-orekit-13.1.6/apidocs/org/orekit/forces/maneuvers/ConstantThrustManeuver.html) use the ±QSW transverse axis. The browser uses inertial axes fixed at the initial epoch and converts to the axes of date. Neither run imports observed future Earth orientation or solar activity. Both use shared gravity coefficients and planetary source data. This is a code comparison under matched assumptions. It cannot establish accuracy against future tracking measurements.

## Reproduce the evidence

The application performs trajectory and mission calculations in browser workers. The validation harness uses local Java and Python only to generate independent Orekit reference files. The [browser harness](validation/meridian-campaign-orbit.browser.mjs) loads the persisted scenarios and computes the orbital cases locally. The [comparison script](validation/meridian-campaign-check.browser.mjs) runs the checks inside Chrome and rejects incomplete milestone histories. From the project root with the cached Orekit environment available, run the following in PowerShell.

```powershell
node --test tests/engineering-campaign.test.mjs
foreach ($mode in 'plan','once','trim') { python -B validation/meridian-campaign-orekit.py $mode }
foreach ($mode in 'once','trim','trim-tight','annual','reserved','hold','quiet') { node validation/meridian-campaign-orbit.browser.mjs $mode }
node validation/meridian-campaign-check.browser.mjs
```

The [Orekit plan](output/Meridian-Orbit/orekit-plan.json), [one burn](output/Meridian-Orbit/orekit-once.json) and [two burns](output/Meridian-Orbit/orekit-trim.json) files include input digests. The optional hold and quiet cases in the controller table vary the deadband and navigation errors together. They are illustrative variants. The paired open and feedback cases isolate the effect of turning the controller on under a common disturbance realization.
