# Orbital predictions and service transfer controls

All three tests pair a local, real stdio MCP client with Studio through the pairing dialog. The automated user grants read/write, run and export access for a disposable scenario. Calculations run in the browser. The harness rejects off-site requests and server analysis submissions. Only test assertions, file transfer and independent reference comparisons happen in Node. These are synthetic orbital cases with archived independent references.

Run one browser at a time from the project root. On Windows each test uses the guarded graphics harness.

```text
node tests/science-orbital.browser.mjs
node tests/science-rendezvous.browser.mjs
node tests/science-imaging.browser.mjs
```

## Fresh orbital predictions

The two vehicles start with the same authored 550 km circular orbit at 51.6° inclination. Studio generates a new TEME ephemeris for each with `of_arc`. The first uses two-body dynamics. The second includes J2. Both cover 24 hours from 2026-12-15 00:00 UTC with 97 samples per vehicle. Only initial elements, model choice and sampling settings are taken from the control descriptors.

The client passes each OEM file through the public transfer API, verifies the byte digest and previews the scientific import before commit. A custom analysis preserves the imported result with six component rules against the archived Orekit series. Each rule requires all 97 aligned epochs, equal units and frames, identical masks and maximum component errors no larger than 10⁻⁶ km or 10⁻⁹ km/s. The test also independently evaluates the full vector difference at every sample against the archived rows. The acceptance limits from [the original comparison](../validation/compare.mjs) are 0.001 m in position and 0.000001 m/s in speed-vector error.

After disconnecting the agent, open the comparison's **Results**, choose **Verify saved outputs**, then **Export verification**. The test compares the GUI receipt to the MCP assessment, including run digest, rule digest and all six numerical results.

The reference inputs and calculations are documented in [the Orekit generator](../validation/orekit-reference.py). The [offline controls test](../tests/science-controls.test.mjs) verifies every sample against [the archived output](../validation/orekit-reference.json) and checks source hashes.

The guarded browser passed all 12 checks across 194 states, including the detached GUI export. The largest observed vector errors were as follows.

| Case | Position (m) | Velocity (m/s) |
| --- | ---: | ---: |
| Coastal link, two-body | 2.244 × 10⁻⁷ | 2.457 × 10⁻¹⁰ |
| Atlantic imaging, J2 | 1.081 × 10⁻⁵ | 1.185 × 10⁻⁸ |

The guarded session reported a peak of 1,357.9 MiB. This includes browser overhead and the scene.

## Research laboratory service transfer

A 100 kg inspector in a 540 km circular orbit transfers to a laboratory at 550 km. The fixed transfer duration is 1,800 seconds, with two coasts and impulsive departure and arrival. The analyst defines 20 kg of initial propellant and 310 seconds of specific impulse.

The mission correction starts from a deliberately poor estimate. A one-iteration attempt must fail and produce no actionable proposal. The full solution must have rank 12, satisfy all six goals, pass continuity and sampled path checks, improve the search residual and close the mass accounting. The archived reference uses an independent SciPy root solution for the three departure components with Orekit propagation, followed by a direct arrival velocity match. See [generator](../validation/mission-rendezvous-orekit.py) and [archive](../validation/inputs/mission-rendezvous.json). Both models use ideal central gravity with identical initial axes, so the arbitrary inertial epoch of the reference cancels.

| Quantity | Acceptance |
| --- | ---: |
| Largest departure or arrival component error | < 0.00005 m/s |
| Total impulse magnitude sum error | < 0.00005 m/s |
| Final mass error | < 0.000002 kg |
| Terminal position residual | < 0.1 m |
| Terminal velocity residual | < 0.00005 m/s |
| Rocket equation balance | < 10⁻¹¹ kg |

A separate user-defined transform reads the captured solver summary and subtracts a reserve of one quarter of the initial propellant load. It uses remaining and consumed mass in kg to retain dimensions. This gives a 5 kg reserve and an expected margin from the archived mass of 14.6898915203 kg. The client previews the corrected sequence, commits it, checks rejection of the previous stale proposal, and reruns the saved profile.

After disconnecting, open **Inspector → Mission sequence → Edit sequence → Edit goals** and solve again. The corrected mission should require zero additional iterations. The test reads the GUI's exported correction and repeats the mass, total impulse and terminal residual checks.

The guarded browser passed. The initial correction took two iterations and the GUI replay took zero. The largest individual burn-component error was 1.772 × 10⁻⁵ m/s. Both paths produced the same measured errors to the displayed precision.

| Metric | MCP calculation | GUI replay |
| --- | ---: | ---: |
| Total impulse magnitude sum error (m/s) | 8.4263 × 10⁻⁶ | 8.4263 × 10⁻⁶ |
| Final mass error (kg) | 2.7632 × 10⁻⁷ | 2.7632 × 10⁻⁷ |
| Position residual (m) | 0.021969 | 0.021969 |
| Velocity residual (m/s) | 3.3586 × 10⁻⁶ | 3.3586 × 10⁻⁶ |

The guarded session reported a peak of 1,413.7 MiB, including browser overhead and the scene.

## Atlantic imaging opportunities

The client creates a new scenario from the public synthetic Atlantic case. It inserts a 550 km circular, 51.6° inclined spacecraft at RAAN 45° with J2 propagation and two coverage definitions over a 2° regional grid. The 24-hour analysis begins at 2026-12-15 00:00 UTC. A 10° minimum elevation and a 90° nadir half-cone define geometric opportunity. The study imposes no lighting or weather condition. The grid contains 56 centers, with no named ground stations.

The [archived Orekit campaign](../validation/orekit-reference.py) independently classifies one-minute midpoints and refines access boundaries. Each mode is compared to its corresponding reference. The client pairs by latitude and longitude, matches passes by sequence and verifies counts and start and end times. Longest gap includes the initial and terminal gaps. Mean and 95th-percentile revisit use gaps between complete adjacent passes, with nearest-rank selection for the percentile. Area-weighted mean coverage uses a cosine latitude reference.

Acceptance requires exact cell and pass counts, weighted mean error below 10⁻⁶ percentage points, maximum cell error below 10⁻⁵ percentage points and access boundary and longest gap errors below 1.1 ms. The mean and percentile revisit limits allow 2.2 ms because each interior gap depends on two separate boundaries.

The client captures selected columns of the refined grid as a typed dataset and retains an analysis result. After disconnecting, choose **Regional access windows → Results → Charts, maps & exports → Run design → Map**. Set 2° by 2° cells, enable the 2D / 3D layer and change the displayed quantity from time covered to longest gap. The screen shows geometric opportunities. Actual delivered imagery also depends on payload performance, pointing, weather, scheduling and downlink.

The guarded browser passed with 56 of 56 colored sites in the detached GUI and a reported peak of 1,364.4 MiB. The refined method recovered one additional contact. The 0.01123 percentage-point difference between methods illustrates the effect of one-minute sampling, even though each result closely matches its corresponding reference.

| Measurement | One-minute midpoints | Refined boundaries |
| --- | ---: | ---: |
| Time covered, area-weighted (%) | 2.5866443632 | 2.5754187622 |
| Contacts summed over all cells | 320 | 321 |
| Weighted mean error (percentage points) | 8.88 × 10⁻¹⁶ | 1.52 × 10⁻⁷ |
| Largest cell error (percentage points) | 4.44 × 10⁻¹⁶ | 2.6263 × 10⁻⁶ |
| Maximum boundary error (ms) | 0 | 1 |
| Maximum longest-gap error (ms) | 0 | 0.98408 |
| Maximum mean revisit error (ms) | 0 | 0.36719 |
| Maximum 95th-percentile revisit error (ms) | 0 | 0.88110 |

## Scope

The references are fixed Orekit 13.1.9 outputs. These tests do not launch an Orekit process, compare with tracking observations, establish high-force-model forecast accuracy, or validate collision avoidance, docking dynamics, finite-thrust control or other flight operations. The path check covers sampled points only. The saved OEM and correction summary are explicit snapshots. Recompute them when the trajectory changes.
