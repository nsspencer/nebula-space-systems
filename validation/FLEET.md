# Independent validation of the Tidewatch fleet

The [three-spacecraft scenario](../output/Tidewatch-fleet.json) covers 15–17 December 2026 UTC. This check uses the original 475 km design with 530 km targeted apogee and 3° by 20° camera half-angles. The [optimization example](../UNIFIED-STUDY.md) changes those inputs, so its delivery percentage is different.

## Independent calculations

The [Orekit driver](fleet-orekit.py) initializes three circular TEME orbits at 97.55° inclination. Their RAAN and mean anomaly pairs in degrees are (285, 270), (281, 30) and (289, 150). Each has 145 kg initial mass, 18 kg propellant and 230 s specific impulse. A Brent solve targets each first impulse independently. An Orekit apsis event determines when to apply the second impulse. Impulse magnitudes, mass and states use the [matched advanced force configuration](TIDEWATCH.md#design-and-independent-calculation). The source data hashes are in [fleet-reference.json](fleet-reference.json).

Orekit generates the states, mounted rectangular fields and geometric access windows from these authored inputs. The reference reads no application trajectory, camera attitude, maneuver solution, candidate crossing time, coverage output or transfer log. It uses the LVLH CCSDS frame, a double-dihedral field of view, WGS84, 10° elevation floors, target daylight and 30 independently generated 1° grid centers. It computes Wallops and Inuvik access separately. The fleet union is calculated from each vehicle’s individual daylight intervals. At the first complete pass over each station, the reference also places an elevation mask 0.0001° below and then above the maximum elevation.

The [independent network calculation](fleet-network.py) uses only these reference windows and a fixed 120 MB frame, 1 s exposure, 4 s pointing transition, 16 Mbit/s link, 1,800 s delivery deadline and a 15-minute Wallops reservation. It groups compatible cells by common exposure start time. A calendar per spacecraft chooses the next available acquisition or the earliest transmission for the oldest waiting file. Separate assertions check that no two selected transmissions use one station simultaneously and that storage and energy limits cannot bind. Contact edges are rounded upward to the application's integer millisecond resolution. This calculation checks the stated fixture. General scheduling under contention still needs additional independent validation.

The [JS comparator](fleet-compare.mjs) loads the application scenario independently and checks both stored references. An unavailable source, different interval count, missing reason or inconsistent location membership fails the test. No licensed STK instance or exported STK scenario reference was available here. The comparisons use Orekit 13.1.9, Hipparchus, SciPy and direct arithmetic.

## Results and acceptance thresholds

| Quantity | Cases | Largest absolute difference | Acceptance |
| --- | ---: | ---: | ---: |
| GCRF and ITRF position | 147 hourly states per frame | 3.757 mm | 20 mm |
| GCRF and ITRF velocity | 147 per frame | 0.00655 mm/s | 0.02 mm/s |
| Segment end time | 9 | 0.530 µs | 10 µs |
| Impulse magnitude | 6 burns plus 3 coasts | 4.38e−9 m/s | 1e−6 m/s |
| Remaining propellant | 9 | 4.66e−10 kg | 1e−6 kg |
| Station access | 72 intervals | 0.990 ms | 1.5 ms |
| Near-tangent passes | 6 passes and 6 misses | 0.881 ms | 2 ms |
| Camera windows before daylight | 114 intervals | 0.997 ms | 1.5 ms |
| Daylight and grouped windows | 80 each | 0.997 ms | 1.5 ms |
| Observation and transfer boundaries | 29 opportunities, 11 transfers | 0 ms | 1 ms |
| Byte counts | 11 transfers and total | 0 bytes | 2,000 bytes |
| Area-weighted figures | 3 | 0 percentage points | 1e−8 percentage points |
| Normalized covariance entry error | 36 | 1.558e−7 | 1e−5 |

All 30 cells have at least one daylight opportunity. The 34 dark windows correctly fail target illumination. No cell has two simultaneous contributing cameras. The network captured 13 frames, completed 10 deliveries and transmitted 1,202,022,000 bytes. One image arrived only partially before its deadline. The comparison checks the station and byte totals per transfer, reasons for blocked exposures and the effect of the Wallops reservation on the Inuvik queue. Captured area was 86.71141748% and delivered area was 54.07487771%.

For the uncertainty check, remove maneuvers from the first satellite and propagate a Cartesian TEME prior with independent 25 m and 0.02 m/s standard deviations per axis for 1,800 s. The Orekit calculation differences 12 independent trial trajectories with 2 m or 0.002 m/s steps. Studio uses half those steps. Each covariance error is divided by the product of the corresponding reference standard deviations to compare entries with different units. The position root-sum-square standard deviations are 157.356873 m in Orekit and 157.356872 m in Studio. Removing Earth orientation data through the requested horizon correctly yields no trajectory and refuses uncertainty propagation.

These are matched model comparisons. Shared Earth orientation and weather predictions, simplified scheduling and assumed uncertainty inputs do not establish flight accuracy, model completeness or uncertainty calibration. See the separate [precise ephemeris campaign](FORECAST.md) for observed errors and [link validation](../DOWNLINK.md) for modem and pass-volume checks.

## Reproduce

Run `node validation/fleet-compare.mjs` for the summary or `node --test tests/fleet-reference.test.mjs` for the automated gates. These checks use the stored fixtures without Java or a network connection. To regenerate the fixtures deliberately, follow the [Orekit setup](README.md) and [gravity input instructions](TIDEWATCH.md), then run these commands in order.

```sh
python validation/fleet-orekit.py
python validation/fleet-network.py
node validation/fleet-compare.mjs
```

The generator writes the two JSON references in this directory. Compare environmental file hashes before accepting a change. The network generator can run separately with Python's standard library.
