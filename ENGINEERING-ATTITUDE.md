# Three-axis pointing and control in Meridian

[Integrated mission](http://127.0.0.1:4173/?studio=integrated) · [Vehicle and installation](ENGINEERING-VEHICLE.md) · [Checks](tests/engineering-attitude.test.mjs)

The browser worker propagates one physical attitude. The achieved orientation drives panel incidence and self-shadow, directional heat input, antenna look geometry, line of sight, the installation view and body-axis thrust. The integrated orbit option can use actual Sun and wind projected areas. The pitch model remains the default on existing scenarios.

## Reproduce an alignment study

1. Open the four-hour Meridian example with its original vehicle and Studio trajectory. Keep the 10 s mission step and every output sample. The mission splits steps at operating events. Leave detector laboratory settings out of the comparison.
2. Under **Spacecraft → Dynamics**, turn on **Three axis**, choose **lvlh**, set initial roll to 7° and initial yaw to −12°. Under **Spacecraft → Attitude**, set initial pitch to 6°. Leave the tracker exclusion angles at zero, the dynamics substep at 0.5 s and sensor seed at 101. Run the mission.
3. In the timeline compare `attitudeErrorDeg`, `estimateErrorDeg`, `wheelYNms`, `externalYNm`, `centerM_2`, `panelDeg` and `thrustN` around the 30 s burn. The initial slew settles to about 0.03° after 30 s. The off-center burn later drives the pitch wheel to its momentum limit. The estimator can still know where the vehicle points while the actuators cannot maintain the target.
4. Under **Spacecraft → Components** change only the **thruster** Z coordinate from 0 to −0.047 m. Run again. The center of mass varies with articulation and moves when the thruster itself moves. Check the actual lever arm through the full event. This mount brings it closer to the maneuver center of mass for this example.
5. Compare increasing **Wheel limit Nms** to 0.20 and **Torque Nm** to 0.012 with relocating the thruster. Cost, mass, mount clearance and power ratings of replacement equipment need their own inputs. Changing a control parameter leaves the hardware inventory untouched.
6. To test availability, set **Tracker Sun keepout deg** to 25, **Tracker Earth limb deg** to 12 and **Gyro range deg S** to 10. Compare `trackerBlindS`, `trackerAgeS`, `gyroClippedS` and `estimateErrorDeg`. Add a component fault for `wheelY`, `gyro` or `tracker` during a slew to study loss and recovery. Under **Spacecraft → Geometry**, the violet circle on the orientation triad shows the tracker direction.

### Measured outcomes

These four-hour runs used the original example request list, nominal environmental settings, prograde burn and fixed seed. All cases delivered 0.15061 m/s of commanded Δv. Peak wheel utilization and the error threshold below use the states at saved interval ends. Durations sum the corresponding interval lengths. Short excursions can occur inside an interval, so inspect `maxAttitudeErrorDeg` and repeat with a shorter step.

| Thruster Z | Wheel limit | Torque limit | Tracker keepouts | Peak wheel | Time above 5° | On-time products |
|---:|---:|---:|:---|---:|---:|---:|
| 0 mm | 0.08 N·m·s | 4 mN·m | Off | 100% | 570 s | 67.31% |
| −47 mm | 0.08 N·m·s | 4 mN·m | Off | 19.60% | 0 s | 76.92% |
| 0 mm | 0.20 N·m·s | 12 mN·m | Off | 45.13% | 30 s | 76.92% |
| −47 mm | 0.20 N·m·s | 12 mN·m | 25° Sun, 12° limb | 7.36% | 0 s | 76.92% |

The final case accumulated 1,427 s of tracker exclusion. The largest saved estimation error was 0.070°, versus 0.0034° for the same mount and wheel without exclusions. This tests a particular geometry and noise realization. Flight hardware performance requires measured inputs, repeated seeds and case-specific acceptance limits.

## Configuration and conventions

- Use **Attitude** for pitch initial state, Y-wheel momentum, Y disturbance, gyro and tracker Y biases, gains, slew rate, tracker cadence, tracker gain, per-wheel limits and unloading. The wheel component represents the entire three-axis wheel assembly. **Dynamics** sets roll and yaw, X and Z conditions, common sensor noise, force settings, integration and control law.
- At zero attitude +Z is radial outward, +Y is the orbit normal and +X is the forward local horizontal. Intrinsic yaw, pitch and roll use the right-hand Z–Y–X sequence. Positive pitch rotates +Z toward +X. Initial angular rates are relative to the local frame, resolved in the body. Telemetry rates are body components of inertial rotation. Local display angles can wrap at ±180° and become ambiguous near ±90° pitch.
- **lvlh** follows the orbital frame. **Inertial** freezes the orbital reference axes at initialization. **Free** disables wheel commands and unloading. The target pitch comes from the active mission command. Roll and yaw add the active command to the fixed offsets. Safe operation selects the local frame and zeros the roll and yaw offsets. A free body retains disabled controls.
- A zero tracker keepout or gyro range disables that limit. Tracker tilt is measured away from body +Z. Azimuth rotates +X toward +Y. Sun exclusion applies while there is direct light. Limb exclusion compares the tracker line of sight to the apparent spherical Earth disk including the selected additional margin. **Tracker powered** means power and hardware are available. **Tracker on** also requires a clear direction at interval end. **Tracker updates** counts completed observations. A zero-noise case still applies any configured constant biases.
- The gyro integrates noisy rates between tracker updates. The angular random walk is in degrees per square root hour. The tracker noise is in arcseconds per rotation component. A periodic complementary filter blends observations and estimates body gyro bias from short, consistent residuals. The saved state includes the pseudo-random generator, estimator, bias correction, tracker cadence and actuator momentum. Identical checkpoints with the same time grid replay exactly. A different grid changes the noise realization.
- The attitude feedback uses shortest-rotation quaternion error, reference-rate damping, a bounded commanded slew rate and gyroscopic compensation. Each orthogonal reaction wheel obeys a motor torque and stored momentum bound. The unloading torque is ideal external authority above the selected threshold. A named wheel-axis failure removes motor and unloading authority on that axis while retaining stored momentum. The `wheel` component and its rail control power for the whole assembly.

## Model and telemetry

The solver advances inertial total angular momentum and a unit body-to-inertial quaternion. At each midpoint it reconstructs body angular rate from

```text
H = R (J · ω + h_wheels + h_hinge)
dH/dt = R · τ_external
```

Here R maps body vectors to inertial coordinates and J is the full instantaneous inertia tensor about the moving mass center. The plant interpolates tank mass and hinge angle inside the interval. A rectangular moving panel contributes both translational and rotational hinge momentum. Internal wheel torques change stored momentum with equal and opposite reaction on the body. A fourth-order Runge–Kutta update advances the quaternion and inertial H together. Every rotation matrix uses a normalized quaternion. The plant holds the midpoint inertia and body disturbance torque over each controller step. A smaller step is used at tracker boundaries, fast rotations and high controller bandwidths. An internal step limit based on total momentum and the inverse inertia tensor resolves high-frequency precession without changing the sensor cadence.

- `qX`, `qY`, `qZ`, `qW` give the end body-to-inertial quaternion with scalar last. The reference is the mission's inertial trajectory frame. `startLocalQx` through `startLocalQw` describe the initial body-to-orbital transform used by the geometry panel. Use `attitudeErrorDeg` for full attitude error, `pointingErrorDeg` for the body +Z direction and `estimateErrorDeg` for estimator error. A pure yaw can change only the first of the two pointing quantities.
- `rateXDegS`, `gyroXDegS`, `biasXDegHour`, `wheelXNms`, `wheelXPercent` and corresponding Y and Z channels give endpoint states or the last sensor sample. `wheelXNm` and `externalXNm` are mean body torques over the interval, positive for torque on the body. `momentumXNms` is the inertial total momentum component. `wheelLimited` detects torque or storage clipping during the interval. `wheelPct` reports the highest endpoint utilization.
- Gravity gradient uses the current inertia tensor and local radial direction. Solar pressure projects a rectangular hull and illuminated wing. Drag uses a user-supplied density and atmosphere-relative velocity from the Earth-fixed trajectory. Both act at the configured body pressure center. Constant body disturbances are entered in µN·m. A zero density disables the attitude drag contribution independently of the selected orbital force model.
- A fixed **body X** burn follows the actual longitudinal axis. The `burnX`, `burnY`, `burnZ` channels are the mean inertial direction of that axis during the interval. Its length can be below one during a slew. Orbital-axis burns assume steering along the selected local axis and apply the corresponding lever-arm torque at the configured thruster mount.

## Verification and limits

Run `node --test tests/engineering-attitude.test.mjs` for principal-axis rotation and constant torque, conservation in non-principal tumble, LVLH and inertial references, panel recoil, wheel limits, tracker and gyro behavior, environmental torques, charge protection, load steps, directional heat input, deterministic replay and the coupled Meridian mount trade. The 150 s non-principal free tumble test checks relative kinetic energy error below 2 × 10⁻⁷ with a 0.1 s dynamics substep. A separate cube with isotropic inertia of 0.018 kg·m² carries a 0.06 N·m·s Y wheel. After 10 s, its body rates agree with the analytic 3.333 rad/s precession to within 1.5 × 10⁻⁵ °/s. The rotation and torque cases also compare to closed-form equations. This implementation has no flight telemetry calibration or external flight-software certification.

The model approximates local frame rotation at a constant instantaneous orbital rate within each outer mission step. Sensor and control dynamics substep independently. Availability, load allocation, thermal irradiation, panel targets and most line-of-sight calculations use the opening geometry. Wheel power scales with the initial requested torque fraction between the configured idle and active ratings. Hinge motion is kinematic between commanded endpoints, with a hold at the sample boundary. The attitude solver omits flexible modes, propellant slosh, angular momentum carried by exhaust, detailed wheel friction and jitter, magnetic unloading geometry, tracker star catalogs and autonomous lost-in-space reacquisition. Steering assumes no nozzle gimbal constraints. Recheck rapid events using shorter mission steps and dynamics substeps before relying on a margin.
