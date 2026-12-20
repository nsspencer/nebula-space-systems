# GNSS receiver antennas

In [PNT](PNT.md), open **Antennas** and choose **Mounted antennas**. One study represents one receiver with one or more fixed antennas. Each transmitter can contribute one code and Doppler pair per epoch. The receiver can use a different antenna for each transmitter. **Geometry only** retains the settings and skips the antenna, power and lock calculations.

## Compare two installations

1. Start with an orbital receiver, nominal GNSS signals and **LVLH** attitude. Choose **Zenith**. This places a patch 0.16 m along body +Z and points it outward.
2. In **Structural blockage**, enter `-0.1,-0.1,-0.15,0.1,0.1,0.15` for a rectangular bus in metres. Choose **Full** solution corrections and run the study.
3. Duplicate the study and try **Dual ±Z** or **Diversity ×6**. Leave the GNSS mask, trajectory, clocks, epoch grid and seed unchanged. Compare the number of tracked transmitters, strength, outages, position errors and antenna selections. The GNSS elevation mask can exclude directions before any antenna sees them.
4. To study lever-arm error, repeat the same installation with **None** for solution corrections. Turn measurement noise off to isolate deterministic biases. To study lock instead, set the acquisition time to 5 seconds, add `60,65` in **Receiver outages** and choose a 1-second study step. An unobstructed, sufficiently strong signal can first return at 70 seconds.

The layout buttons replace the antenna list. Change the example distances to match the vehicle. The **Studio** attitude can differ from LVLH during a mission. See [receiver attitude conventions and playback](PNT-POSE.md).

### What uncorrected offsets can cost

The [six-face regression test](tests/pnt-hardware.test.mjs) uses a 0.30 m opaque cube, the diversity layout and a circular equatorial orbit of radius 6,800 km. The receiver spins about radial +Z at 0.5 rad/s relative to LVLH. Every antenna has a [1, 2, 10] mm phase center offset, with code delays [0, 20, 30] mm and carrier variations [−1, 3, 5] mm at [0°, 90°, 180°]. The nominal constellation starts at its reference epoch. The GNSS mask is −10° and random measurement noise is off.

All three solutions used the same antenna selections over 480 half-second samples and 755 switches. The errors below are 3D RMS for this specific simulation. Full correction assumes exact calibration.

| Solution corrections | Position error | Velocity error |
|---|---:|---:|
| Full | Below 0.001 mm | Below 0.001 mm/s |
| Mount lever arm only | 8.10 mm | 2.05 mm/s |
| None | 40.75 mm | 21.96 mm/s |

## Mounting and calibration

Body coordinates share the trajectory's reference point. In LVLH, +X points forward, +Y along the orbit normal and +Z to radial zenith. Local axes are east, north and up. **Mount azimuth** runs from +X toward +Y. **Mount tilt** runs from 0° at +Z through 90° in the XY plane to 180° at −Z. The [RF mount rotation](public/rf-antenna.mjs) tilts the boresight and then rolls the transverse axes around it. Angles of arrival use these rotated antenna axes.

| Setting | Input | Effect |
|---|---|---|
| Body XYZ | `mountM` in body metres | Mechanical antenna reference point |
| PCO XYZ | `pcoM` in antenna metres | Mean electrical phase center relative to the mechanical point |
| Code delay | `codeBiasMm` rows of off-axis degrees, mm | Adds a signed path length to pseudorange |
| Carrier PCV | `pcvMm` rows of off-axis degrees, mm | Adds the time derivative of phase center variation to carrier range rate |

Let R contain the antenna axes in the body frame and B the body axes in reception ECEF. The electrical offset is B(mount + R·PCO). Its velocity is Ḃ(mount + R·PCO), including platform rotation. The [GNSS solver](PNT-GNSS.md) reevaluates light time at this receiving point. The truth measurements always include the installed hardware.

**Full** uses the electrical point, velocity and both delay corrections when fitting the platform reference point. **Mount lever arm only** uses the mechanical point and its velocity. **None** fits all observations as if taken at the reference point. A single uncorrected antenna can move the estimated position toward the antenna. Different uncorrected mounts can also introduce inconsistent ranges between transmitters.

Use calibration data for the selected carrier. Both delay tables interpolate linearly in increasing angle and require entries at 0° and 180°. An empty table means zero. Carrier PCV rate is the local table slope times the changing off-axis angle, accounting for relative motion and changing attitude. The derivative uses the increasing-angle interval at an interior knot and zero at the two poles. A constant phase offset contributes zero Doppler. See ESA's [phase center definitions](https://gssc.esa.int/navipedia/index.php?title=Antenna_Phase_Centre) and the [distinction between group delay and phase variation](https://pmc.ncbi.nlm.nih.gov/articles/PMC8234969/).

## Which directions are available?

The receiver's [Earth occultation and GNSS elevation tests](PNT-GNSS.md#constellation-and-geometry) apply at the platform center. Each surviving transmitter is then tested against every antenna. A high-altitude receiver looking toward Earth may need a negative GNSS mask and an Earth-facing antenna.

- **Minimum local elevation** uses antenna elevation = 90° − off-axis angle. The optional `mask` table contains increasing antenna azimuths from 0° to below 360° and minimum elevations from −90° to 90°. It interpolates through 0°. The higher of the table and scalar limits applies.
- **Structural blockage** uses up to 256 opaque body-aligned boxes. Each row contains X min, Y min, Z min, X max, Y max, Z max in metres. A ray from the mechanical mount to the transmitter is blocked if it enters a box interior. Outward and tangent rays on a face remain clear. A mount inside an opaque box cannot see out. Only the supplied boxes are used. The display mesh, diffraction and reflections are outside this calculation.
- **Sector losses** reduce the pattern gain. Each row contains azimuth start and end, off-axis start and end, then loss in dB. Azimuth sectors can cross 0° and overlapping losses add.
- **Transmitter beam** uses the angle at the transmitter between Earth center and the electrical receiving point. A direction outside **TX limit** is excluded. Inside the limit the relative pattern in dB adds to the reference EIRP. Enter increasing off-nadir angles including 0° and 180°. To study an isotropic source, use rows `0,0` and `180,0` and set the limit to 180°.

All transmitters share one right-circularly polarized, Earth-pointing model. The default 27 dBW reference, 40° cutoff and synthetic curve illustrate a main beam, a null and a sidelobe. They are design inputs. Actual spacecraft patterns and sidelobe availability vary. NASA describes the [23.5° GPS L1 specification boundary and sidelobe use](https://ntrs.nasa.gov/citations/20160001694). Supply a documented pattern and sensitivity for a particular mission.

## Power and measurement uncertainty

**Gain pattern & polarization** supports the [RF analytical and measured models](RF-ANTENNAS.md). The initial patch is an illustrative 1575.42 MHz table with 4 dBi on boresight. A copied Studio RF antenna becomes an independent pattern on the current PNT mount. Each measured row gives MHz, antenna azimuth, off-axis angle and absolute dBi. Complex patterns replace dBi with real and imaginary X and Y components in square roots of linear gain. Each frequency and azimuth requires the same off-axis samples, including 0° and 180°. One azimuth gives rotational symmetry. The pattern reader holds the nearest frequency outside the table.

The receiver evaluates gain at the carrier shifted by the platform's geometric Doppler. The power calculation follows the [NASA link budget equations](https://ntrs.nasa.gov/api/citations/19890010985/downloads/19890010985.pdf#page=84). Distance d is in metres, carrier f in Hz, speed of light c in m/s, effective system temperature T in kelvin and k = 1.380649 × 10⁻²³ J/K.

```text
free space loss (dB) = 20 log10(4πdf/c)
carrier power (dBW) = directional EIRP − free space loss + installed receive gain
                      − polarization loss − feed loss − shared link loss
noise density (dBW/Hz) = 10 log10(kT)
C/N₀ (dB-Hz) = carrier power − noise density
tracking sigma multiplier = 10 ^ ((reference dB-Hz − C/N₀) / 20)
```

The polarization power factor is m + (1 − m) × 10^(−XPD/10). Ideal overlap m is 1 for right circular, ½ for linear and 0 for left circular. Complex fields determine the overlap directly. Defaults are 25 dB cross-polar rejection, 290 K, 2 dB shared loss and zero per-feed loss. For a 20,000 km path at 1575.42 MHz, transmitter at 0° off nadir and the default patch on boresight, free space loss is 182.42 dB, received power is −153.42 dBW and C/N₀ is 50.56 dB-Hz.

The GNSS code and range-rate tracking sigmas refer to 45 dB-Hz by default. A 6.02 dB drop doubles those standard deviations. Independent orbit, clock, atmosphere and multipath terms retain their own scales. This approximation uses the inverse square root dependence in ESA's [code tracking](https://gssc.esa.int/navipedia/index.php/Delay_Lock_Loop_%28DLL%29) and [frequency tracking](https://gssc.esa.int/navipedia/index.php?title=Frequency_Lock_Loop_%28FLL%29) jitter equations. Detailed correlator bandwidths, integration times, dynamic stress, phase wind-up and carrier ambiguity resolution are outside this model.

## Lock and replay

Each antenna tracks each transmitter independently. A channel must remain at or above **Acquire** (32 dB-Hz) for the configured acquisition time (zero by default). An acquired channel keeps lock down to **Track** (26 dB-Hz). Below that level it must acquire again. **Margin** is measured against the threshold active when the sample arrived.

The strongest locked channel wins initially, with ties resolved in list order. While it remains locked the receiver switches only when another locked antenna exceeds its C/N₀ by more than **Switch margin** (2 dB by default). Loss of lock allows immediate selection of another locked channel. The model assumes parallel channels, with no coherent combining or extra handoff gap.

Rejection reasons include a disabled antenna, scheduled outage, transmitter beam limit, local elevation mask, blocked path, weak signal or acquisition still in progress. Hard exclusions have no reported C/N₀. A weak or acquiring channel retains its power and margin for inspection. If every antenna fails, the representative channel favors acquisition in progress, then the strongest weak channel, then an enabled excluded antenna. Each channel's result remains available.

Receiver outages use elapsed seconds from the study start, including the start and excluding the end. They clear all channels even when the whole outage falls between samples. Other changes in signal eligibility are evaluated only at study samples. Use a sufficiently short step to resolve rotation, visibility and acquisition.

For direct use, [makeHardware](public/pnt-hardware.mjs) compiles a normalized configuration once. Pass the same instance to successive `solveGnssEpoch` calls in increasing time order. A direct caller of `evaluate` must finish each epoch with `finish(t)`, including epochs with no visible transmitters. Missing signals then lose lock. Use `reset()` to start cold. To replay an inspected epoch, `restore(snapshot)` from the same configuration before that epoch and run the intervening samples. `snapshot()` stores only the epoch, selected antenna and dwell starts. [Hardware tests](tests/pnt-hardware.test.mjs) cover the numerical example, moving mounts, exclusions and replay.
