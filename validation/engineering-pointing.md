# Engineering pointing and passive release

[Setup and scripts](../ATTITUDE-GUIDE.md#engineering-pointing) · [Node checks](../tests/engineering-pointing.test.mjs) · [Results](../output/Attitude-program/engineering/focus.tap)

These are design objectives in Nebula Space Systems. The [official STK profile definitions](https://help.agi.com/stk/Content/stk/referenceframesvehicle.htm) provide context for spacecraft alignment, constraints and velocity references. This comparison evaluates our own engineering laws and equations. It does not certify STK equivalence.

## Mathematical checks

The geometry model sums the orthographic projection of a rectangular body and a separate two-sided plate. For a unit flow vector expressed in body axes, the objective is the sum of the absolute direction cosines times the corresponding box face areas plus the panel area times the absolute dot product with its normal. For an independently tracking ideal array the last term is invariant under bus rotation. For a Y hinge, the stationary candidates for the minimum are the box axes and the edge-on direction in the XZ plane. On each region of fixed signs the function is linear. Its positive interior stationary point on the sphere is a maximum, and the same argument on a boundary arc reduces the minimum to a vertex. The model neglects masking, panel thickness, articulation clearance and atmospheric winds beyond Earth rotation. Only the systems loads use this area. The orbital force model remains separately specified.

For the thermal command, the angle between +Z and the design panel normal is fixed. With free roll the best panel cosine for a given Sun separation is the cosine of the difference between these two angles. Intersect the allowable angles with the radiator exclusion. Choose the radiator direction closest to zenith, then orient the panel toward the Sun about that direction. Projected Earth view is monotone in the cosine toward Earth. A zero floor disables the incidence restriction. The thermal command is an instantaneous geometric optimum. Actual equilibrium temperatures depend on heat capacity, internal loads, conduction, absorptance and emission.

The [offline reference generator](engineering-pointing.py) uses SciPy 1.18.1. It projects box corners and array corners, measures their separate convex hull areas and searches the face-parallel great circles numerically. For the radiator it uses twelve independent starting poses per case and optimizes a rotation vector with two inequalities. A numerical quadrature integrates the clipped Lambertian hemisphere. These checks use no client solver calls. The [12 cases](inputs/engineering-pointing.json) vary body shape, altitude, panel geometry, Sun direction, exclusion and floor.

| Quantity | Acceptance bound | Largest absolute difference |
| --- | ---: | ---: |
| Minimum projected area | 1e-6 m² | 2.67e-15 m² |
| Radiator dot zenith | 1e-7 | 5.31e-13 |
| Radiator Earth view fraction | 1e-7 | 3.09e-14 |

The sweep with initial hinge angles 0°, 10° and 60° gave 0.5000, 0.8397 and 1.0000 m² respectively. Tests verify reloading the full project, detecting an absent geometry model, holding the baseline after a trade, using controller geometry in a protection command and leaving ram area undefined at zero Earth-relative velocity.

## Passive attitude

The browser advances an active body-to-inertial quaternion and total inertial angular momentum, retaining wheel angular momentum in body coordinates. It uses RK4 for release, subdividing motion with a nominal limit of 0.025 rad per internal step. The external torque vector in body coordinates is refreshed on the systems step. The shared attitude history also shortens intervals as rates increase to avoid quaternion playback ambiguity. The shortest retained interval is one millisecond. Quickly changing environmental torques need a sufficiently short systems step. External forces, heater and battery state continue to be sampled by the systems model.

The [independent reference](tumble.py) uses the body-frame Euler equations for angular velocity and a direction cosine matrix with SciPy DOP853, relative tolerance 1e-13. It includes off-diagonal inertia, nonzero internal momentum and prescribed body torque. Each [reference arc](inputs/tumble.json) lasts 360 seconds with 73 epochs including release and the end. The bus changes command during these arcs. The absence of active wheel torque is verified at all recorded times.

| Case | Worst axis error in degrees | Worst rate component error in degrees/s |
| --- | ---: | ---: |
| Asymmetric rigid body | 2.39e-6 | 3.62e-7 |
| Stored momentum | 4.25e-6 | 4.70e-7 |
| Applied body torque | 2.45e-6 | 3.95e-7 |
| Acceptance bound | 1e-4 | 1e-4 |

An additional 260°/s principal-axis spin with six-second output cadence checks substep and reverse playback at arbitrary times against the analytical rotation. The test bound is 1e-5 degrees. The comparison excludes deployment, flexible modes, propellant slosh, wheel friction, measured flight telemetry and independently measured disturbance torques.

## Studio mission

The [browser workflow](../tests/engineering-pointing.browser.mjs) starts with a blank 20-minute scenario on 2026-01-01 at 00:00 UTC. A circular 550 km spacecraft uses inclination 51.6°, RAAN 45° and initial anomaly 150°. Its 2 × 1 × 0.5 m bus has a 3 m² fixed panel at 10°. The first 400 seconds use minimum drag with solar clocking. The next 400 seconds command maximum panel power. The last 400 seconds use thermal safe with a 45% floor and 120° radiator exclusion. The exact stop returns to the baseline. The controller trial and passive trial use the same geometry. Passive release also changes initial rates to [4, −3, 1]°/s and the XY inertia entry to 0.6 kg·m². This comparison demonstrates two scenarios and does not isolate the causal effect of switching off control.

The first trial with anomaly 0° stayed in eclipse. The recorded run uses 150° and stays in sunlight. During ideal tracking, minimum area was 0.83970023 m², the power segment reached 100% incidence, and the thermal segment retained 64.28% incidence while holding 120° solar exclusion. In a separate systems run the model integrated controller errors. For passive release the realized attitude was linked back to Studio. At 241 matching timestamps the maximum projected-area difference between Workbench and the passive systems report was 9.40e-13 m².

| Model | Available solar energy | Peak array power | Final charge |
| --- | ---: | ---: | ---: |
| [Active tracking](../output/Attitude-program/engineering/mission.json) | 248.85 Wh | 1089.05 W | 99.62% |
| [Passive release](../output/Attitude-program/engineering/tumble.json) | 103.35 Wh | 1136.26 W | 88.67% |

The higher instantaneous peak on release accompanies much lower total energy. Available solar energy includes power the battery could not accept. [Hardware settings](../output/Attitude-program/engineering/settings.jpg) · [Thermal angle](../output/Attitude-program/engineering/radiatorSun.jpg) · [Passive area trace](../output/Attitude-program/engineering/tumble-area.jpg) · [Run log](../output/Attitude-program/engineering/engineering-pointing.log)

## Resource and regression checks

The [large-run test](../tests/systems-stream.browser.mjs) starts a job, stops it, and starts again. The 6,200-second standalone job integrated at 0.01 s and recorded at 0.25 s. It [completed and rendered in 9.596 s](../output/Attitude-program/engineering/stream.log) on this machine, exported all 24,801 attitude records including the terminal state and verified [an intermediate cursor readout](../output/Attitude-program/engineering/cursor.jpg). The retained table estimate was 20.2 MiB. This is a size estimate and one wall-clock measurement, not a peak-memory measurement or a guarantee on other machines.

The systems dialog uses transferable Float64 pages. Noncoupled runs stream samples during computation. A coupled controller currently accumulates its dynamics history and report in worker memory before transferring the output. Local chart reduction preserves extrema, the cursor and exports use full records. A 140,003-sample synthetic regression checks two adjacent opposing spikes. Memory, export table size, browser limits and synchronous evaluation paths remain practical constraints. Cancelled jobs do not provide mid-run restart. [Systems GUI](../output/Attitude-program/engineering/vehicle-systems.log) · [Protection](../output/Attitude-program/engineering/attitude-protection.log) · [Other profiles](../output/Attitude-program/engineering/attitude-profiles.log) · [Engine alignment](../output/Attitude-program/engineering/thrust-pointing.log)

## Reproduction

Run in the application directory. The two Python lines only regenerate the independent fixtures. The app needs no Python runtime.

```powershell
python validation/engineering-pointing.py
python validation/tumble.py
node --test tests/engineering-pointing.test.mjs tests/vehicle-systems.test.mjs
$env:ORBITAL_TEST_OUTPUT='output/Attitude-program/engineering'
node tests/engineering-pointing.browser.mjs
node tests/systems-stream.browser.mjs
```
