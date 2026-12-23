# Nebula Space Systems

[Explore Earth](http://127.0.0.1:4173/) · [See the sky](http://127.0.0.1:4173/?view=sky) · [Create a mission](http://127.0.0.1:4173/?mode=analysis) · [Try Aurora](http://127.0.0.1:4173/?studio=aurora)

[Meridian flight](http://127.0.0.1:4173/?studio=meridian-flight) · [Shared stations](http://127.0.0.1:4173/?studio=meridian-network) · [Reference](http://127.0.0.1:4173/?studio=integrated) · [Mission engineering guide](MISSION-ENGINEERING.md) · [Twelve-phase checklist](MERIDIAN-SYSTEMS.md)

Nebula Space Systems started as moving wall art showing the satellites above one house. It now lets you look up at an actual pass, follow a satellite around the world and design a hypothetical mission to see what it could accomplish. Its two workspaces answer different questions. Live Explorer estimates what is happening now. Studio runs an experiment whose inputs you can save and repeat.

To get oriented in the app, open the [interactive Studio guide](http://127.0.0.1:4173/?studio=aurora&tool=guide). Press **Ctrl+K** to find an object or command by name. The **?** in a tool header opens the related guide.

## What you see in Live Explorer

Choose a location and open **Sky**. The rim is the horizon and the center is straight up. Longer trails mean faster apparent motion. A dot above the horizon can be in shadow, too dim to see, obscured by a building or hidden by weather. Sunlight and elevation alone cannot tell you whether you will see it with your eyes.

Select an object on the globe, inspect its orbit, open the ground track or fly alongside. In **ECEF** the camera stays fixed to Earth and the path shows motion relative to the rotating surface. In **ECI** the camera keeps an inertial direction and Earth turns underneath. Try a geostationary satellite at accelerated speed. Its Earth-fixed path should be small while its inertial path circles the planet.

| Layer | Where the picture comes from | What to watch for |
| --- | --- | --- |
| Catalog | Public orbital elements from the Above Us mirror and CelesTrak, merged by epoch. The host checks hourly for publication changes and alerts connected browsers. SGP4 includes the deep-space branch for long periods. | Positions between updates are predictions. Some objects lack public elements. A maneuver, drag or stale elements can move a satellite away from the predicted position. |
| Earth and spacecraft | Three.js draws imagery, terrain, sunlight, city lights, atmosphere, spacecraft and site models. Selected models have articulated panels. | The camera is simulated. Model scale, attitude, terrain detail, brightness and cloud opacity have artistic or physical approximations. TLEs contain no pointing telemetry. |
| Clouds | The browser combines regional satellite scans, estimates coverage from infrared contrast and matches patterns across images. It estimates drift toward now, capped at an hour. | Check scan age and fallback status. New cloud formation, rain and dissipation cannot be reconstructed reliably from motion alone. Accelerated drift illustrates transport. |
| Lightning | Recent GOES-18 and GOES-19 detections over the Americas and adjacent oceans, displayed with about 75 seconds of delay. | These are flash locations with simulated glow. Coverage is regional. A blank region may have no observations. Accelerating orbit time does not accelerate the feed. |

The [viewer guide](README.md) explains feeds, controls, cache behavior and the display assumptions.

## How Studio works

A scenario has its own UTC epoch, start and stop, clock, objects, calculations and views. Choose **Insert** to add spacecraft, sites, instruments and other objects. Select an object to inspect it, double-click for its properties and examine **Dependencies** before changing it. A calculation can use the result of another calculation. A report, map and study can share the same definition.

For example, put a camera on a satellite and ask how often an image can reach a customer within 30 minutes.

1. **Orbit and geometry** determine where the spacecraft is, what is above its horizon, when it is in sunlight and when it can reach a station.
2. **Instrument and operating constraints** determine when the camera can point, settle and expose. The coverage definition specifies an area or locations and the assets to examine.
3. **Scheduling and delivery** account for competing work, storage, energy, transfer time, station availability and deadlines under the configured rules.
4. **Figures of merit** answer distinct questions such as how many locations were seen, how long the worst gap was and what fraction received a product on time. Click an event to inspect the scene at that time.
5. **Parameter studies** vary designs, check limits and compare objectives. Repeat with a finer grid and refined events before trusting a ranking.

In the [Tidewatch fleet study](http://127.0.0.1:4173/?studio=tidewatch-fleet-study), three simulated spacecraft and two terminals covered 48 hours. On a 0.5° grid with refined events, **100%** of the test area had a viewing opportunity, **84.98%** was photographed and **48.62%** was delivered on time. Two alternative designs reached **90.93%**. The same baseline with a coarse 60-second time step gave **35.68%** on-time delivery. Short events changed the schedule. [Study evidence](STK-PARITY-STATUS.md)

## What can be modeled

| Area | Available tools | Important limits |
| --- | --- | --- |
| [Orbits](FORCES.md) | Pinned TLE or OMM records, designed Keplerian or Cartesian states, imported histories, two-body, J2, J3 and advanced numerical propagation. Configurable gravity through EGM96 48 × 48, drag, solar pressure, Sun, Moon and Earth orientation. | Each model needs compatible initial conditions. Drag, orientation and solar inputs can be assumed or dated. Advanced propagation costs more and is most practical for small fleets. |
| [Mission sequence](MISSION-SEQUENCE.md) | Maneuvers, fuel, events, pointing histories, access, eclipses and instrument fields of view. | A geometric opportunity is only a candidate. Check actual pointing and operating rules. A prescribed maneuver is not operational flight guidance. |
| [Spacecraft systems](SPACECRAFT-SYSTEMS.md) | Simulated attitude response, wheel limits, electrical generation, battery state and aging, thermal exchange, thrust, mass and environmental loads. | Simplified components and selected operating profiles. A commanded systems burn estimates the effects on the spacecraft. To change the actual orbit, add a maneuver to the mission sequence. |
| [Coverage](COVERAGE-ASSETS.md) and [delivery](DELIVERY.md) | Grids, regions, multiple assets, simultaneous access rules, interval logic, collection, station contacts and delivery. | Resolution and scheduling policy matter. A greedy schedule or a finite set of trials cannot establish the global optimum. |
| [Radio](RF-SYSTEM.md) | [Sable](http://127.0.0.1:4173/?studio=sable-system) and [Kestrel](http://127.0.0.1:4173/?studio=kestrel) simulate signals, antennas, propagation loss, noise, interference, delay, Doppler, receiver constraints, uncertainty and trade studies. | Synthetic sources and observations. No real traffic capture or decoding. Accuracy needs calibrated equipment and environment inputs. Rendered clouds do not supply RF liquid-water measurements. |
| [Analysis Workbench](STUDIO.md) | Compose quantities, formulas, vectors, conditions and time intervals. Build reports, maps, charts, reusable tools and studies. Inspect inputs, plot distributions and export results. [Scripting](PYTHON.md) supports repeatable automation. | The GUI can combine supported operations. A new physical law, a missing data provider or an arbitrary numerical solver may still require code. A scalar needs a spatial definition to become a meaningful map. |

## Four ways to explore the same experiment

- Open the [Aurora quantity explorer](http://127.0.0.1:4173/?studio=aurora&tool=explore). Select **Array generation**, find the output in watts and choose **Set Y**. Set **Display** to Histogram and run. Switch to a time history to see when the array stops producing power. Under **Use quantity** create a threshold event and pin it to the timeline. **Properties** and **Connections** show where the values came from.
- In [Spacecraft systems](http://127.0.0.1:4173/?studio=systems), run the 95-minute example. Its battery reached 58.774% charge at the lowest point. Halving the integration step and orbit spacing changed that result to 58.776%. This checks numerical sensitivity. Actual battery performance still depends on the hardware model.
- Use [Separate windows](http://127.0.0.1:4173/?studio=aurora&tool=monitors) to place a map or report on another display. [Window controls and limits](SEPARATE-WINDOWS.md) explain clock synchronization, browser restrictions and how to return a view. Save panel placements under [Workspace layouts](http://127.0.0.1:4173/?studio=aurora&tool=workspaces).
- Use [Scenario templates](http://127.0.0.1:4173/?studio=aurora&tool=templates) for an editable starting point, **Freeze report** for a fixed set of samples, and **Save view** in the explorer for a chart that follows the current inputs when recomputed. These serve different purposes. A stored chart definition can give different numbers after an edit.

## How accurate is it?

**Matching another solver** tests implementation. In [19 matched cases](validation/ADVANCED.md), the largest sampled inertial position difference from Orekit was 11.27 mm. Both programs were given closely matched models and inputs. They can agree while both miss the real satellite.

**Matching a spacecraft** tests prediction. A [historical campaign](validation/FORECAST.md) compared 66 starts on 16 spacecraft to precise orbit products. These are median three-dimensional position errors for selected groups, with unusually good initial states and no updates during each arc.

| Example | 1 day | 3 days | 7 days |
| --- | ---: | ---: | ---: |
| Swarm A | 627 m | 6.30 km | 26.99 km |
| Sentinel-1A, 2024 | 68 m | 1.42 km | 4.20 km |
| GPS IIF | 3.56 m | 13.7 m | 31.9 m |
| Galileo FOC | 8.96 m | 32.7 m | 244 m |

Different spacecraft and dates have different drag, maneuvers and modeling errors. These figures cannot be applied to live catalog positions. The validation dashboard replays frozen references locally. Its tolerances apply to the cases tested. Measured forecast errors are displayed separately from pass/fail checks.

Try a [reference replay](http://127.0.0.1:4173/?studio=aurora&tool=validation). The [dashboard guide](VALIDATION-DASHBOARD.md) covers the 11 groups and the difference between a check with a tolerance and a measured error. Automatic checks are opt-in and depend on keeping Studio open. For your own orbit, use **Analysis → Orbit comparison & estimation** with an independent trajectory. Use **Accuracy & convergence** to check resolution sensitivity.

## Where the work happens

The default application cache is in the project `.orbital-cache` directory. A Node host supplies the application, feeds, imagery, weather processing and cached reference files to the home network. The browser runs interactive mission calculations, workers and rendering. Selected computations have WebAssembly or GPU acceleration. Hardware, object count, grid spacing and time steps determine practical speed. Offline reference generation and optional scripts are distinct from running a study in the GUI.

Run the [device benchmark](http://127.0.0.1:4173/?studio=aurora&tool=compute) to compare the available engines. The [recorded coverage tests](COMPUTE.md) ran about three times faster with WebAssembly on this computer. Extra workers helped refined searches but slowed the simpler sampled workload. The GPU can screen candidates. The final contact checks still use double precision.

Use the same browser profile and address for saved work. Browser storage is separate for localhost and the LAN address, even on the same computer. Clearing site data can remove projects. Keep [file backups](PROJECT-LIBRARY.md). The [export controls](STUDIO-EXPORT.md) cover data and format settings. A full scenario can include sensitive coordinates, names and histories. Review the export scope before sharing.

## How far to trust a result

Use the app to learn, compare designs, reproduce analyses and identify assumptions worth testing. For a consequential decision, save the exact inputs, check their epochs, refine time and grid resolution, vary uncertain parameters and compare against independent observations or a second tool. There has been no direct licensed STK acceptance campaign. Flight operations, collision avoidance, precise navigation and safety decisions require additional validation and operational data.

The [engineering checklist](STUDIO-ENGINEERING-CHECKLIST.md) tracks current implementation and verification. The [earlier acceptance record](STK-PARITY-STATUS.md) distinguishes completed examples from open research and engineering work.
