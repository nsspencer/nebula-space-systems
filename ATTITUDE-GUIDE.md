# Spacecraft pointing in Nebula Space Systems

Open an analysis scenario. Double-click an editable spacecraft in the Browser and choose **Attitude**. Pick the default profile, maximum angular speed, acceleration and integration step. A zero limit disables that bound. The automatic profile on an unconfigured live catalog model may depend on the visual model.

## Add a pointing program

1. Choose **Pointing program**. Set the UTC origin and add a rule. Start is inclusive and stop is exclusive. Enter seconds from the origin. Either time may be blank.
2. Choose a profile and optionally restrict it to sunlight, penumbra or umbra. The colored bars show requested windows before lighting and visibility checks. Click a bar to open its settings.
3. To point at an object, choose **Track object**. Select a spacecraft, location, route, Sun or Moon. The clear line of sight setting checks Earth occultation and the ground elevation mask. A route outside its time span is unavailable. Areas and lines use their representative anchor. A target that loses eligibility yields to the next rule. Rules with higher numbers take priority and the earlier row breaks ties.
4. Set the body axis to aim and a second axis to constrain roll. For a camera facing along body +X with +Z up, try 1,0,0 and 0,0,1. The solver aligns the first exactly and matches the projection of the second into the normal plane. An undefined reference plane is invalid.
5. Use **Apply** or **OK**. The command file takes precedence inside its arc, followed by active rules, mission segments and default pointing. A separate realized file replaces the slew calculation. Estimated attitude comes from an estimate file, an XYZ bias in degrees or perfect knowledge.
6. For a payload, choose **Mission pointing** and the mission reference. For a radio, choose a bus-relative mount. For PNT select the Studio attitude. The receiver deck convention uses the bus X, −Y and −Z axes. For the systems controller choose **Mission bus · realized** as the reference. That controller still integrates its own response, so its achieved attitude can differ from the reference.

## Inspect or export

Use Analysis Workbench's Mission attitude group for commanded, realized and estimated +Z and +X, angular speed, pointing error and attitude knowledge error. Both errors use the shortest full 3D rotation angle. For boresight error alone take the angle between the two pointing vectors.

Open **Attitude history** in spacecraft properties. Select a history, valid UTC interval, sample step and CSV or CCSDS AEM. Apply any edits before exporting. The step rounds to milliseconds and the last sample always lands on the selected end. Set an appropriate object identifier for external AEM exchange. CSV uses UTC and active body-to-TEME quaternions in x,y,z,w order. AEM uses the corresponding passive TEME to body representation. One export covers one continuous valid arc. The browser buffers output before download. Use shorter intervals for very large exports.

The external histories section accepts a single supported AEM quaternion arc or a CSV with UTC timestamps ending in Z or elapsed seconds from the program epoch. A missing realized or estimated arc stays unavailable outside the supplied bounds. Use a private project export to preserve the full program and linked objects. Public copies omit programs and target bindings to protect mission data.

## Scripts

Supply an attitudeProgram in the vehicle command spec. Use stable object IDs. Example with a site named point:port in the scenario

```json
{
  "attitudeProgram": {
    "version": 1,
    "epoch": 1767225600000,
    "rules": [
      {"name":"Contact","kind":"target","target":"point:port","constrain":"normal","priority":10,"mask":8},
      {"name":"Charge","kind":"solar","light":"sunlight","priority":2},
      {"name":"Earth","kind":"fixed","frame":"LVLH"}
    ],
    "bias": [0.02,0,0]
  },
  "busRateDegS": 1.5,
  "busAcceleration": 0.25,
  "busStepSeconds": 0.5
}
```

Use validated scenario records when targets are referenced. The browser module astro.mjs exports busSolution(orbit, utcMilliseconds, library) and busHistory(record, library, options). Options include start, end, stepMs and history. The iterator yields UTC milliseconds followed by qx, qy, qz, qw. History may be commanded, realized or estimated. Construct an orbit with satelliteRecord(record, library) and reuse it for repeated samples.

## Interpretation limits

- An aligned pair is kinematic. Spin uses Z precession, Y cone tilt and local Z spin. The initial phase is at rule start or at program epoch for an open start. RA and declination specify a direction in the chosen axes, with increasing RA defining the zero-roll tangent. Use GCRF for an inertial sky direction.
- Changes detected between integration endpoints are refined. A brief eligibility interval entirely between samples can be missed. Use steps short relative to the fastest event and sample rotations more often than every half turn. Instant selection checks each sample independently. Use a planned schedule for protected contacts, preparation and tracking checks.
- Files interpolate adjacent rows over the shortest arc. Split telemetry at internal gaps before import. The bus does not use a camera hinge column. Missing attitude can leave the 3D model on its illustrative automatic pose. Use the history validity flag for engineering decisions.
- The current timeline and presets cover part of the roadmap. See ATTITUDE-ROADMAP.md for open work and validation boundaries.

## Plan and check a schedule

In **Pointing program**, change **Command selection** from Instant to one of the planning modes. Choose the planning bounds in UTC. Outside these bounds the ordinary spacecraft or mission command resumes. An external command file still takes precedence during its own arc.

| Mode | Use it for | How the decision is made |
| --- | --- | --- |
| Priority & dwell | Time-critical observations, protected downlinks, interruptions | Higher priority first, then editor order. The current assignment may hold a lock. |
| Maximum total value | Comparing discrete observations | Choose a compatible subset of whole eligible contacts with the largest sum of values. |
| Maximum weighted time | Favoring useful time on target | Maximize the sum of value times duration in seconds. |

A **separation** in the optimization modes reserves a minimum time between selected contacts. Both optimizers can omit short, valuable contacts if they conflict with a better combination. They score commanded time. Check slew and tracking before relying on those results.

Open a rule and expand **Scheduling & eligibility**.

- Choose elapsed seconds from the program epoch or absolute UTC dates. The end is exclusive. For repetition set both ends and a period in seconds. Count includes the original window. Blank count repeats through the plan. Spin phase restarts each repeat.
- To point around a crossing, choose an ascending or descending node, perigee or apogee and set signed start and end offsets. For example, −90 and 120 extend from 90 seconds before until 120 seconds after the crossing. Nodes use the TEME equator. Apses use radial velocity sign changes. Maneuver and coast windows use the propagated mission sequence. An impulse needs offsets that give it positive duration.
- **Imported / Workbench intervals** accepts two-column UTC CSV with timestamps ending in Z. The optional header is start_utc,end_utc. **Capture intervals** computes a saved Workbench condition or interval over the scenario, using the event search step. It copies the results and records their source. The list is a snapshot. Capture again after changing the calculation, orbit, station or scenario dates.
- **Acquisition delay** discards the first part of each eligible window. **Minimum dwell** rejects contacts with insufficient time left. Choose immediate interruption, protect the minimum dwell, or lock the entire contact. Protection ends on loss of eligibility. **Maximum dwell** releases the contact. Zero is unlimited. A positive reacquisition delay allows returning after the cooldown. With no cooldown, reaching maximum dwell releases the rest of that contact.
- Use **Release below mask by** to acquire at one site elevation and release at a lower one. Earth occultation still blocks the link. Site illumination uses geometric Sun elevation at the site, independently of spacecraft shadow. Solar beta is signed relative to the orbit plane. Umbra rules can start early and retain the mode after shadow exit.
- **Prepare in free time** points the bus toward the predicted entry orientation before an assignment. Preparation uses unassigned time inside the plan and yields to earlier assignments and command files. Any preparation shortfall appears in decisions and CSV. This is an entry hold, so it can leave a rate mismatch when tracking starts.

Click **Resolve schedule** to compute the draft against the saved spacecraft. Apply orbit, slew limit and mission sequence changes first. The preview runs in a cancellable worker. The upper lane shows the resolved assignments. Each rule lane shows its eligible windows after delay. Click a lane name to open the rule, or drag across the lane to replace the requested time range. Resolve again after changes.

For **Compare with realized attitude**, choose a full rotation error tolerance, a settling time and a tracking search step. A continuous in-tolerance interval must first satisfy settling, then minimum dwell. Separated fragments cannot be combined to pass. The **Tracking** lane includes every settled fragment. The decision list and **Export schedule CSV** distinguish missed contacts, preparation shortfalls and achieved dwell. The optimized objective does not include these post-selection checks.

### Programmatic use

Add an optional schedule object to attitudeProgram. Times in schedule.start, schedule.end, rule.startUtc and rule.stopUtc are integer UTC milliseconds. Durations, offsets and periods are seconds. The following example points at a station during eligible passes, with extra preparation when idle, and gives eclipse operations priority.

```json
{
  "version": 1,
  "schedule": {
    "mode": "priority", "start": 1767225600000, "end": 1767312000000, "step": 10,
    "assess": {"step": 1, "settle": 2, "tolerance": 0.5}
  },
  "rules": [
    {"kind": "target", "target": "point:port", "priority": 2, "mask": 10, "hysteresis": 2,
     "dwell": 30, "protection": "dwell", "prepare": 40, "cooldown": 8},
    {"kind": "fixed", "frame": "LVLH", "priority": 3, "light": "eclipse", "lead": 60, "recovery": 45}
  ]
}
```

Call busSchedule(orbit, library) from astro.mjs to get contacts, preparations, selected windows and rejections, plus tracked windows and decisions if assessment is enabled. The returned plan belongs to the orbit cache. Treat it as read-only. Workbench exposes the active rule, elapsed and remaining assignment time, and **Pointing schedule windows**. Use rule 0 for all or a one-based number for one rule. A command file reports −1 as the active rule. Mission defaults report 0. Tracking and missed windows require assessment.

The event finder searches signed margins at the specified step and checks sampled extrema, then refines crossings to integer UTC milliseconds. A step large enough to hide multiple changes can miss events. Reduce both steps and check convergence. Long plans still require computing the entire planning horizon on first use per orbit. The preview is separate from the runtime cache.

### Trade studies

For a designed orbit, select the spacecraft in Trade Studies to vary its bus limits and populated numeric rule fields. Add **Pointing schedule windows** to Workbench first and select a series, such as Assigned or Within tolerance after settling. Use it as an event metric for total duration, number of intervals, longest interval or longest gap. Choose zero to combine all rules or enter a one-based rule number. Combined intervals merge overlapping or touching windows. Use the schedule CSV to count individual assignments.

The numeric rule parameter path is pointing followed by the saved rule UID, an underscore and the property name. For example, pointing57_mask controls the acquisition mask of rule UID 57. The Studio editor allocates persistent IDs. An older scripted program without IDs uses the one-based initial row order. Explicit UIDs are recommended for scripts that replace complete lists. The Workbench rule selector follows current list position.

### Live Workbench inputs

In the spacecraft properties, open **Pointing program**. Choose **Align and constrain** to use a Workbench vector for either direction, or select a named coordinate system under **Reference frame**. Vectors already use TEME coordinates. The reference frame applies to manually entered coordinates. For a target, the line of sight determines the primary direction and you can select a Workbench constraint to control roll.

Choose a scheduled command selection mode. Under **Scheduling & eligibility**, select a live **Condition or interval**, a **Scalar or formula**, or both. All enabled tests must pass, along with the rule's time, event, lighting and geometry requirements. Missing samples close the test. A release band keeps tracking through small fluctuations. For example, station elevation at or above 12° with a 1.5° band releases below 10.5°. The delay starts at the eligible window. Set the search step short enough to resolve the shortest change you care about. **Capture intervals** still saves a static copy for repeatability.

Scripts use the same version 1 rules. The following example uses the Aurora example IDs and needs a program schedule.

```json
{
  "kind": "align",
  "align": "workbench:direction",
  "constrain": "normal",
  "conditionId": "contact",
  "scalarId": "elevation",
  "relation": "above",
  "threshold": 12,
  "deadband": 1.5
}
```

For a fixed orientation in a named frame use `"frame": "workbench:my-frame"` with a namedFrame component. Thresholds and release bands use the scalar's units. Edit the source or vary its properties in a study to recompute the schedule. Revalidate the whole scenario after scripted changes before extracting any individual spacecraft record.

Only use independent causes as inputs. A station direction derived from spacecraft position is valid. The current spacecraft's realized pointing, or a model driven by its attitude, would create a feedback loop. The editor also rejects inputs driven by other bus programs or dependent specialist results. For telemetry, use an independent Workbench series. A sensor drop-out or degenerate alignment can invalidate the requested pose during a scheduled window. Use tracking assessment to check achieved pointing.

## Closed-loop dynamics and protection

1. Select a designed satellite, open **Analysis → Spacecraft systems** and set the study window, maximum integration step and recording interval. Start with a few minutes and use **Check step** to test convergence.
2. In **Attitude**, set the reference to **Mission bus**. Enter the center-of-mass inertia matrix in body axes. The XY, XZ and YZ fields are signed entries in the symmetric matrix. Enter the negative of each mass product integral. Old projects use zero for all three. Configure initial errors, absolute body rates, wheel momenta, wheel torque, power and controller gains.
3. For magnetic unloading select **IGRF-14 and wheel unloading**. Configure per-axis dipole and power limits, unloading time constant, and upper and lower wheel thresholds. Enter a passive residual dipole if known. The magnetic field option alone models the residual without active unloading. With the option disabled, field and coil channels are zero.
4. Set power, payload schedule and thermal properties, including panel tracking. Save the model. Open the satellite's **Pointing program → Closed-loop dynamics & protection** and select this model as the realized attitude source. Only Mission bus models owned by this vehicle appear. A recorded realized history is mutually exclusive with dynamics.
5. Choose **Add protection rule**. Pick charge, a thermal node, wheel capacity usage, body speed, cumulative unserved energy or an independent Workbench fault condition. Choose a response, body axes and roll. A spacecraft with fixed panels facing body −Z can point +Z away from the Sun. Enable payload shutdown if needed. This switches off the modeled payload load. It does not by itself disable every sensor access calculation. Use the protection interval as an additional availability condition.
6. In a scheduled program, **Resolve schedule** plots planned assignments, actual overrides, remaining assignment commands and optional achieved tracking. Use **Export schedule CSV** to inspect transitions. In Workbench use **Active protection rule** and **Pointing schedule windows**. The protection interval also works in instant mode. Positive protection numbers are one-based positions. The ordinary active pointing rule reports −2 for the first override, −3 for the next, and so on.
7. Add spacecraft systems outputs to reports and compare the body axes with the mission attitude channels. In Trade Studies vary hardware, or use the spacecraft's protection threshold, release band, priority, delays and roll. For example, `protection22_threshold` uses the saved guard UID 22.

### Timing and authority

At each systems integration boundary the controller reads the state integrated up to that instant, evaluates any fault condition, and decides what to command during the next step. Conditions must be independent of the controlled bus. Direct battery, temperature and wheel monitors use the physical state and allow feedback without algebraic recursion. The trip delay requires a continuous violation. An active low threshold clears only above the threshold plus release band. A high threshold clears below the threshold minus the band. Recovery requires continuous clearance. Missing fault data defaults to a fault. The highest priority active response wins, with ties in list order. The payload stays off if any active rule requests it.

Protection takes precedence over imported commands and scheduled rules. It does not reschedule a missed observation. The original schedule resumes when protection clears. The commanded orientation is the requested direction before slew shaping. The plant uses the motion-limited reference, wheel and magnetic torque, propulsion, disturbances, power and thermal state. The estimated attitude uses the existing estimate history or bias. The model window bounds the realized solution. Output samples outside it are unavailable. Reduce the maximum integration step to capture fast faults or responses. An event entirely between successive controller samples can be missed.

### Scripting

Attach the following section inside `attitudeProgram` alongside `version`, `rules` and any optional schedule. Replace the model and condition IDs with existing Workbench IDs. The model must be a `vehicleBus` on this satellite with `law` set to `mission`. A full scenario validation rebuilds the dependency bundle for workers.

```json
{
  "dynamics": {
    "modelId": "flight-bus",
    "nextGuard": 24,
    "guards": [
      {"uid":22,"name":"Reserve","source":"charge","relation":"below","threshold":25,"deadband":5,"delay":15,"recovery":60,"priority":2,"profile":"antisolar","shed":true},
      {"uid":23,"name":"Thermal fault","source":"condition","conditionId":"over-temp","priority":5,"profile":"lvlh","failSafe":true,"shed":true}
    ]
  }
}
```

### Model limits

- Magnetic control uses the offline internal IGRF-14 field between 1900.0 and 2030.0. No external storm or magnetospheric contribution is included. Field samples are interpolated between orbit knots. The field-parallel momentum component cannot be unloaded instantly. Coil power is proportional to the square of commanded dipole. The three body-axis wheels use a common torque and momentum capacity.
- The inertia tensor is constant. The dynamics integrator has no flexible modes, wheel vibration spectrum, estimator loop or sensor fusion. Ordinary attitude limits shape the command. They cannot guarantee physical bounds under saturation or disturbances.
- The existing systems solver allows 24,001 output samples and 600,000 integration steps. Motion and protection inputs are retained separately in typed pages of 1,024 integration samples. At 128 bytes per step, a 24 h run at 0.5 s uses roughly 21 MiB for these pages, plus reports, trajectory and cache. The schedule preview and systems dialog run in cancellable browser workers. A cold direct request for the coupled state may still run synchronously.

## Planning and inspecting a turn

Open a spacecraft's **Properties → Pointing program**. Pick a timed selection strategy and add at least two rules. Under **Between assignments**, choose a motion law. Leaving the default preserves the previous mission profile and per-rule preparation settings.

1. Set the maximum rate and the applicable acceleration and jerk in degrees and seconds. Under **Body-axis bounds** enter X, Y, Z components. Zero disables a component bound. The tightest applicable limit controls each leg. Existing bus rate and acceleration settings can further restrict the command. An incompatible constant-rate command is rejected.
2. Enter the time to hold at the destination before entry. **Start late if dwell fits** permits trimming the front of the next selected observation. **Skip this assignment** preserves its requested start or drops it. The separate **Tracking check** measures continuous realized tracking after entry and can impose its own settling time.
3. **Add pointing constraint** protects a specified body direction. Choose inside or outside a cone about the Sun, Moon, Earth, nadir, velocity, a fixed TEME direction or a Workbench vector. Earth uses the angular radius of a 6378.137 km sphere. Nadir is a direction. For a finite disk, containment requires the entire disk to fit. Other references are directions. Add pointing uncertainty or a limb allowance with **Clearance reserve**. Touching the reserved boundary fails.
4. Click **Resolve schedule**. Compare assigned, skipped, slew and violation lanes. The decision list shows why an assignment was skipped or delayed. Select a slew bar or expand **Inspect slew in 3D**, pick a constraint or body axis, drag the sphere or use arrow keys, and scrub the UTC slider. The dashed arc is the direct attitude interpolation. The solid curve is the selected body direction along the commanded legs. The cone includes reserve. The numerical clearance is the raw signed margin before reserve. The cursor tracks UTC across all lanes.
5. Export the timeline with **Export schedule CSV**. In Workbench, use **Pointing schedule windows** for transitions, blocked assignments and realized violations. Use rule 0 for schedule-wide violations. Plot `busClearance`, `slewRateCommand`, `slewAcceleration` and `slewJerk`. The last three sample the active commanded leg. Acceleration and jerk are signed along a fixed rotation axis. On a rate-matching ramp they are magnitudes of body derivatives. Command derivatives are unavailable away from a leg and do not represent impulsive start/stop terms. Compare `slew_rate`, `slew_acceleration`, `slew_jerk`, `slew_seconds`, `slew_settle`, `slew_reserve` and `zone<uid>_angle` where defined in a trade study. Use a scenario matching the plan interval for full time validity.

For a reproducible example use fixed TEME rules with rolls of 0° and 120° over seconds 0–10 and 80–110. Add this object as `attitudeProgram.schedule.slew` to a timed schedule spanning those 110 seconds.

```json
{
  "mode": "sCurve", "rate": 12, "acceleration": 4, "jerk": 3,
  "settle": 3, "step": 0.5, "search": "avoid", "allowLate": true,
  "zones": [
    {"uid": 1, "name": "Bright object", "mode": "exclude", "body": [1,0,0],
     "source": "inertial", "direction": [0.5,0.866025403784,0], "angle": 22}
  ]
}
```

**Model boundaries.** Planning starts in the nominal attitude at plan start. During unassigned time the spacecraft holds its last exit orientation in TEME until a turn is required. Priority schedules and **Select first, then check turns** check motion after contact selection. They do not reconsider discarded alternatives. The planner first tries a direct rotation. Avoidance also tests shifted departures for moving references and a finite set of routes with one stopped waypoint. A rejected route is not proof that no physical path exists. The legacy **Match orientation only** option assumes stopped endpoints. It can jump in rate when tracking begins and ends. Existing hardware tracking, telemetry or dynamics can depart from the command.

The `rate` mode starts and stops instantaneously. `trapezoid` permits acceleration jumps. `minimum` uses the fastest symmetric fixed-axis profile under its active scalar bounds. `sCurve` requires a positive jerk limit. `spline` uses quintic interpolation. `time` stretches a feasible spline to a specified total turn duration. `torque` slows the spline to conservatively satisfy net torque limits about principal axes for a diagonal inertia. This does not simulate wheel saturation. Use the dynamics model to assess tracking. External command files and manual preparation do not combine with automatic routing.

Fixed TEME cones are tested analytically on fixed-axis rotations. Variable-axis tracking ramps use recursive bounds from peak speed. Moving references, tracking and realized poses are checked numerically. Reduce **Check every** and repeat for convergence near brief events. Multiple extrema within one interval can be missed. Gaps in direction or actual attitude are flagged. The displayed event names the limiting constraint at entry. A violation can cover multiple overlapping cones. Plan and verify equipment motion separately. This planner does not certify spacecraft safety or enforce articulated hardware collisions.

### Acquiring and releasing a moving target

Choose **Moving observations → Match rate and acceleration** on a ramped law. New ramped plans default to matching. Old saved laws without `handoff` keep orientation-only behavior. For existing scripts add these fields to `attitudeProgram.schedule.slew`.

```json
{
  "mode": "sCurve", "rate": 12, "acceleration": 4, "jerk": 3,
  "handoff": "match", "handoffStep": 0.125, "minRamp": 0.25,
  "allowLate": true, "settle": 3, "step": 0.5
}
```

1. The planner estimates inertial angular velocity and acceleration from five poses on the assigned side of a boundary. **Derivative spacing** controls the interval in seconds. The stencil contracts for short windows and high rate limits. The last pose is extrapolated by 1 ms at release. Reduce spacing and check convergence when the reference turns rapidly. Submillisecond or unresolved motion, discontinuities, numerical noise and rotations aliased between samples can invalidate these estimates.
2. The bus rotates from rest to the orientation needed to begin a smooth acquisition ramp. It matches the estimated motion at first contact. For a moving acquisition, **Settle before entry** uses time in the eligible interval, shown on the Prepare lane. Dwell credit begins afterward. A hard start with nonzero on-track settling is infeasible. For a stopped destination settling can take place before the window. An observation already active at plan start initializes in tracking. An observation ending at plan stop needs no release maneuver.
3. **Minimum ramp** sets a lower bound for each moving join. Fixed duration applies to the intermediate rest-to-rest rotation. The bus brakes after release, then holds the stopped orientation. Each ramp uses two polynomial rotations. Continuous upper bounds on their combined speed, body acceleration, jerk and optional principal-axis torque are conservative. The duration search may miss a feasible solution. The subsequent tracking check samples the command at **Check every** spacing, including both endpoints. Use **Tracking check** separately to assess realized attitude and dwell. The search does not forecast protection interruptions.
4. Use the transition picker to inspect **Match tracking rate** and **Brake after tracking** separately. The CSV includes both ramps, plus settling and credited windows. Trade the numeric inputs as `slew_minRamp` and `slew_handoffStep`. Decrease the check interval independently of the derivative spacing to resolve short events.

### Comparing reachable contact sequences

Choose **Maximum total value** or **Maximum weighted time**, a ramped law, rate matching and **Contact selection → Compare feasible sequences**. In scripts set `schedule.mode` to `value` or `duration` and `schedule.slew.optimize` to `true`. Use **Resolve schedule** to compare the credited score with the original score before motion limits. The latter is an upper bound for the same nonoverlap and separation policy. Export the schedule to review competing requests and skipped windows.

The search retains the best sequence reaching each stopped release state. Value gives each successful observation its full weight. Weighted time multiplies weight by credited seconds after late arrival and settling. Original conflicting windows remain mutually exclusive. The search checks transitions, braking, cone margins and a final hold. The start orientation comes from the initial unconstrained plan. Prefix scores prune candidates. Worst-case work grows quadratically in contact count, plus the cost of motion and sampling checks. The worker preview can be cancelled. A rejected window gives one failed route reason. The solver does not optimize over arbitrary start times, overlapping fragments or multiple free-flight waypoints. Recheck the chosen plan with the dynamics and tracking models.

## Mechanical mounts

A **Mechanical · azimuth, tilt, roll** drive is available under **Mount and tracking** for child sensors, antennas, receivers and transmitters. Standalone RF antennas offer the same mechanism under **Mount and pointing**. Free rotation remains the default for existing projects.

1. Choose the desired law and reference. Select the mechanical drive, enter total speed, acceleration and jerk limits, and set the tracking step. The drive begins at rest at the closest legal orientation to the first valid command. Command changes can take up to one step to reach the controller. Repeat with a smaller step to check convergence.
2. Open each joint to set travel and actuator limits. Enter degrees, degrees/s, degrees/s² and degrees/s³. Zero disables a derivative bound. Equal travel endpoints lock an axis. Azimuth rotates about parent +Z, then tilt about the rotated +Y, then roll about the new optical +Z. A commanded clock angle and a commanded roll use the original instrument convention. The physical roll joint can therefore differ from the input roll even at perfect tracking. Travel limits apply to unwrapped joint angles.
3. Optional **Obstruction spheres** approximate structures as opaque spheres. Enter center X, Y, Z and radius in meters, relative to the aperture in the selected parent frame. For example, `0,0.7,1,0.2` represents a 20 cm radius at Y = 70 cm and Z = 1 m. Separate entries with semicolons. The origin must lie outside each sphere. The ray to each target or coverage cell is tested independently. A ray at or inside the apparent limb loses access. The beam can still see around the obstruction. RF links retain geometric visibility and identify transmit or receive structure as the reason for loss of service.
4. Select the device on the globe to see azimuth, tilt, roll, tracking error and reach warnings. Coral contours on the instrument footprint mark the parts of the obstruction silhouette inside the field. Use **Mount history…** to customize a report, plot a particular contact, or export an entire period. The preset includes joint angles, overall speed, attitude error, distance to the nearest stop, irreducible boresight error and, when configured, target clearance. Add signed joint derivatives and full angular acceleration and jerk from Workbench. For RF paths choose the transmit or receive quantities. **Unreachable orientation** includes roll constraints. A target inside a broad beam may remain usable at a joint stop.
5. Use **Parameter study** for individual joint travel, speed, acceleration and jerk. Mounted sensors participate in point coverage, refined grids and sampled grids. One-second sampling is available for shorter events. Compare against refined event timing before relying on coarser grids.

The drive uses the realized spacecraft axes, a shared or private device attitude history when selected, or the local station frame. The RF editor offers a separate choice of local or spacecraft bus coordinates. For ground RF sites azimuth runs from north through east. For ground Workbench mounts the basis is east, north, up. Check the chosen convention before sharing obstruction coordinates.

### Script example

[Executable version 1 commands](validation/inputs/articulated-mount.commands.json) create an imager, RF antenna, link and eight-channel report. The example uses the command catalog's example scenario epoch. Pass the parsed document to `applyActions` on that scenario. To adapt the example change the epoch and orbit, site, and hardware settings. An instrument's mechanism fields belong in the device spec. An RF antenna's belong inside `spec.antenna`. Use `mountModel: "joints"` with `az`, `tilt`, and `roll` prefixes followed by `MinDeg`, `MaxDeg`, `Rate`, `Accel` or `Jerk`. The overall settings are `rateDegS`, `acceleration`, `jerk` and `stepSeconds`. Instrument channels such as `camera-joint-Tilt`, `camera-joint-RollSpeed`, `camera-joint-StopError` and `camera-clearance` are regular report sources. RF path quantities include `txMountTilt`, `rxMountRate`, `txMountUnreachable` and `rxMountClearance`.

### Fidelity and limits

This is a kinematic servo. Each accepted quintic segment has bounded position and derivatives throughout its duration. The solver considers equivalent orientations and prioritizes boresight alignment, then roll, then travel. It predicts steady motion only after repeated direction changes agree. New plans preserve the current position, velocity and acceleration. When the goal reverses too quickly, the drive can keep braking before retargeting. Bounds on the combined angular motion are conservative. Global time optimality is not guaranteed.

Continuous mode reacts to its commands. Scheduled mode also prepares for ordered tasks. The current contact optimizer does not jointly schedule the bus, gimbals and actuator torques. A drive on one RF path has its own history. Shared hardware contention across simultaneous RF links, actuator reaction on the bus, flex, backlash, opaque moving panels, exact CAD collisions and diffraction are outside this model. Spheres mask rays and do not represent swept-volume joint collision avoidance. A narrow event may still lie between time samples.

## Scheduling sensors and antennas

In **Device properties → Mount and tracking** or **RF antenna → Mount and pointing**, choose **Mechanical · azimuth, tilt, roll** and expand **Drive schedule**. The default manual source with no tasks retains continuous tracking, starting on the first available command. A scheduled drive initializes at zero joint angles clamped to its travel limits. A linked drive with no eligible windows remains idle.

**Manual tasks** accept times in seconds from drive initialization, or UTC timestamps ending in Z. A task uses its start and excludes its stop. Add, edit or remove rows. Select **Follow pointing law** to track the configured device command, **Fixed joint angles** to request an exact azimuth, tilt and roll branch, or **Park / unavailable** for a reservation with no service. Higher priority preempts a lower priority request. Earlier rows win ties. The interrupted request can resume after reacquisition. A late or unsuccessful command cannot steal time from the next reservation. Allocated time in the editor is before motion losses. Use explicit UTC for a common schedule across equipment initialized at different times.

**Spacecraft sources** automatically follow the parent vehicle. Select **Bus assignments** for the planned windows after maneuver delays, **Bus commands after protection** for windows remaining under closed-loop protection, or **Settled bus tracking** for the measured tracking result. The last two require the relevant dynamics or assessment settings in the spacecraft pointing program. Pick all rules or one stable rule ID. A rule schedules the mount but does not change its pointing law or link partner. Downlink antennas use their own physical endpoint time. Each RF path still has its own mechanical history.

**Preparation and settling** are in seconds. Enter −1 to compute a lead, 0 to begin at the opening of the task, or a positive maximum. The planner estimates a rest-to-rest duration from the previous nominal joint target using the same bounded quintic solver. It aims ahead at the predicted orientation at the start of the settling interval. A short gap clips the preparation lead. There is no initial teleport when the first task begins at the scenario epoch. The realized path respects the incoming motion, can continue braking, and can miss a request. The estimated lead shortfall is a planning diagnostic. Readiness measures actual time in tolerance. Scheduled drives preserve their last legal braking curve during idle time. Pointing is checked at the integration cadence and all command boundaries. Settling can finish between knots. Reduce the integration step to resolve motion between checks.

**Results.** On a saved device, use **Show drive timeline** for assigned, preparing, settling, parked, missed, ready and actual access intervals. Parked time is intentionally excluded from missed observation time. Use **Mount history** for joint angles, errors, task number, drive state, readiness and estimated preparation shortfall. Select **Drive schedule windows** in Workbench for specific series or a task ID. Zero selects all. For manual tasks the ID is the one-based row. For linked tasks it is the spacecraft rule ID. The readiness gate comes before visibility, obstruction and field checks. Readiness alone cannot guarantee access or RF link closure.

| State | Meaning |
| --- | --- |
| 0 | Idle |
| 1 | Preparing |
| 2 | Settling |
| 3 | Drive ready |
| 4 | Outside pointing tolerance |
| 5 | Park reserved |
| 6 | Missing reference |
| 7 | Outside joint travel |

### Scripted equipment scheduling

[Executable commands](validation/inputs/drive-schedule.commands.json) build a spacecraft with a timed pointing program, a camera interrupted by calibration, a tracking-linked RF antenna, a link and a report. Use the example scenario epoch in the command catalog. The common numeric fields are `driveTolerance` in degrees, `driveSettle` in seconds and `driveLead` in seconds. Use `driveSource` equal to `assigned`, `executed` or `tracked` with optional `driveRule` for spacecraft links. Otherwise set `driveWindows` to a newline-delimited CSV string. Angles are degrees. Names must not contain commas. In this example the camera has a 150 s request and a 30 s calibration reservation.

```csv
start,end,priority,command,azimuth,tilt,roll,name
30,180,3,fixed,0,22,0,Sea ice
90,120,5,park,,,,Calibration
```

A shared task calendar arbitrates a single mechanism. Separate instrument objects or RF paths do not automatically contend for a common actuator. Bus contact optimization does not yet account for lost articulated service. The scheduler estimates a nominal lead and verifies the resulting path. It cannot guarantee the shortest possible preparation or continuous pointing between samples.

## Selecting a spacecraft pointing law

In Studio, double-click a spacecraft and choose **Attitude → Body pointing** to set its default law. A mission segment can override that choice. For an offset, a rotation, a time window or lighting conditions, use **Pointing program → Add pointing rule**. A single rule with open time bounds and any illumination runs throughout the program. The search button filters the list by terms such as *Sun*, *nadir* or *spin*. **Attitude history** exports the last applied settings.

- **Nadir** locks Z downward. The named constraint fixes the projected X direction. **Velocity** as the first direction locks X to the full velocity including radial motion. Try both near the ascending part of an elliptical orbit. An Earth-fixed velocity uses the vehicle’s Earth rotation settings. It becomes poorly determined near a stationary orbit. Use inertial velocity there unless ground tracking is essential.
- **Sun X** locks X to the spacecraft-to-Sun direction. Choose projected nadir, GCRF north, mean J2000 ecliptic north, the WGS84 surface normal at the nearer solar tangent, or the in-plane line perpendicular to sunlight as the Z reference. The last uses orbit normal crossed with the Sun direction. **Point toward Sun** retains the original Z-to-Sun convention. Geometric sunlight remains the default. [Sun reference](#choosing-a-sun-reference) selects a precision or apparent direction. The direction remains defined during eclipse.
- **XPOP** follows the normal to the orbital plane with X on the side opposite the Sun and Z down at orbital noon. The sign changes at zero solar beta. At exactly zero the tie goes to the positive orbit normal. **XPOP · hold at window start** instead freezes the orientation in GCRF at the requested start, or at program epoch for an open start. Each repetition samples a fresh entry. An interruption within that window does not reset the hold. The orbit must cover the reference epoch.
- **GPS IIA / IIF** and **GPS IIR / Galileo** are nominal yaw laws. They use opposite X signs. **QZSS** uses −Y along orbit normal below 20° absolute solar beta and −X toward sunlight at higher beta. Add motion limits for physical tracking. Block-specific eclipse and noon maneuvers remain separate work.
- **Inertial Z · nadir yaw** fixes the Z direction using right ascension and declination. X follows the projected downward direction. **Fixed in axes** accepts an active intrinsic yaw, pitch, bank sequence (Z, Y, X), or a unit quaternion in X, Y, Z, W order. The orientation maps profile axes into the selected reference frame. A reference like LVLH moves with the orbit.
- **Spin about nadir** starts with Y opposite orbit normal. **Spin about Sun** starts with X toward projected mean ecliptic north. Their rates are relative to the moving reference. **Spin and precession** takes a precession axis and a zero-phase vector in the chosen frame. The projection of the second vector onto the plane normal to the axis defines zero phase. Rotate about that axis by the precession phase plus accrued precession, tilt about the resulting Y by the cone angle, then spin about the tilted Z. Use zero cone and precession for a simple inertial spin. Phase starts at the window start or the program epoch and resets at each repeat.

The profile-specific **Alignment** and **Constraint** controls display the rotation axis and sign convention. Positive *left* is a negative right-hand rotation. For example, on a nadir-first law +90° places Y on the projected constraint. On a velocity-first law constraining Z downward, +270° places Y on the projected nadir. On the Earth-relative velocity law constraining Z outward, use +90° instead. After this profile offset, the separate **Roll about Z** uses a positive right-hand rotation about the resulting Z. The final body remapping takes the body alignment vector to profile Z and its perpendicular secondary component to profile X. Leave both vectors at their defaults to use the named X and Z directions directly.

### Rates and reusable inputs

Choose **Mission attitude → Bus angular velocity** in Workbench. Select commanded, realized or estimated orientation and magnitude or signed body X, Y or Z. The rate uses a relative quaternion over a centered interval, first rotating both samples into GCRF. The half-step is in seconds. An ideal rule boundary uses the active side when available. The solver shortens the step for fast commanded spins. Sampling still matters, particularly for recorded motion, rapid maneuvers, discontinuities within a rule and multiple switches within the measurement interval. Keep motion between endpoints well below 180°. The smallest half-step is 1 ms. **Bus angular speed** uses supplied rates when available and otherwise uses this inertial estimate.

The [versioned example](validation/inputs/attitude-profiles.commands.json) inserts an eight-window calibration spacecraft. Rules can use `profileOffset`, `yawDeg`, `pitchDeg`, `bankDeg`, `quaternion`, `precessionPhase`, `direction` and `reference` where applicable. For sensitivity studies, use the rule's persistent ID to select a scalar such as `pointing90_profileOffset`. For a rate series the operation is `busAngularVelocity`, the input is `satellite` and parameters are `history`, `component` and `stepSeconds`. See [profile evidence](validation/attitude-profile-matrix.md) for conventions, measurable errors and outstanding work.

### Moving spin axes

To recreate an older spin-aligned profile, select **Spin and precession**. Set **Align to** to the precession axis and **Constrain to** to a separate zero-phase reference. Use built-in directions or linked Workbench vectors. For an inertial pole choose a vector in GCRF. For a moving pole specify how the zero-phase direction moves too. Both rates are relative to that moving pair. Copy the cone, initial phases, body spin axis and rates only after matching the phase origin and body reference. If either vector is missing or they become parallel there is no unique frame. The result becomes unavailable. For example, `align: "nadir"` and `constrain: "along"` with a zero cone and zero precession reproduce the nadir spin law. The corresponding solar pair is `"sun"` and `"ecliptic"`.

## Navigation yaw and eclipse turns

In Studio, double-click a vehicle and open **Pointing program**. Add a rule, select a GPS or Galileo profile and specify its time window. Enter a different rule for a different mode. You can change profiles and return to the first one while editing the same rule. Only the selected settings are saved. For a single full-mission default, use a named attitude in vehicle properties. Use a programmed rule for customized parameters. The [example script](validation/inputs/navigation-yaw.commands.json) switches through all seven options for comparison. A real navigation vehicle normally uses one appropriate law.

| Profile | What to configure |
| --- | --- |
| GPS IIR | Both noon and midnight use a rate-limited yaw command. Default 0.2°/s. |
| GPS IIF | Default noon rate 0.11°/s and bias −0.5° for turn direction. Below 8° absolute entry beta it takes the shorter yaw path across the geometric Earth shadow. |
| GPS IIF linear | Uses a 13.25° shadow half-angle instead of the variable Earth limb. Bias defaults to −0.7°. |
| GPS IIA powered | Permanent +0.5° yaw bias. In eclipse accelerate at 0.00165°/s² toward the opposite signed 0.13°/s. Compare both recovery directions after exit. |
| GPS IIA linear | Positive 0.13°/s midnight rotation from the 13.25° shadow boundary. Select the crossing nearest predicted exit. Bias controls the noon direction. |
| Galileo IOV | Auxiliary Sun with entry-side sign. Change the 15° and 2° projection thresholds. |
| Galileo FOC | Modified cosine turn at 10° from in-plane alignment, below 4.1° entry beta, period 5,656 s. Match the period to the vehicle. Changing the period or orbit can introduce an exit step. |

Native +Z points down. At zero yaw +X is along track and +Y is opposite orbit normal. The nominal +X projection faces the Sun for IIA and IIF. IIR and Galileo face their −X projection toward the Sun. Check the body's antenna convention when importing an orbit product. The profile's turn speed is a command model. Set **bus limits** or use dynamics to simulate what the actual vehicle can track. A short shadow can demand faster motion than the vehicle can deliver.

For a quick plot, select the spacecraft in **Analysis → Quantity explorer**. Search for **Navigation yaw** and select the angle, beta, correction or turn code. Select **Set Y**, choose **Time history** and press **Run**. Select **Export** to keep the data. For signed rates search for **Bus angular velocity** and choose X, Y or Z. [Five example plots and JSON downloads](validation/gnss-yaw.md#studio-replay)

For a reusable calculation, add **Navigation yaw law** in Workbench under **Mission attitude**, select a spacecraft and choose yaw, solar beta or departure from nominal. Angles are in degrees. Yaw is wrapped at ±180° and precedes mounting rotations. Pair it with **Navigation yaw turn**, **Yaw reference extrapolated**, bus rate and pointing error. These are available as `navigationYaw` with `quantity` set to `yaw`, `beta` or `correction`, `navigationTurn` and `navigationApproximate`. The latter two take only the satellite reference. Turn codes are 0 nominal, 1 IOV, 2 FOC, 3 IIF shadow, 4 IIA shadow, 5 rate-limited and 6 recovery. Values are missing outside these profiles. Inspect transitions in 3D to see yaw, beta and the turn side alongside tracking error.

Supply orbit data on both sides of the interval. A missing bracket or recovery is reported, and a missing state can trigger local circular continuation. The extrapolation condition flags these cases even if the sample itself is outside the turn. These models target near-circular navigation orbits. They cannot identify undocumented operations, block-specific flight software or actual antenna yaw. Use external attitude data when the mission requires that accuracy. [Validation and replay instructions](validation/gnss-yaw.md)

## Choosing a Sun reference

Use **Insert → Spacecraft → Sun reference** or open **Properties → Attitude**. A camera tracking the solar disk can use **Apparent · received sunlight**. An experiment comparing optical and geometric pointing should use **Geometric · precision** as its baseline. **Geometric · standard** reproduces existing projects. The observer is the spacecraft center.

A coast or finite burn can override the spacecraft setting in **Mission sequence**. In **Pointing program**, solar rules can choose their own reference. The same option appears for a protection response that points toward or away from the Sun. A rule set to **Use spacecraft setting** follows the spacecraft default, independent of a segment it overrides. A Sun target keeps its geometric eligibility test. A Workbench vector keeps its own definition. Attitude files already specify orientations and are never corrected a second time.

For Sun avoidance choose **Apparent Sun** on the exclusion cone when the protected instrument responds to incident photons. **Sun** retains the original geometric convention. Supply an angular margin for the solar radius and uncertainty if the entire disk must remain outside the field of view. An apparent pointing direction exists even when the Earth blocks sunlight. Combine it with an illumination condition if the observation needs direct sunlight. The setting leaves eclipse times, gravity, radiation pressure, orbital propagation and navigation yaw laws unchanged. Changing the actual commanded attitude can still change projected area, antenna pointing, power and thermal results.

For a plot, open **Analysis → Quantity explorer**, select the spacecraft, find **Apparent Sun offset**, select **Set Y** and **Run**. This is the separation from the simultaneous precision direction in arcseconds. Try **Sun light travel time** for the delay in seconds. To check ephemeris coverage use the **DE440 solar geometry available** condition. Outside the bundled interval an analytical ephemeris supplies the solar direction with reduced fidelity.

The [script example](validation/inputs/solar-pointing.commands.json) alternates solar spin, solar X, target tracking, alignment and an explicit standard reference. The field `solarReference` accepts `geometric`, `precision` and `apparent`. Omit it to inherit, or use `inherit` within a segment, rule or guard. The exclusion source is `apparentSun`. All four Workbench operations below take a `satellite` reference.

| Operation | Output |
| --- | --- |
| `solarSight` | TEME unit vector. Set `reference` to `apparent`, `precision` or `geometric`. The operation defaults to apparent independently of the spacecraft command. |
| `solarAberration` | Apparent offset in arcseconds, including the direction change from light travel. |
| `solarLightTime` | Time of flight of incident sunlight in seconds. |
| `solarPrecise` | True for the DE440 interpolation interval. |

[Independent checks and limitations](validation/solar-pointing.md) · [Solar offset graph](output/Attitude-program/solar/solarAberration.jpg) · [Light time graph](output/Attitude-program/solar/solarLightTime.jpg)

## Pointing the engine during a burn

In **Mission sequence**, add a coast and a finite burn. Set the burn direction in radial, in-track and cross-track (RIC) coordinates. Choose **Align engine with burn** under **Segment attitude**. Set the force direction in body coordinates, pointing opposite the exhaust. Supply another body vector to orient the spacecraft about the force axis. The clocking reference can be nadir, in-track, orbit normal, Sun or the most perpendicular RIC axis. A parallel body pair is invalid. A parallel pointing reference falls back to the most perpendicular RIC axis and generates a diagnostic. Roll in degrees follows the right-hand rule about positive force.

To check an existing attitude without steering it, choose a different profile and enable **Specify engine axis**. For mission propulsion this mount also sets the direction for offset torque. The systems model still supplies the lever arm. An old segment with no mount keeps its original systems settings.

**Ignition lead** starts the command early by the chosen number of seconds. The final part of the preceding coast holds the predicted ignition pose in inertial space. The lead must fit inside that coast. Each repeat uses its own propagated ignition state. Pointing programs and safety overrides can supersede this command. Only the burn consumes fuel.

Select **Run sequence** and read the commanded and realized errors at ignition. **Export states** includes the lead and all three errors for mounted burns. In **Analysis → Quantity explorer**, select the spacecraft and plot **Thrust pointing error** for the entire burn. Compare histories at the same times. A small ignition error alone does not establish tracking throughout the burn.

| Workbench operation | Value |
| --- | --- |
| `missionThrustDirection` | Planned unit force vector in TEME. |
| `missionEngineDirection` | Mounted axis in TEME from the chosen body history. |
| `missionThrustError` | Angle between planned and mounted directions in degrees. |

The last two use `history` set to `realized` (default), `commanded` or `estimated`. They require an explicit mount. Values are missing outside finite burns, including the cutoff instant. Use a sample interval shorter than the burns. For trade studies the segment UID identifies the editable mount components, secondary vector, roll and lead.

**Model limit.** Orbit and mass use the prescribed RIC burn even during a pointing error. The results diagnose pointing feasibility. They do not predict a missed maneuver or automatically delay ignition. Lead time is an input and gives no guarantee of settling.

[Script example](validation/inputs/thrust-pointing.commands.json) · [Prepared ignition in Studio](output/Attitude-program/burn/prepared.jpg) · [Pointing error with zero lead](output/Attitude-program/burn/realized-error.jpg) · [Independent checks](validation/thrust-pointing.md)

## Engineering pointing

Open **Analysis → Spacecraft systems** for a satellite. On **Geometry**, enter bus dimensions, array area, drive type, initial hinge and shade. Save the model. Then open **Satellite properties → Pointing program → Engineering pointing** and choose the saved geometry. You can select the same model as a dynamics source or leave the bus kinematic. A connected controller supplies the geometry by default. Without either link, the defaults are a 0.6 × 0.6 × 0.8 m box and a 0.85 m² array at 0°. The visual mesh does not determine projected area.

Set the default profile on **Attitude**, select one on a coast or finite burn, schedule a rule in **Pointing program**, or choose a protection response. In all cases the design has a +Z radiator. Positive array angles rotate the front normal from −Z toward −X around +Y.

| Profile | Primary objective | Remaining freedom |
| --- | --- | --- |
| Minimum drag | Minimize the box and panel area perpendicular to Earth-relative velocity. | Choose nadir clocking or favor direct panel illumination. A vanishing flow falls back to the orbital tangent and the area channel is empty. |
| Maximum power | Align the design panel normal with the Sun. | Aim the radiator toward space as far as the primary constraint permits. For an ideal tracker, the array can follow the Sun independently and +Z points outward. |
| Thermal safe | Minimize the radiator's projected view of Earth, subject to the minimum Sun separation and collector cosine. | Prioritize solar exclusion if the floor is impossible. Set the floor to zero to disable it. The editor warns about infeasible combinations. |

A 50% cosine floor corresponds to a maximum panel incidence angle of 60°. It applies to the Sun direction even in shadow. Use illumination rules to change behavior in eclipse. The objective uses the specified hinge angle for a fixed or driven panel. The dynamic model moves a driven hinge and computes watts, temperature and battery state. Program roll and body remapping act after optimization and can change the achieved result. Check the resulting curves, especially around a profile change.

### Inspect results

In **Analysis → Quantity explorer**, choose the spacecraft and the **Engineering attitude** group. Each field supports realized, commanded and estimated attitude. Report quantities use geometric sunlight. They remain comparable across different optical pointing conventions.

| Script key | Unit | Quantity |
| --- | --- | --- |
| `ramArea` | m² | Projected area at the design hinge |
| `panelIncidence` | % | Positive panel cosine, before eclipse and shade |
| `panelCollection` | m² | Collector area times incidence and the unshaded fraction |
| `radiatorSun` | degrees | Sun separation from the radiator normal |
| `radiatorEarth` | % | Projected Earth view of the radiator hemisphere |

To inspect the actual hinge motion use **Spacecraft systems → Results → Orbit & environment**. Compare generated energy over the interval as well as peak power. Changes in the panel temperature, shadow, charge limits and body tracking can all affect the energy budget.

### Passive tumble

Choose **Spacecraft systems → Attitude → Tumble · release from mission attitude**. Set the six symmetric inertia entries, initial angular rates, initial offsets and any stored wheel momentum. Configure disturbances and save. Select that model under **Pointing program → Closed-loop dynamics & protection → Realized attitude source** to share it with visualization and analysis. The reference starts at the mission pose. The simulated release uses the configured body offsets. Later commands can change the tracking error but cannot steer a passive spacecraft. Wheel torques and wheel power are zero. Active magnetic unloading is incompatible with this mode. Stored wheel momentum, residual magnetic dipole, gravity gradient, aerodynamic pressure, sunlight pressure, prescribed body torques and off-axis thrust can affect the motion.

Choose **Mission bus** for active wheel control. A standalone systems run follows its selected reference without automatically taking over the spacecraft history. Connecting it as the realized source applies its motion to the scenario inside the model window. The legacy **Uncontrolled · start at LVLH** option keeps its original initialization.

### Scripts, studies and larger runs

The [controlled example](validation/inputs/engineering-pointing.commands.json) inserts the vehicle first, inserts a `vehicleBus` with its spacecraft reference, then replaces the vehicle definition to bind `attitudeProgram.engineering.modelId`. The [passive example](validation/inputs/tumble.commands.json) also sets `dynamics.modelId`. Both examples define five reusable channels and a report. Change the scenario epoch and vehicle epoch together when adapting these files. Include study data in a full export to preserve links and rules. An orbit-only export omits them.

Use a trade study to vary the linked dimensions or hinge angle and the spacecraft's radiator exclusion or panel floor. Pointing uses a static snapshot of the selected model parameters in each trial. Changing the commanded attitude affects projected area and systems torques. The orbit still uses the vehicle's configured force model.

The systems dialog estimates the run size before launch. **Stop** cancels a worker while retaining the input form. Recorded output remains in memory. Large exports and retained controller histories can require additional memory. The graph retains the local minima and maxima for display and the time cursor and exports use all recorded epochs. A stopped run must be started again.

[Evidence and tolerances](validation/engineering-pointing.md) · [Example settings](output/Attitude-program/engineering/settings.jpg) · [Passive motion graph](output/Attitude-program/engineering/tumble-area.jpg)
