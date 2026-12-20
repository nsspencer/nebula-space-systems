# Receiver attitude and antenna motion

In [PNT](PNT.md), open **Antennas**, choose **Mounted antennas**, then select **Platform attitude**. The setting belongs to this receiver study. It rotates every mounted antenna and every body obstruction together. To change only one antenna, edit its mounting angles and offsets.

## Which face is up?

On an LVLH spacecraft, PNT uses **+X forward, +Y along the orbit normal, +Z toward zenith**. Forward follows the horizontal component of the inertial velocity. Zenith is radial from Earth's center. The frame is right handed.

For example, place a patch 16 cm above the spacecraft reference point at body coordinates `[0, 0, 0.16]` m and use a 0° boresight offset for zenith. A 90° platform pitch turns that patch toward +X. A 90° platform roll turns it toward −Y. Each example starts from zero offsets.

Studio mission and Spacecraft systems frames use +Z toward nadir in LVLH. Their axes map to PNT as **[+X, −Y, −Z]**. Apply the same sign change when copying a physical offset from a Studio body drawing. The **Spacecraft systems · CSV** option handles the attitude conversion automatically.

## Choosing a reference

| Platform attitude | Behavior before biases |
| --- | --- |
| Studio | Follows the spacecraft setting and [mission segment commands](MISSION-SEQUENCE.md#segment-attitude). Automatic and catalog spacecraft default to LVLH. Sites and routes use local axes. |
| LVLH | Follows orbital forward, normal and radial directions. Sites and routes use local axes. |
| Local | Follows WGS 84 east, north and up at the current position. A route turning a corner keeps +X east. |
| Solar | Points −Z at the Sun from the platform. +X follows the projection of forward, or east at a site, onto the plane normal to the Sun direction. |
| Inertial hold | Freezes the initial LVLH or local axes in J2000 at study start. A spacecraft-level Studio hold starts at the orbit epoch, and a segment hold starts at segment entry. |
| Constant body rates | Starts in the biased LVLH or local frame at study start. The three components in °/s form one rotation vector in body axes relative to inertial space. |
| PNT attitude · CSV | Replays active PNT-body-to-TEME rotations directly. |
| Spacecraft systems · CSV | Replays Studio-body-to-TEME rotations with the deck conversion above. |

Biases are right-handed rotations in degrees about the successive body axes. Yaw about +Z comes first, followed by pitch about the new +Y and roll about the new +X. Each angle accepts ±360° and each constant rate component accepts ±3,600°/s.

The Studio mode evaluates the saved pointing commands. Display smoothing, illustrative model animation and camera-specific pointing histories do not affect the receiver. A change of mission command takes effect immediately. To represent an actual slew, use a sampled attitude history.

## Replaying an attitude history

For an existing [Spacecraft systems](SPACECRAFT-SYSTEMS.md) run, export **Attitude history · TEME** as CSV with the original UTC timestamps and full precision. Load it under **Spacecraft systems · CSV**. The optional hinge angle describes a panel and has no effect on a rigidly mounted receiver. Re-export after changing the systems run.

For a custom **PNT attitude · CSV**, use scalar-last unit quaternions. This example rotates the body 90° about TEME +Z in 60 seconds.

```csv
seconds,qx,qy,qz,qw
0,0,0,0,1
60,0,0,0.7071067811865476,0.7071067811865476
```

Use increasing elapsed seconds from **study start** or ISO UTC timestamps ending in `Z` throughout a file. Time tags resolve to milliseconds. Supply 2–50,000 samples, up to 4 MB, covering the study. The reader uses the shortest quaternion arc between samples and rejects queries outside the file. Record rotations at intervals shorter than a half-turn to avoid ambiguity. Choose a study step small enough to resolve changes in visibility and signal level.

## Lever-arm velocity

The [pose reader](public/pnt-pose.mjs) returns three body axes in ECEF and their simultaneous derivatives per second. With body-frame antenna offset `d`, the added ECEF position is `R d` and the added velocity is `dR/dt d`. Both use the platform's Earth orientation inputs. An inertially held antenna still moves in ECEF.

For constant spin and quaternion playback the reader computes the rotation rate directly. For tracking laws it differentiates nearby axes within the same trajectory or attitude interval and projects them onto a common rigid-body angular velocity. It uses the outgoing rate at a command, waypoint or file knot and the incoming rate at a final sampled endpoint. A sudden command change has no modeled slew duration. Near alignment of the solar roll reference with the Sun, a small trajectory change can cause a large roll change.

[Tests](tests/pnt-pose.test.mjs) cover a circular orbit with known velocity, independent differencing of an off-axis antenna, pinned Earth orientation, mission changes, a route corner, rapid spin and a Spacecraft systems CSV round trip.
