# Finite-burn pointing verification

[User guide](../ATTITUDE-GUIDE.md#pointing-the-engine-during-a-burn) · [Generator](thrust-pointing.py) · [Reference states](inputs/thrust-pointing.json) · [Regression code](../tests/thrust-pointing.test.mjs) · [Measured results](../output/Attitude-program/burn/engine.tap)

## Matched orbit and pointing model

The reference uses Orekit's Cartesian numerical propagator, Dormand–Prince 8(5,3) integration with a 5 s maximum step, a local QSW frame and a constant-thrust maneuver. Hipparchus independently constructs the rotation that maps the body force and clocking vectors onto the planned force and clocking reference. It then rotates about the force and transforms each basis vector. There is no dependency on a live service. Python and Java generate the independent test data offline. Studio runs the mission in the browser.

The client and reference start from the same Cartesian components in inertial axes. With a spherical central force and an RIC command, a constant rotation of the entire system preserves the solution. This check equates the initial coordinate axes by construction. It does not test a time-varying TEME to GCRF transform. The gravitational parameter is 398600.4418 km³/s². Mass starts at 100 kg, specific impulse at 300 s. The 3 N engine operates from 30 s inclusive to 210 s exclusive. The 42 times per orbit include the exact boundaries and 37 powered samples. Tests read the sequence backwards to catch stateful evaluation errors.

| Case | a in km | e | i in degrees | Clocking | Peak position error in m | Peak axis error in degrees |
| --- | ---: | ---: | ---: | --- | ---: | ---: |
| Low orbit | 7100 | .02 | 51.6 | Normal, +47° | 7.68e-9 | 1.39e-12 |
| Near GEO | 42164 | .0001 | .5 | Nadir, −90° | 4.40e-8 | 4.30e-13 |
| Highly eccentric | 26560 | .72 | 63.4 | Along, +152° | 7.23e-9 | 1.27e-12 |
| Retrograde | 7000 | .001 | 98 | Nadir, 0° | 9.28e-9 | 1.89e-12 |

The test requires position error below 0.01 m, velocity error below 0.0001 m/s, mass error below 1e-8 kg and direction error below 1e-6 degrees for the force and each of the three body axes. Worst measured velocity, mass and force direction differences were 2.14e-9 m/s, 1.57e-13 kg and 1.88e-12 degrees. These very small differences reflect matched equations, initial states and a short interval. They provide no estimate of flight accuracy.

## Operator checks

The [browser test](../tests/thrust-pointing.browser.mjs) starts with a blank 20-minute scenario. In the orbit builder it chooses advanced propagation and a low Earth orbit. It sets a 1.5°/s rate limit and a 0.3°/s² acceleration limit. A 300 s coast precedes 360 s of 2 N in-track thrust. The body force is +Y. Body +Z clocks toward orbit normal with 12° roll.

- With zero lead the command aligns at ignition but the realized mount is 90° away. With 120 s lead, both errors are under 0.001°. See the [editor](../output/Attitude-program/burn/prepared.jpg), [exported states](../output/Attitude-program/burn/prepared-states.csv) and [log](../output/Attitude-program/burn/thrust-pointing.log).
- After restoring zero lead, the test saves and reopens the spacecraft, checks body axes, roll and reference, then plots the [realized](../output/Attitude-program/burn/realized-error.jpg) and [commanded](../output/Attitude-program/burn/commanded-error.jpg) errors separately. Each JSON export has 72 valid samples every five seconds. Realized error falls below 0.001° by the final powered sample. Commanded error stays below 1.2e-14°.
- The offline tests compare zero, insufficient and sufficient preparation, exercise repeated burns and reverse seeks, check missed and malformed inputs and verify that reversing a 3 N force at 0.01 m offset changes the torque from +0.03 to −0.03 N·m relative to the unmounted baseline. An inertial hold begins during the preceding coast. It cannot extend across an impulse or another burn. The same sorted time boundaries feed bus integration, PNT and systems readers.
- The preview reports an unavailable result if external command dependencies cannot be resolved in the draft. Use the saved scenario with all dependencies present for the final analysis. The planned force is independent of tracking errors. There is no feedback of realized force into orbital motion, automatic ignition delay, propulsion transient, propellant slosh or independent flight-data validation in this check. No STK run was used.

## Reproduce

Run the first line only to refresh the fixtures with the local Orekit installation. The tests consume the stored data.

```powershell
python validation/thrust-pointing.py
node --test tests/thrust-pointing.test.mjs tests/mission-sequence.test.mjs
$env:ORBITAL_TEST_OUTPUT='output/Attitude-program/burn'
node tests/thrust-pointing.browser.mjs
```
