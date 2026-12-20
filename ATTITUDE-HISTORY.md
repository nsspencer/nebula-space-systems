# Pointing histories in Studio

Select a spacecraft, insert a **Sensor** and open **Spacecraft slews, settling and attitude file**. Choose one of the following modes.

- **Use pointing law directly** keeps the existing geometric pointing and optional boresight rate limit.
- **Slew to pointing law** follows the body command and roll reference with bounded angular velocity and angular acceleration. Choose an initial LVLH orientation or start on command. The body starts at rest. The lock tolerance applies to the three-axis orientation error. Continuous time inside that tolerance must reach the settling duration before observations qualify.
- **Slew to quaternion commands** tracks a supplied command curve with the same limits.
- **Play measured quaternions** interpolates the supplied body orientation directly. Settling starts at the first valid sample. Playback does not infer the unmeasured tracking error.
- **Share** uses an existing camera's spacecraft history on the same bus. Each camera retains its own mount and field. All sharing cameras use the same dynamics, exclusions and optional hinge angle. Creating an independent history on the same vehicle represents an alternative pointing assumption.

The Sun and nadir exclusion half-angles apply to the actual mounted boresight after the gimbal and any hinge rotation. Zero disables an exclusion. They inhibit acquisition inside the cone. They do not design a detour around it.

## Observe a rejection

Choose an initial orientation on command, a 300-second settle time and a four-minute scenario beginning above a station. Even if the station remains in the field, the camera will collect nothing. Select the camera and choose **Show pointing timeline**. Seek a colored lane to inspect that instant. The selected 3D beam is red while inhibited, with a status indicating the cause. A missing attitude interval hides the beam. The selected camera also supplies the matching spacecraft pose in an automatic ride-along. Manual attitude display settings take precedence.

Coverage, grid diagnostics and the camera's Workbench intervals share the same time-dependent axes and readiness. **Contacts** in a map or table explains a missed observation at the cursor. The object tree exposes body angular rate, tracking error, hinge angle and individual phase intervals for reports.

## File conventions

The editor imports a single quaternion arc in a supported CCSDS AEM file, or accepts CSV. An optional CSV header precedes increasing UTC timestamps ending in Z or elapsed seconds from scenario start. Quaternions are active body-to-TEME rotations in scalar-last order. The optional final angle rotates the camera around its mounted +Y axis. For example,

```csv
seconds,qx,qy,qz,qw,hinge_deg
0,0,0,0,1,0
60,0,0.3826834324,0,0.9238795325,10
```

The shortest quaternion arc and a linear hinge interpolation connect consecutive records. Outside those bounds no observation qualifies. Up to 50,000 samples and 4 MB are accepted. The editor stores the normalized TEME input for replay.

## Numerical limits

The kinematic model limits the norm of inertial angular velocity and its rate of change, using a command feedforward term, braking distance and fixed-step rotation-vector integration. It does not model inertia, actuator torque or wheel saturation. The prescribed hinge and geometric gimbal have no separate motor model. The starting orientation and continuous lock duration are assumptions unless measured data are supplied.

Use at most 250,000 integration steps. Timeline reasons sample the configured step and file knots with refinement of detected changes to 1 ms. Short off-axis excursions can fall between samples. Compare a smaller step around fast changes. Geometry and lighting keep their own search brackets.

[Tests](tests/attitude-history.test.mjs) check an analytic 90° slew at 4°/s and 1°/s², shared mounts, both exclusions, missing playback data, solver rejection, replay and the actual Three.js beam buffer. The [browser check](tests/attitude-history.browser.mjs) loads a CSV, seeks timeline transitions and verifies the 3D status, hinge and reopened device settings.
