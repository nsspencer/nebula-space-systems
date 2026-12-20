# RF antenna objects

Open [Aurora](http://127.0.0.1:4173/?studio=aurora) in Studio. Select **Aurora 01** and choose **Insert → RF antenna…**. The antenna is an independent object attached to a spacecraft or a location. One antenna can supply multiple link definitions. The older **Antenna · pointing constraint** remains available for a geometric access test.

## Try a reusable pattern

1. Name the object **Survey array**. Select **Phased array**, keep the 8 by 8 layout and 2200 MHz design frequency, then set **Steer azimuth** to 35° and **Steer tilt** to 15°.
2. Drag the 3D pattern to orbit it. Use the arrow keys to rotate, plus and minus to zoom, or **Home** to reset after focusing the plot. Hover on a lobe to read absolute dBi. The plot uses the antenna's own axes. The globe adds the mount and host motion.
3. Change **Preview · MHz** to 3300 to inspect fixed-phase beam squint. This leaves the saved design frequency unchanged. Clear the field to return to 2200 MHz. Set **Cut azimuth** and choose **Save cut CSV**. Negative angles sample the opposite azimuth. The 1,441 samples span −180° through +180° in 0.25° increments.
4. Under **Mount and pointing**, choose **Local axis** to hold spacecraft nadir or station zenith. On a spacecraft, 0° azimuth points along track and positive angles go toward negative orbit normal. On the ground, azimuth runs clockwise from north. **Track link partner** aims at the opposite endpoint. An unpaired tracked object previews the local axis. Mount tilt, its azimuth and roll are applied after aiming.
5. Under **Globe display and contours**, choose one to six distinct positive losses in dB below the sampled peak. Set the pattern radius for visibility. Choose **Insert antenna**. Double-click the saved definition to edit it.
6. For the second endpoint, insert an antenna on **North Atlantic**. Choose **Insert → RF link…**, set **From** to Aurora 01 and **To** to North Atlantic, then **Edit downlink & analyze passes**. Set carrier and receiver center to 2200 MHz. Expand **Antennas and polarization**, assign **Survey array** and the station antenna, then apply and save the link. The selected link shows its first route's linked antennas and contours. Reversing the endpoints requires antennas assigned to the new transmit and receive roles.

[Pattern editor](output/RF-antenna.jpg) · [Linked objects on the globe](output/RF-antenna-globe.jpg)

The local browser reads the inputs, renders with Three.js and computes gain through the same [antenna functions](public/rf-antenna.mjs) used by the RF budget. Link evaluation uses the transmitted carrier for transmit gain and the received frequency including Doppler for receive gain. The selected antenna preview uses its design frequency. A linked globe overlay uses the nominal carrier and the current scene epoch. This approximation omits Doppler and signal flight time in the display.

## Analytical assumptions

| Model | Calculation and scope |
| --- | --- |
| Isotropic | Ideal 0 dBi in every direction. A constant pattern has no contours below peak. |
| Half-wave dipole | The wire lies along local Y, with +Z in the plane of maximum gain. The [ideal half-wave model](https://www.antenna-theory.com/antennas/halfwave.php) has 2.15 dBi broadside gain. It assumes resonance at the evaluated carrier. |
| Rectangular horn | Uniform rectangular aperture estimate. Peak linear gain is 4πηWH/λ². Field is the product of the X and Y aperture sinc patterns. Aperture taper and phase error are omitted. |
| Axial-mode helix | Main-lobe estimate using the [Kraus helix relationships](https://lso.fe.uni-lj.si/literatura/ar/Antennas_mcgraw-hill_2nd_ed_1988-john_d_kraus.pdf#page=168). With circumference C and spacing S in operating wavelengths and N turns, the working approximation uses peak gain 15ηNSC² and full half-power width 52°/(C√(NS)). The Gaussian approximation excludes fine sidelobes. Near C ≈ 1 and S ≈ 0.23 is the intended region. |
| Parabolic reflector | Uniform circular aperture with linear peak gain η(πD/λ)² and normalized field 2J₁(x)/x, where x = πD sin(θ)/λ. The code uses the series at the origin and the [NIST large-argument expansion](https://dlmf.nist.gov/10.17) from x = 14. |
| Phased array | Product of the two [uniform array factors](https://www.antenna-theory.com/arrays/weights/uniform.php) and a cosⁿ element power pattern. Peak gain estimate uses element gain times count times efficiency. Element pitch is specified in design wavelengths. Fixed phase settings produce frequency-dependent pointing and may create grating lobes. No coupling, phase quantization or scan-dependent impedance is assumed. |
| Measured gain | Absolute gain in dBi, interpolated linearly in dB first over angle and then over frequency. Endpoint planes are held outside the measured frequencies. |

For aperture, helix and array models, the rear hemisphere uses the mirrored response with the selected rear rejection. Aperture efficiency, element gain and polarization are engineering inputs. The linear polarization angle uses the RF budget's shared basis. The model does not transform a full polarized field through the rotating mount. Use measured patterns to represent calibrated hardware. The [Ansys antenna model overview](https://help.agi.com/stk/content/comm/CommRadarA-02.htm) describes a broader set of analytical models. Direct STK numerical agreement has not been tested.

## Measured pattern import

Select **Measured gain · CSV**. Paste rows or load a local text file up to 4 MB. Provide 2 to 32,768 samples. A heading beginning with MHz or Frequency is optional. Use the same azimuth and off-axis knots at each frequency, and include 0° and 180° off axis in every cut. Azimuth wraps at 360°, so omit the repeated endpoint. A single azimuth gives rotational symmetry. This synthetic example has interpolated boresight gain of 15 dBi at 2200 MHz.

```csv
MHz,azimuth_deg,off_axis_deg,gain_dBi
2000,0,0,14
2000,0,15,10
2000,0,90,-14
2000,0,180,-23
2400,0,0,16
2400,0,15,11
2400,0,90,-16
2400,0,180,-24
```

## Interpretation and checks

The GPU mesh represents gain on a compressed dB scale. The display span clips low sidelobes visually. Ground curves indicate directions at the selected losses below the sampled peak, projected onto WGS84. Terrain, receiver sensitivity and service constraints are separate. The renderer samples 120 azimuths and 159 polar rings, with extra density near the expected main beam. It caps each contour at 4,096 segments and flags truncation. Very narrow lobes, rapid changes near the horizon and patterns with many grating lobes may be undersampled. Service calculations evaluate gain directly at the ray angle. They do not read display pixels or mesh vertices.

- `node --test tests/rf-antenna.test.mjs` checks 15 independent SciPy Bessel values to 10⁻⁷ dB, 27 comparisons against direct complex element summation to 10⁻⁸ dB, measured interpolation, mount rotation, analytical nulls and projected gain contours at two epochs. The tested 3 dB lobe agrees within 0.004 dB at the sampled WGS84 vertices.
- `node tests/rf-antenna.browser.mjs` opens a fresh offline Chrome profile. It verifies 3D camera motion, off-design preview, CSV export, array edits, mobile sizing, measured file input, linked endpoint selection and non-overlapping scene legends. Set `RF_ANTENNA_SHOTS=1` to refresh the demonstration screenshots.
