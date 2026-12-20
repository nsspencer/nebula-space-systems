# From observation to receipt

Open [Tidewatch on this computer](http://127.0.0.1:4173/?studio=tidewatch-fleet) or [on the home network](http://127.0.0.1:4173/?studio=tidewatch-fleet). The baseline covers 15–17 December 2026 UTC. All three vehicles use the advanced force model. The spacecraft, camera geometry, ground terminals and reservation are example mission inputs.

## Inspect the result

Choose **Compare stages** from a coverage map, curve or location table. Pan or zoom one map to move all the others. Select a cell, search its label, or use Previous and Next. The selected location links to contributor windows, handovers, exposure, station contact, transferred bytes and final receipt. Select a timestamp to seek the timeline. **Cell JSON** preserves the evidence and UTC millisecond boundaries. **Stages CSV** exports one row per population member. Expand calculation details for the weighting, group requirements, timing, missing-data convention and threshold basis.

| Stage | What must happen at the location |
|---|---|
| Geometry, any asset | At least one spacecraft meets elevation and applicable station range tests. |
| Simultaneous geometry | The selected distinct spacecraft or sensor count and every required group pass at once. This is the Geometry value in the original four-stage strip. |
| Qualified opportunity | The same voting rules pass after availability, pointing, field of view, relay and lighting constraints. Contact counts measure these windows. A handover can preserve one continuous opportunity. |
| Collected | A spacecraft actually completes an exposure covering the location. |
| Delivered by deadline | A complete image arrives by its exposure-relative deadline inside the scenario. Partial bytes count toward data volume only. |

Each stage uses area with at least one qualifying event divided by the full grid area. A grid uses the full area of cells whose centers lie inside the polygon. Named targets then serve only as references. With no grid every named target has equal weight. Missing orbital time contributes no votes and stays in the time denominator. Missing metric values fail thresholds and are excluded from statistics. A blank in Stages CSV denotes an unmeasured value. Older simultaneous studies without individual histories can lack pre-vote geometry. Rerun the definition to measure it. No collection or receipt is inferred when delivery is disabled.

The browser module `/coverage-stages.mjs` and the scripting module `analysis.mjs` expose `coverageBasis(result, evaluateFigures(result, figures))`, `stageSummary(result)`, `stageValues(site, result.settings)` and `cellChain(result, site)`. The cell chain reports every frame that includes the location. Count shared frame IDs just once when reconciling fleet volume. The analysis window and population stay fixed when the table is filtered. Figure definitions now accept more than twelve metrics.

[Stage comparison validation](output/Coverage-stages/README.md) includes polar, dateline and fleet cases.

1. In the map, **Expand** makes the grid easier to inspect. The four figures describe the area that reached each stage at least once. The ordinary time coverage curve answers a different question.
2. Choose **Images**. Expand an image to see allowed exposure starts, energy, storage, the receiving station and every transmission. Select a time to seek the scene. The status menu isolates missed captures or incomplete images.
3. Select a map cell, then **Contacts** to see entry and exit times. The camera list follows the clock and explains which assets meet the constraints. **Images** inside this view limits the ledger to that location.
4. Select **Daylight to ground** in the browser and edit the definition. Under **Image delivery**, choose station points independently from the imaging targets. Edit the deadline, exposure, image size and storage. Expand **Scheduling, downlink, pointing and power** to adjust policy, spacecraft priorities, recharge, power draw, rate, elevation, minimum pass length, slew and settle delays. Add a reservation to block reception on one antenna for a UTC interval.
5. **Link budget** optionally replaces fixed rate for a single spacecraft and receiver. The [radio editor](DOWNLINK.md) can estimate throughput, signal delay and outages. Other pairs retain the default rate. Minimum contact applies to the usable span, including contiguous segments with different rates.
6. Choose **Add stage figures** or add individual measures under **Figures of merit**. Use the same metrics in maps, reports and [parameter studies](UNIFIED-STUDY.md). The expression names are `geometricPct`, `visiblePct`, `capturedPct`, `deliveredPct`, `latencyS` and `deliveredMB`.

![Regional delivery results](output/Tidewatch-fleet-map.jpg)

## Definitions and assumptions

For each instrument, the planner intersects its valid observation windows with the coverage definition's count and required-member conditions. It shortens each window by the exposure time. It orders the remaining start windows by their end time and groups windows sharing a feasible start into a single image. The resulting image IDs are unique within a run. Each physical exposure consumes one image allocation, including when multiple cells share it. A tracking cone can steer independently to each center in the geometry solver. Use a mounted instrument with a specified pointing law for a physical camera.

The planner processes activities in chronological order. At the same instant a pending transfer precedes a new exposure. By default earlier deadlines break ties, then request order. A spacecraft cannot transmit during an exposure. Changing the active instrument or receiving terminal incurs the configured turn and settling times. These are resource planning allowances. The [attitude history](ATTITUDE-HISTORY.md) separately limits camera opportunities. The planner assumes spare energy recharges at a constant net rate, even in darkness. It integrates camera and transmitter loads while active, caps energy at capacity and enforces a reserve. This heuristic can miss a better sequence of activities.

## Compare delivery policies

Choose **Compare policies** on a completed delivery result. The browser worker replays the same candidate exposure windows, physical terminal contacts, blackouts and resource assumptions for each policy. Inspect the row for a policy to see used and remaining terminal time, recorder and battery margins, individual skipped or incomplete images and competing terminal bookings. Select the image ID to seek. **Ledger CSV** exports all decisions across policies. **Save comparison** includes input windows, weights, assignments, capacities and reference results. Adjust spacecraft priority and choose **Compare** to try another weighting. Save the chosen dispatch rule and priorities in the coverage definition to change future runs.

Earliest deadline, Priority, Smallest image and Priority per byte resolve simultaneous bids within a dispatch class. The latter two use remaining image bytes. Higher priority wins. All proposals are greedy and may differ from a globally optimized schedule. One complete frame earns its priority once even when it serves several cells. Delivered area is evaluated separately. The optimistic count bound fills the combined receiver budget with the smallest complete images. The value bound allows fractional images in descending priority per byte. The budget uses each receiver's maximum eligible rate over the union of its available reception times, with reservations and propagation delay applied. These relaxations ignore individual timing, energy and shared vehicle constraints.

**Run exact reference** appears for a supported single-terminal problem. The reference fixes the collected exposures, uses one request per spacecraft, and maximizes the sum of priorities of fully received images. Each qualifying transfer needs a single contiguous zero-delay fixed-rate service interval, integral bytes per millisecond and sufficient charge to transmit without waiting. Subsets are enumerated and tested with preemptive earliest-deadline dispatch at integer millisecond resolution. More complete images break equal-score ties. The model allows a transfer to pause and resume. This exact optimum applies only to those fixed exposures and assumptions. Enumeration grows as 2ⁿ. The UI shows the subset count and a Stop button. Unsupported cases keep the general bounds and explain the missing condition. See the [independent small-case checks](output/Dispatch/README.md).

Use `deliveryProblem(result)` and `compareDeliveryPolicies(problem, {priorities: [{satId, priority: 9}], exact: true})` from `analysis.mjs` or `/delivery-planning.mjs`. The latter also accepts a standalone `{start, end, delivery, requests, contacts}` input. Request-level priorities override spacecraft defaults. In a coverage definition set `settings.delivery.policy` to `deadline`, `priority`, `smallest` or `density`. Legacy definitions retain earliest-deadline behavior.

An image can transmit after collection ends. The terminal serves a single spacecraft at a time. All occupation intervals use inclusive start and exclusive end. Partial transfers free storage and can continue through later contacts. Unsent data expires at the deadline. A transmission that would arrive late is clipped. The fixed link uses decimal MB and Mbit/s with no light time. A link profile can add propagation delay rounded up to a millisecond. The terminal calendar uses reception time. A full image qualifies if its final byte arrives no later than the deadline and within the analysis period. The loss column gives the final blocking condition. It is possible for a later contact to occur beyond the deadline after an earlier partial transmission.

Area weights use spherical strip area at grid centers. When a grid exists, named targets can generate images but carry no area weight. Without a grid each named point has equal weight. A location contributes at most once per stage despite revisits. The latency at a location is the elapsed time from the end of the first successfully received image's exposure to its arrival. Missing deliveries have no latency. Inspect the valid fraction and delivered area alongside latency. Per-location data volume can include a shared image in several cells. Use the ledger for total traffic. For multi-segment CSV export, sum **segment_bytes** or group by **image_id** before reading image totals.

![Image ledger with Inuvik downlink](output/Tidewatch-fleet-ledger.jpg)

## Sensitivity and verification

The original 30-cell case reached 100% geometric and 100% daylight sensor visibility, collected 86.71% and delivered 54.07%. Of 29 candidate images, 13 were collected and 10 delivered. The last partial transfer delivered 2,022,000 bytes. With the simulated Wallops reservation, five completed images waited for a subsequent contact with Inuvik.

A finer grid changes the represented locations and the grouping of common exposure windows. Identical percentages across different grids are not expected. In this case **timing and spatial resolution both matter**. The goal and weighting rule remain fixed.

| Grid | Timing | Visibility | Collected | Delivered |
| --- | --- | ---: | ---: | ---: |
| 1° | Refined | 100.00% | 86.71% | 54.07% |
| 0.5° | Refined | 100.00% | 84.98% | 48.62% |
| 0.5° | 10 s samples | 95.78% | 73.14% | 64.13% |
| 0.5° | 60 s samples | 35.68% | 35.68% | 35.68% |

The two best feasible GUI designs delivered 96.76% at 1° and 90.93% when replayed at 0.5° with refined events. Treat these as estimates for their particular discretizations. Reduce spacing, review frame grouping and investigate convergence before a design decision.

- `node examples/tidewatch-fleet.mjs --solve` rebuilds the baseline and round-trips the frozen report.
- `node validation/tidewatch-resolution.mjs --save` reruns the baseline and each [saved trial](output/Tidewatch-fleet-study.json) at finer spacing and writes [the numerical results](validation/tidewatch-resolution.json).
- `node --test tests/delivery.test.mjs` checks resource conflicts, charging, expiry, light time, adaptive rates, missing service, unique images and tampered receipts.
- `node tests/tidewatch-fleet.browser.mjs` checks the browser editor, ledger, CSV exports, maps and reopening a report without posting the scenario to a server.
- The [independent reference campaign](validation/FLEET.md) compares orbit, access, geometry, data flow and uncertainty. Its agreement tests a fixed scenario and algorithm. It cannot establish that the station assumptions or a chosen camera model match a physical spacecraft.
