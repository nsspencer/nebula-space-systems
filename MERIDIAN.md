# Meridian 01 GNSS antenna trade

[Open Meridian on the home network](http://127.0.0.1:4173/?studio=meridian) · [Study results in CSV](output/PNT/meridian-cases.csv) · [Results and settings in JSON](output/PNT/meridian-cases.json) · [Numerical cross-check](output/PNT/meridian-reference.json)

Meridian 01 flies for four hours with eleven different combinations of antenna mounting, spacecraft attitude and blockage. The most useful comparison for a Sun-pointing vehicle is between the single +Z patch and the opposing pair. In this simulation the pair recovered every missed fix, including a 7½-minute outage. A separate panel experiment shows why availability alone can hide a poor installation.

## Run and change the experiment

1. Open the example and choose **Compare studies**. Teal spans show successful fixes and coral spans show outages. The comparison runs the first trial of GNSS studies with the same receiver, start, duration and step. The browser worker handles the calculations.
2. Select a study name in the comparison table. Open **Results → Antenna reception** for signal strength, losses and switches. In **Observation inspector**, choose **All antenna links** to see which antenna was selected and why alternatives were rejected. Inspect an outage and a nearby successful epoch.
3. Use **Study → Duplicate** to preserve the original. In **Antennas**, change the mounting position and angles, platform attitude, gain or polarization, obstruction boxes, phase center, corrections or receiver settings. The layout buttons replace the current antenna list. See the [editor screenshot](output/PNT/meridian-antenna.png), [antenna settings](PNT-HARDWARE.md) and [attitude conventions](PNT-POSE.md).
4. Keep the time grid, constellation, seed and measurement settings fixed while comparing installations. Use **GNSS** to change the minimum tracked count or set a maximum position dilution of precision (PDOP) for a separate test of fix quality. Choose **Compare studies** again. Use **Apply to scenario** to keep the edited studies with the scenario.

![Meridian availability timeline with eleven antenna and attitude combinations](output/PNT/meridian-fix-timeline.png)

## Results

The run includes both endpoints at 10-second spacing, giving 1,441 epochs per case. Fix availability counts accepted solutions. Mean tracked counts distinct transmitters across all epochs. The 95th percentile of 3D position error uses accepted fixes only. Gap duration depends on sampling. The [full comparison](output/PNT/meridian-comparison.png) and CSV include more detail.

| Mount and attitude | Fixes | Availability | Longest gap (s) | Mean tracked | 3D error p95 (m) |
|---|---:|---:|---:|---:|---:|
| +Z, LVLH | 1,441 | 100% | 0 | 10.31 | 3.50 |
| +X, LVLH | 1,441 | 100% | 0 | 7.62 | 6.30 |
| −Z, LVLH | 767 | 53.23% | 650 | 3.63 | 225.46 |
| +Z, Sun pointing | 1,304 | 90.49% | 450 | 6.46 | 13.11 |
| +Z, inertial hold | 1,200 | 83.28% | 1,370 | 6.19 | 9.63 |
| +Z, tumbling | 1,358 | 94.24% | 150 | 6.12 | 10.43 |
| Opposing ±Z, Sun pointing | 1,441 | 100% | 0 | 10.76 | 2.96 |
| Six faces, tumbling | 1,441 | 100% | 0 | 10.76 | 2.43 |
| +Z, LVLH with panel | 1,441 | 100% | 0 | 7.98 | 4.75 |
| +Z, LVLH with panel, shifted 9.5 cm | 1,441 | 100% | 0 | 9.76 | 3.78 |
| Geometry only | 1,441 | 100% | 0 | 10.76 | 2.96 |

- **Placement matters even with uninterrupted fixes.** Moving the patch toward −X exposed more sky around the panel. The 95th-percentile error fell by about 20% without changing the attitude, gain or receiver thresholds.
- **Inspect geometry as well as signal count.** The nadir installation sometimes tracks four or more transmitters with very poor angular separation. Its 95th-percentile PDOP is about 132. A PDOP limit of 8 reduces accepted fixes to 302 of 1,441 and increases the longest gap to 1,170 seconds. Check the rejected epochs before choosing a limit.
- **Allow for sampling.** Repeating all eleven studies at 2-second spacing changed availability by at most 0.127 percentage points and the longest gap by at most 8 seconds. Both multi-antenna cases still had a fix at every sample. Outages shorter than the sampling interval can go undetected.

## Conditions and assumptions

The [example definition](public/pnt-example.mjs) starts at 00:00 UTC on 15 December 2026, with an ideal 550 km orbit, 52° inclination, 79° ascending node and 348° starting anomaly. The studies use the same nominal 24-slot GPS constellation, L1 at 1,575.42 MHz, −10° elevation mask, Earth occultation check and seeded measurement model (seed 59). The clock is the oven-controlled quartz preset. Each study uses one trial. The default requires at least four usable signals and a solvable geometry. The optional PDOP limit is off.

In the PNT local vertical, local horizontal (LVLH) frame, +X points forward, +Y along the orbit normal and +Z away from Earth. A patch named Zenith stays attached to the +Z face even when that face rotates away from zenith. Solar pointing directs −Z at the Sun. Inertial hold starts at the initial LVLH orientation. The tumble uses body rates of 0.6, 0.3 and 0.1 degrees per second around X, Y and Z. The six-face layout has one patch on each positive and negative axis.

Mounts sit 0.16 m from the origin along their respective axes. The opaque bus extends from [−0.10, −0.05, −0.15] to [0.10, 0.05, 0.15] m. The panel cases add a fixed box from [0.01, −0.12, 0.22] to [0.28, 0.12, 0.23] m. The relocated patch moves from [0, 0, 0.16] to [−0.095, 0, 0.16] m. Obstructions come from these user-defined boxes. The visual spacecraft mesh has no effect on reception.

The illustrative transmitter uses 27 dBW EIRP with an off-nadir pattern. The receiver uses right-hand circular patches with 4 dBi boresight gain, a directional pattern, 290 K system temperature and 2 dB fixed loss. Acquisition and tracking thresholds are 32 and 26 dB-Hz with zero acquisition dwell and 2 dB switching margin. Each antenna can track independently. Each transmitter contributes at most one pseudorange and one Doppler measurement per epoch. The simulation assumes full calibration. The [measurement model](PNT-GNSS.md) and [hardware guide](PNT-HARDWARE.md) explain the effects of antenna motion, phase-center offsets, carrier variation and code delay.

## Validation and reproduction

The [independent Python calculation](validation/meridian-reference.py) recomputes the nominal transmitter positions, Earth rotation during transit, visibility, attitude, blockage, received power, antenna selection and navigation solution. It uses NumPy and SciPy rotations, splines for antenna motion and a separate least-squares fit. It shares the receiver trajectory, reference frame matrices, Sun positions, slot definitions and antenna tables. The inverse fit uses the same simulated observations and transmit times.

Across 15,851 epochs the two implementations agreed on all 130,185 tracked observations, antenna selections and 14,716 accepted fixes. Maximum differences were about 6.1 micrometres in position, 2.6 micrometres per second in velocity and 1.4 × 10⁻⁷ dB-Hz in carrier-to-noise density. These figures measure numerical agreement. They do not estimate flight accuracy.

A separate browser check disabled noise and compared the same 16 cm installation with and without corrections. The uncorrected 95th-percentile position error was 0.160 m. Full correction reduced it below 0.000001 m with matching simulated calibration.

From the project root, run `node validation/meridian-cases.mjs` to regenerate the CSV, settings and local reference fixtures. Then run `python validation/meridian-reference.py` with NumPy and SciPy installed. The [browser exercise](tests/meridian.browser.mjs) runs with `node tests/meridian.browser.mjs`. Python is used only for the offline cross-check. The web application performs all study and comparison calculations in the browser.

This is a repeatable synthetic trade study. The generic patterns, fixed obstruction boxes and sampled receiver thresholds omit real vehicle scattering and detailed tracking-loop dynamics. Before using a layout for flight decisions, repeat the study with measured antenna data, representative attitude histories and mission geometry over a longer time span.
