# Mission engineering

## Start a scenario

Select a spacecraft in Studio and open **Mission engineering → Mission → Timing**. A fresh analysis uses the selected orbit and the full scenario interval. **Match scenario span** restores the full interval after edits. **Use scenario** starts again. **Empty analysis** also clears the spacecraft selection and mode rules. **Example** explicitly opens a survey template with illustrative hardware, fictional sites and requirements for up to four hours. **Replace draft** discards unsaved inputs and results. A saved definition keeps its own spacecraft and timing until edited. The header identifies the input source throughout the analysis.

1. Use **Assign station** for an existing scenario point. Edit the mask and terminal settings in **Operations → Stations**. **Operations → Beacons** assigns observation targets separately. Positions follow point IDs. Terminal masks initially copy the point or scenario setting. The more restrictive of the current point and terminal limits applies. Named access relationships do not change these settings. Fixed points are supported here. Moving routes and regions require a separate model.
2. Review the hardware in **Spacecraft**, then confirm your inputs under **Equipment**. You can explicitly use the example 6U hardware for a sensitivity study. The selector records which assumptions you accepted and preserves edited values. The illustrative bus, costs and GNSS settings require calibration for design use.
3. Assign mission criteria under **Requirements**. With none defined, physical checks still run after hardware selection. These checks cannot establish mission compliance. The synthetic receiver lab is optional under **PNT & signals → Lab**.
4. Choose **Run mission** to simulate locally, or **Apply to scenario** to save a draft. Include private data when exporting a complete project. **Full review** records effective site coordinates, applied inputs and the input digest. Counts-only reports omit private settings.

Browser module scripts can import `newEngineering`, `assignMissionPoint` and `runMission` from `/engineering-mission.mjs`. Use the same validated Studio project and satellite.js library as the application.

```js
const setup = newEngineering(project, project.selectedId, 'scenario')
assignMissionPoint(project, setup, 'stations', pointId)
setup.setup.hardware = 'reference' // Explicit illustrative equipment
const flight = runMission(project, setup, satellite)
```

Use `'empty'` or `'example'` for the other sources. For reviewed inputs set `setup.setup.hardware = 'custom'`. The historical test fixture moved to `engineeringFixture(project)`. Its timed demonstration burn is unique to that benchmark. Run `node --test tests/engineering-scenario.test.mjs` and `node tests/engineering-scenario.browser.mjs` to reproduce the setup checks.

## Navigate a design

The left column groups property pages by task. Use Up and Down to move between labels and Enter to open a page. At narrow widths use **Section** and **Property**. The header shows the selected craft, active page and item. Select the craft to locate it in the object browser. **Search properties** or Ctrl+F inside the editor finds pages, named items, settings and values. Try `Honolulu elevation`. Enter selects the first match. Escape closes search.

**Edit multiple items** shows the current values of the chosen shared field. Select rows individually or use **Select all** across pages, set a new value and choose **Apply to selection**. Changes affect the draft. Identifiers, coordinates, references and mixed-unit limits stay in the individual editor. Browser module scripts can edit these same arrays, for example `for (const site of setup.operations.stations) site.maskDeg = 15`.

For linked stations and beacons use **Locate in tree** to inspect the source. The effective elevation summary lists the point mask, terminal mask, range and applicable horizon sources. An azimuth-dependent horizon can raise the minimum further. Under **Operations → Conditions**, **Attach station archive** preserves assigned stations and enables weather. IDs, latitude, longitude and height must match the active sites. Weather covers elapsed hours from the archive start. **Import station archive** replaces the station list. Terrain profiles use matching IDs and geographic coordinates. Local terminal profiles are active when Conditions is enabled.

From **Results → Overview**, choose **Failed requirements** and select an ID to open the definition. Use the header arrows or Alt+Left and Alt+Right to retrace the same properties and items. Editing inputs invalidates superseded results. **Verification** includes unknown, waived and stale criteria alongside passes and failures.

Run `node tests/engineering-navigation.browser.mjs` to reproduce the laptop walkthrough. It creates a GEO relay and two points at 1366×768, assigns and bulk-edits terminals, attaches weather, reduces the duration to 600 s, forces a failed battery requirement and returns to the selected second terminal by keyboard and pointer. Screenshots, automated elapsed times and raw verification rows are in `output/Engineering-navigation`. Timings measure automation. An unassisted human first-use measurement remains outstanding.

## Use an existing maneuver sequence

Open **Mission → Orbit** for a spacecraft with a mission sequence. **Use Studio replay** follows the existing trajectory. Its orbital mass ledger is independent of the hardware budget. **Use matched campaign** selects the spacecraft's original model, resolves every authored command once per occurrence and drives the hardware mass and fuel histories from that sequence. **Force source → Mission** instead resolves the same commands again using the engineering advanced forces. Event times and the trajectory can change. The saved spacecraft stays intact.

Review the proposed differences before **Match sequence mass**. This optional edit assigns the unallocated dry mass difference to the structural bus and matches specific impulse and initial propellant. When the tank cannot hold the liquid it proposes 20% additional volume over the liquid volume. These are explicit sizing assumptions. You can enter the installation manually. A dry mass smaller than the installed non-bus mass requires a different hardware design.

**Mission commands** lists the original commands. **Executed segments** distinguishes repeats by command ID and occurrence, including resolved event times, RIC maneuvers, state vectors in TEME, mass and Δv. Select a UTC boundary to seek the Studio clock. Events marked partial or outside report full-segment values. **Sequence fidelity** gives totals within the analysis window. Both endpoints count instantaneous maneuvers, so do not sum adjacent windows sharing an impulse. Fractional UTC milliseconds remain in the numeric fields. Hardware updates split on or just after each event at the next integer millisecond.

Sequence maneuvers are ideal. Complete the sequence design in the trajectory editor. Additional engineering thrust, simultaneous stationkeeping and campaign dispersions conflict with a matched timeline and are rejected before simulation. The hardware model excludes power, thermal loads and torque caused by these ideal engine commands. Engineering modes govern attitude. The navigation estimator does not receive an independent maneuver feed from sequence commands. Use an unsequenced vehicle and engineering burns for coupled actuation studies.

In a browser module, import `matchSequenceMass` from `/engineering-mission.mjs`. Inspect the returned `diff` before passing its separate `config` to `runMission` with `operations.orbit` set to Campaign, Spacecraft forces and projected areas off. Read the returned `timeline` or the copy in the full review.

### Handoff regression evidence

- Run `node tests/engineering-sequence.browser.mjs`. A 90-minute J2 scenario uses a 145 kg spacecraft. An orbit raise, coast to apogee, circularization, finite burn and impulse matched the trajectory editor's exported command IDs, times, mass, Δv and all Cartesian state components exactly. Final mass was 142.287820 kg and total Δv was 42.588537 m/s. The extra-burn conflict was correctly rejected.
- Run `node --test tests/engineering-sequence.test.mjs`. Tests require exact identity, frame and state transfer, 1e-9 kg and m/s agreement in the shared budget, deterministic checkpoint recovery and an independent Radau finite-burn comparison within 2e-8 km and 1e-10 km/s per axis.
- The advanced case compares against [the archived independent Orekit 13.1.9 Tidewatch run](validation/TIDEWATCH.md). Limits are 0.1 m, 0.0001 m/s, 10 µs for event times, 1e-7 kg and 1e-7 m/s for individual maneuvers. At 3,600 s the GCRF state differed by 0.000325 m and 0.00000110 m/s. The apogee time differed by 0.529 µs. The final propellant difference was below 1e-10 kg. This checks one reference case under matched force assumptions.

## One-year Meridian review

[Interactive comparison](output/Meridian-Year/Meridian-Year.html) · [Annual mission in Studio](http://127.0.0.1:4173/?studio=meridian-year) · [Analyst checklist](ENGINEERING-YEAR.md) · [Study notes and inputs](output/Meridian-Year/README.md) · [Download the evidence](output/Meridian-Year.zip)

The revised 17-site case passed all 12 engineering requirements in the detailed simulated year. The reliability screen identified permanent component loss as the largest risk. Use **Inspect completed year → Load products** to review individual failures without waiting for a new run. The linked recovery studies explore equipment redundancy and the cost of carrying spares.

## 30-day service validation

[Open the interactive results](output/Meridian-Month/Meridian-30-days.html) · [Rerun the GUI studies](output/Meridian-Month/README.md) · [Download the scenarios and evidence](output/Meridian-Month.zip)

The four-hour winner delivered 46.16% on time with five replacement sites over 30 days. Observation priority, a return maneuver and 22 candidate sites raised that to 90.02% under replayed weather and simulated outages. The monthly requirement was 80%. The proposed network assumes access to compatible terminals.

## Original four-hour projects

[Flight](http://127.0.0.1:4173/?studio=meridian-flight) · [Shared stations](http://127.0.0.1:4173/?studio=meridian-network) · [Original reference](http://127.0.0.1:4173/?studio=integrated) · [Projects and evidence](output/Meridian-systems.zip) · [Twelve-phase checklist](MERIDIAN-SYSTEMS.md)

Start with **Flight → Run mission**. The four-hour example starts at midnight UTC on 15 December 2026. Meridian 01 starts in a circular 550 km orbit inclined 52°. It receives a 30-second thrust command at +2,490 s. Five simulated calibration sites and five ground stations provide opportunities. Each of the 52 requests needs ten seconds of exposure within a 50-second window and delivery within 2,400 seconds. A missed observation counts against the total.

![Flight results](output/Engineering/flight.png)

## Inspect a design

1. Choose **2 missed** on Overview, select a product time and examine **Telemetry**, **Events** and **Geometry**. The timeline follows the Studio reference until you insert an achieved orbit. Geometry uses the simulated spacecraft and installation.
2. Choose **Freeze baseline**, then **Compare designs**. Select **Original mount** and run the mission again. Look at **Verification → ATT-01** and inspect wheel usage during the burn. The original mount reaches 100% and delivers 43 of 52. The flight case moves the thruster 47 mm along negative body Z. Peak wheel use falls to 18.86% and 50 arrive on time. These values depend on the example geometry, controller and pointing history.
3. Restore the baseline settings in **Mission**. Navigate with **Find setting…** using a name, part, unit or input path. For example, search for `ceilingPct` to see the processor limit. Edit **Mission → Calculations** to create quantities. The defaults calculate net power and time in deficit. Use a calculated metric as a trade objective, inspect its coverage in **Calculations**, and send plotted data to Workbench.
4. In **Mission → Orbit** pick **Studio** to follow the original orbit with differential central-gravity corrections for achieved thrust. **Integrated** propagates a new orbit from the initial state using advanced forces. Choose the spacecraft force definition or set the mission terms here. Enter burns under **Operations**. An existing maneuver sequence needs conversion to individual engineering commands before using Integrated. Offset measures separation from the reference, including the difference between force models.
5. Use **Mission → Exposure** to calculate and refine shielded silicon dose. Apply a short exposure as a rate only after explicitly selecting **Annualize**. The calculation samples the Studio trajectory. To include additional maneuvers, publish the achieved orbit first. See [radiation workflow](ENGINEERING-RADIATION.md).
6. **Apply to scenario** keeps edits. Load a full project through **File → New / Open… → Import scenario JSON…** and then open **Analysis → Mission engineering**. **Load definition** accepts engineering settings. **Import baseline** takes a full review. Keep full projects and reviews private when they contain locations or hardware data. **Counts only** removes private inputs.

## Why the processor changes the decision

Open the [original exercise](http://127.0.0.1:4173/?studio=integrated), run it, freeze it and compare designs. **Criteria** cover delivery and battery. **Require compliance** includes engineering decisions in the displayed trial pass rate. Feasibility always considers the engineering checks for Pareto ranking.

| Case | Delivered | CPU peak | Engineering result |
|---|---:|---:|---|
| Reference | 40/52 | 100% | Misses the delivery requirement, CPU budget and mount stress limit |
| Combined redesign | 50/52 | 100% | Exceeds the 95% CPU budget |
| Reserved CPU | 50/52 | 90% | Passes the nominal run |
| Flight | 50/52 | 90% | Passes all nine requirements and the configured budgets and gates |

Reserved CPU changes the antenna layout, launch panel angle, field of view, processing throughput and processing ceiling. [Exact edits](output/Engineering/reserved-changes.csv). Flight adds physical costs for the extra antenna, three-axis motion, advanced propagation, a position change for the thruster, timing paths, example calibration, and a synthetic navigation fault with exclusion. **Monitor only** flags 12 measurements without removing them. **Exclude** removes the 12 in this run. These counts come from the injected test.

Under **Mission → Audit** run 10, 5, 2 and 1 s with the additional 1-in-100 retention check. All three original designs preserve their decisions and delivery counts across the four resolutions. The largest battery-floor difference from the one-second runs is 0.146 percentage points or less. All sparse comparisons reproduce the original full-resolution decisions and metrics. Other metrics, including the clock percentile, can still vary with numerical resolution. Choose the quantities and tolerances relevant to your question.

[Resolution audit](output/Engineering/resolution-audit.csv) · [Flight and network trades](output/Engineering/systems-studies.csv) · [20 reference cases](output/Engineering/mission-comparison.csv)

## Share the ground network

Open [Shared stations](http://127.0.0.1:4173/?studio=meridian-network) and compare the three designs. The **Fleet · Members** and **Fleet · Checks** tables show the contribution and verification of each vehicle. **Fleet · Slots**, **Contention**, **Queue** and **Transfers** distinguish denied access from ground processing. The station allocation changes radio consumption, pointing, timing and recorder occupancy on the next intervals.

| Capacity at each site | On time across both spacecraft |
|---|---:|
| One channel and one ground processor, 2 Mbit/s | 74/105 |
| Two channels and two processors, 2 Mbit/s | 103/105 |
| One channel and one processor, 9 Mbit/s | 103/105 |

Both upgrades meet the nominal goal. Price bandwidth, add outage assumptions and vary capacity before choosing. The [replay study](output/Engineering/shared-terminals.csv) uses the original spacecraft design and fixed flight histories. See [fleet assumptions](ENGINEERING-FLEET.md).

## Challenge the nominal result

Import [paired uncertainty](output/Engineering/meridian-uncertainty.json) and select **Compare designs**. Seed 51 produces 32 paired draws per design with compliance required. The reference passes 0 of 32. Reserved CPU passes 27 of 32, or 84.375%, with an approximate 95% Wilson interval of 68.25% to 93.14%. Its mean on-time delivery is 91.05%. The study requires 100% of trials to pass, so neither design qualifies. These small simulated populations illustrate sensitivity to the chosen input distributions.

[Trial data](output/Engineering/paired-trials.csv) · [Decision summary](output/Engineering/paired-summary.csv) · [Sensitivity](output/Engineering/sensitivity.csv) · [Checkpoint and parallelism](ENGINEERING-BATCH.md)

### Follow-up on the five missed trials

[Interactive study](output/Meridian-Robustness/Meridian.html) · [Selected network](output/Meridian-Robustness/meridian-selected.json) · [Full study bundle](output/Meridian-Robustness.zip)

Two long gaps between station contacts left insufficient time to process the captured products. Changing the simulated Arc 2 position to 37°S, 175°E recovered all 66 late deliveries over five failed trials. The selected design passed 32 of 32 original draws, then 2,048 of 2,048 fresh draws against 1,733 for the previous site. This is a design trade for the same four-hour orbit and request sequence. The original exercise is preserved above.

Under **Trade studies → Design search**, choose **Legacy** to reproduce historical draws. For fresh independent validation, use **SHA-256** with a new integer study seed. The study and clock seeds are stored with the project. Compare designs on the same drawn conditions within each pair.

## Reproduce the evidence

Studio runs the mission and comparisons in browser workers. The host supplies code, assets and data. Load the required modules and any model data before disconnecting. The development checks below run separately from the application.

```powershell
node --test tests/engineering*.test.mjs
node validation/engineering-fixtures.mjs
python -B validation/engineering-independent.py
python -B validation/engineering-signals-reference.py > .orbital-cache/engineering/signals-check.log
node validation/engineering-release.mjs
$env:ENGINEERING_RELEASE='1'
node tests/engineering.browser.mjs
./validation/engineering-package.ps1
```

The [independent report](validation/engineering-independent.json) covers 32 checks per case across 20 cases, 52,582 intervals, 1,040 requests and 3,488 transfer fragments. Python reconstructs the central-gravity orbit and selected balances using the achieved commands and environmental and observation histories. Maximum final position disagreement is below 0.06 mm for this numerical check. The advanced-trajectory regression compares restarted and continuous integrations with the same solver. Real mission accuracy, component calibration and end-to-end physical fidelity remain separate validation tasks.
