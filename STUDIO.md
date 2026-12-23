# Nebula Space Systems Studio

In Live, press **Ctrl+K** or **/** to find a satellite from Earth or the sky. **G** opens 3D Earth. **M** opens the 2D map from the globe and toggles the ground track during a ride. Choose **Analysis** to work in Studio. **Ctrl+K** now searches commands, objects, calculations, scripts and open tools. Choose **Live** to return.

Select an object in the browser or a source on a plot. Use **Properties** for its definition, **Actions** for the selected set and **Go to a property or tool** to jump to a specific page. **Alt+Enter** opens properties outside text fields. In the results area use **Fold** to free the scene without closing the document. Drag the top edge or focus the divider and use the arrow keys. **Enter** restores the default size.

See the [GUI and scripting guide](COHESION-GUIDE.md) for a workflow from a plot to a calculation, an annotation and a repeatable comparison.

## Save the arrangement or the analysis context

Use **Window → Workspace layouts** to keep panel widths, tool placement and timeline visibility in this browser. **Show layout script** captures the current arrangement for use elsewhere. Each saved layout also has its own **Show script**. To move a divider, drag it or tab to it and press an arrow key. Home and End choose its limits. Enter restores the default width or height.

Use **Save task** in the same window to keep the current clock, selection, cameras, document filters and layout with your project. Save the project to retain its tasks. A task’s script restores it by name, so the destination project needs that task. Opening a task recomputes analyses from current inputs.

Select several spacecraft or sites with Shift or Ctrl, then choose **Graphics manager** from the inspector. Show, Hide and Delete use the selection. Properties, Duplicate and Rename use the active object. When a receiver channel is missing supporting hardware, the equipment editor lists its prerequisites in creation order and can start from a saved link.

## Review an edit or hand it back to a script

Press **Ctrl+K → Scripts** to find a command or insertion by name. Open an example to review or copy its program without replacing the console draft. Check that its IDs, inputs and dates match your project. For a selected object, choose **Go to a property or tool → Inspect object in a script** for a read-only program with its actual ID. Check and run once. Editing the program or leaving the console during execution prevents an obsolete edit from being committed.

**Show script** also previews saved link definitions, navigation and timing studies, engineering designs and radiation settings. It captures the definition. Run the analysis after loading it, using the same inputs and sampling settings. Publication of sampled results is a separate action. After **Save & inspect** on an adaptive link, use **Inputs** or **Results** to move between the profile and its service intervals.

Open Properties, change a value and select **Show script**. **Check** tests the proposed commands in a browser worker. Close the preview to keep editing. Apply or OK commits the draft. Cancel discards unapplied changes. Graphics manager has the same preview for scenario graphics. Copy or download the program before applying it. If clipboard access is unavailable, select and copy the text manually.

To capture a sequence, save the starting project first. Choose **Utilities → Console → Record**. Use the recording indicator to return to the console, select **End** and **Use edits**, then save the commands. Undo during recording removes the most recent recorded edit and its associated display changes together. Redo restores them. Check and run the commands on a copy of the starting project. Existing IDs and previous values matter. The recording captures supported project changes rather than a movie of navigation, camera motion or individual clicks.

When defining a coverage output, **Insert only** saves the definition for a later run. **Insert & open** computes the result immediately.

## Follow a result back to its source

Select a channel name on a compact plot or focus it with Tab and press Enter. Its calculation opens in the inspector. Switch to Table to find the corresponding highlighted column. **Sources…** searches by name or ID across a current result's definition and channels. Refresh stale results first. A frozen result retains its original definition.

The inspector's **Go to a property or tool** menu opens a property page directly. Minimize Properties to keep unfinished changes while navigating the same object. **Connections** lists related project objects. **Actions** offers the selection commands.

For a scalar, vector or event, choose **Add viewer readout…**. Select the viewer, unit, position and precision. A blank caption follows the source name. Events are displayed as flags. A selected interval hides the block outside the interval. The readout follows the viewer clock, even between report samples. It may differ from a plotted value at the nearest sample. The operation enables on-screen text in that window, including any other visible blocks. Use Graphics manager to adjust it later.

For a vector, choose magnitude or a component and reference frame. The two axes of a plot can use different frames. For example, plot radial separation in one spacecraft’s RIC frame against the up component at a ground station in ENU. Choose the spacecraft and station explicitly. The saved calculations retain both references. Changing the axes used to express a vector leaves its endpoints unchanged.

When comparing reports, check the sample times for each series. A change to either source marks the comparison stale. **Export last run** preserves the previous samples and marks the JSON as stale. Refresh to include the edited definition.

In Quantity explorer, **Use quantity → Show script** previews project edits for calculations, reports, events, maps, marker effects and readouts. Review captured samples and names before sharing. **Copy commands** selects the JSON for manual copying if the browser denies clipboard access. Changing the inputs clears the preview. Replay against the same starting project. Generated definitions carry ID conflict checks. Repeating an append to an existing quantity can add another readout. Opening results, pinning events and opening the parameter study are separate UI actions. See [workspace scripting](WORKSPACE-CONTROLS.md#append-a-readout).

Choose **Analysis → Radiation environment** to evaluate a trajectory, compare orbits and aluminum thicknesses, or import mission fluence. The [radiation guide](output/Radiation/README.md) includes a runnable study, example outputs, external model comparisons and limits for design use.

The [interface walkthrough](output/Studio-UX/README.md) explains object selection, composing a custom report, reusing a layout and switching between open tools.

Try the [4,480-spacecraft Meridian scenario and benchmark walkthrough](output/Studio-scale/README.md). It includes a five-trace plot and a full-fleet report.

Use [Live explorer](http://127.0.0.1:4173/) for the catalog, weather, sky, launch sites and rides. Select **Analysis** or open the [scenario workspace](http://127.0.0.1:4173/?mode=analysis) to start a project. A new scenario contains Earth, Sun and Moon. It starts paused at the start time with no spacecraft, ground locations or preset studies.

## Find and arrange tools

Use **File → Recover drafts…** or the **Draft saved** indicator to return to unfinished work. After a reload, choose **Recover drafts** on the launcher. Autosave keeps a working copy and supported editor inputs in this browser at this site address, including private locations. Recovering a scenario creates an independent copy. Apply the editor changes and use **Save** to keep it. You can turn off autosave or discard individual drafts in the recovery window. Export important scenarios for backup.

Press **Ctrl+K** to search for a command, object, calculation or open tool. Choose **Commands** and select a star to pin a shortcut. **View → Customize toolbar** changes the order and spacing for this browser. **Window → Open tools** returns to an unfinished tool. Minimize a tool to retain its current draft during the session.

In the Object Browser, search by type, name or ID. Use **Select** for multiple objects, **Shift** to select a range or **All shown** to select a filtered set. In large scenarios, **Find** next to a report object, access endpoint or parent lets you search by name or ID.

## Try the RF laboratory

The [Sable RF survey](output/Sable/README.md) walks through three fictional ground stations, shared receive hardware, budget comparisons, timeline lanes, two coverage maps and a reproducible 20-case array study. [Open the example](http://127.0.0.1:4173/?studio=sable).

Choose **Aster RF laboratory** in the scenario launcher or [open it directly](http://127.0.0.1:4173/?studio=aster-rf). Click the waterfall to seek through a synthetic pass. **Insert → RF antenna** creates reusable mounted objects. **Insert → RF link** opens the transmitter, receiver and path editor. **Analysis → RF coverage & trades** builds maps and reports, compares cases and runs a numerical reference check. See the [Aster walkthrough](RF-LAB.md).

## Try the fleet study

Choose **Tidewatch fleet study** in the scenario launcher or [open it directly](http://127.0.0.1:4173/?studio=tidewatch-fleet-study). The first map shows the baseline. Choose **Images** for the [collection and transfer ledger](DELIVERY.md). Use **Analysis → Parameter study** for the [six saved alternatives](UNIFIED-STUDY.md) and run them locally. The [acceptance record](STK-PARITY-STATUS.md) links the model assumptions, numerical checks and limitations.

## Try the four example studies

The [study guide](output/Validated-studies/README.md) includes a station pass and lighting study, a closing-speed calculation, a polygon coverage study and a nine-case parameter sweep. Download the [validated set](output/Validated-studies.zip) or open **Import scenario JSON…** on the New scenario screen and select [Blue-Ridge.json](output/Validated-studies/Blue-Ridge.json).

The [numerical comparison](output/Validated-studies/Validation.html) and [reproduction steps](validation/README.md) cover the independent Orekit and Skyfield checks. In existing projects choose **Use refined events** in the coverage definition for short contacts. Recompute live reports to use the current solar model. Old frozen results retain their original data.

In **Station geometry**, the time range menu below the plot switches between the full day, contacts with gaps hidden and any individual pass. Selecting a pass moves the scenario clock to its start. **Passes** lists the sampled extrema. Click one to find it on the globe. **All statistics** reveals counts and integrals. The pass summary CSV always includes the complete statistics and UTC timestamps.

In **Kestrel lighting**, the plot reads the refined intervals at the cursor. The sample step controls table spacing. The event search step controls how frequently the solver looks for changes. Make the search step shorter than the shortest event you want to detect. **Events** gives the calculated durations.

**Create separate report** in the builder and report editor preserves the original output. The new output shares any calculation inputs it keeps. Freeze a result before changing a shared calculation if you need the original values for comparison.

## From an object to a report

Open [Aurora](http://127.0.0.1:4173/?studio=aurora) to try this in a synthetic scenario. Use the menu bar for application commands. The menu between **Insert** and **Analysis** follows the selection. The toolbar also retains the original shortcuts.

1. In the Object Browser, select **Aurora 01** and Ctrl-click **North Atlantic**. Choose **Analysis → Access**. Check the endpoints, name the relationship and set minimum elevation to 10°, lighting to full sunlight and minimum continuous time to 60 seconds. **Compute & pin** saves the intersection and adds a lane to the timeline. The duration test runs after the intersection.
2. Inspect the causes at entry and exit. **Scenario** and **Custom period** indicate clipped times. **Data ends** and **Data resumes** mark unavailable inputs. A coincident gate at a gap leaves the physical cause uncertain. Multiple limits can change within one millisecond. Click either time to seek there. Exit is the first instant outside the pass. **Compare without…** runs a temporary trial. **Reports & Graphs** opens the same pair with this relationship as the time selection. See [access event boundaries](ANALYSIS-API.md#access-event-boundaries) for script and CSV interpretation.
3. Select **Range rate** and **+ Column**, then **Elevation** and **Set X**. Set the sample interval to 5 s. Under **Period, sampling and chart options**, choose **Pass** for color. **Generate graph** creates a separate curve for each contact. Negative range rate means approach. In **Passes** the most negative rate gives peak closing speed after reversing the sign. To refine a minimum, choose **Sample at → Refined local extrema** and specify the scalar and **Minima**.
4. Click a sample to seek across the scenario. Drag across the graph to zoom. **Fit** restores the full domain. **+ Table** opens a second view. The chart CSV uses the visible horizontal range. A table CSV uses the applied filter and sort order across all its pages.
5. Choose **Analysis → Report styles** to save a reusable definition. Bind the spacecraft role to Aurora 02 and generate a copy. **Analysis → Overlay reports** compares the two results with matching axis units and independent contact times. Use **Dependencies** to trace the inputs. Each chart retains its own zoom when you switch documents.
6. Select the access relationship on the timeline, change the threshold and recompute. Affected documents are marked **Out of date** until refreshed. Choose **Window → Freeze report** on a current report to retain the original samples and provenance before making changes.

![Two spacecraft plotted over independently computed passes](output/Studio-overlay.jpg)

## Where to work

| I want to… | Start here |
| --- | --- |
| Look up a value | Right-click an object → **Browse data**. Choose a partner for relative geometry. Select **Quick plot**, **Quick report** or **Use as input**. |
| Explore components | **Analysis → Analysis Workbench**. Browse geometry, time, calculations, spatial analysis or saved tools. The current value includes its sample time. **＋ New** opens the editor. |
| Change properties | Double-click the object or press **Alt+Enter**. Apply commits the draft. Cancel abandons the remaining edits. **F** moves the camera to the selected object. |
| Import an observation | **Utilities → Import time series**. Supply increasing ISO UTC timestamps and one scalar per row, its units, frame, interpolation, availability and provenance. |
| Control marker and orbit appearance | Spacecraft **Properties → Data graphics** or **Track & model**. Use an interval to clip this window’s selected orbit. Choose **Window → Compare views** and a new globe for the complete orbit. |
| Compare views | Use **Camera** for a target, frame, follow mode or stored viewpoint. **Compare** adds up to two independently movable panes. **Fold** gives them room. A paused pane keeps its last rendered image. |
| Build a spatial result | Select a coverage definition → **Add Workbench figure**. Choose a location-dependent source, the point to vary, an asset role and reductions. Select a cell and choose **Point history** to capture a series for a report. |
| Compare design changes | **Analysis → Parameter study**. Vary supported orbit, location or component inputs. Pick responses, limits, valid-time requirements and objectives. Inspect the baseline and open an individual case as a separate scenario. |
| Find a problem | **View → Messages** or use **Show users** on the affected item. **F1** lists shortcuts. |

**Data ownership.** Existing scenario components stay linked. Using a personal tool or generating a copy of a report style creates independent definitions. A spatial snapshot preserves the captured numbers. Re-capture it from its source when you want new numbers. A frozen report preserves its inputs and samples even if the original report changes. **Window → Frozen results** lists those reports and exports their data. Save the scenario to retain them.

[Implementation checklist, validation and limits](STUDIO-IMPLEMENTATION.md)

## Start a scenario

1. Choose a name, UTC epoch, start and stop. Changing the epoch shifts the interval when its start still equals the old epoch. The start and stop are independently editable. New designed orbits default to the scenario epoch. Each satellite retains its own element epoch.
2. Choose **Insert** to design spacecraft, pin catalog snapshots or create locations. Select an object in the tree for its properties. Double-click for Properties. Press **F** to focus the camera. Catalog snapshots stay fixed across live updates. **Design editable copy** creates a separate object. For imported elements, retain the original data type to keep SGP4 propagation.
3. Use **Windows** to add, rename or close 2D maps and 3D globes. Each tab stores its own camera and layers. They share a scenario clock and a single renderer. Hiding a spacecraft changes the display, while its calculation inputs remain available. Weather is a current visual overlay and has no effect on coverage calculations.
4. Use **Analysis** to build calculations, or **Coverage** to define assets, areas, constraints and figures of merit. Select a definition and insert a time plot, figure map or results table. **Results** reopens saved outputs. The scenario saves their definitions and recalculates values from its inputs. Use CSV to retain calculated rows. Coverage plots show the percentage covered at each event boundary. Click a plot to seek.
5. **Save** writes to this browser on this host. **Scenario → New or open scenario** shows the local library. Switching projects keeps a local draft of unsaved edits. **Scenario → Export scenario JSON** has an explicit option to include locations, study data and cameras. Choose it for a complete transfer. **Live** returns to exploration and keeps the current scenario in this tab until reload.

[Explore Aurora](http://127.0.0.1:4173/?studio=aurora) opens a separate example with three synthetic spacecraft, three ocean locations and a fixed UTC day starting December 15, 2026.

![Aurora report and globe](output/Analysis-workspace.png)

## Calculation builder

Open **Analysis → Build analysis** in any scenario. To start with an object, select it and choose **Use in calculation**. The library filters to operations that accept the selected input. Clear the filter to browse all groups. Switch to **Scenario** to find existing inputs and calculations. On a phone the three panes become tabs.

1. Add an operation. Its input selectors show compatible values and exclude dependencies that would create a cycle. Use **＋** beside an empty input to build the value it needs. For an object input you can create a location, design a spacecraft or search the catalog. Changes and new objects stay in the draft until applied.
2. Choose **Use result** to find operations that accept the step's output. Math entries such as **Multiply** and **Average** take two sources. **Formula** accepts named scalars, including other formulas. Use the variable buttons, operators and function list, or type an expression. Set the output unit explicitly.
3. Toggle **Output** on each step to choose displayed channels. Intermediates stay available even when omitted from the plot. **＋ Channel** adds existing calculations. Move the preview cursor to read individual samples. The 161-sample preview spans the scenario and can miss short events. For vectors the preview plots magnitude and includes a rotatable direction view. The final plot shows components. **Preview grid at cursor** samples the first height of a draft spatial map.
4. Choose **Time plot**, **Table**, **Events**, **Spatial map** or **Calculations only**. Events need a condition or interval. A map needs one location-dependent scalar, condition or interval. Set the sample interval for the final result. **Apply calculations** keeps just the steps. Save the scenario to retain edits between sessions.
5. Select a calculation or report and choose **Open in builder** to inspect its connected steps. Editing an existing input affects every result that uses it. Check **Dependencies** or **Used by** to see which results share it. Use **Save as tool** to make an independent version.

### Example with three inputs

In the [Aurora builder](http://127.0.0.1:4173/?studio=aurora&builder=1), add **Separation distance** between Aurora 01 and North Atlantic. Add **Geodetic altitude** for Aurora 01. Choose **Formula**. Bind `height` to the altitude, `range` to the distance and `el` to the existing **Station elevation**. Use `if(el > 0, range - height, 0)` and km. This measures how much farther the receiver is than the altitude baseline, with zeros below the horizon. Include inputs and result as channels to [compare them](output/Calculation-plot.png).

![Three named inputs and a preview of their derived value](output/Calculation-builder.png)

For a different question, apply **Threshold** to the result and choose **Events**. For an instantaneous spatial field, select just the scalar as an output, choose **Spatial map**, and vary North Atlantic. The engine substitutes each grid location for every occurrence of the selected point. **Follow time** refreshes the map during playback and scrubbing. Turn it off to freeze the current sample. **Lock scale** keeps the colors comparable. The timestamp identifies the last complete sample. Large grids can skip intermediate frames.

### Reuse and share

**Save as tool** copies the selected calculations with their dependencies and exposes spacecraft and locations as named inputs. You can also expose intermediate calculations as inputs. Choose **Utilities → My tools**, select a saved tool, assign compatible inputs and adjust numeric parameters. **Add to builder** creates an editable copy. To connect one of its outputs to another calculation, choose **＋** beside that input and **Use a saved tool**. Select the output if there are several. User-written names stay fixed when you change parameters.

The library is local to this browser and site. Export and import tool JSON to transfer it. Tool files contain calculation names, formulas, numeric parameters and input labels. They omit orbital records, station coordinates and output samples. Review names and constants before sharing.

## A first study

1. **Power & contact** opens with elevation, a 5° ground contact condition, solar array generation and battery charge. Click the plot to move the clock. Select **Events** and choose a UTC start time to see the orbit at a contact. The six contacts in this example total about 64.7 minutes. Current values in the plot use the nearest output sample. Event edges are refined between samples.
2. Choose **Dependencies** for the selected report. Follow the line from the Sun through the tracking vector and array output to battery charge. Click a node to inspect its properties. **All** expands the diagram to every object. **Selection** limits it to the selected item and its inputs and users. The graph follows links created in the property editor.
3. Select **Power & contact → Run & plot** again. Choose **Access above 5° → Edit**, change the mask and update the name. Apply the edit. One channel recalculates. The other three reuse cached samples. The worker keeps an in-memory cache for this Studio session. Its keys include upstream inputs, time window and cadence. Closing Studio releases the worker and cache.
4. Choose **Spatial grids → Atlantic access → Compute map**. Switch between 0 and 10 km, then try **Stack heights** on the 3D globe. The map shows one altitude slice. Adjacent altitudes may appear coincident at global zoom. Click a cell for a value, or expand the map to pan and zoom. The [grid CSV](output/Aurora-grid.csv) has 442 sampled locations. Values belong to point centers. The colored cells illustrate the sampling footprint.
5. Return to **Power & contact → Parameter study → Battery sizing → Run study**. The [12-case study](output/Aurora-trade.csv) varies panel area and battery capacity. Five cases keep sampled charge at or above 60% with the assumed 80 W load. The 0.35 m², 350 Wh case reaches a minimum of about 67.32%. The 0.30 m², 500 Wh case reaches about 60.69%. The six default cases shown before choosing the preset vary area and load instead.
6. Select a design point and choose **Open as scenario**. The resulting project holds that case’s parameters. **Save** stores it in this browser. To compare actual constellation layouts or coverage requirements, select a definition under **Coverage** and choose **Run coverage & trades**.

![Battery sizing results](output/Studio-trades.png)

## Footprints and receiver plots

Select a visible spacecraft and choose **Ground footprint** or open **Coverage → Ground footprint**. Set the elevation mask, nadir half-cone and carrier in MHz. Select a ground receiver or insert a **Location**. The footprint works without a receiver. Click a reading to display its map and time series, drag the chart to seek, or select **Full scenario** to see the entire interval. **Follow** keeps the ground track centered. Pan to release it.

**Create three-channel report** adds reusable delay, factor and shift components and a report to the scenario. You can also insert the **Delay and Doppler** template. The report includes geometric values for the entire trajectory. For coverage flags at each sample, use **CSV** in the footprint plot. A saved scenario retains its footprint settings, receiver and report definitions. The builder offers each metric separately under **Communications**.

The Earth layer evaluates the WGS84 surface at zero height. The point calculation uses the receiver's configured height. The radius shown is a spherical approximation. With range in km, signed range rate in km/s and light speed c = 299,792.458 km/s, one-way delay is 1,000 × range / c in ms. The first-order factor is 1 − range rate / c. Shift in Hz is the transmitted frequency in Hz times (factor − 1). Positive shift means approach. These are instantaneous vacuum estimates and omit terrain blockage, atmosphere, clocks, relativity and radio hardware. They do not establish signal reception.

The live readouts use the current scene state. The chart samples 360 to 4,096 intervals per window in a background worker. Very short passes can fall between samples in long windows. Zoom the time range down to 15 minutes for closer inspection.

![Synthetic Aurora scenario with a Doppler map and receiver time series](output/Signal-studio.png)

## Build your own

| Task | Workflow |
| --- | --- |
| Select an orbit | Choose **Insert → From live catalog** to search by name or ID. Choose **Insert → Design spacecraft** to build an orbit or import samples. |
| Change the window | Click the project title to set the name and UTC bounds. Enter any stop time at least one minute after the start, or use a preset such as **365 d**. Click the clock to jump to a UTC time, including milliseconds. |
| Create a location | Use **Insert → Location** and enter coordinates or pick a point. A location has a stable ID independent of its label. |
| Build geometry | **Insert → Calculation** offers typed vectors, frame axes, angles and scalar coordinates. Select a vector and run it to see TEME XYZ traces and a globe arrow. Direction arrows use display lengths. Large displacements are clipped for display. Use the report for numerical values. |
| Compose events | Use conditions, thresholds, intersections, differences, minimum duration and interval trimming. An analysis template creates linked components and a report in one step. |
| Inspect power, tracking or links | Try **Array and battery**, **Target tracking**, **Ground downlink** or **Crosslink**. Choose **Edit** on a component to set its assumptions. **Relative position** uses RIC components. **Evening pass** combines access with shadow and ground-lighting constraints. |
| Save a chart | Choose channels and cadence in **Results → Time plot**. Each lane scales independently. Use **Table** for samples or **Events** for interval boundaries. **CSV** follows the current view. |
| Map an arbitrary signal | Create a scalar or condition depending on a location. Choose **Map signal** and set geographic bounds, spacing, comma-separated heights and a statistic. A west bound larger than the east bound crosses the dateline. Instantaneous maps follow the clock unless frozen. |
| Compare cases | [Parameter studies](LAB-TRADES.md) vary orbit, location and component inputs. [Coverage trades](TRADES.md) vary constellation layout, orbit, pointing or coverage settings. Both support constraints, Pareto ranking and seeded sampling. |
| Model a perturbed orbit | **Design spacecraft → Advanced** opens the [force model](FORCES.md) and uncertainty estimate. Catalog TLEs retain SGP4. |
| Organize a project | **Insert → Group** collects named native objects or components. The explorer and the diagram show group membership. A coverage definition has its own explicit asset list. |

## Console and offline automation

The console accepts line-oriented data recipes. **Example** prepares a lunar range calculation. **Load script** displays a local text file for review. Press **Run script** or Ctrl+Enter to execute. Use **list** for IDs, **ops** for available calculations and **help** for syntax. IDs must be unique. On a fresh Aurora example, try the following.

```text
add reserve threshold {"name":"Above 75%","refs":{"value":"panel-charge"},"params":{"threshold":75}}
add available and {"name":"Contact with reserve","refs":{"a":"contact","b":"reserve"}}
report reserveStudy 15 panel-charge contact available
run reserveStudy
```

Change a stored parameter with `set reserve {"params":{"threshold":80}}` and rerun the report. A recipe applies its edits together. The last `run` or `at` selects the output. An invalid reference or dependency cycle prevents the edit. Use [JavaScript](analysis.mjs) or the [Python API](PYTHON.md) for loops, new algorithms, arbitrary callbacks and batch work. The site never executes uploaded Python or JavaScript.

- `node examples/studio.mjs` regenerates the [sample scenario](output/Aurora-scenario.json), [signal CSV](output/Aurora-power.csv), [contacts](output/Aurora-contacts.csv), [grid](output/Aurora-grid.csv), [sizing recipe](output/Aurora-trade.json) and [ranked designs](output/Aurora-trade.csv).
- `python examples/aurora.py` exercises the local bridge, including a custom Python calculation.
- The [component guide](COMPONENTS.md) defines the coordinate conventions, formulas, timing and subsystem assumptions. The [coverage guide](ANALYSIS.md) explains regional weighting and event tolerances.

See [the Atlantic service example and Studio analysis tools](STUDIO-MILESTONES.md) for linked fields, advanced orbits, relay chains, estimation, schedules and browser studies with local recovery.

## Reproducibility and limits

**Save** uses browser storage on the current site. Other browsers and devices have separate storage. Use the project title and scenario export to transfer a study. Public exports omit the graph, targets, camera and private study data. Explicitly include private data to retain these. Review full files, recipes, coordinates and CSVs before distributing them. Save the recipe and matching scenario separately or choose **Save package · includes private data** after a study. [Project library](PROJECT-LIBRARY.md) supports manual folder exchange.

To compare a constellation, select several spacecraft in the tree, open Reports, select a field and choose **Compare**. Reports have no fixed channel count. The editor displays 48 columns at a time and separate panes display 32 traces per page. Use **Display → Y axes → Overlay matching units** for a common scale. Tables adjust column paging to the row count. Sorting and data exports span every page, with explicitly hidden plot traces omitted from plot data. Image exports capture the displayed plot. You can add further named inputs to a formula with **＋ Variable**.

Charts are sampled. Short events and extrema can be missed. Halve the cadence and grid spacing to check sensitivity. Missing state is shown as unavailable. Gaps in event availability are distinct from false conditions. A report uses up to 200,001 timestamps and an estimated 128 MiB for its sample matrix. The estimate budgets 32 bytes per timestamp plus 48 per scalar or event channel and 256 per vector per timestamp. Propagation, display and export buffers use additional memory. If a request exceeds this budget, increase the step to the suggested cadence or narrow the period. Filtered passes include their own boundary samples. Spatial grids allow 50,000 locations and a five-million evaluation budget. Long integrations and time histories may require shorter windows.

**Model scope.** Studio supports bound Earth-orbit studies. [Advanced orbit propagation](FORCES.md) has optional pinned environmental inputs. Scenario views and coverage use each spacecraft’s supplied Earth orientation or nominal GMST. [Checked formulas](COMPONENTS.md#formula-units) support dimensional validation. The analyst supplies the physical meaning of imported fields. [Instruments](INSTRUMENTS.md) use computed axes independently of cosmetic spacecraft pose. The scheduler allocates greedily. Monte Carlo explores assumed distributions. Local optimization gives no guarantee of a global optimum. Native STK files and flight qualification are outside the scope of this application.
