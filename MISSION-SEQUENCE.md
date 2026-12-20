# Civil spacecraft mission sequences

## Preview before insertion

The spacecraft builder shows an inertial orbit and an Earth-fixed ground track. Choose **Both**, **3D** or **2D**. Changing a valid orbit or maneuver updates the preview in a local browser worker. Larger histories ask you to start the preview explicitly. Use **Run sequence** for the detailed state and fuel report.

**Entire mission** includes ascent when supplied, every executed segment including repeats, and a blue projection of the final orbit for up to one nominal revolution within available trajectory bounds. The projection can extend beyond the displayed scenario. Orange diamonds show maneuver starts and orange arcs show powered flight. Choose a segment to restrict playback to it. An instantaneous maneuver includes a few minutes of surrounding context. Ascent and finite burns get close-up views. The slider and speed affect only the preview.

Choose **Custom…** in the preview or timeline speed menu, or **×…** on the globe. Enter simulated seconds per real second. For example, 0.5 runs at half speed and 90 runs 90 simulated seconds per second. The simulation time step is a separate setting. Very fast playback can be limited by the browser's ability to propagate and render.

For **Illustrative departure**, set the departure time, site and insertion time. For classical orbits, **Align northbound** or **Align southbound** changes the epoch, node and orbital phase to put perigee downrange of the site. Check the orbit again before saving. The ascent follows a curved path from the rotating launch pad into the insertion state. It does not simulate a rocket, staging, guidance or launch feasibility. Use **Recorded ascent** for measured TEME data. Access and lighting begin at insertion. Existing stored launch samples are preserved until the spacecraft is edited and saved.

## Build a transfer

In Studio, insert a designed satellite. Set its epoch to the start of the scenario. Start with a circular two-body orbit at 550 km. Enable **Mission sequence**, select **Append orbit raise**, and edit the opposite apsis altitude to 900 km. Set the wet mass to 100 kg, propellant to 20 kg, and specific impulse to 310 s. Select **Run sequence**. The preview should show two impulses totaling about 185 m/s separated by a coast to apogee. A two-hour scenario covers both burns. Propagation continues after the last segment.

Inspect the preview for UTC boundaries, resulting orbit and fuel, or export the states as CSV. Save the spacecraft to use the same trajectory in Studio. To return, open the spacecraft's properties and choose **Mission sequence → Edit sequence**. Sequence JSON transfers just the recipe. The full scenario carries the orbit, environment and analysis definitions. A redacted copy retains physics and replaces segment names.

## Segment semantics

For Advanced missions with IAU orientation and fixed inertial axes enabled, maneuver calculations use physical velocity expressed in the date axes. These missions integrate to coast endpoints by default. An interpolated velocity can shift the orbit over a long coast after a burn. The last partial step uses a separate integration, so the result does not depend on which dates you displayed first. Clear **Integrate to coast endpoints before maneuvers** to replay interpolated starts. The scripting field is `sequence.exactIgnition`. For older force settings without both orientation options, an omitted flag retains interpolation. See the [two-burn comparison](output/Annual-resolution/README.md).

Coast stops retain fractional milliseconds for subsequent maneuvers and the states CSV. The solver limits event coasts to 30 s integration steps and refines the final bracket on the crossing side. Timeline access windows use integer milliseconds. See the [Tidewatch Orekit comparison](validation/TIDEWATCH.md).

- **Propagate** advances by elapsed seconds or to the next apogee, perigee, ascending node or descending node. The search skips a crossing at the segment start, brackets the next event within 1.3 periods and refines to a millisecond or finer. Use elapsed time for circular apsides or equatorial nodes.
- **Impulse** adds a velocity change in the instantaneous radial, in-track and cross-track (RIC) frame. Cross-track follows orbital angular momentum. In-track is transverse and differs from the velocity direction in an eccentric orbit.
- **Finite burn** applies constant thrust along a normalized direction in the rotating RIC frame. The direction follows the instantaneous state during integration. Mass declines at thrust divided by specific impulse and standard gravity. Advanced drag and solar pressure track the current mass. There is no model for steering transients, engine starts or pointing limits.
- **Set opposite apsis** cancels radial speed and solves for transverse speed. New transfers in the editor propagate to the next opposite apsis and correct the impulse for the selected force model. Inspect the iteration count and residual, then verify the coast endpoint in **Export states**. Osculating targeting uses the instantaneous two-body orbit and remains the default for older segments without a targeting field. The two approaches can differ by kilometers with J2. **Circularize** sets local circular speed at that instant. Perturbations continue after the burn. See the [Tidewatch example](TIDEWATCH.md).
- Ideal impulsive consumption follows the [NASA rocket equation](https://www1.grc.nasa.gov/beginners-guide-to-aeronautics/ideal-rocket-equation/). A sequence shares one specific impulse. Wet mass includes propellant and must match the advanced force model. An exhausted fuel budget, invalid orbit or unreachable stop rejects the preview.

Use a designed orbit with two-body, J2, J3 or advanced propagation. The editor shows executed segment count and estimated retained memory as you change repeat blocks. The available force and orbit tables, orbit validity and propellant determine which maneuvers can execute. Positions and velocities at a burn timestamp include all impulses at that instant. Segment history includes the preceding coast's endpoint before the impulse. The model covers bound Earth orbits and excludes ascent and reentry.

## Segment attitude

Use **Segment attitude** on a coast or finite burn. The optional `attitude` field accepts `lvlh` for Earth pointing, `solar` for the spacecraft-to-Sun direction or `inertial` to hold the entry LVLH axes relative to J2000. Omit it to use the spacecraft setting. A spacecraft-level inertial hold uses the orbit epoch. Automatic defaults to LVLH for a sequence. At the last segment's stop the spacecraft setting resumes.

In Workbench, **Mission pointing** gives the payload +Z unit vector in TEME. **Mission roll reference** gives +X along the horizontal velocity or its projection perpendicular to the Sun direction. To follow both on an attached device, choose **Mount and tracking → Primary direction → Mission pointing** and leave the roll reference on automatic. Device tilt, gimbal and optional rate limits still apply. Ride-along **Auto** follows the plan with visual smoothing. Manual attitude overrides affect only the display.

These are ideal commands. They change instantly at boundaries, with no reaction wheel, torque, slew or settling model on the spacecraft. Solar pointing continues in eclipse. Inertial axes use the same precession and nutation approximation as the advanced integrator. Commands do not rotate thrust out of RIC, vary drag or solar-pressure areas or replace a coverage definition's own pointing policy.

## Field histories and scripting

In Analysis Workbench, choose the spacecraft and add mass, remaining propellant, total Δv, thrust or segment number. Segment numbering starts at 1. It advances to the next number for the final coast. A zero-time impulse has no sampled thrust duration. Trade studies can vary mission parameters and individual segment inputs. Segment controls are bound by persistent IDs across reordering.

For an exact coast or finite burn interval, select **Time → Mission windows** in Analysis Workbench. Choose the named segment and **Pin interval**. Select it under **Time selection** when building a report, or combine it with other interval lists. The interval includes the resolved UTC start and excludes the stop. Reports also sample the stop as a boundary. Short burns and event stops are preserved even at a coarse search step. Instantaneous maneuvers have no interval. If you remove a referenced segment, update or remove its provider under **Components → Data providers** first. The binding uses the segment's permanent ID and follows reordering. Scripts use `missionWindow` with `refs.satellite` and the numeric `params.uid` from the sequence.

The `sequence` property on a `createVehicle` design accepts the following shape.

```json
{
  "massKg": 100,
  "propellantKg": 20,
  "ispSeconds": 310,
  "segments": [
    {"type": "transfer", "altitudeKm": 900},
    {"type": "coast", "stop": "apogee"},
    {"type": "circularize"}
  ]
}
```

For elapsed time use `{"type":"coast","seconds":1800}`. An impulse uses `{"type":"impulse","ricMps":[0,5,0]}`. A finite burn uses `{"type":"finite","thrustN":2,"seconds":60,"direction":[0,1,0]}`. Use `missionSummary(record)` from `public/trajectory.mjs` for segment outputs and `orbit.mission.at(utcMs)` for an instantaneous budget.

## Extended arc checks

Set the desired scenario span. Coasts and custom event searches can extend beyond the first month. J2 and J3 build checkpoints on demand. Advanced orbits use **Automatic** unless an explicit numerical arc is saved. To restore full scenario coverage for a previously limited orbit, choose **Automatic** or omit `forces.arcDays` in a script. Refresh pinned environment tables to cover the entire integration. Check report cadence and event search steps for missed short events. See [force model and limitations](FORCES.md).

## Analysis → Accuracy & convergence

Select a spacecraft, field, report or coverage object before opening this window. Fields inherit scenario calculation defaults. Saved reports retain their own timing. **Compare** runs a separate worker and leaves your inputs intact. **Stop** cancels the calculation. **Export comparison JSON** saves both settings, the result, model descriptions and warnings. Read the scenario assumptions for each spacecraft. A daily Earth orientation table can shorten a numerical arc. Conflicting Earth rotations, mixed nominal and corrected frames, and partial spans require particular care when comparing ground geometry.

| Check | Interpretation |
| --- | --- |
| Sampling & event convergence | Compare the entered sampling interval and event search bracket with half of each. Report gates and selections are retained. Minimum and maximum use valid samples, with vector magnitudes for vectors. Event rows give count, total duration and known time. Only unique overlapping windows contribute to boundary shift. Different membership measures time in either set but outside their intersection. Repeat with **Halve steps again** and save a separate refined report. Explicit sample instants stay fixed. |
| Coverage grid & timing | Select a standard coverage definition with a grid. Halve cell spacing, halve sampled timing to the nearest second, or compare sampled timing with refined event times. Each test changes one setting. Review area, mean time covered, every figure of merit, valid area and area satisfying thresholds. A finer grid changes center locations and can change how much of a polygon is represented. Named targets use event timing and are excluded from grid statistics. **Save refined coverage** creates a separate definition with the same assets, time window and figures. It omits sweeps and turns off the extra coarse sensitivity run. |
| Numerical trajectory & uncertainty | Select a UTC time on a forward advanced arc. Compare the saved integration against one with ten times tighter relative tolerance and half the allowed step, down to 1e−12 and 30 seconds. Both runs recompute any mission events. For designs without a sequence, optionally propagate independent initial Cartesian uncertainties by paired perturbations. This gives a first-order spread from the input sigmas alone and can require twelve additional integrations. |

Changes use refined minus original. Percent differences use percentage points. A stable result can still miss events shorter than both brackets or contain shared biases. Use the separate orbit comparison tool with independent ephemerides for observed errors. Each refinement may substantially increase runtime and memory. Halving a global grid's spacing quadruples the number of cells. See [coverage planning](COVERAGE-SCALE.md).

## Reproducibility

Run `node --test tests/mission-sequence.test.mjs tests/mission-arcs.test.mjs tests/precision.test.mjs`. Tests include an [analytic two-impulse transfer](https://orbital-mechanics.space/orbital-maneuvers/hohmann-transfer.html), a finite burn compared with SciPy Radau, event boundaries across all four propagators, sharing, trades, extended coverage, missed events, conflicting Earth rotations, integration refinement and coverage sensitivity.

The independent 30-day reference in `validation/inputs/mission-arcs.json` was generated with `validation/mission-arc-orekit.py`. Both solvers use the original TEME convention, 12 × 12 gravity, Sun, Moon, solar pressure and matched Earth orientation, with drag off. Day 30 position differences were about 1.40 m for the polar case and 0.022 m for the MEO case. This checks numerical agreement under shared assumptions. Actual spacecraft prediction errors also include initial-state error, environmental uncertainty, model differences and unplanned maneuvers. There is no 30-day observed accuracy claim.

## Long sequences

Repeat blocks reference the first and last persistent segment IDs. A block can sit entirely inside another. Partially overlapping blocks are ambiguous. Each pass has its own state, cumulative velocity change, thrust and mass, while edits to a definition affect every occurrence.

**Run sequence** displays estimated history size and execution count. More than 128 executed segments or more than an hour of thrust uses a cancellable local worker for the preview. These values select an execution method. The result list pages 100 states at a time. **Go to executed segment** jumps to the page containing a requested occurrence. Export includes the full sequence. Playback looks up the last boundary at or before the requested epoch, so multiple impulses at the same instant are all applied.

In JavaScript, call `normalizeSequence(plan)`, use `sequenceEstimate(normalized)` for a count and working estimate, and iterate `sequenceSteps(normalized)` for ordered segment definitions. The planning step accounts for repeat multiplicity without allocating the expanded rows. The estimate allows space for state records, maneuver arcs and nominal ten-second burn steps. Actual memory depends on adaptive integration and on copies in other workers. Event searches add elapsed time beyond the fixed durations.

**Limits.** Full trajectory attachment and export still materialize the resolved history. Attaching a large design may block the UI. The editor warns before attaching a design estimated at 128 MiB or more per copy. Consider shorter arcs when multiple scenarios or parallel studies are in memory. The history must fit a JavaScript array and the browser heap. Cancelling a preview discards its unfinished history. The [eight-day burn and long-repeat tests](tests/mission-sequence.test.mjs) check accounting, lookups and sizing. A separate [polar-coordinate control](output/Provider-check/README.md#independent-long-sequence-controls) checked 33 states during the eight-day burn and 1,201 states across 2,400 segments. Both passed the position and velocity budgets. The controls use ideal two-body forces and do not determine flight accuracy.
