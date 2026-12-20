# Spacecraft systems

[Open the Aurora example on the local network](http://127.0.0.1:4173/?studio=systems) or import [the editable scenario](output/Spacecraft-systems/Orbit-lab.json) from the Studio File menu. Aurora 01 and its hardware are synthetic. The orbit comes from the selected scenario spacecraft. Engineering results are predictions conditional on the entered hardware.

![Aurora engineering results](output/Spacecraft-systems/systems-result.jpg)

## Reproduce the study

1. Select a spacecraft or its saved model and choose **Analysis → Spacecraft systems…**. Use **New model** or select **Aurora thermal design**. The model can copy another vehicle's settings while retaining its own spacecraft and payload links.
2. Choose an offset and duration within the orbit data. Enter a maximum integration step, ephemeris spacing and output cadence. Shorten the first two for rapid attitude response. Shorten the last to see brief events in graphs.
3. Work through Geometry, Attitude, Power, Thermal and Propulsion. In Aurora the body tracks LVLH with 12° initial Y error, a 0.45 N·m·s wheel limit and a 1.5 m² tracking panel. Power starts at 85% of a 180 Wh battery with a 70 W base load. The battery starts at 284 K with 16,000 J/K heat capacity. Command mode applies a 0.5 N test for 24 s at +100 s with 250 s specific impulse.
4. Choose **Run** for a preview, **Check step** for a second solve at half the integration and orbit spacing, or **Stop** to cancel. Both solves use a local browser worker. The check keeps the recording cadence unchanged. Use a run step of at least 0.020 s with a recording interval at least as long as the step. Orbit sampling has a 0.1 s floor.
5. In Results choose curves, adjust plot and table settings, and scrub to a UTC sample. **Go to UTC** seeks the Studio clock. **Save model** preserves the input definition. **Publish fields** adds the checked scalar quantities and direction vectors. **Create report** builds linked quantities plus a reusable report over this window.
6. Reuse the fields in formulas, constraints and studies. For a sizing trade, select the saved model, create a parameter study varying panel area, and compare minimum charge with peak panel temperature. A time-varying scalar in W can replace active payload demand. A condition or interval can replace its duty cycle. Missing active samples stop the run. Graph edits recalculate dependent results.
7. Choose an **Export source** and **Export…**. Use the shared export controls for fields, precision, units and file type where supported. Available sources include model settings, all fields, checked fields, current group, metrics, integrated flows, visible plot and TEME attitude history. Keep the scenario package for editable links.

## Inspect the results

[Run metrics](output/Spacecraft-systems/metrics.html) · [Energy flows](output/Spacecraft-systems/energy.html) · [Vector plot](output/Spacecraft-systems/curve.svg) · [All 571 records](output/Spacecraft-systems/series.json) · [TEME attitude](output/Spacecraft-systems/attitude.csv) · [Linked report](output/Spacecraft-systems/systems-report.jpg)

The example starts on 15 December 2026 at 00:00 UTC and runs for 95 minutes with output every 10 s. Values below come from the browser's exported [metrics](output/Spacecraft-systems/metrics.json) and [balances](output/Spacecraft-systems/energy.json). Refinement checks numerical sensitivity within this model. It does not establish flight or STK agreement.

| Quantity | 0.5 s step, 10 s orbit | 0.25 s step, 5 s orbit |
| --- | ---: | ---: |
| Integration steps | 11,400 | 22,800 |
| Minimum charge (%) | 58.77426 | 58.77649 |
| Peak battery temperature (K) | 286.10257 | 286.10295 |
| Solar electricity available (Wh) | 502.94916 | 502.95145 |
| Peak wheel momentum used (%) | 17.38912 | 17.25351 |
| Umbra duration (s) | 1,912 | 1,912 |
| Propellant used (kg) | 0.004895 | 0.004895 |
| Integrated energy residual (Wh) | −1.42 × 10⁻⁷ | −7.16 × 10⁻⁷ |

The initial run supplies 128.822 Wh and curtails 340.033 Wh. Solar electricity minus curtailment, delivered loads and 7.097 Wh of battery losses yields 26.997 Wh more stored electricity. Thermal storage increases by 44.104 Wh. To reproduce it, add absorbed sunlight (2,351.888 Wh), reflected light (255.510 Wh), Earth IR (490.043 Wh) and internal heating (128.026 Wh). Subtract net longwave emission (3,018.448 Wh) and electricity actually extracted from the array (162.916 Wh). Conduction transfers redistribute energy within the model. Charging and discharging losses already appear in internal heating.

## Implementation and review checklist

- [x] **Orbit and environment.** Use the scenario's actual ephemeris, including numerical or mission trajectories. Interpolate position with cubic Hermite segments and blend the sampled velocities linearly within uninterrupted arcs. Compute geometric sunlight, Earth occultation with partial shadow, Earth disk view factors, variable solar distance, reflected sunlight, thermal IR, projected ram area and radiation pressure.
- [x] **Geometry.** Define a box, +Z radiator, pressure offset, solar panel dimensions by area and fixed, rate-limited or ideal tracking. A single-axis panel rotates about +Y from −Z toward −X, subject to travel limits. It holds during total eclipse.
- [x] **Attitude.** Choose LVLH, solar, inertial hold, mission sequence or uncontrolled drift. Set diagonal inertia, initial rotation and rates, wheel momentum, motor limits, controller gains, disturbance torque and gravity gradient. Advance inertial angular momentum including wheel momentum, with normalized quaternion midpoint updates. The panel, power supply, aerodynamic and radiation torques, and nozzle offset affect the response.
- [x] **Power and aging.** Account for panel temperature, conversion efficiency, battery health, charge/discharge power and efficiency, energy limits, curtailed power and deficits. Allocate bus, heater, wheel, payload and commanded thruster loads in that order. Apply temperature-scaled calendar and cycling fade. Equivalent full cycles use absolute cell throughput divided by twice nameplate energy.
- [x] **Heat.** Solve nonlinear longwave emission and conduction implicitly at each step. The bus conducts to the internal battery, radiator and two-sided panel. Include hysteretic battery heating, battery losses and heat from delivered loads. Track requested and served power separately.
- [x] **Propulsion.** Command mode scales the burn to delivered power and fuel, integrates impulse and uses mass flow F/(9.80665 Isp) and the rocket equation. Mission replay follows its original burn boundaries, impulse changes, Δv and mass history.
- [x] **Reuse.** Persist the 106 settings as a linked model plus per-vehicle view preferences. Expose charge, scalar results and four TEME unit vectors for body X, Y, Z and the panel normal. Model changes and upstream dependencies invalidate linked results. Export raw scalar quaternion components in GCRF. Attitude history export converts to scalar-last TEME quaternions.
- [x] **Verification.** Run `node --test tests/vehicle-systems.test.mjs`. Tests cover bounded inputs and deleted records, independent angular quadrature, radiation equilibrium and conduction, heater hysteresis, battery depletion, fuel exhaustion, mission replay, angular momentum conservation, body vectors, energy closure, graph formulas and parameter changes.
- [x] **Browser workflow.** Run `node tests/vehicle-systems.browser.mjs` with Chrome or Edge available. This opens a separate offline loopback instance, rejects remote compute submissions and exercises the GUI, desktop and mobile layouts, half-step check, exports, linked report and vector publication. Set `SAVE_SYSTEMS=1` only when regenerating the synthetic sample files.

## Limits to keep in mind

- This is a lumped engineering model. The body is rigid with constant principal inertias. It omits flex modes, estimator errors, wheel unloading, wheel mechanical energy storage and detailed motor electronics. Pressure uses an effective center. Exponential atmospheric density, co-rotation, uniform Earth IR, local Lambertian reflection and a configurable shadow loss approximate the environment. There is no terrain, weather or articulated mesh shadow solver.
- The battery uses energy and empirical capacity fade. It does not solve cell electrochemistry, bus voltage or fault modes. Thermal properties and conductances are fixed. Use vendor or test data before interpreting quantitative margins.
- The engineering run reads its orbit and cannot rewrite it. A commanded burn is a sizing experiment. To change the trajectory, use the mission sequence and replay it. Replay preserves the mission thrust even under power shortfall, with finite torque based on the entered equivalent nozzle. Impulses change mass and Δv without finite-duration heat or torque.
- Step, orbit spacing and output cadence have different effects. Check sensitivity near short pulses, high spin or wheel saturation. Coupled flow meters describe integration intervals. The terminal row keeps the last interval's meters. Integrated summaries use the integration steps and can capture events missed by recorded samples. Held flags and interpolated states in derived reports do not recover undersampled events.
- Keep each solve within 24,001 recorded samples and 600,000 integration steps. Reports accept any number of channels that fit the sample budget of 200,001 timestamps and an estimated 128 MiB per report at cadence ≥0.1 s. Increase the step or narrow the report window for larger requests.
