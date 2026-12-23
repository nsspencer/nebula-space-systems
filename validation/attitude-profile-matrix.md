# Satellite attitude profile audit

Scope is the satellite and all-vehicle rows in the [STK profile index](https://help.agi.com/stk/Content/attitude/attitudeBasicTypes.htm). The [axis definitions and special cases](https://help.agi.com/stk/Content/stk/referenceframesvehicle.htm) are the reference for signs and geometry. The aircraft-only coordinated turn is excluded. These are capability mappings, with no claim of STK numerical parity. The short descriptions below are body directions, followed by the constraint or remaining degree of freedom. Each row needs tests in the actual application.

Local sources are [body profiles](../public/mission-sequence.mjs), [programmed commands](../public/attitude-program.mjs), [editor](../public/attitude-program-editor.mjs) and [authoritative sampler](../public/astro.mjs). A construction via a rule is listed separately from a built-in selectable law. Nebula Space Systems stores active body axes in TEME. When matching another tool compare physical vectors at the same UTC, transform both frames and explicitly test rotation sense. The roll field alone does not guarantee the same sign as a constraint or alignment offset in another application.

| # | Profile geometry | Nebula Space Systems implementation and remaining work |
| ---: | --- | --- |
| 1 | Z down, X Earth-relative velocity | `ecf` now differentiates the full terrestrial rotation when the vehicle uses Earth orientation data. At zero track speed the orbital tangent fills in. |
| 2 | Z down, X inertial motion | `lvlh` projects physical inertial velocity. Tests include noncircular cases, signed offsets and independent rates at joins. |
| 3 | Z down, X orbit normal | `nadirNormal`. Use +90° constraint to put Y along angular momentum. |
| 4 | Z down, X toward Sun | `yaw`. Geometry is singular at purely radial sunlight. The tangent fallback is reported, with no special turn control. |
| 5 | X Earth-relative motion, Z outward | `groundRadial`, positive right-hand constraint. |
| 6 | X Earth-relative motion, Z down | `groundNadir`, positive left-hand constraint. |
| 7 | X inertial motion, Z down | `velocity` retains radial velocity and projects Z. |
| 8 | X inertial motion, Z toward Sun | `velocitySun` with left-handed Z alignment offset. |
| 9 | X toward Sun, Z down | `sunNadir`. The legacy `solar` instead points Z at the Sun. |
| 10 | X toward Sun, Z ecliptic north | `sunEcliptic` projects the mean J2000 ecliptic pole built in EME2000. Check STK epoch choices separately. |
| 11 | X toward Sun, Z inertial north | `sunPole` uses the GCRF pole. |
| 12 | X toward Sun, Z occultation normal | `sunLimb`. Use the outward surface normal at the WGS84 tangency closest to sunlight. The original proposal to cross the two sight vectors would have given the plane normal, a different geometry. |
| 13 | X toward Sun, Z in orbit plane | `sunPlane` uses angular momentum crossed with the Sun vector. Flag degeneracy at solar beta ±90°. |
| 14 | Constant in chosen frame | `fixed` accepts a frame, active 3-2-1 Euler angles or a scalar-last quaternion followed by optional Z roll and body remapping. Euler/quaternion agreement and validation tested. |
| 15 | General primary axis plus roll reference | `align` accepts arbitrary body axes, Workbench links, terrestrial velocity, ecliptic north and GCRF north. Invalid generic geometry yields no solution. Named geometry can return a reported fallback. |
| 16 | XPOP | `xpop` follows the orbit plane. `xpopHold` freezes the window entry in GCRF. Tested both beta signs, zero, repeats, interruptions and reverse order. Check real mission turn policies separately. |
| 17 | Inertial Z with nadir yaw | `inertialNadir` accepts GCRF or EME2000/J2000 RA and declination with projected nadir for X. |
| 18 | Inertial orientation | `fixed` with an inertial frame, `radec` or `inertial` entry hold. |
| 19 | Inertial spin | `spin` with zero cone and precession in an inertial frame. Explicit axis and zero phase reference. Tests include −1,800°/s and 0.000001°/s. |
| 20 | Nadir spin | `spinNadir` rotates relative to LVLH with Y initially opposite the orbit normal. |
| 21 | Solar spin | `spinSun` starts X toward ecliptic north. Geometric and apparent reception references are selectable across solar profiles. [Direction, delay, and rate checks](solar-pointing.md) use independent Orekit barycentric states. |
| 22 | Spin and coning | `spin` models a tilted axis with separate reference and body mappings, phase offsets and rates. Resolve STK zero phase by matching the two explicit reference axes. Independent general motion tests remain. |
| 23 | Legacy aligned spin | [Conversion to precessing spin](../ATTITUDE-GUIDE.md#moving-spin-axes) uses explicit pole and zero-phase vectors. Tested moving nadir and solar pairs, linked inputs, missing sources and parallel directions. No automatic conversion from an STK file. |
| 24 | Navigation spacecraft yaw families | Nominal GPS IIA and IIF use `gpsNominal`. Nominal IIR and Galileo use `reverseYaw`. `qzss` applies the absolute-beta switch. Seven configurable turn models cover GPS IIA, IIR, IIF and Galileo IOV and FOC. [Orekit and two CODE days](gnss-yaw.md) show unresolved turn residuals. Actual flight telemetry, QZSS switching and full numerical parity remain open. |

[Independent profile checks](attitude-program.md#named-profile-geometry-and-rate-campaign) · [Usage](../ATTITUDE-GUIDE.md#selecting-a-spacecraft-pointing-law) · [NASA XPOP orientation](https://gipoc.grc.nasa.gov/pims/pimsdocs/public/ISS%20Handbook/hb_qs_vehicle_X-Axis_Perpendicular_to_Orbital_Plane_%28XPOP%29_Attitude.pdf)

## Acceptance plan

- At minimum use noncircular low orbit, near-synchronous, highly eccentric and retrograde cases. Test both signs of solar beta, near-parallel reference vectors, vanishing relative speed, cold starts and reverse seeks. Cross-check axes and angular rates against independent frame or attitude solutions. Record source, version, validity, units and tolerance for each comparison.
- Exercise every supported mode through properties, accepted scripts, export, restore and visualization. Compare mission segment, body and programmed variants at the same time. Expose whether a result is exact, constrained, extrapolated or missing.
- Application-specific aerodynamic, power, thermal, free-rotation and thrust objectives need separate force, surface, actuator and dynamics verification. They are additional requirements outside this 24-row inventory.
