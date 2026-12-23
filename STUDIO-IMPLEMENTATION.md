# Nebula Space Systems Studio · Implementation record

[Follow-up roadmap and acceptance evidence](STK-PARITY-STATUS.md) · [Fleet study](UNIFIED-STUDY.md)

[Start Studio](http://127.0.0.1:4173/?mode=analysis) · [Try Aurora](http://127.0.0.1:4173/?studio=aurora) · [Walkthrough](STUDIO.md) · [Original review and acceptance checks](STK-WORKFLOW-REVIEW.md)

The review identified 36 changes across ten areas. This record describes what each change means in the running application, where to find it and how to check it. The scope is the workflows in that review. STK project interchange and full product parity are outside this implementation.

![Aurora with two globe cameras and a map](output/Studio-companion.jpg)

[Further implementation and validation](STUDIO-MILESTONES.md) covers the next six milestones.

## The working model

The scenario owns spacecraft, places, attached devices, analysis components, reports and coverage definitions. A calculation references a stable object ID. An access relationship owns its input gates and produces an interval list. A report binds channels to a time selection. A style can generate another independent definition by substituting compatible roles. Tabs display results and have independent view state. The scenario clock ties them together.

A report definition normally recomputes on demand. **Link live** follows its source through recalculation and study cases. Freezing captures a separate copy. An imported measurement or captured point history is a series of supplied numbers. A snapshot of a spatial result records a source dependency and retains its original samples. Re-capture the series when the upstream study changes. A chart label, display conversion or hidden marker has no effect on propagated positions.

## Checklist and evidence

The references in the last column point to the source or a focused test. The browser checks below exercise workflows across these modules.

| ID | Working behavior | Reference |
| --- | --- | --- |
| 01.1 | The menu bar, selection menu, toolbar and shortcuts dispatch named commands. Properties targets the selection. Reports & Graphs and Dependencies have permanent entries. Disabled commands explain requirements on hover. | [Commands](public/studio-actions.mjs) |
| 01.2 | Report, table, map and diagram tabs retain their own display while another document is active. Tile two documents or fold them beside the viewer. | [Documents](public/studio-documents.mjs) |
| 01.3 | References use compact selectors. Move, resize, dock and minimize managers. Apply edits in Properties. Escape dismisses the upper layer and restores focus where possible. Delete has a dependency review. | [Window handling](public/studio-desk.mjs) |
| 01.4 | Persist window selection, document bindings, plot zoom, split widths, lane height, docked analysis managers and floating results. Use Ctrl+Shift+Right, Window → Reset layout or the narrow-screen pane controls. | [Layout](public/studio-layout.mjs) |
| 02.1 | The browser starts at the scenario. It separates objects, components and outputs. Devices and figures appear under their owners. Group members are links. Rows carry visibility, color or result state where applicable. | [Browser](public/studio-browser.mjs) |
| 02.2 | Pick in the tree or scene, use F to focus, double-click for properties or Shift+F10 for commands. Multi-select for data comparison and bulk visibility. Inspect users before deletion. | [Browser test](tests/studio-shell.browser.mjs) |
| 02.3 | Insert → Insert object offers class, compatible parent, method, path, units and epoch. Spacecraft support design, Cartesian input, catalog, elements, ephemerides or copying. The short routes open the same designers. | [Insertion](public/studio-actions.mjs) |
| 02.4 | Attach a sensor, antenna, transmitter or receiver. Pointing, cone, constraints, availability and applicable radio parameters belong to the device. The delete preview distinguishes children and external dependencies. | [Devices](public/studio-devices.mjs) |
| 03.1 | Property pages stage changes. Apply validates and stays open. OK commits and closes. Reset page and Cancel discard pending changes. The editor remembers the last page by class. Undo and redo track applied property changes. | [Properties](public/studio-properties.mjs) |
| 03.2 | Scenario time, units and defaults, orbit and propagator, attitude, position, constraints, data and per-view graphics have distinct controls. Access, devices and spatial figures use specialized editors. | [Inspector and editors](public/studio.mjs) |
| 03.3 | The editor distinguishes source epochs and frames, fixed inputs and editable designs, physical units, inherited graphics and display conversions. A catalog design starts from a copy. | [Properties](public/studio-properties.mjs) |
| 04.1 | Browse a source alone or with a partner. Search providers and scenario components. Inspect the sampled UTC value, references, units, sign or frame information and compatible actions. | [Field picker](public/studio-manager.mjs) |
| 04.2 | A quick plot materializes the selected operation with bound IDs. Reuse that field in a formula, report, interval, spatial study or display without manually recreating it. | [Providers](public/studio-catalog.mjs) |
| 04.3 | Compatible numeric inputs accept constants, named variables, physical property references and time series. Use once copies a sample. Live links participate in dependency validation. | [Parameters](public/studio-data.mjs) |
| 04.4 | Import an ordered UTC series with units, reference context, source/version, interpolation, gap limit and explicit endpoint policy. Missing is the default outside availability. | [Import test](tests/studio-data.browser.mjs) |
| 05.1 | Analysis Workbench opens on a browsable source or pair. Switch between Vector Geometry, Time, Calculation, Spatial Analysis and My tools. Select a field to see its definition, value, uses and actions. | [Workbench](public/studio-manager.mjs) |
| 05.2 | Use existing components by reference, create an input inline, duplicate a calculation, replace a reference, inspect dependencies or instantiate an independent saved tool. | [Builder](public/calculation-builder.mjs) |
| 05.3 | Conditions, intervals, instants, availability, entries, exits, offsets, duration filters, logical operations and local extrema feed sampling. Choose the event search step separately. Summaries include pass extrema and integrals. | [Time](public/studio-time.mjs) |
| 05.4 | Compose positions, vectors, axes, local frames, transforms, scalar arithmetic, constraints, group reductions and geographic grids. Preview a rotatable direction or a field at the cursor before applying. | [Components](public/components.mjs) · [Preview test](tests/studio-spatial.browser.mjs) |
| 06.1 | Use built-in, scenario or personal report styles. Save a named style, bind compatible roles and generate a copy. Closing a document leaves the style intact. | [Style test](tests/studio-style.browser.mjs) |
| 06.2 | Sample a range or interval list at a regular step with boundaries, explicit instants, dataset times, event edges or refined extrema. Cache keys include the domain. CSV preserves UTC and pass information. | [Engine](public/lab-engine.mjs) |
| 06.3 | Plot time or a scalar against multiple Y fields. Separate lanes or overlay matching units. Inspect UTC samples, zoom, seek and compare two independently timed reports without joining passes. | [Chart renderer](public/studio-chart.mjs) |
| 06.4 | Choose columns, labels, order, units, precision and colors. Filter and sort tables. Add limits, reference lines and annotations. Choose live, strip, polar, event-bar, points or line views. CSV follows the displayed selection. | [Tables and displays](public/studio-plot.mjs) |
| 07.1 | Start from either endpoint, name directed access, set period and constraints, then reopen the same relationship to inspect geometry, summary, timeline and reports. | [Access](public/studio-catalog.mjs) |
| 07.2 | Pin lanes below the scenario overview. Zoom, pan, fit, step, reverse, jump to boundaries and highlight matching orbit segments. Hatched gaps mark unavailable time. | [Timeline](public/studio-timeline.mjs) |
| 07.3 | Compare a temporary constraint omission, inspect limits at entry and exit and review unavailable time. Click into a pass to synchronize the chart, table and viewer. | [Contact workflow](tests/architecture.browser.mjs) |
| 08.1 | Apply scenario defaults, object graphics and window overrides. Restore inherited values or filter objects in just one window. Ride model offsets and scale are visual. | [Graphics](public/studio-settings.mjs) |
| 08.2 | Camera offers from, toward, up, frame, follow and stored views. Drag for free orbit. The 2D map uses equirectangular projection. Window properties control layers. | [Cameras](public/studio-camera.mjs) |
| 08.3 | Scalars drive marker label, size or color. Conditions control visibility or highlighting. Set time mode, scale and missing behavior. Display selected paths during a named interval and view the age of current cloud imagery. | [Graphics test](tests/studio-style.browser.mjs) |
| 08.4 | Add up to two comparison panes sharing the main renderer, textures and position evaluation. Move cameras independently. Each pane has a refresh limit, path toggle, UTC stamp and pause control. | [Comparisons](public/studio-scene.mjs) |
| 09.1 | A coverage definition owns assets, region, period, constraints and figures of merit. Each native figure exposes metric, reduction, satisfaction and palette settings. Follow links to related outputs. | [Figures](public/studio-study.mjs) |
| 09.2 | Bind a location-dependent scalar, condition or interval to the chosen grid or target set. Choose the asset reduction, then time, then space. View instantaneous values, aggregates or a selected location. | [Spatial engine](public/studio-spatial.mjs) |
| 09.3 | Browse spatial sources with report fields. Open a map, 3D layer, histogram, table or point history as supported. Capture a series for report styles. Native coverage reuses the last matching geometry for changes to a figure. | [Coverage displays](public/workspace-results.mjs) |
| 10.1 | Documents distinguish computing, current, stale, frozen, empty, failed or stopped results. Read the time range, units and revision. Hover the status for source information. Messages links errors to available properties. | [Result state](public/studio-documents.mjs) |
| 10.2 | Input signatures drive invalidation and cache reuse. Stop cancels the active run. Freeze includes the scenario epoch, source, frame, raw values, units, cadence and event settings. Earlier scenarios get default workspace values. | [Persistence](public/workspace-model.mjs) |
| 10.3 | Combine supported spacecraft, location and component parameters in one study. Select metrics, reductions, constraints, objectives, baseline, invalid-case policy and valid-time limits. Promote one case to a separate scenario. | [Studies](public/lab-trade.mjs) · [Guide](LAB-TRADES.md) |

## Reproduce the checks

The [Aurora walkthrough](STUDIO.md) gives the GUI steps. The tests use synthetic orbits and a local offline server. The scenes illustrate the interface, with cached imagery where available.

- [Contact analysis](tests/architecture.browser.mjs) creates a sunlit relationship, checks the trial and timeline, tiles an XY chart and table, changes the threshold, generates a style for another satellite and restores the overlay. It checks the downloaded CSV after zooming.
- [Engine tests](tests/studio-architecture.test.mjs) compare the 10° and 20° domains, bracket peaks, reject unit errors, check missing intervals and compare promoted orbit and mask combinations against independent evaluations.
- For the alternative study, choose **Battery charge**, apply a threshold, combine it with **Full Earth shadow** using AND, and add the result to a report. Use the **North of equator** condition under **Group by interval entries**. Read the **Groups** table. The engine test verifies that the orbit totals sum to the full duration. The edge groups can be partial orbits.
- [Property tests](tests/studio-shell.browser.mjs), [data tests](tests/studio-data.browser.mjs), [scene tests](tests/studio-scenes.browser.mjs), [style tests](tests/studio-style.browser.mjs) and [spatial tests](tests/studio-spatial.browser.mjs) cover editing, selection, storage, projection, data bindings, previews and reuse.
- Run `node --test tests/*.test.mjs` for numerical and model checks. Run `node tests/architecture.browser.mjs` for the contact workflow. Each browser test launches a clean Chromium session. Set `CHROME_PATH` if the executable is outside the supported locations.

[Report manager](output/Studio-manager.jpg) · [Linked table and chart](output/Studio-tiled.jpg) · [Overlaid reports](output/Studio-overlay.jpg) · [Spatial analysis](output/Studio-spatial.jpg) · [Property editor](output/Studio-properties.jpg)

## Boundaries to keep in mind

- Floating panels remain inside the browser. Scenario save restores supported layouts, document definitions and zoom. Unapplied form drafts and transient table filters stay local to the open session. A paused comparison preserves the frame while open. Reopening recreates it at the saved scenario time.
- The main viewport gets rendering priority. Comparisons render at most one per primary frame with limits of 2, 8, 15 or 24 fps and a 900 × 560 pixel budget per pane. The path is sampled. Use the event list for precise boundaries. Compare panes use their own view settings from the time they are added.
- Event detection requires a bracket. The 1 ms refinement tolerance is a numerical stopping rule. It implies no such physical accuracy. Check convergence by reducing the search and report steps, grid spacing and integration steps. Imported numbers have a UTC time axis and user-supplied reference context. Formula units require analyst review.
- A Workbench figure can inherit coverage limits, extend them with a condition, or replace them with its source. Existing independent figures retain their original constraints. Group reductions can follow membership or bind a fixed set. The current weather overlay is independent of analysis time. Use [time-bounded measurements](GEOGRAPHY.md) for environmental calculations.
- Frozen reports use browser storage. Portable projects preserve their recorded inputs and samples. Time series imports use available browser memory. See [Result providers](RESULT-PROVIDERS.md). The default library is browser-local. File → Project library also supports deliberate file and folder exchange. Review private locations, measurements and source metadata before sharing a full scenario or frozen export.
- Supported object and component types define the available analyses. Custom scalar expressions and compositions work through the GUI. A new physical model, a new external data format or an unsupported coordinate transformation still requires implementation. The [model scope](STUDIO.md) and [component guide](COMPONENTS.md) document the assumptions.
