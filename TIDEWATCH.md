# Tidewatch · Chesapeake Bay

The [Advanced design](http://127.0.0.1:4173/?studio=tidewatch-advanced) replays the selected design below with the numerical force model. See the [interactive Orekit comparison](http://127.0.0.1:4173/tidewatch-validation.html) and [validation notes](validation/TIDEWATCH.md).

[Open the selected design](http://127.0.0.1:4173/?studio=tidewatch-selected) · [Compare the designs](http://127.0.0.1:4173/?studio=tidewatch) · [Start from scratch](http://127.0.0.1:4173/?mode=analysis)

Tidewatch is a simulated coastal imaging mission. The study asks how much of a Mid-Atlantic region the camera can see in daylight over two days while keeping at least 15 kg of propellant. I used a 48-hour window from 15 December 2026 at 00:00 UTC, a hypothetical spacecraft and a hypothetical ground terminal near Wallops. All cases start at the same epoch.

## Inspect the results

The **selected design** opens on the contact count map. Green cells have at least one daylight opportunity. Select a cell to inspect its contact intervals and the time remaining after each visibility test. Select **Tidewatch 1** in the tree to inspect the maneuver sequence. Choose its camera to see the sensor properties.

The **comparison** opens on a different design, the baseline from the first sweep. Choose **Analysis → Parameter study** to see all 15 archived cases. Click **Run study** to recalculate locally, select a row and choose **Open as scenario** to inspect it. Case 12 in this second sweep is the selected design. **Packaged study** restores the original comparison in its source scenario during the session.

| Design | Target altitude | Cross-track half-angle | Area with a daylight opportunity | Fuel left | Wallops access |
| --- | ---: | ---: | ---: | ---: | ---: |
| Baseline | 550 km | 16° | 63.39% | 15.37 kg | 40 min 25 s |
| More reserve | 510 km | 20° | 67.37% | 16.76 kg | 33 min 03 s |
| Narrower camera | 530 km | 16° | 79.00% | 16.06 kg | 37 min 37 s |
| Highest feasible coverage | 530 km | 20° | **87.34%** | 16.06 kg | 37 min 37 s |

The selected design gained **23.95 percentage points** over the baseline at the cost of about 2 min 47 s of geometric station access. A wider camera could affect resolution, optics and cost. Those costs are outside this study. The 510 km design keeps another 0.70 kg and is worth considering if reserve matters more. Nine cases met the reserve. All six designs at 570 and 590 km fell short.

![Selected design coverage in Studio](output/Tidewatch-map.jpg)

## Build it in Studio

1. **Start a blank scenario.** Set the epoch and start to 15 December 2026 at 00:00 UTC. Stop on 17 December at 00:00 UTC. Insert a circular spacecraft at 475 km, inclination 97.55°, RAAN 285°, anomaly 0°. Choose J2 propagation and LVLH attitude. The Sentinel-2 model is visual only.
2. **Plan the transfer.** Enable **Mission sequence** with wet mass 145 kg, propellant 18 kg and specific impulse 230 s. Click **Append orbit raise**, edit the first segment to 550 km and use **Next propagated apsis**. Run the sequence, inspect the apogee coast and circularization, then add the spacecraft. Targeting the instantaneous osculating orbit originally gave an apogee near 543.2 km for this starting geometry. The new option corrects the impulse against the propagated event.
3. **Mount the camera.** Select the satellite and use **Insert → Insert child → Sensor**. Choose **Nadir surface point**, nadir pointing, a rectangular field, 3° along-track and 16° cross-track half-angles, zero device mask and default reference. Keep steering and mount offsets at zero. Use **Create coverage** on the camera.
4. **Define the requirement.** Draw a rectangle from 79° W to 73° W and 36° N to 41° N. Set spacing to 1°, use refined events, select daylight at the target and a 10° minimum elevation. Set **Contact count ≥ 1** and use the requirement palette. Open a map. Expand **Coverage checks**. All 30 cells have geometric access, 25 enter the field of view, and none pass the daylight test.
5. **Adjust orbital phase.** Start a parameter study from the coverage definition. Find the spacecraft anomaly and enter 0° through 330° in 30° increments. Maximize the area meeting the requirement. Run the 12 cases and open Case 10 at 270° as a scenario. This case reached 60.00% on the coarse grid.
6. **Add station access.** Insert a location at 37.93° N, 75.47° W at zero height. Use **Analysis → Access** for a 10° mask and minimum duration 60 s. Choose **Compute & pin**. Change the coverage spacing to 0.5°. This yields the 120-cell baseline used in the table.
7. **Compare the designs.** Vary vertical half-angle over 12°, 16°, 20° and the opposite apsis over 510, 530, 550, 570, 590 km. Search for **opposite** to find the maneuver field. Maximize area meeting the requirement and final remaining propellant, minimize the camera half-angle and require final propellant ≥ 15 kg. Include station access duration as a reported measure. Run the full grid with a 30 s study step.
8. **Check sensitivity.** Open Case 12 and select the coverage definition. Run **Analysis → Accuracy & convergence → Compare**. At 0.5°, 105 of 120 cell centers qualify, representing 87.3351% by area. At 0.25° with 480 cells the result is 87.5576%, a change of 0.2225 percentage points. This checks sampling sensitivity of the selected design. The other cases were ranked at 0.5°.

The selected transfer used an 8.29977 m/s impulse at the epoch and a 22.00972 m/s circularization at 00:47:19.534 UTC on 15 December. Total Δv was 30.30949 m/s, leaving 16.06454 kg. The target is the altitude at the maneuver. J2 continues to perturb the orbit.

## Assumptions and replay

- Coverage is an area-weighted estimate using full cells selected by their centers. It measures opportunities over the entire rectangle, including land. There is no cloud screen, image quality test, scheduling, onboard storage simulation or downlink budget. Station access is geometric. Maneuvers are impulsive. The two sequential sweeps do not establish a global optimum.
- This study uses J2 and nominal Earth rotation. For precise terrestrial coordinates, use explicit ITRF. For a new Advanced trajectory, supply Earth orientation data spanning the analysis. See [measured frame differences and limitations](validation/IAU-FRAMES.md).
- The study runs in browser workers. **Hide study** keeps the job active in the open tab. Save the scenario before closing. With **Browser · keep progress**, reopen it in the same browser at the same address to resume from saved cases. The server delivers the app, sample files, reference data and live feeds.
- [Import the comparison](output/Tidewatch-study.json) once under **File → New / Open → Import scenario JSON**, or [import the selected design](output/Tidewatch-selected.json) on its own. The case numbers in the selected name record both sweeps.

[Phase sweep](output/Tidewatch-phasing.csv) · [Design trade](output/Tidewatch-trades.csv) · [Selected maneuver states](output/Tidewatch-maneuvers.csv) · [Cell results](output/Tidewatch-coverage.csv) · [Trade chart](output/Tidewatch-trades.jpg) · [Resolution comparison](output/Tidewatch-convergence.jpg)

The [from-scratch Chrome test](tests/coastal-mission.browser.mjs) builds the mission with the visible controls, promotes both cases, exports the results and recomputes the area percentage from the exported cells. The [package test](tests/tidewatch.browser.mjs) opens both links in a clean profile, reruns all 15 cases, checks the displayed rankings against the archive and imports the file once. Both tests reject attempted project submissions.
