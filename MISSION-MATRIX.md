# Mission engineering GUI checks

These journeys start from a blank analysis scenario, build objects through visible browser controls and inspect exported results. They exercise different mission types and keep the pass and fail outcomes of actual requirements. This page distinguishes GUI checks, numerical consistency tests and external reference comparisons.

## New from-blank journeys

Run the following commands from the installation directory. Each creates a fresh evidence folder with browser information, screenshots, results and a summary. The browser harness rejects write requests and calls to the server-side study endpoint. It supplies no prebuilt mission or script commands to these three cases.

```powershell
node tests/radiation-journey.browser.mjs
node tests/navigation-journey.browser.mjs
node tests/dispatch-journey.browser.mjs
```

### Trapped radiation and shielding

[Belt exposure evidence](output/Mission-matrix/Belt-exposure-lUIRF4/summary.json) covers 24 hours from 1 April 2026 UTC. The GUI builds three spacecraft, selects both solar conditions and evaluates 3 mm aluminum spherical shielding in silicon. The comparison uses AE8/AP8 and tabulated IRBEM SHIELDOSE-2 response. The original time step is 60 seconds.

| Orbit | Solar minimum TID, krad(Si) | Solar maximum TID, krad(Si) | Largest absolute change at 30 s |
| --- | ---: | ---: | ---: |
| 620 km, 97.8°, J2 | 0.002009 | 0.003076 | 0.759% |
| 20,200 km, 55°, two body | 0.590276 | 0.812447 | 0.00134% |
| 320 × 35,786 km, 28.5°, two body | 0.547458 | 0.746538 | 0.00178% |

All six half-step differences were within the 1% check. The [depth matrix](output/Mission-matrix/Belt-exposure-lUIRF4/matrix.json) contains 36 rows. The selected spectrum contains 128 rows. A separate arithmetic check reproduced the weighted dose from the 1, 3 and 6 mm sectors at weights of 20%, 50% and 30% within 10⁻¹² krad(Si). Applied settings survived reopening the shield editor.

The exported comparison now carries the trajectory and environmental pedigree for every row. This is a screening and convergence example. Actual mission dose depends on the radiation environment, response, shielding geometry and mission duration. The calculation does not implement native AE9/AP9 or a spacecraft particle transport model.

### Timing through a planned outage

[Polar navigation evidence](output/Mission-matrix/Polar-navigation-wSYX16/summary.json) covers a 615 km, 97.83° J2 orbit from 00 to 04 UTC on 1 April 2026. The nominal GNSS receiver samples every 30 seconds. A 900-second outage starts one hour into the run. The new setup warning counts unavailable epochs using half-open windows and the actual final sample, even when the last interval is short.

| Metric | Baseline | 600 s linear fit |
| --- | ---: | ---: |
| Fixes | 451 of 481 | 451 of 481 |
| Fix availability | 93.763% | 93.763% |
| Mean over 16 trials of each trial's p95 absolute time error | 21.341 ns | 6.997 ns |
| First trial peak time error | 236.10 ns | 14.61 ns |
| 99% fix requirement | Fail | Fail |

The [baseline](output/Mission-matrix/Polar-navigation-wSYX16/doppler-trials.json) and [fit](output/Mission-matrix/Polar-navigation-wSYX16/fit-trials.json) exports have distinct revisions. Trials reused the same navigation seeds and fix percentages. The fit improves the timing metric. The outage still removes 30 of 481 fix opportunities. Synthetic observations and nominal transmitter orbits limit the interpretation. These 16 trials illustrate a trade and provide no operational reliability guarantee.

### Imaging and a shared ground terminal

[Shared receiver evidence](output/Mission-matrix/Shared-receiver-gvISDx/summary.json) covers two polar spacecraft at 550 km with a 5° phase separation. Both serve the same equatorial location using a single co-located terminal. The GUI requires two vehicles in view, uses a 22° mask, a 2 s exposure, a 2 MB image, a 2 Mb/s terminal and an 8 s delivery deadline.

The [first comparison](output/Mission-matrix/Shared-receiver-gvISDx/baseline.json) retains the same parent coverage revision as the [reweighted comparison](output/Mission-matrix/Shared-receiver-gvISDx/comparison.json). The comparison revision changed after Pathfinder B's priority changed to 9. The [ledger](output/Mission-matrix/Shared-receiver-gvISDx/ledger.csv) records which image lost access and why.

| Policy | Delivered priority |
| --- | ---: |
| Deadline | 1 |
| Priority | 9 |
| Smallest | 1 |
| Density | 9 |
| Exhaustive reference, four cases | 9 |

This reference checks the small fixed-rate, single-station scheduling problem using the same opportunities as the heuristic planners. It provides no independent ephemeris check or general optimality guarantee.

## Other from-blank checks

| Workflow | Reproduction and evidence |
| --- | --- |
| Rendezvous | `node tests/mission-rendezvous.browser.mjs` builds a 550 km research lab and 540 km inspector, rejects the infeasible 600 km path bound and checks the correction. The [recorded solution](output/Mission-rendezvous/rendezvous.json) used 51 evaluations with 0.02197 m and 0.00000336 m/s residuals. These measure the solver's internal endpoint agreement. |
| GEO systems engineering | `node tests/engineering-scenario.browser.mjs` creates a Pacific relay, assigns Honolulu, verifies the 24-hour study and applies an explicitly chosen hardware model. [Setup evidence](output/Engineering-scenario/) |
| Engineering operations | The [navigation check](output/Engineering-navigation/navigation.json) exercises bulk property changes. The [sequence check](output/Engineering-sequence/timeline.json) matches five mission segments and detects conflicting thrust sources. Both are included in the release gate. |
| Lunar and Earth occultation | `node tests/lunar.browser.mjs` and the additional `--earth` run exercise a lunar relay and a terrestrial transit. [Lunar validation](LUNAR.md) documents independent Orekit checks and frame limitations. |

## Reproducibility and exports

The specialist result windows retain submitted model inputs at run time. Command logs, plots and raw results can include sensitive model data. Keep the metadata locally when sharing a redacted report.

- Receiver studies, link budgets, signal chains, antennas and spectrum carry a source revision. `tests/rf-export.browser.mjs` checks 28 GUI exports, including plain delimited data and revision-bearing image names. The [export guide](STUDIO-EXPORT.md) describes metadata options.
- `tests/kestrel-export.browser.mjs` replays a saved mission, verifies all 1,443 sampled signal-quality values to 10⁻⁹ dB, cancels a large download and then streams 51,429 rows. All 12 archived trade rows agree after labeling dimensionless inputs explicitly. The [Kestrel export check](output/Mission-matrix/RF-history-NaQOJl/summary.json) also verifies 1,443 disk rows using a real browser-private file handle in place of the OS picker. Aborting another write left a zero-byte file.
- `tests/estimation.browser.mjs`, `tests/tracking-estimation.browser.mjs`, `tests/schedule.browser.mjs` and `tests/vehicle-systems.browser.mjs` check the other specialist workflows. The [tracking run](output/Tracking-validation/Civil-tracking-KxJG6d/) used simulated measurements. Uploaded tracking and precise-orbit files use SHA-256 identities, per 4 MiB chunk for larger inputs. Reproduction requires the original files.
- `tests/specialist-provenance.test.mjs` checks immutable RF and estimation inputs, changed file identities, shared scripted workload estimates and timing outage endpoint rules. `tests/studio-data-tools.test.mjs` checks bounded batches, event clipping, clocks and the final cadence sample. The native secure file picker itself requires separate interactive testing.

The [targeted specialist checks](output/Release/2026-12-17T06-33-39.004Z-nacmob/summary.json) passed eight browser workflows. The [live handoff checks](output/Release/2026-12-17T06-35-18.159Z-1o3Bvg/summary.json) passed two. Other source files changed during these runs. Consult a fresh full release gate for final integration status.

See [release checks](RELEASE-CHECKS.md) for the repeatable browser suite and [model accuracy](MODEL-ACCURACY.md) for independent reference checks.
