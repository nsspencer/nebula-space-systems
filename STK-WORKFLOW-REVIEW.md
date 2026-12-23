# Nebula Space Systems Studio · STK workflow review

**Implementation update** · All 36 checklist items have a working implementation in Studio. See the [implementation record, evidence and scope limits](STUDIO-IMPLEMENTATION.md) or [follow the Aurora walkthrough](STUDIO.md). The comparisons and mockups below describe the starting point before implementation. Checkmarks indicate support for the scoped workflow.

[Open the original illustrated review](output/Studio-workflow-review.html) · [Existing workspace](output/Calculation-plot.png) · [Existing calculation editor](output/Calculation-builder.png)

This review records the original design proposal for the desktop Analysis workspace. It compares the local Studio source, documentation and saved screens with Ansys STK Help. I did not run an installed copy of STK or conduct a usability study. The proposed names, layout and priorities are design choices for Nebula Space Systems. Keep Live Explorer, mobile exploration and the existing globe’s visual identity intact.

## Start with the object. Keep the result.

The last round made it easier to build a calculation. It still takes knowledge of how Nebula Space Systems is organized internally to find a value, use it in several places and change it later. The clearest sign is that selecting a spacecraft offers “Use in calculation” before it offers a list of quantities you can already plot.

Consider “How fast is Aurora 01 approaching North Atlantic during each contact?” The two inputs exist. The engine can calculate range rate and contact intervals. The report samples the entire scenario on a regular grid. A user can put both channels on screen, yet cannot tell the report to restrict the first to the intervals in the second. Filling the gaps with zero would invent measurements and bias statistics.

A user should be able to start on either object, choose Access, select the other endpoint, then graph Range rate over the resulting intervals. Only a genuinely new quantity should require opening a calculation editor. Save the interval definition once. Use it in a table, a chart, the timeline and the globe. Changing its threshold should update every consumer or flag its old results.

STK’s [Object Browser](https://help.agi.com/stk/Content/gettingstarted/GetStart_ObjectBrowser.htm), [Analysis Workbench](https://help.agi.com/stk/Content/analysisWorkbench.htm) and [Report & Graph Manager](https://help.agi.com/stk/Content/stk/report.htm) answer different questions. Where does something belong? What can I compute from it? How do I want to see it? Nebula Space Systems should keep those decisions independent. A space-to-ground link is a good example, but the same pattern should work for an orbit, a collection of vehicles or a grid.

| Concept | Example | Question the UI should answer |
| --- | --- | --- |
| Object or relationship | Aurora 01, North Atlantic, or the access between them | What am I studying? What does it own? |
| Input parameter | Minimum elevation, 10° | What can I change? What uses this setting? |
| Data provider and field | Relative geometry → Range rate, km/s | What can I get directly, under what conditions, in which frame? |
| Derived component | Closing speed = −range rate | What new quantity, condition or interval have I defined? |
| Time selection | Qualifying contacts, sampled every 5 seconds | When are samples meaningful? What happens in a gap? |
| Reusable style | Closing speed versus elevation, one curve per pass | How should compatible data be presented? |
| Open display or snapshot | Aurora 01 chart at the current cursor, or a frozen run | What am I looking at, and will it change? |

**The boundary of no-code analysis** — A user can combine fields, geometry, time operations, conditions, formulas and displays the application understands. A new physical model still needs an implementation or an external source. The interface should make it clear when a needed value is unsupported, unavailable at this time or just waiting for a second input.

## Recommended sequence

**First working example**  
Use the existing Aurora scenario. Put Access and Reports & Graphs on a satellite’s context menu. Choose North Atlantic, graph range rate only during contacts, then open the corresponding table beside the graph. Keep the globe visible. This is the first useful test of selection, data, time and independent documents together.

**P1 · Make everyday work predictable**  
Complete the shared commands, object tree, property dialogs, provider picker, access and reporting workflow. Keep the underlying engine and the existing builder. Build only enough infrastructure for a user to reach a correct result, repeat it on a different pair and revisit it.

**P2 · Reuse the same definitions across tools**  
Link shared parameters, richer time components, constraint explanations, presentation controls, conditional graphics and coverage figures. Restore layouts and introduce frozen runs.

**P3 · Expand the simulation model**  
Add missing child models, imported data, geometry types, simultaneous heavy views and cross-domain studies. Prioritize additions that unblock specific analyses after the same field can travel through the whole workspace.

## Proposed desktop layout

This is a proposed working arrangement for Studio. The names and menu order are recommendations. Some objects such as the sensor require future modeling work. Keep the dark palette and globe. Give persistent tools clear titles, visible selection and resizable dividers. Use the full width of the workspace for analysis when the globe is closed.

```text
┌ File   Edit   View   Insert   Satellite   Analysis   Utilities   Window   Help ┐
│ Save  Undo   + Object       Aurora 01 ▾        Access   Reports & Graphs       │
├─────────────────────┬────────────────────────────────────┬─────────────────────┤
│ OBJECTS             │ 3D Earth  /  2D Map  /  Pass table │ INSPECTOR           │
│ Components  Outputs │                                    │ Aurora 01           │
│                     │        Active graphics window      │ Data at cursor      │
│ ▾ Aurora            │        Camera · Axes · Layers      │    Altitude         │
│   ▾ Aurora 01       │                                    │    Speed            │
│       Sensor 1      ├────────────────────────────────────┤ Properties…         │
│     Aurora 02       │ Range rate  /  Elevation     +     │ Browse data…        │
│     North Atlantic  │                                    │                     │
│   ▾ Coverage A      │        Independent chart           │ Workbench           │
│       Revisit time  │                                    │ Reports & Graphs    │
├─────────────────────┴────────────────────────────────────┴─────────────────────┤
│  ◀    ▶    Step   |  UTC clock      ┊          Timeline                Fit     │
│  Contact          ━━━━━━            ┊━━━━━━                 ━━━━━              │
│  Sunlight         ━━━━━━━━━━      ━━┿━━━━━━━━━━       ━━━━━━━━━━━━━            │
└ Messages   ·   Active jobs   ·   Source and result status                      ┘
```

### Menu structure

| Menu | Commands | Scope |
| --- | --- | --- |
| File | New, Open, Recent, Save As, Export scenario, Return to Live | Project lifecycle. Keep scenario settings on the root. |
| Edit | Undo, Redo, Rename, Duplicate, Delete, Find | Show the target name for destructive commands. |
| View | Object Browser, Inspector, Timeline, Messages, Toolbars | Hide or restore interface panels here. |
| Insert | Object…, Child object…, From catalog…, From template… | Choose a class, parent and method. Preserve the selection. |
| Satellite • varies | Properties, Insert child, Focus, Access, Browse data, Reports & Graphs | Changes to match selection. Same actions on right-click and the keyboard menu. |
| Analysis | Access, Analysis Workbench, Reports & Graphs, Coverage, Parameter Studies, Dependencies | One stable home per manager. Selection pre-fills its context. |
| Utilities | Units, Data sources, Libraries, Import data, Script console | Advanced tools remain available outside the normal workflow. |
| Window | New 2D map, New 3D globe, Split, Tile, Link time, Properties, Save layout, Reset layout | Operate on the active document. Its title identifies the target. |
| Help | Context help, Field definitions, Short examples, Shortcuts | Explain inputs, conventions and availability at the point of use. |

### How tabs, context menus and dialogs should behave

| Surface | Interaction |
| --- | --- |
| Object row | Single-click selects and shows a summary. Double-click opens Properties. Right-click exposes Properties, Focus, Browse data, Access, Reports & Graphs, Workbench, Insert child and management commands as applicable. |
| Properties | Keep one target pinned per editor. Show pending edits and validation by page. Let the user pick a reference from the tree without dismissing the editor. |
| Manager | Keep the Workbench, Access and Reports & Graphs modeless. Follow selection by default and allow pinning. Explicitly show which object a command affects. |
| Chart or table | Right-click a series or column for Units, Style, Source, Use in calculation and Remove from display. Right-click the background for document properties or export. |
| Viewport | Right-click an object for its object menu or empty space for camera, layers and Window Properties. Keep camera motion independent of selection. |
| Timeline | Right-click a row for its source, zoom to extent, time selection and removal from this timeline. Removing the row leaves the interval definition intact. |

## 36 changes across 10 areas

Each item has a priority and a primary kind of work. **Interface** uses existing capabilities. **Workspace** needs persistent interaction or document state. **Model** needs stored definitions or relationships. **Engine** needs computation or data handling. Some tasks span several kinds of work. The STK references explain the design patterns. The proposed backlog and acceptance checks are specific to Nebula Space Systems.

01 · [Menus, windows and popups](#shell)  
02 · [Object Browser and insertion](#objects)  
03 · [Properties, defaults and units](#properties)  
04 · [Data providers and simulation variables](#data)  
05 · [Analysis Workbench](#workbench)  
06 · [Report & Graph Manager](#reports)  
07 · [Access, constraints and the timeline](#time)  
08 · [Visualization and window properties](#graphics)  
09 · [Coverage, figures of merit and spatial outputs](#coverage)  
10 · [Studies, reproducibility and trust](#studies)

<a id="shell"></a>

### 01 · Menus, windows and popups

**STK pattern** — STK keeps a persistent workspace around the scenario. The active window and selected object influence available commands. Tools can stay open alongside documents. [Workspace windows](https://help.agi.com/stk/Content/gettingstarted/Docking.htm) · [Context-sensitive toolbars](https://help.agi.com/stk/Content/gettingstarted/Toolbars.htm) · [Building a scenario](https://help.agi.com/stk/Content/training/L1_BuildScenarios.htm)

**Studio today** — Studio mixes destinations, actions and toggles in the top bar. Graph opens dependencies. Properties toggles a panel. Changing tasks replaces the right inspector, and the plot, map, dependency diagram and several other results share one bottom slot. Named 2D and 3D tabs retain cameras but share one active view. See [studio.mjs](public/studio.mjs), [workspace-ui.mjs](public/workspace-ui.mjs), [workspace-model.mjs](public/workspace-model.mjs).

- [x] **01.1 · P1 · Interface — Fix the command names and targets.** Rename Graph to Dependencies. Make Properties open the selected item. Give Reports & Graphs a permanent home. Bind menus, toolbar buttons, keyboard shortcuts and context menus to the same commands with a visible target and reasons for disabled actions.
- [x] **01.2 · P1 · Workspace — Keep work open.** Give each report, chart, map and diagram a document tab with its own source, settings and scroll or zoom state. Start with one globe and multiple lightweight documents in split panes. Opening a new chart must leave the previous one intact.
- [x] **01.3 · P1 · Interface — Give each kind of popup one job.** Use a small anchored picker for a reference, a resizable property dialog for staged edits, and a dockable manager for browsing or building. Reserve blocking prompts for decisions such as deleting dependencies or discarding drafts. Escape closes the top layer and returns focus to its opener.
- [x] **01.4 · P2 · Workspace — Restore the desk.** Save splits, tabs, active view, pinned tools and timeline height. Add detach, tile, reset and keyboard navigation. On narrow screens use a pane switcher that retains drafts. Budget simultaneous 3D rendering separately.

**Acceptance check** — Keep a globe, two charts and a report open. Inspect a satellite, open Dependencies and return to the original chart at the same zoom without recomputing it.

<a id="objects"></a>

### 02 · Object Browser and insertion

**STK pattern** — The scenario anchors an ownership tree. A device can belong to a particular vehicle. Insertion offers compatible creation methods for the chosen class and parent. [Object Browser](https://help.agi.com/stk/Content/gettingstarted/GetStart_ObjectBrowser.htm) · [Insert STK Objects](https://help.agi.com/stk/Content/stk/NewObjectTool.htm)

**Studio today** — The existing tree groups records by kind. Spacecraft, scalars, coverage results and reports are siblings at the browsing level. A filter helps if you know the name. It is difficult to answer “What belongs to this satellite?” or “Which studies reference it?” See [studio.mjs](public/studio.mjs), [workspace-ui.mjs](public/workspace-ui.mjs), [lab-model.mjs](public/lab-model.mjs).

- [x] **02.1 · P1 · Interface — Make the scenario the root.** Separate Objects, Components and Outputs browser tabs. Show actual ownership under Objects, with icons, visibility, color and a status indicator. Show membership and dependency references as links so the same satellite can belong to multiple groups. Keep grouping by type as an optional view.
- [x] **02.2 · P1 · Interface — Make selections actionable.** Synchronize tree and viewport selection without moving the camera. Right-click or Shift+F10 opens compatible commands. Double-click opens Properties. Give Focus its own shortcut. Include Rename, Duplicate, Show users and Delete with a dependency preview. Support multi-select for compare and bulk edits.
- [x] **02.3 · P1 · Interface — Unify Insert.** Offer class → compatible parent → method. A satellite can start from the catalog, an orbit design, a state vector or an existing definition. Show the prospective path, units and epoch before creation. Let users insert from a parent or the main menu and land on the same property pages.
- [x] **02.4 · P3 · Model — Support real child objects.** Add ownership and validity rules for attached sensors, antennas, transmitters and receivers as their models become available. Give each its own pointing, availability and constraints. Deleting a parent must distinguish owned children from externally referenced studies.

**Acceptance check** — Insert two spacecraft, then select both and compare a common field. A satellite used by a group and a coverage definition appears once as an object. Removing it from a group leaves the spacecraft intact.

<a id="properties"></a>

### 03 · Properties, defaults and units

**STK pattern** — Properties are organized into pages for the selected entity. A user can distinguish scenario settings from an object’s physical definition, constraints and graphics. [Object properties](https://help.agi.com/stk/Content/training/L1_ObjectProperties.htm) · [Access constraints](https://help.agi.com/stk/Content/stk/AccessConstraintsOverview.htm)

**Studio today** — The inspector provides a summary, visibility, color, focus and relevant actions. Spacecraft editing opens a separate designer, a location uses an inline form and coverage has its own flow. Switching entities changes both the navigation and the edit conventions. See [workspace-ui.mjs](public/workspace-ui.mjs), [design.mjs](public/design.mjs), [definitions.mjs](public/definitions.mjs).

- [x] **03.1 · P1 · Interface — Standardize the Properties dialog.** Use a title with a full object path, page tree on the left, form on the right, and Apply, OK, Cancel and Reset page below. Apply commits a validated change and stays open. Cancel drops only unapplied edits. Retain the last page per class. Show an undo entry for each applied change.
- [x] **03.2 · P1 · Interface — Separate physical and visual settings.** Use shared pages for Basic, Constraints, 2D Graphics, 3D Graphics and Data. Add Orbit, Propagator, Attitude or Position when applicable. Put time, units and defaults on the scenario. Give independent windows a clearly named Window Properties command. Keep the inspector as a quick readout with deep links.
- [x] **03.3 · P2 · Model — Make conventions inspectable.** Show units, valid range, time scale, frame, origin, epoch, source and editability wherever relevant. Separate stored values from display units. Show inherited and overridden values. For catalog snapshots explain what is fixed and offer the existing editable copy workflow.

**Acceptance check** — Change an orbit parameter, apply it, then change a trail color and cancel. Only the orbit change survives. Hiding the track changes no analysis data.

<a id="data"></a>

### 04 · Data providers and simulation variables

**STK pattern** — STK documents data providers by object. Workbench calculations can also be reportable data. This gives a user a way to discover available outputs before building a custom calculation. [Data providers by object](https://help.agi.com/stk/Subsystems/dataProviders/Content/dpIntro.htm) · [Calculation Tool](https://help.agi.com/stk/Content/stk/calcTool.htm) · [External data](https://help.agi.com/stk/Content/training/UseExternalDataInSTK.htm)

**Studio today** — The calculation catalog describes operations and compatible inputs. A report channel resolves to a calculation node. The interface does not expose a uniform inventory of ready-made fields, editable properties and derived outputs for the selected object or pair. Some formula units are user-entered labels. See [component-catalog.mjs](public/component-catalog.mjs), [components.mjs](public/components.mjs), [lab-engine.mjs](public/lab-engine.mjs), [lab-model.mjs](public/lab-model.mjs).

- [x] **04.1 · P1 · Model — Build one searchable field picker.** Start with a satellite, a station and their relative geometry. Browse by owner → provider → field. Show the value at the cursor, meaning, units, sign convention, frame, validity and required second object. Offer Plot, Add column, Use as input and Show on timeline only where the data type fits.
- [x] **04.2 · P1 · Engine — Use the same field everywhere.** Give fields stable references, typed outputs and explicit object bindings. A direct plot can resolve an existing operation behind the scenes. A user should never have to save a calculation just to see altitude. Give derived quantities the same picker, preview and destinations as built-ins.
- [x] **04.3 · P2 · Model — Expose editable inputs as parameters.** Separate editable inputs, calculated outputs and display preferences. Let a compatible input use a literal, named scenario variable, property reference or time-varying series where supported. Show units, allowed ranges, dependency links and cycle errors. Keep “Use this value once” distinct from a live link.
- [x] **04.4 · P3 · Engine — Support outside measurements.** Import timestamped data with units, frame, time scale, interpolation, extrapolation and gap policy. Validate missing timestamps and incompatible dimensions. Preserve dataset version and provenance. Never silently extrapolate outside availability.

**Acceptance check** — Right-click Aurora 01 and plot altitude without opening the builder. Reuse that exact field in a formula. Change km to m for one chart without changing the computation or the other chart.

<a id="workbench"></a>

### 05 · Analysis Workbench

**STK pattern** — The Workbench is organized into Vector Geometry, Time, Calculation and Spatial Analysis. It connects an object browser to installed and user-defined components. A component can become the input of another component. [Analysis Workbench](https://help.agi.com/stk/Content/analysisWorkbench.htm) · [Vector Geometry Tool](https://help.agi.com/stk/Content/stk/vgTool.htm) · [Combining Workbench tools](https://help.agi.com/stk/Content/training/STKAnalysisWorkbenchTools.htm) · [Calculation Tool](https://help.agi.com/stk/Content/stk/calcTool.htm)

**Studio today** — Studio already has typed inputs, a searchable operation catalog, a staged builder, formula bindings, previews, saved tools, dependency tracking and spatial grids. The builder is a modal authoring session. The user still has to decide which operation to create before seeing what the object already provides. See [calculation-builder.mjs](public/calculation-builder.mjs), [calculation-library.mjs](public/calculation-library.mjs), [components.mjs](public/components.mjs), [lab-engine.mjs](public/lab-engine.mjs).

- [x] **05.1 · P1 · Interface — Make browsing the default.** Open a modeless Workbench with an object or pair on the left and compatible Built-in, Scenario and My Tools components on the right. Keep the four families as tabs. Show definitions, inputs, current value, uses, preview and available actions on selection. Reuse the current builder for New and Edit.
- [x] **05.2 · P2 · Model — Treat intermediate results as reusable.** Offer Create, Duplicate, Edit, Replace input, Show dependencies, Plot and Visualize on compatible components. Let a picker create a missing input inline and return to the original field. Distinguish linked references from independent copies when using a saved tool.
- [x] **05.3 · P2 · Engine — Make time a real input.** Expose instants, interval lists, time arrays and availability. Add missing operations for crossing, extrema, duration filters, offsets, intersection, union and exclusion. Show event detection tolerance separately from reporting cadence. Enable per-interval reductions such as peak or integral.
- [x] **05.4 · P3 · Engine — Broaden geometry and spatial composition.** Fill gaps in points, vectors, axes, coordinate systems, transformations, surfaces and spatial fields according to actual workflows. Provide unit-checked arithmetic, condition trees, aggregation across groups and spatial reductions. Preview a vector in 3D or a field on a grid before saving.

**Acceptance check** — Define a named condition with two inputs, retain qualifying intervals longer than one minute and reuse the same list in a chart and a timeline. Edit the threshold once and identify every dependent result.

<a id="reports"></a>

### 06 · Report & Graph Manager

**STK pattern** — STK lets users pick compatible objects, a report or graph style and a time selection. A saved style describes how to present data. Graph content and graph layout have separate controls. [Report & Graph Manager](https://help.agi.com/stk/Content/stk/report.htm) · [Customizing reports](https://help.agi.com/stk/Content/stk/reportcustom.htm) · [Graph content](https://help.agi.com/stk/Content/stk/report-10.htm) · [Graph layout](https://help.agi.com/stk/Content/stk/report-11.htm)

**Studio today** — Studio saves report definitions, plots stacked time series and supports tables, events, CSV and time seeking. Coverage has a separate output path. A user cannot take an arbitrary X field and Y field, select qualifying time intervals and apply that presentation to another pair from one manager. See [studio-plot.mjs](public/studio-plot.mjs), [lab-engine.mjs](public/lab-engine.mjs), [workspace-results.mjs](public/workspace-results.mjs), [workspace-ui.mjs](public/workspace-ui.mjs).

- [x] **06.1 · P1 · Workspace — Separate the style from the open result.** Build a manager with Objects or pairs, Compatible styles, and Time selection. Support built-in, scenario and personal styles. Start with Quick Plot, Quick Report, Save as style, Generate and Rebind. Keep styles, source bindings and open tabs separate. Closing a chart must never delete its style.
- [x] **06.2 · P1 · Engine — Respect the selected times.** Let a report sample the scenario, a subrange or a named interval list. Include interval boundaries and split lines across gaps. Distinguish missing data from zero. Later accept availability, explicit time arrays and event instants. Include the time selection in cache keys and exports.
- [x] **06.3 · P1 · Interface — Make a basic graph editor.** Allow time or another scalar as X, multiple Y series, grouping by pass or object, and overlay or separate panes. Pick units and axes explicitly. Add a linked cursor and draggable zoom. Start with time and XY plots, including an inspector for each point’s time.
- [x] **06.4 · P2 · Interface — Make reports and graphs editable documents.** Give tables a column chooser, reorder, units, precision, sort, filters, per-pass summaries and export. Give charts titles, legends, axis ranges, shared scales, automatic or fixed limits, styles, threshold lines and annotations. Expose live readouts, strip charts, event bars and polar plots as other displays fed by the same fields.

**Acceptance check** — Plot range rate against elevation for each pass. Save that style, rebind it to a second satellite and overlay both with consistent units. Export only the displayed samples. No lines should join separate passes.

<a id="time"></a>

### 07 · Access, constraints and the timeline

**STK pattern** — Access starts with a primary object and one or more partners. Constraints affect valid intervals. Timeline View can place time components on individual rows alongside animation controls. [Computing access](https://help.agi.com/stk/Content/training/L1_AccessReports.htm) · [Access constraints](https://help.agi.com/stk/Content/stk/AccessConstraintsOverview.htm) · [Timeline View](https://help.agi.com/stk/Content/gettingstarted/GetStart_7_TimelineView.htm)

**Studio today** — Contact conditions and event intervals already exist. The main timeline is a single slider with forward speeds. Events are normally inspected through an output. There is no persistent Access manager tying a pair, its active constraints and its result intervals to a named row on that slider. See [studio.mjs](public/studio.mjs), [components.mjs](public/components.mjs), [lab-engine.mjs](public/lab-engine.mjs), [studio-plot.mjs](public/studio-plot.mjs).

- [x] **07.1 · P1 · Workspace — Make Access a relationship users can reopen.** Start on either endpoint. Choose partners, analysis period and constraints. Save a named relationship with directed roles where needed. Expose intervals, relative geometry, summary, reports and “show on timeline” together. Use the existing geometry and event evaluator for the first supported pairs.
- [x] **07.2 · P1 · Interface — Give the timeline rows.** Keep play controls, clock, step size and time range at the bottom. Pin access and other interval lists as named lanes. Add zoom, pan, fit, previous or next event, step in either direction and jump to boundary. Keep overview, selected analysis period and playhead distinct.
- [x] **07.3 · P2 · Engine — Explain why an interval exists.** List active constraints from both endpoints and the relationship. Show limiting conditions at entry and exit, unavailable data and the effect of temporarily disabling one constraint. Add reverse playback and time-linked selection across charts, tables and windows.

**Acceptance check** — Click the second contact in a timeline lane. The map, globe, graph cursor and table select the same time. Inspect which condition ended contact and change it at its source.

<a id="graphics"></a>

### 08 · Visualization and window properties

**STK pattern** — STK provides graphics controls at more than one level. A 3D window has its own properties, camera target and reference axes. Object properties control how an object is drawn. [3D Graphics window](https://help.agi.com/stk/Content/vo/vowindow.htm) · [Window properties](https://help.agi.com/stk/Content/vo/windowproperties.htm) · [Object properties](https://help.agi.com/stk/Content/training/L1_ObjectProperties.htm)

**Studio today** — Named views, 2D and 3D cameras, Earth-fixed and inertial modes, visibility, color, labels, vectors and specialized footprints provide a strong start. It is difficult to answer whether a change affects the selected object everywhere, this view alone or the underlying simulation. See [workspace-model.mjs](public/workspace-model.mjs), [workspace-ui.mjs](public/workspace-ui.mjs), [studio-layer.mjs](public/studio-layer.mjs), [link-panel.mjs](public/link-panel.mjs).

- [x] **08.1 · P2 · Workspace — Make scope explicit.** Offer Scenario defaults → Object graphics → Window overrides, with a visible inheritance indicator and Reset to inherited. Add per-window object filtering. Keep physical attitude and propagation separate from rendered orientation offsets, model scale, labels and trails.
- [x] **08.2 · P2 · Interface — Put camera tools on the viewport.** Add a compact local toolbar for target, view from, view toward, reference axes, stored views and follow mode. Provide 2D projection and map layer controls where supported. Link time across panes while allowing independent cameras. Preserve free orbit.
- [x] **08.3 · P2 · Engine — Bind data to appearance.** Allow a scalar to drive color, size, label text or a contour. Let a condition drive visibility or highlighting. Expose units, legend, range, missing-data style and time mode. Reuse footprint and vector rendering as destinations for compatible fields. Show current weather age when scenario time differs.
- [x] **08.4 · P3 · Workspace — Compare independent scenes.** Introduce concurrent map and globe panes, then multiple active globes with explicit render budgets. Share ephemerides and tile resources. Reduce inactive rendering first and make paused views visibly identifiable.

**Acceptance check** — Show one satellite’s path only during a saved interval list in a map. Keep the entire path in a second view. Scrubbing advances both, and neither choice alters computed access.

<a id="coverage"></a>

### 09 · Coverage, figures of merit and spatial outputs

**STK pattern** — A Coverage Definition specifies the problem. Several Figure of Merit objects can be associated with it, allowing multiple measures to be studied for the same coverage geometry. [Coverage Definition](https://help.agi.com/stk/Content/training/StartCoverage.htm) · [Figure of Merit](https://help.agi.com/stk/Content/cov/fom.htm)

**Studio today** — Nebula Space Systems already has coverage definitions, assets, figures, maps, curves, tables and expressions over a set of coverage metrics. Spatial grids and instantaneous signal footprints have other workflows. A general scalar or interval definition cannot automatically be selected wherever a coverage metric is needed. See [definitions.mjs](public/definitions.mjs), [figures.mjs](public/figures.mjs), [workspace-results.mjs](public/workspace-results.mjs), [link-panel.mjs](public/link-panel.mjs).

- [x] **09.1 · P2 · Model — Give figures a visible parent.** Show Coverage Definition → Figures of Merit in the object tree. Put assets, grid, constraints and analysis period on the definition. Give each figure its own metric, aggregation, satisfaction threshold and graphics pages. List dependent reports as links.
- [x] **09.2 · P2 · Engine — Unify spatial and report inputs.** Support compatible Workbench scalars, conditions and interval lists at grid points. Explicitly select reduction across assets, time and space, in that order or another stated order. Distinguish instantaneous, accumulated and individual-point results. Explain unsupported dependencies.
- [x] **09.3 · P2 · Workspace — Use one display system.** Expose coverage data through the same field picker and report styles. Route spatial outputs to a map, globe, point history, histogram or table. Retain one-click ground footprint and signal examples as editable presets. Reuse computed access if only a figure’s color or summary changes.

**Acceptance check** — Create two figures under one definition. Display a map and a selected grid point’s history together. Changing the map palette recomputes no geometry. Changing the asset set marks both figures for refresh.

<a id="studies"></a>

### 10 · Studies, reproducibility and trust

**STK pattern** — The STK and ModelCenter training workflow illustrates choosing model inputs and output measures for a trade study. That is an integration example. It should be evaluated separately from the core Workbench. [Trade studies with ModelCenter](https://help.agi.com/stk/Content/training/StartAnalyzer.htm)

**Studio today** — Studio has component sweeps, coverage trades, caching, script support, scenario export and saved definitions. Study inputs differ by workflow. Reopening a saved report can regenerate values. Users need to know whether they are viewing a live explanation of the scenario or evidence of an earlier run. See [lab-trade.mjs](public/lab-trade.mjs), [definitions.mjs](public/definitions.mjs), [lab-engine.mjs](public/lab-engine.mjs), [workspace-model.mjs](public/workspace-model.mjs).

- [x] **10.1 · P1 · Workspace — Show validity before adding more outputs.** Give each result an object path, sampled interval, units, source revision and status. Distinguish Current, Computing, Out of date, Frozen, No valid samples and Failed. Show problems in a Messages pane with a link to the offending property. Never silently pair stale data with a new timestamp.
- [x] **10.2 · P2 · Model — Make edits traceable.** Use the dependency graph to show affected users, explain a refresh, cancel work and recompute only affected results. Add explicit snapshots with input versions, epoch, frame, units, cadence and tolerances. Restore references and layouts when reopening a scenario and migrate existing projects.
- [x] **10.3 · P3 · Engine — Generalize parameter studies.** Pick editable inputs through the property browser. Select responses from the same providers and components as reports. Define bounds, cases, constraints, objective, reduction and minimum valid data. Compare against baseline, inspect failed cases and promote a chosen case to a separate scenario. Keep scripting optional.

**Acceptance check** — Sweep an elevation threshold and an orbit parameter, then compare total valid contact duration and peak closing speed per case. Open one case as a separate scenario. Reopen the original with its inputs and frozen results unchanged.

## End-to-end test for the redesign

Use the [Aurora example described in Studio](STUDIO.md) and complete these steps without a script, a JSON edit or a new application command dedicated to this study.

1. Select Aurora 01 and North Atlantic in either order. Create an access relationship and open its report without writing an expression.
2. Create a named minimum elevation of 10°. Intersect the valid contact periods with spacecraft sunlight. Keep continuous intervals of at least 60 seconds. Verify that the duration filter applies after the intersection.
3. Use the result as a time selection. Sample range rate and elevation every 5 seconds, retain exact interval boundaries, and report peak closing speed per pass. Show which extrema are sampled and which are refined. Mark unavailable data separately from failed conditions.
4. Plot range rate against elevation, one curve per pass. Show the same intervals on the timeline and highlight them on the orbit. Clicking a point seeks the clock to that sample, including when two points have the same elevation.
5. Change 10° to 20° once. Every affected display should refresh or show that it is out of date. The new valid time should be a subset of the old valid time. A pass with no qualifying samples must not appear as a zero-speed pass.
6. Rebind the style to Aurora 02 without editing the original analysis. Save, close and reopen. Verify bindings, views, units, time selections and window layout. Confirm the original project still opens in a migrated copy.

**Test transfer to a different question.** Use the same tools to find the time spent below a chosen battery charge during eclipse. Select charge and illumination, create a condition, intersect intervals, total duration by orbit and color the relevant path segments. If that requires a new “Battery in eclipse” button, the redesign has missed its purpose.

**Preserve existing work.** Open saved calculation tools, catalog snapshots, coverage definitions and named viewer windows before and after migration. Compare fixed-input sample values and event times at the same tolerances. Styles, visibility and window arrangement must never change physical outputs. Keep specialized tools as discoverable shortcuts to inspectable definitions.
