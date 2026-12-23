# Nebula Space Systems visualization program

**Software acceptance recorded for all seven phases.** The [acceptance matrix](output/Graphics-manager/ACCEPTANCE.md) links the original requirements to projects, GUI workflows, measurements, tests and known limits. Physical hardware stress testing remains deferred at the user's request. The 16 items under Foundation and gates are the release checklist. The chronological notes below retain earlier results and proposed follow-ups separately.

## Baseline and research

Reviewed [the viewer guide](VIEWER-GRAPHICS.md), workspace normalization and commands, Studio properties and desk, per-frame camera code, marker pools and instanced shaders, main and comparison tracks, and the existing capture and test workflows. The current display editor handles marker streaks, clipped single-object trace spans, layer switches and anchored text. window-display.browser.mjs covers those controls. The selected trail still uses a fixed 384-step orbital lattice in 3D and a 180-slot half track on the map. Workbench-style markers use a separate path from catalog points. Comparison views draw their own subset of graphics. Text lives in DOM overlays.

Design references from the current Ansys help
- [Attributes](https://help.agi.com/stk/Content/stk/2DGraphicsAttributes.htm) and [global attributes](https://help.agi.com/stk/Content/stk/2DGraphicsGlobalAttributes.htm) motivate explicit inheritance, individual overrides and visibility controls.
- [Pass, route and trajectory graphics](https://help.agi.com/stk/content/stk/gfx_leadRes.htm) motivates independent lead and trail choices, including time and orbit spans.
- [Vector graphics](https://help.agi.com/stk/Content/vo/vectors.htm) and [Vector Geometry Tool](https://help.agi.com/stk/content/stk/vgTool.htm) motivate frame-aware components, independent display scales, angles and planes.
- [Data display](https://help.agi.com/stk/content/vo/datadisplay.htm) and [movie workflow](https://help.agi.com/stk/content/training/L1_MoviesVDFs.htm) motivate shared annotations for exploration and repeatable presentations. These are design references. No numerical or feature parity is inferred.

## Foundation and gates

Keep pure configuration, validation and evaluation separate from DOM controls and rendering. Store authored intent only, reuse existing stable object IDs, and share style resolution across Studio, scripts and renderers. Sample all content at the displayed simulation instant. Keep live preferences independent of projects. Each stage requires GUI and command routes, a saved-project round trip, error cases, browser screenshots, performance evidence where relevant and documentation. Re-run prior gates after dependencies change.

### 1 · Graphics manager — prerequisite for all subsequent authoring

- [x] Dockable searchable manager covering scene layers and object visibility, scenario defaults, constellation/group styles, bulk selection, object and window overrides, reusable named presets. Preview edits and show effective sources, resets and conflicts. Cancel must leave the project unchanged. Undo/redo and reload must reproduce applied changes. [Tern acceptance evidence](output/Graphics-manager/VALIDATION.md#marker-inheritance-and-competing-rules).
- [x] Resolve each style property independently in a documented order. Handle overlapping groups, changing membership, missing references, deletion and copies. Test 2D vs 3D, two equal-projection windows, small vs instanced fleets, label-off and always-hidden objects, and scenario import hashes. GUI and script must produce equivalent styles. [Marker rendering and selection](output/Graphics-manager/VALIDATION.md#marker-rendering-and-selection).
- [x] Benchmark a realistic multi-thousand-member fleet. Avoid one HTML control per satellite and avoid per-frame full membership scans. Include Live style management without contaminating Studio. [Browser fleet timing](output/Graphics-manager/VALIDATION.md#browser-fleet-timing). This covers browser-side propagation, instancing and label work. Sustained graphics hardware testing remains separate.

### 2 · Propagated paths — depends on 1

- [x] Reusable path sets for multiple individual objects or groups, independent time and revolution extents, finite/ascent arcs, ECI/ECEF and ground coordinates. Page work by time, use adaptive projected-error sampling with a visible tolerance, cache by dynamics/frame/revision, provide estimates, cancellation and partial progress. Reject discontinuity bridges. [Evidence](output/Graphics-manager/ACCEPTANCE.md#2-orbit-graphics).
- [x] Independent strokes, dashes, gradients, opacity, fading, projections, orbital planes, nodes, apsides, burns and event highlighting. Test date line, poles, depth and horizon occlusion, backward seeks, eccentric orbits, finite insertion and maneuver boundaries. Compare timestamps and points with direct propagation and independent references. Target under 1 px at the default tolerance outside discontinuities. [Evidence](output/Graphics-manager/ACCEPTANCE.md#2-orbit-graphics).

### 3 · Data graphics — depends on 1 and shares samples with 2

- [x] Bind Workbench values, expressions, intervals, attributes and conditions to tint, size, opacity, visibility, orientation, labels, animation and path styles. Specify units, thresholds, domains, ramps, interpolation and explicit missing policies. Support reusable bindings and synchronized legends. [Evidence](output/Graphics-manager/ACCEPTANCE.md#3-data-driven-graphics).
- [x] Validate against report samples at start, boundaries and final time, on reverse playback and after dependency edits. Include invalid units and missing data. Measure sampling cost and avoid duplicate evaluations. [Evidence](output/Graphics-manager/ACCEPTANCE.md#3-data-driven-graphics).

### 4 · Geometry — depends on 1–3

- [x] Common scene primitives for body and reference axes, arbitrary vectors, velocity, acceleration, angular momentum, Sun/Moon directions, attitude, pointing, sensor volumes, antenna patterns, exclusions, planes, angles, distances, access links and custom geometry. Support explicit frames, origin, physical vs visual scale, labels, appearance, visibility and time validity. [Evidence](output/Graphics-manager/ACCEPTANCE.md#4-vector-and-geometry-graphics).
- [x] Compare positions, lengths and directions against independent frame/attitude fixtures. Test eclipse, horizon, seams, occultation, gimbal limits and singular inputs. Never confuse display scaling with physical geometry. [Evidence](output/Graphics-manager/ACCEPTANCE.md#4-vector-and-geometry-graphics).

### 5 · Annotations — depends on 1, 3 and 4

- [x] Free movement, resizing, snapping, alignment, object anchoring, leaders, collision handling, formatting, images, tables, legends, gauges, small plots and conditional styles. Preserve safe plain-text evaluation. Support keyboard editing and normalized positions. [Evidence](output/Graphics-manager/ACCEPTANCE.md#5-annotations).
- [x] Confirm clock agreement with reports in primary, comparison, resized, detached and mobile windows. Check edges, zooming, scrubbing, object disappearance and missing values. [Evidence](output/Graphics-manager/ACCEPTANCE.md#5-annotations).

### 6 · Presentation — depends on 2–5

- [x] Compose full frames with layers, labels, legends and overlays. Offer resolution, transparent backgrounds where supported, aspect, frame rate, time step and interval, camera sequences, keyframes, transitions, playlists and export presets. Estimate resources and support cancel and recovery. Encode locally with explicit codec fallbacks. [Evidence](output/Graphics-manager/ACCEPTANCE.md#6-presentation-and-export).
- [x] Decode exported images and animations. Check pixel dimensions, alpha, inclusion, frame count, exact first and last epochs, camera poses, reverse playback, cancellation and restoration of the interactive scene. [Evidence](output/Graphics-manager/ACCEPTANCE.md#6-presentation-and-export).

### 7 · Integration and acceptance — ongoing through 1–6

- [x] Track applicability across live, scenario, globe, map, ride, sky, comparison and detached windows. Document meaningful differences. Verify the command catalog, scripting examples, browser-only computation, project migrations and home-network files. [Evidence](output/Graphics-manager/ACCEPTANCE.md#7-integration-and-validation).
- [x] Build diverse missions through the GUI from scratch covering LEO constellation, GEO, HEO, Earth observation, navigation, access, attitude and moving platforms. Inspect screenshots and movies, correct defects and preserve examples and evidence. [Evidence](output/Graphics-manager/ACCEPTANCE.md#7-integration-and-validation).
- [x] Record machine, browser, viewport, workload, timing distributions, memory, batching and cache metrics for baseline and revised builds. Run unit and browser regressions. Deliver a final acceptance matrix and current STK gap assessment. [Evidence](output/Graphics-manager/ACCEPTANCE.md#7-integration-and-validation).

## Release verification

The final pass closed four demonstrated gaps in the original requirements. Restored image annotations wait for readiness before capture, a compact Live layout keeps navigation clear of the satellite ID, an ignition at the last time page boundary remains visible, and a one-sided acceleration guide estimates the direction at the requested epoch. The [final results](output/Graphics-manager/ACCEPTANCE.md#reproducing-the-checks) cover 228 passing checks, three serial GUI replays and both installed service addresses. Use [the evidence checker](validation/graphics_acceptance.py) to verify the saved records. See [scope differences](output/Graphics-manager/ACCEPTANCE.md#remaining-differences-from-stk) for interpretation.

## Progress

These historical entries preserve what was known at each step. An unchecked line below records a proposed follow-up at that time. Some were subsequently exercised and others go beyond the original seven phases or require deferred hardware. They are not counted as completed tests.

- Initial inspection and design references recorded. Phases 1 and 2 have working implementations with partial acceptance.
- [x] Dockable Studio manager, named linked presets, property-wise class/group and per-window inheritance, source preview, bulk object changes, layer search and reset. Preview uses a marker sample and object list. The scene changes on Apply. Live has local orbit-band colors, size and synchronized legend.
- [x] tests/graphics-manager.browser.mjs passed cancel, apply, undo/redo, linked edits, override reset and five-shell 4,480 spacecraft scenario with 1,584 selected and 32 DOM rows. First run at 1440 × 880 measured 121 ms to open, 235 ms to select and edit and 224 ms to apply, including automation overhead. See [draft](output/Graphics-manager/draft.png), [docked](output/Graphics-manager/dock.png) and [latest benchmark](output/Graphics-manager/benchmark.json).
- [x] Multiple sources, paged adaptive sampling, time or nominal revolution extents, colors, strokes, gradients, fade, ECI/ECEF, maps and ground traces, plane guides, drop lines, node/apsis and maneuver symbols. tests/graphics-paths.browser.mjs rendered [Live](output/Graphics-manager/live-paths.png), [Studio globe](output/Graphics-manager/globe-paths.png) and [Studio map](output/Graphics-manager/map-paths.png) using synthetic data. tests/graphics-paths.test.mjs compared an interpolated 366-vertex path with direct SGP4 at three fractional points per segment. Peak deviation 0.4993 pixels at 1,600 px per Earth radius for one eccentric orbit. Independent ephemeris validation remains open.
- [x] 107 unit regressions passed in output/Graphics-manager/checks.tap including import fixtures. Re-run after further edits.
- [ ] More work on copy/remap, individual Live catalog overrides, search across all graphics properties, very large simultaneous path workloads, paused comparison refinement, event interval highlights and extreme camera distances. Confirm independent references, mobile and live installation before final acceptance.

### Second implementation pass

- [x] Multiple ordered Workbench effects per marker with unit conversion, range mapping, missing-data handling, conditional styling, orientation arrows, animation and copy. Studio style browser test compares a label with the station report and combines it with an opacity effect. Scripting uses the same workspace schema.
- [x] Geometry cards for named frames and axes, built-in and Workbench vectors, angle and length measurements, cones and planes, condition gates and instrument pinning. The paths GUI workflow adds LVLH and vector geometry. Device-specific rendering, exclusions and custom shapes need deeper verification.
- [x] Draggable and keyboard-adjustable text and widgets with percentage positioning, width, snapping, avoidance, leaders, object pinning and changing ink. See [gauge](output/Graphics-manager/live-gauge.png) and [table](output/Graphics-manager/studio-widgets.png). The trend widget records displayed samples. It cannot reconstruct an unsampled time history.
- [x] Client PNG, transparent annotation passes, WebM with frame stepping, local VP8 encoding, cancellation, playback restoration, script streaming and per-keyframe easing. [PNG](output/Graphics-manager/globe.png), [WebM](output/Graphics-manager/aurora.webm) and [decoded frame](output/Graphics-manager/movie-frame.png). Browser checked dimensions, seeking and changed pixels over 48 frames at 12 fps. Additional map framing work in progress.
- [x] tests/graphics-paths.test.mjs exercised the actual adaptive renderer against 388 stored Orekit 13.1.9 TEME positions from four day-long low Earth orbit studies. Peak direct vertex error 0.0000118 m against a 0.001 m threshold. Peak interpolated error 0.308 px against 0.51 px at 1,600 pixels per Earth radius. The fixture checks agreement between matched orbit models, not forecast accuracy. tests/attitude-orekit.test.mjs passed 36 fixtures across LEO, GEO and HEO. These comparisons use recorded datasets and do not require Java.
- [x] GUI scenario tests from blank projects passed for coverage-constellation, coastal-mission, moving-platform, engineering-scenario and mission-rendezvous. See individual logs in output/Graphics-manager. Additional mission and display tests in progress.
- [ ] Close remaining gaps in interval highlighting and trace caching, Live personalization, custom geometry, export framing, full layer composition, ride, sky and comparisons. Test remaining workflows before final acceptance. No claim of complete STK parity.

### Integration and memory safety

**Do not resume high-load browser or hardware benchmarks on this computer.** The user reported two crashes. Keep verification lightweight and serial. Use the small controlled tests described in [the safety record](output/Graphics-manager/VALIDATION.md). The presence of a Windows memory guard does not establish that GPU-intensive tests are safe. Keep the incomplete bulk trace benchmark open for independent, isolated hardware.

- [x] Added Live overrides by satellite ID, Workbench event boundary highlighting and optional path inheritance from the bound marker. Short interval and styling tests pass. Added a custom frame-relative polyline editor.
- [x] Built and exported the [Northern relay](output/Graphics-manager/Northern-relay.json) HEO example with two-body propagation, 600 × 39,600 km altitudes and 63.4° inclination. The [fitted orbit](output/Graphics-manager/heo-globe.png) and [four-revolution map](output/Graphics-manager/heo-map.png) exercise apsides, nodes and layer controls.
- [x] Rendered a [ride](output/Graphics-manager/ride.png) with readouts and a [sky view](output/Graphics-manager/sky.png) with a clock and object count. Browser tests exercised Live view switching, a sky reverse-time movie and a Studio WebM. These artifacts precede the final memory safeguards.
- [x] Introduced incremental paused path rendering, per-view cache accounting, streamed curve chunks, capture preflight and direct file writing. The small controlled unit suites passed 22 checks including cache eviction, cancellation, stream backpressure and Orekit reference positions. The Windows job guard covers the new graphics browser tests and desktop fleet rendering. The home server was restored separately under its own guard. 37 served files on each local address matched disk.
- [ ] Verify the final GUI file picker, paused comparison behavior, event legends and export composition on an isolated graphics test system. The 1,584 simultaneous path run was interrupted. The earlier 4,480-marker measurement does not validate this workload. Cross-window parity and acceptance of all seven phases are still open.

### Scalar paths and presentation follow-up

- [x] Added named scalar and native physical path color sources, signed scales, unit conversion, discrete and continuous ramps, missing-sample handling, interval precedence, project round trips and scripting. A per-vertex cache token expires with the data source. The viewer accounts for additional vertex data in the existing page budget.
- [x] Added paged legends with shared scale stops, view-local visibility and clipped export. Marker controls in the main Studio legend open the data editor. Added ground geometry, site markers, targeting pin and selection ring to the export compositor. Floating panel avoidance now includes docked panels. Reversed mini-plots accumulate samples in playback order. The view registry includes readout source, token, condition and attachment dependencies.
- [x] The five guarded suites passed 28 checks. The control and compositor tests exercise actual functions using bounded stand-ins for the DOM and canvas. The two local HTTP endpoints each matched 38 installed files.
- [ ] On an isolated graphics system, inspect the latest GUI, gradient wrapping across the date line, event colors and missing data in both projections, and exported pixels at normal and high DPI. Check stacked legends, reverse playback, launch site clustering, detached windows, image layers, geometry occlusion and camera sequences. Earlier screenshots predate these edits. Keep the hardware stress benchmark off the user's machine.

### Earth equipment, exclusion zones and comparison time

- [x] Added shared WGS84 footprint calculations for authored sensor layers. The viewer uses the Workbench boresight, rectangular corners, elliptical and custom profiles, body obstructions, slant limit and elevation mask. The old range to the tracked target could truncate valid rays. Ground arcs now follow the reference ellipsoid.
- [x] Added projection of RF gain contours onto maps, independent comparison antenna meshes, time conditions for equipment and shared service windows for relay chains. Contour processing uses packed arrays and no longer truncates at 8,192 direction samples. Ordered relay windows merge with one cursor per path. An active window is found by binary search.
- [x] Exposed planned keep-in and keep-out zones by stable constraint UID. The graphics use realized body axes, planner references and signed clearance after reserve. Added per-window graphics controls and stored comparison time offsets, fixed instants, arbitrary positive refresh ceilings and camera changes during pause.
- [x] Built [Arc equipment](output/Graphics-manager/Arc-equipment.json) using [the command document](output/Graphics-manager/Arc-equipment.commands.json). Replayed from a blank three-minute scenario, validated both saved projections, and compared its equipment and attitude outputs. Six small guarded suites passed 40 checks. Both local HTTP addresses matched 42 installed files.
- [ ] Inspect each new control and dynamic overlay in a browser on isolated hardware. Compare Arc at 0, 60 and 120 seconds, including rotation while paused, a 30-second offset, detaching, restoring the saved project and overlay export. Verify map seams, polar and grazing views, dynamically slewed mounts, occluded labels, chain handovers and paths during capture. Check a noncircular measured RF pattern against independent contour samples. The new work does not close all seven acceptance gates.

### Presentation and comparison integration

- [x] Added per-view named capture presets, including copying saved poses, multiple shot ranges, forward and reverse simulation time, easing, camera holds, ordering and restoration of Studio window drafts. The automation bridge can enumerate comparisons and export by index. A frame iterator retains a plan proportional to shot count. All shots are range checked before writing a header. A canceled or failed encoder aborts the output stream.
- [x] Reused the shared comparison renderer and its projected geometry, with a separate export clock and pane-local overlay composition. Comparisons accept interactive panel movement and resize. Captures wait for progressive geometry. The projected map bounds used for output are updated during camera moves.
- [x] Scripted [Arc review](output/Graphics-manager/Arc-review.json) from [this command document](output/Graphics-manager/Arc-review.commands.json). Both project windows agree after import. The 122-frame timeline includes the requested stop for each shot. Frame planning, command validation, cancellation and simulated comparison export passed. The [validation record](output/Graphics-manager/VALIDATION.md) separates controller tests from visual checks.
- [ ] On an isolated graphics system inspect globe, map and ride transitions, ECI restoration, tracking and keyframe playback. Verify each preset after reload, direct streaming, cancel during a shot, detached-window exports, high-resolution and transparent passes, labels and weather. Compare the rendered frames at indices 0, 60, 61 and 121 of Arc review with the clocks 0, 120, 120 and 60 seconds. Check GPU buffer scaling when a comparison is smaller than its export. Keep full STK parity and bulk trace acceptance open.

### Class and group data effects

- [x] Added ordered class, group and individual marker effects per window. A shared driver can sample each member's altitude, latitude, longitude, speed and radial speed. Named Workbench drivers keep their original references by default. Optional conditions and intervals gate any effect, including outside intervals. The reference epoch and viewer clock can differ. Converted numeric limits follow the selected display unit. Previewing a draft evaluates only its visible rows and focused object.
- [x] Reused the stack for marker-driven paths, comparison clocks and surrounding markers during a Studio ride. A single canvas handles larger driven fleets. Labels use pooled controls with independent hit testing for the underlying heads. Fixed unwanted numeric suffixes with labels off. Keep bound records in catalog search, sky and ride selection. Skip just their duplicate worker-rendered heads.
- [x] Saved the [Survey fleet example](output/Graphics-manager/Survey-effects.json) and [command document](output/Graphics-manager/Survey-effects.commands.json). The controller, command, projection and sampling checks pass. See the [verification record](output/Graphics-manager/VALIDATION.md) and [guide](VIEWER-GRAPHICS.md).
- [ ] Verify the [three-vehicle browser workflow](tests/graphics-effects.browser.mjs) on isolated hardware, including screenshots, playback, undo/redo, labels and export. Compare main, comparison and detached panes. Verify frame time and memory with large driven groups separately. The sky still uses a separate styling model. Simultaneous substitution of multiple roles, GPU batching of dynamic heads and full cross-view parity remain open.

### Driven motion trails and comparison settings

- [x] Project instantaneous velocity using the marker's own state, map latitude scale, current camera and selected frame. Respect head visibility, ride exclusions and each window's display. Draw under pooled heads and reuse the path surface for small groups. No extra propagation, history arrays or WebGL contexts.
- [x] Expose the implemented comparison layers and short trail settings through the gear menu and `orbitalGraphics.styleComparison`. Support clock modes, refresh ceiling and display updates. Validate mutations before applying them. Keep small markers visible when omitting annotations from exports.
- [x] Verify map tangents against centered differences at multiple epochs in both time directions. Check the date line, poles, tilted camera, GEO ECI versus ECEF, pixel cap, fading, hidden objects, clean exports, invalid edits and paused redraws. [Test evidence](output/Graphics-manager/VALIDATION.md) and [usage](VIEWER-GRAPHICS.md).
- [ ] Inspect trail weight, seams, directional heads, overlay ordering and comparison layer controls in docked and detached windows on isolated graphics hardware. Repeat with a long path enabled, then export an unlabeled still and rewind through a frame switch. Profile the large driven fleet separately before drawing conclusions about throughput.

### Member-specific Workbench quantities

- [x] Add an optional input selector to marker effects, viewer-time gates and scalar path colors. Trace nested dependencies, preserve named inputs by default, validate roles, route through the browser evaluator, and expose the same option through the command schema. Use the actual endpoint, including access limits, with private calculation histories and a bounded interval cache.
- [x] Exercise the same checked expression in both directions across a fleet and two stations. Compare scalar values with direct geometry and a separately authored reference calculation. Test nested access, changed project inputs, hidden members, units, role validation, path vertex cache reuse, GUI control readback and command round trip.
- [x] Supply an [importable scenario](output/Graphics-manager/Survey-light-time.json), [replay commands](output/Graphics-manager/Survey-light-time.commands.json), [guide](VIEWER-GRAPHICS.md) and [validation record](output/Graphics-manager/VALIDATION.md).
- [ ] Inspect the updated browser workflow on isolated hardware, including label separation, per-member color scales, crowded legends and formula switching. Measure frame time with large groups and long derived histories. Simultaneous role substitutions and specialized linked results remain open.

### Individual event windows on group paths

- [x] Independent selectors for the Workbench path scalar and path event on 2D, 3D and comparison viewers. Preserve fixed named events. Expose highlight and filter modes, labels in the legend, command validation and saved settings. Treat unknown intervals separately from false conditions.
- [x] Reuse one client-side Workbench worker session per scenario revision. Transfer paired UTC endpoints, batch requests, coalesce shared queries, bound retained results and resume paused paths at the pending vehicle. Keep cached vertices independent of event buffers. Resolve a wrapped map gradient against the correct vehicle.
- [x] Compare [Survey passes](output/Graphics-manager/Survey-passes.json) against individual reports and an independent look-angle check at every crossing. Exercise the worker entry point, transfer and release, short events, filtering, map wrap, cache eviction, cancellation, settings and [command replay](output/Graphics-manager/Survey-passes.commands.json). [Checks and limits](output/Graphics-manager/VALIDATION.md).
- [ ] Run the extended three-vehicle browser test on isolated graphics hardware. Inspect the pink arcs in both projections and comparisons. Check output frames, event mode changes, overlapping legends and responsiveness for long event lists. Interrupting an active Workbench batch mid-solve remains open.

### Local sky comparison and canvas memory

- [x] Add Local sky to comparison and separate window creation, station selection, elevation masks, independent clock, keyboard-accessible settings, picking, motion streaks, Sun and Moon, projected group paths, readouts, saved projects and automation. Document geometric assumptions and the difference between observer settings and named analysis inputs. [Survey sky](output/Graphics-manager/Survey-sky.json) and [commands](output/Graphics-manager/Survey-sky.commands.json).
- [x] Check 45° crossings at two observers within 1 ms of a separate look-angle calculation. Check moving observer range rates, route gaps, cache separation on observer and mask changes, command replay, dependencies, editor round trips and simulated capture. [Evidence](output/Graphics-manager/VALIDATION.md).
- [x] Shrink canvas dimensions before growing the other axis, release closed comparison buffers, and test the intermediate size with scalar counters. Run tests serially under the Windows job limit. Keep dedicated hardware tests off this host.
- [ ] Inspect the sky on isolated graphics hardware, including detaching, selecting a moving observer, crowding, transparency, masks and recorded playback. Verify the extended browser test and exported pixels. Validate grazing passes against higher cadence references. Full GUI, performance and STK acceptance remain open.

### Movie recovery and safe service startup

- [x] Implement opt-in IndexedDB frame storage, atomic progress, partial export, resume from a saved recipe, direct streaming, range extraction, deletion, storage guidance and automation for the main viewer, sky and comparisons. Keep recovery consent out of saved drafts.
- [x] Exercise the encoding and editor flow with tiny simulated frames in an isolated JavaScript runtime. Interrupt a reverse shot, simulate a failed storage write, compare bytes after resumption, rebase an excerpt and reject input mismatches. [Evidence and limits](output/Graphics-manager/VALIDATION.md).
- [x] Check that the deferred home service waits for stable free physical and commit memory with a simulated clock. Keep the existing job limit and shutdown reserve. No repeated restart attempts.
- [ ] Recheck installed files on both addresses after the home service is listening. Rerun guarded Node suites when memory allows. Run the extended interruption and decode test on isolated graphics hardware. Check IndexedDB persistence over a browser restart, quotas, multiple tabs, detached panes, UI controls, overlay continuity and recording formats. Camera, rendering and playback validation remain open.

### Time-sampled Studio plots

- [x] Provide moving and full-scenario time axes, percent ahead, display unit conversion, configurable minimum cadence, automatic or fixed vertical limits and current-value cursor. Preserve playback-only histories. Use the Studio field and spacecraft sampling interfaces, with independent local sky positions.
- [x] Retain a rolling sample grid sized by display width and reuse overlapping values. Yield between evaluations across panels. Keep annotated captures pending until sampling finishes. Include [Survey timeline](output/Graphics-manager/Survey-timeline.json), its [command file](output/Graphics-manager/Survey-timeline.commands.json) and [isolated checks](output/Graphics-manager/VALIDATION.md).
- [x] Share native samples between matching plots in one viewer, rotate which provider gets the next calculation, alternate between moving cursors and missing curve points, and release inactive plot grids. Verified with a simulated budget and a mock overlay. Full browser timing remains open.
- [x] Run the six guarded graphics module suites and check Survey timeline delays against direct range divided by light speed. Inspect the two stations at different masks and clocks in compact Chromium.
- [ ] Check missing data, sampling progress, high DPI and resumed movie curve pixels. Measure slow providers and many plots competing for the shared time budget.

### Compact renderer and comparison layout · 19 December 2026

- [x] Add an opt-in browser-only Earth memory setting with a URL override and scripting. Check invalid values, unavailable storage, saving through View settings and the active renderer. Preserve automatic desktop defaults.
- [x] Repair legend color mapping and transient unavailable path providers on project replacement. Separate progress, equipment, comparison footer and data legend areas. Check for overlapping legend rows and footer collisions.
- [x] Run the three-vehicle workflow in two isolated browser jobs. Inspect path pixels on the globe and map, change event mode, test selection, station and clock changes, cancel and resume a short movie and decode the WebM. [Validation](output/Graphics-manager/VALIDATION.md#compact-browser-verification).
- [x] Verify 18 installed modules and styles against both home-service addresses under the server watchdog.
- [x] Add per-window label spacing and collision settings to Studio and comparisons, with project, GUI and command round trips. Share marker, instrument and link label placement. Check 5,000 synthetic candidates and real three-spacecraft views against anchored panels. Exercise forward and backward legend navigation across ten entries.
- [x] Repair leader rendering and verify dragged and resized Live gauges, Studio attached tables and moving mini-plots. Align docked stacks to cropped output and synchronize the Studio timeline when an export ends. Check the 48-frame Aurora movie, Live globe, transparent PNG, ride and reverse sky exports. [Evidence and limitations](output/Graphics-manager/VALIDATION.md#caption-layout-and-presentation).
- [x] Verify the fourth page of a multi-page legend in exported pixels. Exercise a detached sky window at 780 and 412 CSS pixels, pause and change simulated display scaling to 125%, switch stations, offset the clock, re-dock, and recover two independent settings drafts. [Evidence](output/Graphics-manager/VALIDATION.md#detached-comparison-windows).
- [x] Script opening and removing a map, globe, saved map and local sky. Validate camera updates, invalid settings, subsecond fixed epochs and draft protection in the browser.
- [ ] Check extremely tall single entries, real mixed-DPI monitors, mobile touch controls and independent large-fleet rendering. The compact tests do not close the full graphics acceptance items above.

### Event labels and return shots · 19 December 2026

- [x] Move node, apsis and burn captions out of cached path rasters. Reserve event symbols in label placement. Expose symbol radius, color and name, UTC, relative or hidden captions per path in the editor, project and command schema. Retain dots in clean output. Check pause, seek, paging and cancel in the unit suite.
- [x] Support numeric edits to movie camera endpoints, duplicate and return shots. Reverse cut and easing direction, including the 180° map tie. Test transitions, holds, and UTC rollover. Keep named presets in the project.
- [x] Build [Northern Relay](output/Graphics-manager/verification/Northern-relay.json) from scratch through the GUI, inspect the ECI globe path and four-revolution map, benchmark event times against analytic two-body geometry, and decode the two PNGs and all 48 frames of the saved two-shot preset. [Evidence](output/Graphics-manager/VALIDATION.md#northern-relay-and-return-shots).
- [x] Resume a partial sky movie after completely restarting an isolated Chromium process. Verify the saved frame prefix, reject an observer mismatch, use the GUI to finish and download the movie and decode every frame. [Restart validation](output/Graphics-manager/VALIDATION.md#movie-recovery-across-browser-restarts).
- [x] Preview any movie frame directly. Check shot boundaries, a reverse move, the clock, overlays and restored camera state. Compare direct PNG previews with decoded WebM frames in compact globe and ride runs with explicit quaternion edits. Exercise frame 100,000,005 without rendering a prefix.
- [x] Build a moving observer in the GUI. Check local sky crossings at a nonzero elevation limit, clipped passes, a missing route section, date line motion, detached preview and full-size PNG. Reserve the Sun, Moon and grid captions. [Evidence](output/Graphics-manager/VALIDATION.md#frame-previews-and-moving-sky-observers).
- [x] Add a nearby event inspector to the primary Earth viewer and comparisons. Inspect adjacent descending nodes, use Shift-click at apoapsis near a spacecraft, pause either the main clock or one detached window and compare the saved JSON to the query. Keep summary storage bounded by projected cells. A complete chronological event table is outside this inspector.
- [x] Test short grazing passes across four step sizes against millisecond scans at three elevations. Detect paired crossings independently of projected curvature, use split-time rotation for sky paths and markers, retain the 2 ms and 0.000001° regression thresholds. [Evidence](output/Graphics-manager/VALIDATION.md#orbit-event-inspection-and-grazing-passes).
- [x] Give shared path highlights a dedicated scheduled worker. Stop on final consumer cancellation, clear stale batches and refuse export until paths resume. Check dispatch, termination, slot release, repeat requests and detached pane recovery. [Evidence](output/Graphics-manager/VALIDATION.md#path-cancellation-and-recovery).
- [ ] Check physically separate devices and a long-running study alongside many concurrent graphics panes. Verify cancellation latency once the worker is well into a large solve, resource history after repeated idle evictions and contention with interactive jobs. Use isolated hardware for stress tests.

### Portable display presets and search · 19 December 2026

- [x] Save selected display sections locally, import and export JSON, undo the last load, reject duplicates and incompatible source roles. Preserve unrelated settings, layer switches specific to other projections, observer, clock, camera and pending output settings. Test browser reload, source replacement, append and selective load.
- [x] Allow reusable settings in Studio commands, Live controls and comparison scripts. Verify a detached sky clock and two crossed spacecraft references in a globe and map GUI workflow. Search settings by title, key and selected vehicle across collapsed sections. [Instructions](VIEWER-GRAPHICS.md#display-presets) and [validation](output/Graphics-manager/VALIDATION.md#display-presets-and-property-search).
- [x] Assess portability of separate Studio marker rules and binding stacks across projects. The marker theme workflow below transfers these separately. A display preset does not bundle Workbench definitions. Large-fleet and physical hardware acceptance remain separate.

### Marker themes and explanation · 19 December 2026

- [x] Transfer marker defaults, linked rules, object overrides and ordered effect stacks across projects and windows with typed ID remapping, source units, selective import and append. Compare behavior before and after Cancel, Apply, Undo, Redo, conflict handling and project serialization.
- [x] Inspect marker drivers, time, units, conditions, inputs and missing-data behavior in Studio and via script. Jump from the preview to a group or object effect. Check last-writer and cumulative properties and distinguish visibility settings from actual line of sight.
- [x] Reproduce a label lost under a readout, keep its true anchor, add panel callouts and a reach setting, check placement at zero and 90 CSS pixels, and exercise scaled canvas drawing. [Guide](VIEWER-GRAPHICS.md#move-marker-styles-and-effects-between-missions) and [evidence](output/Graphics-manager/VALIDATION.md#marker-themes-effect-inspection-and-readout-callouts).
- [x] Verify the label fallback in a detached comparison and decoded movie. Improve ambiguous name handling and identify duplicate choices before import.
- [ ] Exercise graph changes during long-lived edits, including replacement of a component under its old ID. Benchmark large sets of independently driven effects on suitable hardware. Full cross-view and stress acceptance remain open.

### Independent comparison graphics · 19 December 2026

- [x] Share object overrides and ordered effect editors across Studio and comparison settings, including detached windows. Preview at the proposed pane clock, check cancel and failed commit isolation, preserve a detached sky draft through docking and verify the saved map project.
- [x] Expose marker edits and inspection through the comparison API. Verify a fixed fractional-second instant on new map, globe, copied map and sky projections, inherited size effects, script resets and invalid units.
- [x] Test an ambiguous destination among 105 same-name locations, find the fourth page, apply by ID and verify the first station stayed unchanged. Test simultaneous duplicate choices and corrected mapping. [Guide](VIEWER-GRAPHICS.md#independent-comparison-markers) and [checks](output/Graphics-manager/VALIDATION.md#independent-comparison-markers).
- [ ] Verify mixed-DPI monitors on appropriate hardware, parallel long-running panes, and recovery of a comparison movie with these edits after restarting the browser.

### Multiple calculation inputs and export layout · 19 December 2026

- [x] Resolve multiple explicit Workbench endpoints in one pass. Keep existing single-member settings compatible. Support fixed substitutions and dynamic members for marker effects and their gates, independent path colors and worker event windows, readout text and plots. Carry mapping IDs through command schemas, inspector traces, dependency tracking, themes, display presets and duplication.
- [x] Author a two-terminal example with the GUI and compare its saved settings with an independently executed command document. Verify shared and copied role IDs. Test incompatible destinations and absent selections. Check worker intervals against rebuilt reports and threshold crossings against direct look angles at one millisecond on either side.
- [x] Keep plots of the same scalar with different inputs separate. Compare 1,320 cursor and curve samples, including selection changes and rewind, to geometric light time with a target error below 1e-7 ms. Verify the saved project after opening it in a fresh browser.
- [x] Make export placement independent of the visible Studio sidebars. Offer frame, viewer and automatic layouts. Inspect the 1425 × 915 PNG at a 4% margin. [Workflow](VIEWER-GRAPHICS.md#compare-multiple-endpoints-with-one-calculation) and [results](output/Graphics-manager/VALIDATION.md#survey-east-and-export-margins).
- [x] Check West and East mappings in a detached sky movie and in ride mode. Test narrow and portrait outputs and crowded docked panels. See the layout evidence below.
- [x] Test changing the selected attachment during playback. Compare the current mapped scalar and leader with the selected spacecraft on successive moving frames. Reload the saved example.
- [ ] Test sustained large-group load on a suitable machine. Per-occurrence substitutions inside a single formula and recomputation of specialist result sets remain separate gaps.

### Docked panels and chart resolution · 19 December 2026

- [x] Reproduce overprinted panels in a portrait map crop. Preserve non-conflicting anchors and give each view an overlap switch, center preference and adjustable gap. Use the fitted bounds when placing map labels. Include fields in display presets and command schemas. [Guide](VIEWER-GRAPHICS.md#fitting-charts-and-legends).
- [x] Test 20 sizes with all six anchors, reversed creation order, custom margins and both center preferences. Check visibility between the Studio sidebars in ride mode. Change a panel gap in the GUI and resize a detached sky pane through wide, narrow and vertically crowded sizes.
- [x] Render plot text and curves at output resolution without advancing the histories. Check direct UTC draws, PNG pixels, four decoded reverse video frames, restored clocks, portrait exports and a resized six-panel preview. [Evidence](output/Graphics-manager/VALIDATION.md#docked-panels-and-chart-resolution).
- [ ] Validate touch input and panel legibility on physical small displays when hardware testing resumes. Test visibility changes, multilingual text and the interaction with paginated legends while resizing during playback.

### Floating cards and playback · 19 December 2026

- [x] Fit free and object-attached cards around repositioned docks in the output coordinate system. Offer independent automatic, viewer and frame choices in the GUI, command schema, presets and capture API. Omit cropped attachments in frame mode and use the resulting leader paths for caption placement. Compare with an exhaustive placement search in 200 generated layouts.
- [x] Create a free clock, two fixed attachments and two charts in the GUI. Check a portrait map crop, four movie frames, card bounds, leader endpoints, decoded pixels and restoration of workspace geometry. Test cancel, keyboard focus, move and resize on an attached card. Verify Live persistence separately.
- [x] Apply a selection and station substitution to a gauge through the editor. Compare 16 playback readings against range at the displayed UTC and keep leader error below 0.1 CSS pixel. Preserve the continuous clock while aligning moving Studio Earth frames to integer milliseconds. Check saved and reloaded settings. [Guide](VIEWER-GRAPHICS.md#floating-readouts) and [evidence](output/Graphics-manager/VALIDATION.md#floating-cards-and-moving-attachments).
- [ ] Check off-frame re-entry and horizon occultation during 3D camera cuts, moving sky attachments through a mask crossing, drag cancellation during live time reversal, and contention between many concurrent cards. Crowded layouts now have per-card fallback rules.

## Workbench-driven geometry and comparison rendering

- [x] Share the marker effect evaluator with the Studio Earth geometry compositor. Support ordered scalar, event and gate effects, units, missing values, input substitutions, legends, presets, dependency tracking, command validation and inspection in independent windows. Preserve geometric endpoints, status warnings, instrument gain colors and existing projects without effects.
- [x] Create a link through the GUI. Duplicate and reorder four effects, compare against direct range divided by light speed at both ends of the scenario, seek backward, reopen in a fresh browser and check a fixed-time globe alongside the map. Require exact color and less than 0.0001 error in normalized opacity and CSS stroke width for every movie frame. [Guide](VIEWER-GRAPHICS.md#data-effects-for-geometry) and [results](output/Graphics-manager/VALIDATION.md#workbench-driven-geometry-and-comparison-rendering).
- [x] Check sensors and relays on the map and repeat an antenna opacity change at fixed UTC on the globe. Verify geometry positions against the same overlays without effects. Check that a new origin resolves the original Workbench input slot and that invalid assignments fail during editing.
- [x] Remove the main canvas resolution ceiling from comparison exports using the existing WebGL context. Cover every output pixel. Compare four-pass renders of both projections with a single-pass reference. Require mean channel error below 3 levels on a 0–255 scale and below 4 levels near tile boundaries.
- [ ] Check fractional device scales, dense changing legends, multiple panes sharing the same antenna, and large exports under real GPU load. Address remaining limitations of crowded viewports.
- [x] Extend [direct outline editing](#interactive-outline-editing) to [direction, plane and cone handles](#guide-handles-and-frame-offsets).

### Geometry in Studio rides and observer comparisons

Depends on shared Workbench effects, physical hardware geometry, camera poses, observer routes, comparison clocks and caption layout. [Guide](VIEWER-GRAPHICS.md#geometry-in-ride-along-and-local-sky-views) · [Evidence](output/Graphics-manager/VALIDATION.md#ride-and-sky-geometry)

- [x] Make ride geometry opt-in. Validate physical camera and centered diagram modes, spacecraft ownership, span in km, visibility and saved view round trips. Exercise rotations, camera clipping and Earth blockage in graphics-paths and display inheritance in graphics-manager.
- [x] Add three different guides through the GUI. Keep the ride active when applying a span change. Check axis projection within 0.01 CSS px, camera rotation, both time endpoints, rewind, return to map and reopen the saved project in a fresh browser.
- [x] Project sky geometry at the observer's time, clip arcs that cross an elevation cone even when both ends are outside and suppress missing observer positions. Compare over 400 moving-observer samples with satellite.js to within 0.2 px.
- [x] Add and remove the last guide through the comparison editor. Test both sides of a 45° mask crossing 1 ms apart, an end-on link within 0.05 px, a detached sky export and at least 1 CSS px clearance between marker text and the ring. Verify an ENU outline and a Workbench-driven value.
- [x] Add optional model depth occlusion and verify unusual limb and near-tangent geometries in the globe and ride. See [spacecraft depth](#spacecraft-depth-and-earth-limb-clipping).
- [ ] Test very dense simultaneous outlines and hardware under separate memory-safe performance runs.

### Live geometry and data effects

Depends on the shared Studio primitive builder, Live TLE state, the observer's WGS84 position, ride pose, sky packet, display presets and caption layout. [User guide](VIEWER-GRAPHICS.md#live-vectors-and-geometry) · [Verification](output/Graphics-manager/VALIDATION.md#live-geometry-and-data-effects)

- [x] Reuse one selected state per frame for axes, vectors, angles, links, planes, cones and polylines in Live. Compare live ECEF endpoints against direct satellite.js within 0.1 mm. Reject invalid origins, frames and units. Replace the selected orbit on TLE refresh even at the same catalog ID.
- [x] Inspect selection changes through the GUI and script. Check globe, map, ride, sky, reload and portable presets. Use the displayed ride attitude for the model frame, verify Sun alignment within 0.03° for Lark in solar mode, and reject historical model pose queries.
- [x] Add observer and orbital scalars and events, gates, effects, units, legends, preset remapping and inspector output. Compare range, delay, azimuth or elevation and geometric horizon at 580 sampled times including rewind. Require range-rate agreement within 0.5 m/s of a centered position difference for the test orbit.
- [x] Make a sky link through the GUI and render 50 seconds backward. Require all 21 positions within 0.05 CSS px and the caption inside the sky circle. Decode the output and require link and text ink in every frame. Verify existing Studio and Live preset workflows.

### Live catalog pins and path positions

Depends on catalog worker records, per-view display storage, the adaptive path renderer, Live geometry and portable presets. [Instructions](VIEWER-GRAPHICS.md#pin-spacecraft-in-live) · [Evidence](output/Graphics-manager/VALIDATION.md#catalog-pins-and-current-position)

- [x] Search for or paste IDs, pin concurrent paths, edit explicit group membership, prevent deletion while referenced, connect two spacecraft and change selection. Verify both links and four members after moving the settings to the map and reloading the globe.
- [x] Coalesce duplicate targets and request at most 256 records per worker message. Exercise 3,073 synthetic IDs in 13 batches. Keep the old published frame through refresh. Verify cancellation before a delayed reply, stale reply suppression, retry, missing elements and export rejection.
- [x] Carry referenced groups in presets. Verify conflict handling and remap to a saved Live group via GUI and Studio group via script. Check sky links after deselection.
- [x] Make current position markers optional with selectable name, ID, radius and color. Require error below 0.001 px on the wrapped map in forward and reverse time. Keep event picking separate. Verify captions in PNG output.
- [ ] Measure full rendering with large groups and improve time slicing as necessary. The worker lookup test measures record delivery only. Dynamic catalog queries, Studio calculation graphs in Live, general in-scene geometry handles and high-load phase gates remain open.

### Live sky pass graphics

Depends on the shared sky projection, SGP4 records, page cache, pin and preset editors, event inspector, annotation layout and presentation compositor. [Example](VIEWER-GRAPHICS.md#plot-a-pass-in-the-live-sky) · [Validation](output/Graphics-manager/VALIDATION.md#live-sky-pass-graphics)

- [x] Open Sky graphics, pin a two-member group, configure both time directions, change the tracked selection, inspect a crossing, pause, cancel and resume paths, and load a reusable path preset. Expose live status, event snapshots, settings and export to scripts.
- [x] Draw and style the elevation ring. Keep the number field, filter, readout and path clipping in agreement. Verify four rise/set crossings at 0°, 7.25° and 15° within 2 ms of a separate root search. Check the clock at the visible millisecond.
- [x] Add elevation, slant range and one-way light time as native sky path quantities. Validate unit conversion, missing samples, cross-view rejection and control of the color ramp. Inspect elevation legend and labels on the rendered PNG.
- [x] Move the observer in place, from the original station to its antipode and back at one paused time. Require 4 → 0 → 4 events, no stale raster, matching clock, and bounded page retention in the unit replay. Stop fetching adjacent samples while paused.
- [x] Decode all 11 frames of a backward 240 s movie. Require the correct epochs, duration and measured dot within 1.5 pixels of the projected coordinates on the final fixture. Check cancellation and restoration separately from ongoing rendering.
- [ ] Extend reverse playback checks to sustained interaction, horizon-adjacent label crowding, more codecs and long movies. Track the occasional larger compressed-video centroid residual noted during development. Test simultaneous high-load panes and mixed DPI only when hardware testing resumes.

### Pinned spacecraft readouts

Depends on the catalog pin loader, shared geometry and observer calculations, Studio pose providers, trend scheduler and annotation compositor. [Example](VIEWER-GRAPHICS.md#pin-a-spacecraft-readout) · [Evidence](output/Graphics-manager/VALIDATION.md#pinned-spacecraft-readouts)

- [x] Keep the data spacecraft, attachment and selection independent. Verify the Live globe, map and sky with a three-vehicle fixture. Verify Studio globe and map preset remapping with two GEO vehicles. Track dependencies and reject invalid subjects.
- [x] Sample Live curves before and after the cursor with bounded caches. Test two subjects, three unit choices, observer and element changes, seeks and an empty selection. Require absolute differences under 1e-7 in each tested output unit.
- [x] Add Live text values, event visibility, accents, automatic ranges and the readouts snapshot API. Verify the displayed range and delay against direct look angles at the reported epoch.
- [x] Restore attached cards on the first high-resolution sky frame. Require over 50 distinctive ink pixels in the exported PNG and inspect the chart, text and leader.
- [ ] Exercise independent subjects on moving Studio sky observers, mission discontinuities and ride camera transitions. Check label packing near the rim under simultaneous plot refreshes. Retain the separate hardware test deferral.

### Live catalog group marker styling and isolation

Depends on the catalog worker, shared ID groups, editor, instance buffers and preset library. [Controls and script](VIEWER-GRAPHICS.md#style-a-live-group) · [Validation](output/Graphics-manager/VALIDATION.md#live-catalog-group-markers)

- [x] Collect all matching IDs across pages using name, orbit and type. Verify 36 matches in a 24-row pager. Confirm zero extra pinned element requests for styling alone.
- [x] Apply color, size and visibility independently. Test enabled and disabled rules, later rules, individual overrides, group membership changes and reused buffers. Inspect the effective source of each property by ID from the GUI and script.
- [x] Isolate a saved group, preserve selection and independent graphics, and check marker counts, band filters, picking and GPU attributes. Confirm both colors on two projections and the complete disappearance of the excluded marker color on a map export.
- [x] Persist and restore a rule stack. Test independent projection settings, selective preset loading, name conflicts, remapping, reset and missing references. Recheck Studio and Live preset workflows.
- [x] Time a 6,400-record search and 4,800-member assignment in a guarded process. Distinguish this from a large-fleet rendering benchmark.
- [x] Investigate the 41 px reverse-movie residual with the retained file. Require matching presentation times and all 11 frame centers within 1.5 pixels in two decoding paths.
- [x] Add optional catalog tracking with preview, retry and stable group membership throughout a recording. See [Following the Live catalog](#following-the-live-catalog).
- [x] Extend Live marker rule controls to the sky and ride. See [Live sky and ride markers](#live-sky-and-ride-markers).
- [ ] Measure sustained rendering of a large fleet and repeat the movie checks in other browsers when hardware testing resumes.

### Following the Live catalog

Depends on client catalog lookup, saved groups, independent display settings, marker rules and the recording revision check. See [instructions](VIEWER-GRAPHICS.md#follow-catalog-updates) and [validation evidence](output/Graphics-manager/VALIDATION.md#automatic-live-group-membership).

- [x] Keep existing groups fixed by default. Preview sorted additions and removals by ID before replacing a group. Combine name or NORAD search with type, orbit, owner and purpose. Discard a preview without altering the saved result.
- [x] Resolve equivalent searches once, ignore obsolete responses and preserve previous members through a failed update. Distinguish an empty match from a failed catalog request. Allow retry, repopulation and a return to fixed membership.
- [x] Update saved path groups and the open editor together on Earth and sky. Check globe marker isolation, independent map settings, preset transfer and browser reload.
- [x] Verify five uninterrupted frames with two updates during capture. Apply only the latest pending revision on release. Test cancellation and refuse recovery against a changed catalog even with identical member IDs.
- [ ] Check the complete notification path during a real provider change. Test recovery after a browser restart with a retained historical catalog. Recheck the editor with several simultaneously changing groups.

### Live sky and ride markers

Depends on the saved group and preset APIs, sky sampling and interpolation, catalog worker transfers, ride rendering and the export compositor. [User guide](VIEWER-GRAPHICS.md#sky-and-ride-markers) · [Tests and images](output/Graphics-manager/VALIDATION.md#live-sky-and-ride-markers)

- [x] Provide the same group rule stack, isolation filter and individual overrides on the Live sky and ride as on Earth. Address a hidden object by number, edit an existing override and reset. Keep independent preferences. Carry the originating projection's color mode with its catalog preset and check sky to globe transfer.
- [x] Apply visibility before selecting a sky subject or assembling trails. Verify a hidden selected object, automatic replacement, empty group, elevation filter and both exact samples and interpolated worker packets.
- [x] Compare WebGL 2 and Canvas 2D sky PNGs. Require more than 50 pink pixels and more than 30 mint pixels before hiding. Require zero pink and more than 30 mint afterward. Preserve the individual override.
- [x] Carry the ride IDs, orbit classes and trail offsets in typed buffers. Exercise all-empty and variable-length trails, reordered IDs, hidden heads, reset, changing buffer use and no extra style upload on an unchanged frame. Exclude the host model's duplicate marker.
- [x] Exercise the ride editor and catalog preset in a browser with a three-dimensional formation. Require over 100 more magenta pixels with the group enabled and fewer than 10 with it hidden. Inspect the frame and preserve the host model.
- [ ] Test camera sweeps across limb crossings and color changes in high-speed ride movies. Check GPU point-size limits, low-power hardware and long-lived sessions when hardware testing resumes. Studio and its comparisons still have their own object and Workbench styling model.

### Spacecraft depth and Earth limb clipping

Depends on per-guide settings, the vehicle render pass, the perspective projector and export compositor. [Controls](VIEWER-GRAPHICS.md#hide-behind-spacecraft) · [Evidence](output/Graphics-manager/VALIDATION.md#spacecraft-depth-and-earth-limb-clipping)

- [x] Let Live and Studio users hide individual guide strokes behind the vehicle in Actual positions. Preserve default overlays, centered diagrams, labels and existing files. Verify through the property editor, script inspection, preset round trip and saved Studio project.
- [x] Compare scene and transparent tiled renders against the analytic front surface of a box. Require endpoints within one pixel for a crossing stroke and for near and distant hidden strokes. Preserve the foreground stroke.
- [x] Clip both visible portions of a chord around WGS84. Require less than 0.0001 px endpoint error on three camera distances, both directions and near-tangencies. Check independent strokes in the globe, ride and depth batch.
- [x] Check a Studio diagram and perspective guides together through camera rotation, changes in scale and time, rewind and reopening. Verify no central guide pixels remain in the Live scene or transparent export while exposed portions remain visible.
- [x] Check seven presented WebM frames against the simulation clock, with exposed strokes and a clear center in every frame.
- [ ] Evaluate dense overlays, mixed display scaling and long camera sweeps on physical GPUs when hardware testing resumes. Characterize the cost of the extra transparent-export pass at large output sizes.

### Interactive outline editing

Depends on frame evaluation in Live and Studio, independent projection and time per window, the perspective guide renderer, display presets and Studio window drafts. [Controls and script](VIEWER-GRAPHICS.md#edit-points-in-the-scene) · [Validation](output/Graphics-manager/VALIDATION.md#interactive-outline-editing)

- [x] Edit a blank or pre-existing polyline directly in the displayed scene. Select, drag, nudge, snap, insert, delete and enter exact offsets. Keep reversible point operations in the draft, with cancel and a separate Studio apply step. Preserve unrelated layers when returning to the Live popover.
- [x] Use the same local frame as the displayed geometry, including the ride model. Check depth under rotated cameras, diagram zoom, map height across longitude wrap and sky range under a mask. Require reprojection error below 0.00001 px in numerical tests.
- [x] Offer explicit WGS84 surface arcs for Earth-centered ECEF outlines. Keep existing free-space segments unchanged. Check ellipsoid heights, nearly antipodal arcs and invalid inputs. Require less than 4 px between samples on a nearly 180° equatorial arc on a 1200 px map.
- [x] Observe handle movement within 2 px of pointer displacement in Live globe, map, ride, ride diagram and sky, Studio map, comparison globe and sky, and a detached sky. Confirm cancel, apply, script edits, saved presets, Studio export and reopen. Verify at least 220 colored stroke pixels in both transparent Earth exports.
- [ ] Test long outlines and camera motion under load, physical touch and simultaneous mixed-DPI displays. Terrain-following distances still require a separate elevation model and sampling controls.

### Guide handles and frame offsets

Depends on the outline editor, per-window projection, source evaluation, Workbench effects and display transfer. [Controls and script](VIEWER-GRAPHICS.md#edit-directions-and-guide-dimensions) · [Validation](output/Graphics-manager/VALIDATION.md#guide-handles-and-frame-offsets)

- [x] Aim vectors, triads, cones, planes and independent angle arms. Provide local numeric rotations and a composable scripting operation. Keep the triad right-handed and compare ECEF endpoints against independent axis-angle application to within 1e-8 km across time and rewind.
- [x] Lock length, resize plane radii and cone half-angles, isolate the draft, reset aim and undo. Test reachable projected displacements below 0.00001 px on globe, map, diagram and sky. Check browser aim within 1.5 px and undo within 1 px.
- [x] Preserve a moving Workbench normal, remap its ID in presets, use native angular ranges for new bindings and recover the changing radius after Studio project export and reload. Check independent comparison edits, model and diagram rides, sky, display presets and transparent exports.
- [x] Add [time-varying rotation and aperture bindings](#time-varying-guide-angles) with units, limits, fallbacks and export checks.
- [ ] Verify interaction on physical touch displays and mixed-DPI hardware when hardware testing resumes.

### Time-varying guide angles

Depends on frame offsets, geometry effects, unit conversion, window clocks and deterministic presentation capture. [Controls and example](VIEWER-GRAPHICS.md#drive-guide-orientation-and-cone-angle) · [Validation](output/Graphics-manager/VALIDATION.md#time-varying-guide-angles)

- [x] Support multiple ordered turns on normalized local axes, the independent second arm of an angle, and a scalar cone half-angle. Verify static offsets, gated turns, reversed outputs, missing data, units, invalid configurations, scenario reload, presets and inspection of contributions.
- [x] Compare moving frame directions and the cone edge with independently applied rotations within 1e-9 radians. Check Studio input and mapped outputs within 0.001° at each of 31 sample times using a separate look-angle calculation.
- [x] Exercise the Studio and Live ride editors, signed output limits, custom axes, conversion to radians, direct angle matching, linear and smooth interpolation, legends and transparent exports. Preserve fixed comparison time while the primary moves. Require repeatable color counts and centroids on rewind in the same layout.
- [x] Fix capture immediately after adding a comparison. Decode 31 distinct movie frames, each with at least 80 matching guide pixels, and verify duration within 2 ms. Check style restoration after export.
- [x] Extend point-in-time inspection to [unsaved guides](#guide-inspection) and exercise moving platform and named-frame turns across observer changes.
- [ ] Compare long, multi-shot movies under sustained load when hardware testing resumes.

### Guide inspection

Depends on shared style resolution, geometry evaluation, per-window clocks, route validity and API validation. [Instructions and example](VIEWER-GRAPHICS.md#inspect-a-guide-before-applying-it) · [Evidence](output/Graphics-manager/VALIDATION.md#guide-inspection)

- [x] Inspect an individual draft in the settings form and through the script API. Keep installed geometry and playback intact. Show the current result, individual values, writes, replacements, fallback choices and gate status. Return to the selected editor row after closing the inspector.
- [x] Preview an independent UTC instant, including the pending fixed and offset clocks of a comparison. Preserve millisecond boundaries. Reject invalid dates, unresolved drivers and invalid cone limits. Clear old values and disable export on failure.
- [x] Download JSON and replay the settings at the sampled time. Verify identical output fields and ECEF strokes for a Studio window, a sky comparison, a Live ride and a narrow Live sky layout. Confirm missing data fallback and distinguish an unavailable gate from a false gate.
- [x] Check platform vectors and a Workbench tracking frame across a date-line crossing. Verify angular direction residual under 1e-8 in unit-vector distance, no geometry during the route outage and correct behavior at both edges. Check an unsaved observer switch separately from the applied window.
- [ ] Exercise the inspector in a long-lived detached window during changes to the project graph. Physical touch and sustained multi-window load remain deferred.

### Equipment inspection

Depends on evaluated beam and mount settings, event intervals, the shared gain evaluator, active window clocks and browser worker accounting. [User guide](VIEWER-GRAPHICS.md#inspect-equipment-and-service) · [Evidence](output/Graphics-manager/VALIDATION.md#equipment-inspection)

- [x] Separate style status, field membership, line of sight and service status for a draft. Check the orbital sensor axis against WGS84 to 1 cm, export the current sample and reproduce it through the script API.
- [x] Reuse cached service windows and start missing calculations on request. Cancel a browser solve, verify the cache remains empty, retry, then sample the exclusive end. A two-hop pass must draw two legs with a zero minimum duration and none with a four-minute minimum over a three-minute interval.
- [x] Show principal cuts, keyboard navigation, adjustable span and 361 data rows per CSV. Compare dish peak to within 1e-9 dB of the analytic gain, verify each signed direction for asymmetric measured data and check projection and position at a separate globe clock.
- [ ] Exercise obstructions and gimbal state transitions and cancellation across detached windows during project edits. Multi-route handovers are tracked below.

### Route and condition timelines

Depends on Workbench events, priority route selection, the inspector, per-view settings and independent clocks. [Instructions](VIEWER-GRAPHICS.md#follow-a-handover-or-a-visibility-condition) · [Evidence](output/Graphics-manager/VALIDATION.md#route-and-condition-timelines)

- [x] Plot active, inactive and unknown intervals without treating gaps as failures. Compare the segments to direct point queries in both directions. Keep filtered guide samples at the scenario event step. Exercise an interval shorter than the historical ten-second cadence.
- [x] Expose qualified service and the guide's Show when gate separately in the GUI and scripting API. Navigate exact start and end instants, check results at one millisecond before the switch and on the boundary and compare exported UTC and route fields. Reuse computed intervals when scrubbing.
- [x] Show RF margin, signal qualification and per-hop constraints on three alternative routes. Verify priority handovers with a failed first candidate. Edit the route colors and labels in the GUI, round-trip saved settings, test color effect precedence and check actual map and globe strokes at different clocks.
- [x] Keep the five docked controls reachable at 220 CSS pixels, verify resume and pause against a linked view, then test detached and re-docked comparisons in isolated runs.
- [ ] Cover multi-hop RF handovers during unknown ephemeris intervals, mixed display scaling and project edits during a running solve. Measure timeline memory and CSV creation on very large interval sets when hardware testing resumes.

### Crowded readouts and leaders

Depends on condition sampling, floating panel placement, projection, frame capture and comparison clocks. [User guide](VIEWER-GRAPHICS.md#prioritize-readouts-in-a-crowded-view) · [Validation](output/Graphics-manager/VALIDATION.md#crowded-readouts-and-leaders)

- [x] Let users choose overlap, hide or shrink with a readable floor. Respect fixed cards, priority and condition changes. Verify tie order, minimum scale and recovery at larger sizes. Return crowding and scale information from scripts. Preserve defaults, command validation and portable preset remapping.
- [x] Wait for a comparison paint after a script changes its clock. Check visible state and time at each transition, a millisecond beforehand and on reverse seeks. Exercise abort handling. Keep the immediate snapshot available.
- [x] Configure leader color, pattern, width and opacity. Compare solid, dashed, dotted and invisible lines in decoded PNGs and verify placement of a moving attachment across a portrait movie.
- [x] Resize a chart vertically and horizontally. Verify keyboard and pointer changes, Escape rollback, independent comparison sizing, retained export detail and bounded canvas height for an oversized setting.
- [x] Compare an output frame refit with the viewer placement and check that an omitted card returns in the wider frame. Decode the downlink movie around both scheduled handovers. Preserve native RF margin labels while rejecting incompatible units.
- [ ] Exercise concurrent moving cards with conflicting priorities at scale, non-integer display scaling across monitors, and physical touch once hardware testing resumes.

### Horizon crossings and parked cards

Depends on the projection, sky mask, collision solver and shot compositor. [Guide](VIEWER-GRAPHICS.md#follow-an-object-beyond-the-horizon) · [Validation](output/Graphics-manager/VALIDATION.md#horizon-crossings-and-parked-cards)

- [x] Preserve hidden-card defaults. Add a separate position for parked cards, a status token, two leader endpoints and independent position tracking for hidden comparison markers. Save and reload through Studio, scripting and presets.
- [x] Check overlapping attachments across the tangent in both directions. Verify the two visibility policies, cancel an in-progress drag at a camera cut and edit the fallback without changing the marker offset.
- [x] Check masks above and below the target elevation without changing its telemetry. Verify cropped export can hide or park an attachment and removes the leader.
- [x] Decode all frames of primary and comparison camera sequences. Check leader visibility against an independent moving sight line and restore the initial clock. Demonstrate reusing sampled plots when a card returns from parking.
- [ ] Check parked cards across a live handoff from sky to ride with pinned subjects, a detached window changing projection, and long ephemeris gaps.

### Ellipsoidal surface surveys

Depends on the surface vertex editor, ECEF geometry, projection seam handling, the local GeographicLib module and guide inspector. [Guide](VIEWER-GRAPHICS.md#measure-surface-geodesics) · [Validation](output/Graphics-manager/VALIDATION.md#ellipsoidal-surface-surveys)

- [x] Keep existing surface arcs as the default. Opt into WGS84 shortest legs, degree or ECEF entry, midpoint insertion, undo, route length, perimeter and signed area. Reject ambiguous antipodes and preserve invalid drafts while switching tools.
- [x] Check forward, midpoint and reverse positions within 0.1 mm against independent ellipsoid integration and octant area within 0.000001 km² of an analytic reference. Avoid horizontal strokes at pole crossings.
- [x] Restore the outline through a saved Studio project, compare globe and map geometry and export labels. Exercise Live, presets, scripts, an inspector JSON download and every CSV row on a three-page example.
- [x] Test in-place vertex changes and measure cached versus fresh path construction. Verify both local and LAN module hashes.
- [ ] Check moving cameras on long, dense routes with graphics hardware and assess terrain-aware sampling separately.

### Time marks on propagated paths

Depends on time-paged sampling, the path event inspector, shared caption placement and the display preset schema. [Guide](VIEWER-GRAPHICS.md#time-marks-on-a-propagated-path) · [Evidence](output/Graphics-manager/VALIDATION.md#orbital-time-marks)

- [x] Provide independent per-path intervals, major divisions, UTC origin, color, radius, optional major-only drop lines, clock formats and precision through GUI and scripts. Keep previous paths unchanged until enabled.
- [x] Insert exact propagated vertices, align overlapping pages and share coincident vertices with solved maneuvers. Check negative indices, a 173 ms origin change, gated intervals, missing values, observer outages and reverse seeks. Confirm dense marks keep counts on a smaller map.
- [x] Build a two-body eccentric mission in Studio. Compare every mark's radius across its first revolution with an independent Kepler solve to within 5 m. Validate moving-site slant ranges to 1 m.
- [x] Export and reopen the project, inspect a crowded point, seek to a fractional second, save a display preset and decode an annotated image. Verify Live relative time updates, projection independence and reload.
- [ ] Exercise dense marks during comparison and sky movie playback, marker crowding at changing viewport scales and long spans on a suitable machine. The hit list retains screen summaries. A complete table of every orbit sample remains separate.

### Marker inheritance and competing rules

Depends on marker resolution, graphics presets, the command catalog and the saved and comparison window models. [Guide](VIEWER-GRAPHICS.md#find-competing-marker-rules) · [GUI and regression evidence](output/Graphics-manager/VALIDATION.md#marker-inheritance-and-competing-rules)

- [x] Trace model, scenario, linked preset, direct rule, object, projection and window assignments in order. Report competing values only within the same priority. Check matching values, differing scopes, a superseded winner and direct rule overrides.
- [x] Support object defaults across windows and independent resets through the GUI and scripting. Verify changing one inspector property preserves untouched inheritance and projection overrides. Open a specific object's style history from Properties without discarding an existing manager draft.
- [x] Create a twelve-spacecraft constellation in the GUI. Test overlapping groups, selection outside filters, source navigation, rule ordering, preset changes, bulk resets, scenario defaults, docking, search, layer gating, transaction reversal and a fresh project import.
- [x] Compare every imported history to the standalone API. Export all six competing values in a three-object draft and verify separate saved and comparison results. Compare conflict scan timing with per-object histories on 4,096 compact records plus a location.
- [ ] Exercise cancellation during larger conflict exports, physical small displays, changing memberships across multiple active panes and optional scene-wide draft rendering. Continue the independent large-fleet and hardware gates.

### Studio marker rendering and browser fleet timing

Depends on the style resolver, the shared globe and map instance buffers, caption layout, comparison panes and the PNG compositor. [User guide](VIEWER-GRAPHICS.md#select-a-spacecraft-without-a-label) · [Rendered checks](output/Graphics-manager/VALIDATION.md#marker-rendering-and-selection) · [CPU and DOM benchmark](output/Graphics-manager/VALIDATION.md#browser-fleet-timing)

- [x] Use one static disk with optional caption controls. Match positions and visibility in both projections, with and without labels, at 12 and 198 satellites. Keep clean and transparent export centers within 0.8 px at the reference size. Verify a hidden control object and compare the graphics digest after GUI export and reimport.
- [x] Respect the scaled disk hit area in the primary globe, map and comparison. Test a 15 px offset, an unlabeled context menu and a 19 px comparison offset with two maps active. Copy, edit and remove one spacecraft without changing the original in either of two saved globe windows.
- [x] Run the five-shell browser benchmark. Maintain 4,480 instances and fewer than 10% as many caption controls with names enabled, then no controls with names off. Test index reuse, changed instance order and visibility filters. Rerun Live groups, detached comparison and the seven guarded unit suites.
- [ ] Test sustained rendering and memory on other hardware when hardware checks resume. Measure high-DPI texture upload cost while panning, verify very large marker edges at the limb and test crowded scenes during rapid camera changes. Comparison geography is covered separately in [Pelican](#pelican-2d-map-linework).

### Petrel polar paths and horizon clipping

Depends on the path page sampler, instance-independent trajectory model, observer and event caches, window editor and shared rendering API. [Guide](VIEWER-GRAPHICS.md#estimate-path-work) · [Validation and downloadable scenario](output/Graphics-manager/VALIDATION.md#petrel-polar-paths-and-horizon-clipping)

- [x] Meet the 0.65 px projected path target in the reference perspective test for ECI, ECEF and ground. Check both limb crossings within 0.02 px and test clipped projection lines with occulted endpoints.
- [x] Split past and future at the simulation instant on reversed seeks. Reproduce and remove the false half-map stroke at both poles. Create a polar mission through the GUI, export both views and inspect the results.
- [x] React to replacement group membership, preserve unaffected pages on recoloring and single-orbit revisions, and expose page sampling, reuse and streaming in path status. Compare GUI and scripted preflight estimates. Test the cache warning without starting a stress run.
- [x] Verify date-line gradient alignment, near-tangent passes with two crossings inside one coarse interval, discontinuities at finite ascent and ephemeris joins, extreme zoom and independent comparison clocks. Extend stroke settings and measure the cost of repeated projection refinement. Keep the sustained full-fleet GPU test deferred. [Strait crossing evidence](output/Graphics-manager/VALIDATION.md#strait-crossing-custom-strokes-and-trajectory-continuity).

### Strait crossing, custom strokes and trajectory continuity

Depends on Petrel page reuse, the display preset and command schemas, Studio comparison frame notifications and the guarded browser fixture. [Editor and example script](VIEWER-GRAPHICS.md#style-orbit-strokes) · [Validation and benchmarks](output/Graphics-manager/VALIDATION.md#strait-crossing-custom-strokes-and-trajectory-continuity)

- [x] Expose custom dash pairs, offset, caps and a responsive preview. Reject invalid pairs. Keep preset and command round trips compatible. Check projected phase through color changes, fades, wrapping and streamed pages at 1× and 2×. Reopen a GUI-authored scenario.
- [x] Check analytic two-crossing limb cases within 0.01 px. Reproduce and remove an invented ascent bridge and spurious events. Preserve irregular state samples, interrupt densely sampled pages and finish after restart.
- [x] Compare warm and cold path geometry. Keep the 60-frame benchmark under 30 repeat SGP4 calls per frame with regular pages resident. Recover optional memory for new pages. Clip the near-camera path with under 6 px of drawing margin in the test. Fit the selected orbit with at least 8 px of clearance in the reference layout.
- [x] Use a synchronized comparison snapshot for an offset of +628.125 s on forward and backward seeks. Return event groups and path counters atomically, verify the same descending node within 1 ms, preserve different stroke settings and honor cancellation.
- [ ] Extend end-to-end checks to mixed group paths and changing Workbench inputs at high zoom. Exercise missing samples and event overrides on the map and globe, retest sky and movie output with custom patterns, and check 2D track fitting with asymmetric docks. Review performance under sustained camera motion when hardware tests resume. Continue the data graphics and geometry gates above.

### Survey fleet along-track effects

Depends on member input substitution, paged paths, event windows, the preset schema and the guarded browser fixture. [Guide](VIEWER-GRAPHICS.md#along-track-effects) · [Results](output/Graphics-manager/VALIDATION.md#survey-fleet-along-track-effects)

- [x] Compose and reorder per-segment width, opacity, color and visibility with independent scalar and condition inputs. Validate units, missing values, member replacement, duplication, presets and commands. Check three channels share 13 scalar reads for 12 consecutive segments.
- [x] Retain a solved 853 ms interval inside a 60 s sample with an overlapping highlight. Check known versus unknown outside time and ensure new Studio providers invalidate stale event frames.
- [x] Author fleet rules in the GUI, remap an event on the map, reload the preset in 3D and compare saved settings. Check width to 1e-5 px, opacity to 1e-6 and exact event classification through forward and reverse timeline seeks. Remove repeated round caps at internal solid samples.
- [ ] Check Live sky, movie export and comparison windows with stacked effects and custom dash patterns. Evaluate smoother width transitions at extreme zoom. Exercise missing values in both GUI projections. Continue the open data graphics, geometry and 2D fitting work above. Leave sustained hardware runs deferred.

### Harrier ground-track framing

Depends on Strait crossing path rendering, Survey visibility rules and saved camera poses. [Guide](VIEWER-GRAPHICS.md#fit-a-ground-track) · [Evidence](output/Graphics-manager/VALIDATION.md#harrier-ground-track-framing)

- [x] Fit selected 2D strokes using a fixed-size geographic index, including hidden-by-camera portions and disjoint arcs. Ignore other satellites' pending computations. Test a polar date-line crossing and a 1.102 s event inside a 60 s sampling step.
- [x] Verify asymmetric Studio panel clearance above 8 px on a global and short track, a script refit and exact GUI camera round trip. Check the cloud status badge, anchored zoom and ordinary map defaults.
- [ ] Exercise fit with moving targets in detached comparisons and Live on small screens. Continue the open sky, comparison, movie and geometry checks.

### Drift legend placement and simulation-time motion

Depends on Harrier, Survey, variable path strokes, display presets and frame-stepped capture. [Dash controls](VIEWER-GRAPHICS.md#animate-dashes-with-the-timeline) · [Legend controls](VIEWER-GRAPHICS.md#fitting-charts-and-legends) · [Validation](output/Graphics-manager/VALIDATION.md#drift-legend-placement-and-simulation-time-motion)

- [x] Support signed motion with UTC reference, GUI scrub preview, presets, commands, validation and independent comparison clocks. Verify phase at 1×, 1.5× and 2×, reverse steps and fractional seeks. Avoid recomputing unchanged orbital pages.
- [x] Exercise stacked width and opacity with custom patterns in Live sky and a saved Studio map comparison. Check all four geometric horizon timestamps within 2 ms, nine reverse export epochs, decoded dash movement and restoration of the main clock.
- [x] Move a legend away from the set events through GUI controls. Retain its anchor, width, ink and background through presets and commands. Inspect the exported chart.
- [ ] Verify the new controls across high-density, mixed-frame constellation views, detached panes and narrow touch layouts. Address remaining moving-object collisions and animation aliasing guidance. Continue the full data graphics and geometry gates above.

### Estuary independent condition inputs

Depends on Survey group effects, geometry inspection, readout lookups and preset remapping. [Workflow](VIEWER-GRAPHICS.md#separate-a-condition-from-the-displayed-calculation) · [Evidence](output/Graphics-manager/VALIDATION.md#estuary-independent-condition-inputs)

- [x] Give Studio marker and guide conditions, readout visibility and panel accents independent Workbench input choices in GUI and scripts. Preserve legacy shared substitutions, simultaneous swaps, explicit original inputs and group member resolution. Validate types and distinguish missing data from false.
- [x] Use the same interval twice with different stations in one panel. Compare branch choices against direct look angles across three spacecraft and a reverse seek. Require exact decisions at the test epochs and less than 0.0000001 ms delay error.
- [x] Exercise the choices in a browser including toggle restoration, duplication, two consecutive milliseconds at a transition, rendered text color, visibility and file export. Check the normalized Workbench graph for unintended edits.
- [ ] Extend this check to independent comparison clocks, edited dependencies during playback and exported animations. Profile dense groups and verify any remaining collisions in narrow viewers.

### Estuary readout inspector and center reservation

Depends on independent condition inputs, synchronized comparisons, export layout and frame preview. [Controls and scripts](VIEWER-GRAPHICS.md#inspect-a-readout-or-exported-frame) · [Measurements](output/Graphics-manager/VALIDATION.md#estuary-readout-inspector-and-center-reservation)

- [x] Explain the last paint and selected movie frame in a searchable inspector. Include hidden panels, independent conditions, substitutions, effective priority, ink, scale and collision states. Compare a GUI JSON download with the scripting snapshot. Avoid additional Workbench evaluation on inspection.
- [x] Verify the independent comparison clock before and after the 1 ms boundary, seek backward and cancel a pending main read. Test the main Studio and Live sky PNG callbacks and the comparison preview.
- [x] Stream new frame reports to an awaited callback and verify timestamps, colors and hidden cards in 61 decoded frames. Retain default callback behavior and the ordinary readout response when diagnostics are omitted.
- [x] Reserve a configurable center region in the GUI, API and annotation presets. Check 162 layouts and inspect the original and refitted narrow exports.
- [ ] Verify the new inspector with detached comparisons, ride cameras, long recovery jobs and Workbench edits during playback. Check dense group cost, moving subjects away from the center, monitor transitions and mixed-frame label collisions. Continue the open integration and fidelity gates.

### Pelican 2D map linework

Depends on per-view display state, shared map projection, the local vector assets, label layout and capture scaling. [Controls and examples](VIEWER-GRAPHICS.md#style-2d-map-lines) · [Evidence](output/Graphics-manager/VALIDATION.md#pelican-2d-map-linework)

- [x] Give Live, Studio and comparison maps independent grid, coast, country and US state line visibility and style. Preserve legacy defaults and isolate the cartography preset section from the layer switches.
- [x] Support automatic and fixed intervals. Require coordinate errors below 10⁻⁸ degrees against the inverse projection, unique date-line ticks and bounded work at extremely small spacing.
- [x] Prevent coordinate text from covering reserved panels. Exercise both alternate edges, suppression, the collision override and annotation-free exports.
- [x] Isolate all four layers in transparent exports. Require zero visible pixels with every layer off. Cancel while loading, then verify the fixed-time comparison draws the released data without duplicating requests.
- [x] Build and save a LEO example in Studio. Inspect global, regional, date-line and Live telemetry images and run the comparison movie regression.
- [ ] Test detached panes across monitors, high-DPI panning and long exports with moving attachments and changing map zoom. Hardware stress checks remain deferred.

### Solstice lighting on propagated paths

Depends on finite-disc illumination, adaptive trajectory pages, phase-independent event filtering, foreground captions and clock-synchronized inspection. [GUI and scripts](VIEWER-GRAPHICS.md#show-sunlight-and-eclipse-along-an-orbit) · [Results](output/Graphics-manager/VALIDATION.md#solstice-lighting-on-propagated-paths)

- [x] Share two opt-in inputs for base colors and stacked effects across Earth and sky projections. Validate units, six phase filters, both contact families, legends, presets, JSON and visible event inspection. Keep ordinary paths free of solar calculations.
- [x] Verify all 60 Orekit shadow contacts on an inertial path and reverse-sampled map, requiring matching classifications and errors under 10 ms. Resolve a grazing partial eclipse between two sunlit endpoints with a sunlit midpoint.
- [x] Build an equinox navigation satellite from the Studio GUI and export globe, ground track, comparison windows, project and paths preset. Separate shadow-only and sun-only ink. Retain both endpoint markers on filtered arcs.
- [x] Support frame waits on primary Earth and Live sky as well as Studio comparisons. Verify a clock offset of 628.125 s through a reverse seek and the Live sky timing at different masks. Keep the Moon behind orbital guides and connect displaced captions to their events when clear.
- [ ] Check lighting on very high eccentricity and finite maneuver trajectories with independent references. Verify long-lived detached panes, stacked lighting effects in dense groups and camera sequences through grazing contacts. Hardware stress tests remain deferred.

### Quay camera turns and independent frame timing

Depends on saved Studio cameras, projection-aware interpolation, the streaming frame planner, comparison rendering and IndexedDB recovery. [Controls and scripting](VIEWER-GRAPHICS.md#turn-the-camera-with-the-mission-clock-held) · [Evidence](output/Graphics-manager/VALIDATION.md#quay-camera-turns-and-independent-frame-timing)

- [x] Move the camera with UTC held constant or set an exact count across a forward or reverse interval. Preserve seconds-per-frame behavior and endpoint rounding. Check exact reversal even when samples share timestamps. Seek to a frame in a 100,000,001-frame plan without creating a sample array.
- [x] Expose signed turns in Studio keyframes, copied poses, movie presets and commands. Test east and west map travel, globe polar rotation, local camera axes, easing, cut conflicts and return shots. Require absolute quaternion dot residual below 1e−12 against independent Three.js rotations.
- [x] Build and save a relay mission in the GUI, import it in a clean profile, inspect frame metadata and decode map, globe and ride movies. Verify the first and last images are closer than a quarter of the half-turn difference. Check camera and clock restoration after preview, export and cancellation.
- [x] Interrupt a frozen-clock comparison at frame five, recover the remaining 21 frames once each and decode all 26 frames. Check the mirrored route and the picture change at the recovery boundary.
- [ ] Exercise detached comparison recovery after a browser restart, mixed tracking and copied poses through eclipse contacts, and long high-resolution exports when hardware testing resumes.

### Sounding ground ranges and moving sectors

Depends on the shared Earth-fixed geometry evaluator, geodetic position, WGS84 direct geodesics, label allocator, Studio window persistence and Live effect stack. [GUI and API](VIEWER-GRAPHICS.md#ground-range-rings-and-bearing-sectors) · [Validation](output/Graphics-manager/VALIDATION.md#sounding-ground-ranges-and-moving-sectors)

- [x] Author full circles, bearing sectors and nested distance rings about a site, route position or spacecraft subpoint. Reuse the effect stack for radius, conditions and appearance. Round-trip a Studio project, commands and display preset. Reject invalid levels, units, bearings, origins and ambiguous radii.
- [x] Check forward and reverse sweeps by independent Cartesian integration with a 0.1 mm endpoint tolerance. Test tangency to a pole, passage either side of a pole, date-line wrapping and geodetic center recovery at high altitude. Reuse geometry only for the same center and settings.
- [x] Create a polar mission in Studio. Compare the map and globe strokes after import, inspect a Live altitude-driven sector and export all arc vertices and sides to CSV with UTC and strip breaks. Retain an alternate visible anchor when a distance caption collides at the date line.
- [x] Decode the entire forward and reverse pole crossing. Check every ring in every frame against projected samples from inspection at the expected time. Require at least 75% of each arc's sampled vertices to have guide ink within three pixels in each axis.
- [ ] Exercise route gaps, extreme zoom, detached panes and ride occlusion separately. Check center label interference with sector sides in crowded crops. Sustained hardware testing remains deferred.

### Duet shared-axis mini plots

Phases 3, 5, 6 and 7. [User guide](VIEWER-GRAPHICS.md#compare-lines-on-a-mini-plot) · [Validation](output/Graphics-manager/VALIDATION.md#duet-shared-axis-mini-plots) · [Project](output/Graphics-manager/verification/Duet.json)

- [x] Author extra lines in the GUI with independent subjects and endpoint substitutions. Reuse the existing unit conversion, shared scheduling, preset remapping, dependency graph and Live pin lifecycle. Check invalid units, unavailable quantities, bad endpoints and missing NORAD records.
- [x] Inspect scalar values from a single clock on one axis and export plotted samples and exact cursor values as CSV and JSON. Keep the full arrays opt-in for scripts. Round-trip the project and verify that the comparison clock can remain independent.
- [x] Check displayed-frame history at duplicate times, two reversals and expiry. Use a common playback direction even when a line resets. Compare three light times to a separate range calculation at the sampled and actual cursor times. Require differences below 1e-7 ms. Check Live altitude conversion to within 1 cm with synthetic catalog entries on the globe and sky.
- [x] Reserve space for Live Earth controls on crowded layouts where possible, retest the 1030 × 670 globe and cover center reserve, shrinking and fallback with unit tests.
- [x] Decode the forward and reverse WebM, interrupt a separate export in the reverse shot and resume it from the browser. Check all frames and require cursor positions within two pixels of the expected time.
- [x] Create [Dawn](output/Graphics-manager/verification/Dawn.json) in the GUI. Switch the selection in reverse and check that the other line stays pinned. Detach and redock Duet while holding a distinct comparison clock. Repeat the synthetic Live catalog and gap checks from a ride camera.
- [x] Build [Deck](output/Graphics-manager/verification/Deck.json) with two vehicles and a moving observer in the GUI. Check both range rates within 0.02 m/s against separate circular orbit solutions and central range differences. Verify scheduled samples and exact cursor gaps on both sides of the outage. Fit the compass clear of the plot in a 256 × 399 sky canvas and inspect an exported PNG.
- [ ] Profile many simultaneous independently substituted lines, exercise larger sets on suitable hardware, and check highly crowded sky panes and mixed-DPI moves. Sustained hardware tests remain deferred.

### Sundial independent orbit boundaries

Phases 2, 6 and 7. [Guide](VIEWER-GRAPHICS.md#choose-independent-path-boundaries) · [Validation](output/Graphics-manager/VALIDATION.md#sundial-independent-orbit-boundaries) · [Scenario](output/Graphics-manager/verification/Sundial.json)

- [x] Independently set past and future spans in elapsed seconds, minutes, hours, days or nominal revolutions. Allow fixed UTC start and end and Studio scenario edges. Retain the old common-unit behavior by default. Estimate nominal work for mixed clocks, reject invalid dates and honor finite bounds.
- [x] Add endpoint markers and inspection at the clipped window edges. Avoid duplicate page-boundary markers and distinguish the two kinds in one screen cell. Prove subpixel agreement and far-side rejection for ECI, ECEF and ground endpoints. Check one-millisecond intervals and changes to a scenario boundary without new orbital records.
- [x] Create a two-body navigation mission from a blank project via the Studio GUI. Use two simultaneous traces, select a dated endpoint, seek to the exact millisecond, and restore independently timed comparisons. Verify automation schema and display preset round trips. Exercise pinned Live map and sky groups with elapsed time on one end and UTC on the other.
- [x] Validate both fixed and moving endpoints against analytic positions at each forward and reverse video frame. Require at least eight matching pixels within three pixels on each axis at each endpoint. Require exact frame times, total duration within 2 ms and restoration of the viewer clock.
- [ ] Validate mixed boundaries around a finite burn, ascent discontinuity, moving-observer outage and the limb in exported globe movies. Nominal revolutions remain a time conversion. Actual node-count or integrated orbital-phase windows would need additional event solving.
