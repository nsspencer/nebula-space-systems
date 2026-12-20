# Independent calibration of a modeled satellite uplink

The [Python reference](rf-reference.py) constructs a synthetic civil calibration pass using only the standard library. It takes no trajectory, pointing, link-budget, timing or spectral result from Studio. The [fixture](rf-reference.json) contains both the authored inputs and independent answers. The [JavaScript tests](../tests/rf-reference.test.mjs) create the satellite and RF path from those inputs and compare the quantities below.

## Experiment

- The spacecraft starts in a 550 km circular orbit at 55° inclination. It passes near a fictitious WGS84 station 250 m above the ellipsoid. The 20-minute window starts March 20, 2026 at 12:00 UTC. Receive times are the independent variable.
- Python constructs the spacecraft in an inertial orbital plane. It iterates the earlier transmission time against the rotating ground station and projects their inertial relative velocity along the slant path. It evaluates sidereal rotation in days since J2000. Both implementations assume nominal rotation and two-body motion.
- A ground calibration source drives a power amplifier with a saturation limit. The reference computes radiated flux from its tracking reflector. The spacecraft carries a six-element receiving array. Python sums six complex phasors and uses effective area to obtain received watts. The test includes electronic steering, angular element gain, Doppler, polarization mismatch with leakage, both feeder losses, interpolated clear-sky attenuation and sky temperature.
- The reference propagates a 191 K antenna temperature, sky emission, a 300 K lossy feeder and 1.7 dB receiver noise figure to the receiver input. The 32 kHz modeled signal shifts across an ideal 68 kHz filter. A background field, a partially overlapping edge signal, a 120 ms in-band pulse and an out-of-band signal exercise power summation.
- Each spectrum contains 16 bins of 4.25 kHz. Python integrates the overlapping parts of each rectangular power density in watts. For the receiver's threshold windows it searches directly on thermal plus interference power, minimum input, overload and minimum elevation. Its time grid includes both sides of the prescribed pulse. Bisection stops at 10 ns bracket width. This numerical resolution conveys no guarantee of absolute timing accuracy.
- The separate Workbench check exports and reimports a full scenario, then runs the chain with a 30-second search step. Authored signal boundaries preserve the short outage. An unannounced crossing that starts and ends inside one search step could still be missed.

## Results

Nineteen samples cover the approach, passage and departure. An additional sample and a full pass use a receiver detuned by 1 MHz. All 320 individual spectral bins were compared. The carrier is absent below the horizon and when the ideal filter excludes it. The detuned pass retains geometric access while producing zero qualified time.

| Quantity | Largest absolute difference | Acceptance |
| --- | ---: | ---: |
| Range | 5.361 mm | 50 mm |
| Light time | 17.88 ps | 1 ns |
| Radial speed | 0.08373 mm/s | 1 mm/s |
| Elevation | 1.269 × 10⁻⁶° | 10⁻⁵° |
| Doppler | 0.000615 Hz | 0.01 Hz |
| Effective temperature | 0 K | 10⁻⁹ K |
| Receive array gain | 7.91 × 10⁻⁸ dB | 10⁻⁵ dB |
| Power at the receive antenna | 1.322 × 10⁻⁷ dB | 10⁻⁵ dB |
| In-band signal, SINR and margin | 1.804 × 10⁻⁷ dB | 10⁻⁵ dB |
| Integrated spectral power | 1.739 × 10⁻⁷ dB | 10⁻⁵ dB |
| Individual spectral bins | 3.178 × 10⁻⁶ dB | 0.0002 dB |
| Geometric access edges | 0.888 ms | 1.5 ms |
| Receiver qualification edges | 0.898 ms | 1.5 ms |
| Known outage duration | 0 ms | Exact 120 ms |

Values in the table are rounded up. All other log-power fields use an absolute 10⁻⁵ tolerance. Null state and qualification checks require exact equality. Python predicts a line of sight from 269.120703 through 1,029.165112 seconds after the epoch. The qualified windows are 507.519103–627.152000 and 627.272000–743.564589 seconds. Both the pass inspector and Workbench reproduced the interruption. Passive reception carries no modeled data volume.

## Reproduce

In [Aster](http://127.0.0.1:4173/?studio=aster-rf), close the spectrum window and open **Analysis → RF coverage & trades → Validation → Run comparison**. The worker reads the reference JSON and evaluates a separate calibration case, leaving the open scenario untouched. The default 30 s Workbench search step produced [981 passing checks in 19 groups](../output/Aster-validation.jpg). Use **Export comparison CSV** to inspect errors and limits. Only the Workbench event search uses the adjustable step.

Run `node --test tests/rf-reference.test.mjs` against the stored reference. Run `python validation/rf-reference.py` to deliberately rebuild the JSON, then repeat the tests. The [spectrum guide](../RF-SPECTRUM.md) covers the additional browser workflow, including combined carriers and a synchronized waterfall.

These results measure numerical agreement for known synthetic signals and matched model assumptions. The fixture excludes rain, terrain, receiver transients, random noise samples, actuator dynamics and real measurement errors. No hardware calibration, flight data or licensed STK comparison is implied.
