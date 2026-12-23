# Nebula Space Systems · From a live globe to mission analysis

The first screen is a live Earth. Start with a satellite, a place, or a question. An analysis result should take you back to the same Earth at the instant that explains it.

## Working today

The [Studio guide](STUDIO.md) covers the next set of engineering workflows, including the component graph, local automation, advanced orbit models, and arbitrary parameter studies. Begin with [Aurora in Studio](http://127.0.0.1:4173/?studio=aurora) for an executable example.

| Start with | Action | What to expect |
| --- | --- | --- |
| Earth | Open the root address | 3D globe, live clock, orbital groups, ECEF and ECI |
| An object | Tap a satellite or choose **Find** | Search by name or NORAD number, center it, fit the orbit, fly alongside, or analyze it |
| A location | Choose **Sky** | Select home, enter coordinates, use a device location where available, or pick a point in either projection |
| A launch site | Choose **Sites** | Browse and filter the directory, descend to a site in 3D, or choose **Sky here** |
| A map | Choose **2D Map** | Pan, zoom, filter, and see the selected ground track. **Layers** controls satellites, cloud imagery, lightning, and daylight. |
| A question | Choose **Analysis** and a satellite | Estimate access, sunlight, and time in shadow over 24 hours. **Try the ISS** provides a quick first run. |
| A result | Select a start time or **View on map** | Pause at peak elevation or at the middle of a lighting interval. Inspect the ground footprint at the current minimum elevation. **Live** returns to the present. |
| A project | Choose **Scenarios** under the title | Save a UTC window, pinned spacecraft, targets, analysis settings and camera in this browser. Click the clock to control playback. |
| A simulation | Choose **Design spacecraft** or **Sites → New mission** | Supply an ideal orbit, a TLE, an OMM or a series of TEME states. Follow the spacecraft in the same views as catalog objects. |
| A region | Choose **Scenarios → Try a constellation → Run coverage** | Inspect an area-weighted map, access windows, simultaneous availability, constraint losses and eclipse estimates. |
| A comparison | Pin one report, change a setting and run again | Select the first report as A. Inspect B minus A at shared locations and compare eclipse totals and longest outages. |

The active observer supplies the quick analysis target. A scenario has its own named points. Coordinates stay out of navigation links. The access CSV includes the active point. Full scenario and report exports can contain all private points and orbital states. The 3D and 2D views share a clock, satellite selection, catalog buffers, WebGL renderer, and imagery cache. The map is Earth-fixed. Switching back restores the 3D frame preference. The ride's small ground-track view remains independent.

### How to read an analysis

- A quick analysis samples the next 24 hours from the displayed instant. A scenario fixes the start and stop times. The panel shows its starting time in UTC. Recalculate to move the window. A target, mask or satellite change also starts a new run.
- SGP4 propagates the selected catalog elements. The worker samples every ten seconds, refines local extrema and solves the event boundaries. Times shown to a second indicate display precision. Orbit uncertainty grows as elements age.
- Access measures geometric elevation at a WGS84 observer above the selected minimum. The table gives peak elevation, range, local Sun elevation and spacecraft light at peak. The longest gap includes partial gaps at either end. The CSV also includes azimuth, the elements epoch and full timestamps.
- Lighting estimates the apparent overlap of the Earth and Sun seen from the spacecraft. The timeline distinguishes full sun, partial shadow and full eclipse. Both tables clip intervals at the window edges. The map and globe use real-world weather observations or their displayed fallback, even in an event preview.
- The cyan circle is the geometric visibility limit on a 6,371 km sphere. With elevation mask e, height h and Earth radius R, the angular radius is `acos(R cos(e) / (R + h)) − e`. Ground radius equals R times that angle. The covered surface fraction is the squared sine of half the angle. A satellite's altitude changes with time, so the circle and area change too.
- A line of sight alone does not establish image quality, instrument visibility, link availability, or naked-eye visibility. The quick model excludes terrain blockage, refraction, weather constraints and sensor pointing. Coverage adds a defined pointing law, half-cone and lighting filters. Visual models and animated body attitudes are separate from sensor calculations.

## Delivery status

Each stage connects a workflow from setup to visualization. Keep the plot unobstructed when tools are closed. New tools belong in a contextual panel beside the active view, with a compact sheet on phones. Keep global navigation for views and tasks that span multiple objects.

### 1. A connected explorer and first calculations · Implemented

The routes above, event previews, CSV tables and instantaneous geometric footprint make up this stage. The renderer uses one active world projection at a time. A separate cancelable worker owns the 24-hour analysis so switching objects cannot replace a newer result with an old one.

**Acceptance** Open the globe, find the ISS, select a target, inspect a pass, switch to the coverage map, ride alongside, and return. Verify a pass peak against the local sky chart, compare the exported times with the preview and check the antimeridian.

### 2. Reproducible scenarios and a timeline · Implemented

Add **New scenario**, **Save a copy**, and **Open**. Initially keep projects in IndexedDB with versioned JSON import and export. Each scenario owns a name, UTC start and stop, named ground points, satellites, constraints, and saved camera positions. Keep the user's default home separate from project targets. Provide an explicit choice to include private coordinates in an export.

Add a scrubber with pause, play, step, jump to UTC, and return to live. Show the selected satellite's contacts and light intervals along the same axis. Pin the exact source elements, time scale, frame convention, propagator version and run settings in every saved analysis. A newer feed can offer **Update elements** while the saved run keeps its original inputs.

**Acceptance** Reopening an exported scenario offline reproduces pass times within one displayed second. Scrubbing updates globe, map, sky and ride together. Opening a project never changes the saved home.

### 3. Custom spacecraft and launch visualization · Implemented

Add a satellite to a scenario using a supplied TLE/OMM, a supported ephemeris, or an idealized orbit at an epoch. Give it a name, model, color and attitude. Start with circular and elliptical presets, show units, and validate perigee, orbital period, frame and epoch. Keep synthetic IDs in a separate namespace. Use the same state-at-time interface across all views.

For a civil mission rehearsal, select a site, a date and a spacecraft. Show a clearly marked illustrative departure, a separate orbit insertion event, and the resulting satellite in the existing visualizations. Support recorded ascent ephemerides for faithful playback. Keep illustrative ascent outside quantitative access windows. Quantitative orbit studies begin at the defined insertion state.

**Acceptance** A test spacecraft appears at its supplied epoch, can be followed in both world views and the sky, and participates in access and lighting comparisons. Editing it never touches the live catalog. Validate simple cases against known orbital periods and reference ephemerides.

### 4. Constellations, sensors and regional coverage · Implemented

Support sets of spacecraft, target lists, polygons and optional gridded regions. Add observer height and masks, field of view, attitude, daylight and eclipse constraints individually. Show how each constraint removes time from a purely geometric pass.

Compute per-target contact time, first access, longest gap, revisit distribution and simultaneous availability. Aggregate overlapping intervals before reporting constellation coverage. Weight regions by cell area. Show coverage percentage versus time, revisit heatmaps, and worst-served areas with units, grid spacing and sample cadence visible. Clicking a cell should open the intervals and contributing spacecraft.

**Acceptance** Comparing two identical spacecraft doubles the simultaneous count while leaving the union of covered time unchanged. A single cell agrees with the point report. Results remain consistent at the poles and across longitude wrap. Report sensitivity to resolution and step size.

### 5. Compare and share studies · Implemented locally

Add A/B scenarios, a difference map, pinned runs, saved report definitions, and exports with provenance. Compare time in eclipse, longest blackout, and access to the same targets under common assumptions. Provide explicit missing-data indicators and distinguish observed, estimated, and simulated inputs. Keep local network hosting as the default. Add multi-user accounts, project permissions and remote compute only if collaboration requires them.

**Acceptance** Each chart leads to its source intervals. An exported report identifies all inputs, assumptions and calculation versions, and a second browser can reproduce the study.

### 6. Analysis objects, numerical propagation and scripting · Implemented locally

The [workbench guide](ANALYSIS.md) describes saved coverage definitions, references to stable spacecraft and target IDs, time subsets, configurable figures of merit, arithmetic expressions, thresholds, multi-case studies and the local JavaScript interface. Designed spacecraft accept altitude, Keplerian or Cartesian inputs. The numerical J2 and J2 + J3 models use the same state interface across the application. The [North Atlantic example](examples/ocean-trade.mjs) compares five sensor angles on a refined grid. The [scripting example](examples/analysis.mjs) combines user-defined time conditions.

## Verification and limits

The [application guide](README.md#try-a-mission-study) walks through the built-in Aurora constellation. The [scenario](output/Aurora-scenario.json) and its [reference report](output/Aurora-coverage.json) contain simulated orbits and three example points on the ocean. No personal observer is required.

- Scenario tests compare pass times after import without a catalog, check redaction and exercise the clock in the four views. Synthetic IDs stay separate from the catalog. Imported states use UTC, TEME km and km/s. The site departure is a visual transition. Only supplied ascent samples describe a recorded flight.
- The coverage worker supports up to 256 expanded assets and 512 named points. Use a global grid or one simple polygon with 3–256 vertices. Longitude edges take the shorter arc. Native grid density and work estimates trigger [advisory warnings](COVERAGE-SCALE.md).
- Named points and single cells use refined events. Larger grids offer event refinement at every center or midpoint sampling with a 5–600 second step. Each included center represents its entire spherical strip cell, including boundary cells. Short windows can be missed. A resolution check repeats the grid at another cadence and spacing. The two differences are sensitivity estimates. They do not define confidence intervals.
- Constraint rows show remaining union time and the decrease from the previous row in elevation, pointing, ground illumination and spacecraft light order. Revisit intervals use the gap between successive contacts. Longest gaps include both ends of the analysis window.
- Comparing coverage requires common UTC boundaries and complete spacecraft availability. A missing target, cell, or matching spacecraft is marked separately from zero access. Cells match on exact bounds, named points on coordinates and height, spacecraft on ID. Lighting is a geometric estimate. Supplied orbital states are interpolated as given. A catalog epoch does not establish trajectory accuracy.
- Selecting a report interval opens a temporary scenario at its midpoint. A gridded event uses the sampled interval and may differ from precise point analysis near a boundary. The timeline shows geometric visibility for the selected object. The report also applies the constellation, sensor and lighting constraints.
- A report carries its own inputs and outputs. Use **Reproduce** in another browser to rerun the calculation. The tested Chromium profiles matched all intervals and metrics. JSON storage is bounded by browser resources. For larger files use portable projects. Storage is local to the browser. Remote computation, shared accounts and collision or launch engineering are outside this release.

## Engineering priorities

- Keep display and computation independent. Render with interpolated samples, solve events from propagated states, and recheck boundaries against independent reference data before using results for decisions.
- Use stable object IDs, UTC timestamps, explicit frame transforms and named units at module boundaries. The current inertial view follows SGP4's TEME convention. Future ephemerides must declare their frame and time scale.
- Cache results by source revision, target, time range and constraints. Cancel superseded work. Bound concurrency and memory on phones. Add a worker pool or optional local batch service for regional studies only after measuring the workload.
- Keep hypotheses separate from observations. A weather overlay can illustrate current conditions. Historical or forecast cloud constraints require data for the actual analysis time.
- Maintain a regression suite for selection, time jumps, loading while panning, missed and grazing passes, persistent access, short penumbras, and coverage across projection boundaries. Include real-device touch and memory tests before release.
