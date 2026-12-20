# Tidewatch fleet design study

The [study package](output/Tidewatch-fleet-study.json) includes three maneuvering spacecraft, three mounted cameras, a weighted 30-cell coastal grid, two ground stations, all five varied inputs, limits and six computed trials. The 48-hour scenario starts on 15 December 2026 at 00:00 UTC. This is a simulated example. It measures the portion of the region whose first successful delivery meets the configured deadline.

## Review the design

1. [Open the fleet study on the home network](http://127.0.0.1:4173/?studio=tidewatch-fleet-study) or choose **Tidewatch fleet study** under **File → New / Open**. The map shows the baseline. Choose **Analysis → Parameter study** to inspect the six saved alternatives. You can also import the study package from disk.
2. Review the [five inputs and four measures](output/Tidewatch-fleet-plan.jpg). The coverage definition supplies the grid, sensor group, lighting and transfer model. Each vehicle retains its own initial angles, force configuration, mission sequence and camera.
3. Choose **Run study**. The worker reruns the cases locally. Select **#2**, pin the case, then select **#1** to compare [the two designs](output/Tidewatch-fleet-results.jpg).
4. **Open as scenario** promotes the selected trial to a separate editable project. Recompute the **Daylight to ground** figures there. Keep the source package for further studies and repeatability.

| Input | Scope | Levels or bounds |
| --- | --- | --- |
| Initial circular altitude | Three spacecraft | 460 or 480 km |
| Transfer target | Tidewatch 1 | 505 or 540 km |
| Drag coefficient | Tidewatch 1 | 2.0 to 2.7 |
| Horizontal camera half-angle | First camera | 8° to 29° |
| Downlink rate | Coverage delivery settings | 8 or 16 Mbit/s |

The search maximizes the area-weighted delivered percentage. It limits the longest first-delivery latency to 1,800 seconds, total propellant consumption to 6.1 kg and the lowest remaining reserve to 15–18 kg. Four trials passed. Two feasible designs tied for highest delivered area. The six-evaluation budget and seed 404 demonstrate the workflow. They do not establish a global optimum.

| Quantity | Case 1, feasible | Case 2, excluded |
| --- | ---: | ---: |
| Delivered area | 96.7602% | 96.7602% |
| Maximum first-delivery latency among delivered cells | 721.331 s | 726.390 s |
| Fleet propellant consumed | 5.4516 kg | **7.6077 kg** |
| Lowest remaining reserve | 15.8948 kg | 15.1933 kg |

Latency measures the interval from exposure end to first successful receipt. Always pair this measure with delivered area. Undelivered cells are absent from the latency maximum. Fleet fuel is initial propellant minus remaining propellant through the coverage window end, summed once per distinct contributing spacecraft. Both fuel outputs require a valid mission history for every contributing spacecraft. Missing histories exclude a trial.

## Build another study

Use **Find** in an input or measure row to search by object name and quantity. A **Mixed** starting value means each vehicle keeps its own value in the baseline. A trial sets all members of that coverage fleet to the shared value. You can vary other properties of any member independently. The planner rejects conflicting controls for the same physical quantity.

**Generate a constellation** adds equally spaced circular orbital planes to a coverage definition. Each shell starts at the coverage window start. Plane phase is a successive offset in mean anomaly. Use **+** beside a setting to turn it into a varied input. A saved coverage sweep with a shell opens in replacement mode. Extension adds independent cone assets to existing spacecraft or mounted sensor groups. Original objects remain editable, and unrelated definitions retain their original membership. Synthetic shell members have no automatic mission sequence or fuel history. The shared study editor accepts up to 256 coverage assets per definition.

For constraints, set a lower or upper bound and choose **+ Limit** to add the second bound. The same statistic is evaluated once. Integer ranges include both endpoints. Menu levels are traversed in the listed order. Small discrete spaces that fit within the evaluation budget are enumerated. Larger or continuous searches use seeded scouting and local coordinate refinement. The [full study guide](LAB-TRADES.md) covers sampling, targets, checkpointing and scripting.

## Reproduce the checks

Run `node --test tests/unified-study.test.mjs` for engine checks. They include matching the legacy shell sweep, live figures, rank and limit replay, force and camera changes, cache invalidation, malformed archives and unavailable fuel. The accelerated fixture uses a shorter, coarser grid. Run `node tests/unified-study.browser.mjs` for the full GUI workflow. It generates a second shell example, creates the five-input study in the browser, compares an excluded case with a feasible case, promotes the winner, opens a fresh profile and compares every result at full precision. Set `SAVE_FLEET_STUDY=1` to refresh the package and screenshots.

These tests establish replay and consistency within the application. The separate [fleet comparison](validation/FLEET.md) independently checks the original nominal design with Orekit and a second network calculation.
