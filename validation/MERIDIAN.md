# Meridian constellation coverage compared with Orekit

The 60-second results were correct for their sampling rule. Using those samples to infer complete revisit histories produced substantial local errors. At 20.5° N, 31.5° W the sampled two-spacecraft study found three qualifying contacts and a longest gap of 79,860 seconds. Refined timing found five contacts and a longest gap of 28,801.871 seconds. The difference is over 14 hours.

For analysis, import the [one-or-more](../output/Meridian/one-or-more-refined.json) or [two-or-more](../output/Meridian/two-or-more-refined.json) refined scenario in Studio. Each definition includes seven figures of merit. The original sampled scenarios remain available [here](inputs/Meridian/).

## Inputs and conventions

- 1 November 2026, 00:00 UTC through 2 November, 00:00 UTC. Intervals include their start and exclude their end.
- Twelve spacecraft at 600 km in three planes, four per plane, 53° inclination. The authored orbital elements and UTC epoch are the only trajectory inputs. The propagation model uses a fixed-pole J2 Earth in TEME and nominal Earth rotation without polar motion or a UT1 correction.
- 64,800 WGS84 surface centers on a 1° global grid. The elevation floor is 10°. No terrain, optical visibility, lighting or antenna constraints apply.
- Count distinct spacecraft visible simultaneously. A handoff with no uncovered time does not start a new pass. The peak simultaneous count is evaluated independently of the requirement.
- Coverage is the fraction of the interval meeting the requirement. Mean and 95th-percentile revisit gaps use complete uncovered intervals between successive contacts. P95 is the nearest rank. Both are blank if fewer than two contacts occur. The longest gap includes both edges and is 24 hours with no access.
- Global means weight cell centers by spherical strip area. Mean revisit averages each eligible cell's mean gap, excluding cells without two contacts. Mean longest gap includes all cells. Neither is a percentile over the whole set of passes.

## Results

| Refined result | At least one | At least two |
| --- | ---: | ---: |
| Studio mean coverage | 21.361416992% | 1.725862350% |
| Orekit reference mean coverage | 21.361416982% | 1.725862348% |
| Locations reached | 49,680 | 29,274 |
| Locations with a complete revisit | 49,680 | 26,988 |
| Total qualifying intervals across centers | 2,220,426 | 325,894 |
| Mean revisit gap | 1,564.248 s | 6,773.401 s |
| Mean longest gap | 14,094.350 s | 56,711.644 s |

Maximum absolute differences across the complete refined grid, rounded upward, including the browser CSV comparison.

| Quantity | At least one | At least two |
| --- | ---: | ---: |
| Percent time covered | 0.00001445 percentage points | 0.00000752 percentage points |
| Mean revisit gap | 0.339 ms | 0.992 ms |
| P95 revisit gap | 1.081 ms | 0.994 ms |
| Longest gap | 0.999 ms | 1.000 ms |
| First access time | 1.005 ms | 1.001 ms |
| Contact count and peak simultaneous count | Exact | Exact |

All missing results matched. The browser and Node exports differed by one millisecond of accumulated duration at one of 129,600 locations across the two studies, at 10.5° N, 86.5° W for single coverage. Both passed comparison with the independent reference. [Machine-readable results](../output/Meridian/validation.json) include error distributions, tolerance checks and counts.

The independent 60-second calculation matched both original global coverage values and the exported longest gaps at every location. The sampled and refined means differ by less than 0.00035 percentage points. However, sampling missed two-spacecraft coverage at 374 locations, lost a complete revisit at 342 locations and changed the longest gap by more than 60 seconds at 5,952 locations. Single coverage had 1,678 such longest-gap errors. Use the [one-spacecraft CSV](../output/Meridian/one-or-more-refined.csv) and [two-spacecraft CSV](../output/Meridian/two-or-more-refined.csv) for the corrected timing.

## Independent method and scope

Orekit 13.1.9 integrates each authored orbit independently with a Cartesian Dormand–Prince 8(5,3) integrator and J2OnlyPerturbation. A WGS84 surface test and an independent interval sweep evaluate both thresholds. The sampled check uses identical 60-second midpoints. The full-grid event reference solves brackets and grazing peaks on cubic splines fitted to five-second Earth-fixed Orekit positions. Direct Orekit TopocentricFrame roots at 24 probe locations checked the interpolated crossings, with a maximum boundary difference below 0.00005 ms. The Studio event search uses 10-second brackets, local extrema and propagation at candidate crossings down to integer milliseconds.

These comparisons measure agreement under the chosen physics for this one day. They do not establish orbit prediction accuracy against telemetry, beyond the checked period, or with other force models. Event timing resolves short overlaps between detected passes. An arbitrary sensor signal can still have features finer than the event search can resolve.

## Replay

The [reference dependencies](README.md) include Orekit and local leap-second data. Use SciPy 1.15 or later for the full-grid event check. The browser check uses a temporary Chrome profile. Only the offline validation tools need Python and Java. Studio computes in browser workers.

1. Run `python validation/meridian-orekit.py` to rebuild the sampled fixture and 24 direct probe histories.
2. Run `python validation/meridian-csv.py` to check the original GUI CSVs in `output/Meridian`.
3. Run `python validation/meridian-sensitivity.py` to generate the full event reference under `.orbital-cache/meridian`.
4. Run `node validation/meridian-studio.mjs` to rebuild both Studio solutions and refined exports.
5. Run `node validation/meridian-browser.mjs` to import both refined scenarios, recompute, and download the results in Chrome.
6. Run `node validation/meridian-compare.mjs --browser` to compare every metric for all locations. The command fails on mismatched missing values, counts or tolerance violations.
7. Run `node --test tests/meridian-orekit.test.mjs tests/coverage-long.test.mjs` for the fixture and long-window regressions.
