# Nebula Space Systems · Application cohesion

[Operator guide and scripting examples](COHESION-GUIDE.md) · [Studio](STUDIO.md) · [Screenshots and regression logs](output/Cohesion) · [Scope](COHESION-GOAL.txt)

## Release assessment

The nine phases below cover integration of existing functions. Results measure the exercised workflows and interfaces. They do not certify numerical models, all mission configurations or feature parity with STK.

| Phase | Verification | Evidence |
| --- | --- | --- |
| 1 · Navigation | Studio desktop and compact inspectors with zero horizontal overflow. Keyboard focus returns after Escape. Live catalog, 2D and 3D switching, mobile access, ride and sky with the same Find shortcuts. | [Desktop](output/Cohesion/current/satellite.png) · [compact](output/Cohesion/current/compact.png) · [catalog](output/Cohesion/workspace-catalog/live-navigation.log) · [sky](output/Cohesion/workspace-ride/live-navigation.log) |
| 2 · Properties | Routed 462 selection entries across 20 GUI project exports. Required each editor to have a valid owner. Checked access and spatial dispatch separately. Checked draft preservation, edits and protected deletion through the GUI. | [Project check](output/Cohesion/current/cohesion-evidence-unit.log) · [routes](output/Cohesion/current/cohesion-unit.log) · [recovery](output/Cohesion/missions/cohesion-recovery.log) · [equipment](output/Cohesion/missions/cohesion-equipment.log) |
| 3 · Quantities | Checked action eligibility against the operation catalog and found 302 eligible calculation entries in the exported projects. Tested formula units, input drivers, linked analyses, vector axes and a three-case objective with a constraint. | [Explorer](output/Cohesion/current/explore-unit.log) · [links](output/Cohesion/current/links-unit.log) · [axes](output/Cohesion/missions/axes-commands.json) · [inspect at UTC](output/Cohesion/current/value-request.png) |
| 4 · Workspace | Keyboard and pointer sizing, including results. Fixed and offset views. Reopened an older saved map and verified the same descending node at three seeks with a 628.125 s offset. The comparison test now waits for both maps to finish progressive rendering. | [Clock samples](output/Cohesion/current/graphics-stroke-clocks.log) · [maps](output/Cohesion/current/Strait-clocks.png) · [separate window](output/Cohesion/workspace-popup/graphics-detached.log) · [controls](output/Cohesion/current/controls-unit.log) |
| 5 · Persistence | Remapped two GEO spacecraft, selectively applied a preset, appended, undid and exported. Verified single-object inheritance and unrelated overrides after reimport. | [Preset library](output/Cohesion/workspace-studio/presets-studio-library.png) · [log](output/Cohesion/workspace-studio/graphics-presets.log) · [inheritance](output/Cohesion/inheritance/graphics-inheritance.log) |
| 6 · Results | Tested an offset readout 1 ms before and at a threshold, inspected decoded video frames and checked restoration. Compared a 97-sample report already open at rows 8–12 to a 289-sample report. Fixed silent reuse of the five-row block. Displayed and exported full counts agree. | [Frame checks](output/Cohesion/current/graphics-readout-inspector.log) · [comparison](output/Cohesion/missions/overlay-comparison.png) · [export options](output/Cohesion/current/export-unit.log) · [report export](output/Cohesion/current/report-export-unit.log) |
| 7 · Automation | Reviewed 20 saved programs against the command schema. Independently executed the catalog examples and replayed mission edits. Tested cancellation and copy fallback. | [Command inventory](COHESION-GUIDE.md) · [executable examples](output/Cohesion/current/catalog-unit.log) · [timeline](output/Cohesion/missions/layout-timeline.json) · [overlay](output/Cohesion/missions/overlay-comparison-script.json) · [AI replay](output/Cohesion/missions/cohesion-ai-replay.log) |
| 8 · Architecture | Property resolution and destinations live in the registry. Selection rendering lives in the inspector. The desk owns tools and shared selection. Guarded missions rejected unexpected writes and server analysis requests. Verified 85 assets by SHA-256 over both HTTP routes without a restart. | [Import and worker checks](output/Cohesion/current/architecture-unit.log) · [GUI harness](tests/cohesion-session.mjs) · [local and LAN](output/Cohesion/current/service.log) |
| 9 · Release | 125 passing checks across 22 serial unit and saved-artifact suites. Browser workflows are recorded separately. The mission records below include deliberately adverse outcomes as well as successful designs. | [Test logs](output/Cohesion/current) · [GUI evidence](output/Cohesion/missions) · [saved project regression](tests/cohesion-evidence.test.mjs) |

### Remaining limits

- The combined Live navigation process reached the memory stop. Each separate workflow passed in a fresh compact browser. No full-resolution endurance claims, physical-device tests or concurrent browser benchmarks. Job private commit excludes shared GPU allocations.
- The browser uses local fixture elements and weather during these workflows. Static asset verification covers both installed addresses. It does not exercise Internet feed availability, physical devices on the network or operating-system clipboard permissions. The fallback was exercised by withholding clipboard access.
- Registry checks cover the operation catalog and saved mission shapes. They do not click every field or permutation. Some quantities need a compatible location, time interval, input type or reference object. Generated channels can lead back to their owning specialist editor.
- Recording captures model and supported workspace edits. Use explicit script previews for timeline, overlays and read-only requests. Separate analysis jobs, data publication, local preferences and browser window placement have their own controls. A checked program still needs to run on the intended project revision.
- Comparison estimates cover input samples. Both full series and the rendered plot require additional memory. For long runs use a report selection or stream blocks separately. The memory guard is part of the test harness.

### Reproducing the checks

From the installation directory, set `ORBITAL_EARTH_MEMORY=compact` and point `ORBITAL_TEST_OUTPUT` to an isolated writable directory. Run `python -I -B validation/guarded_graphics.py NAME` for one suite at a time. Unit names match the log stems. The saved-artifact suite reads the checked GUI output directory. For Live use `live-navigation` with `ORBITAL_EXPORT_GROUP` set to one of `catalog`, `layers`, `handoff`, `mobile` or `ride` per process. Unset that variable before other checks. Preserve the release evidence.

Run browser cases in dependency order within the same new output directory. Each stem below takes the prefix `cohesion-`. Use a separate fresh guarded process for each.

1. `coast`, `replay`, `survey`, `recovery`
2. `fleet`, `fleet-replay`, `layout`, `views`, `views-repeat`
3. `link`, `link-repeat`, `axes`, `equipment`
4. `navigation`, `nav-repeat`, `systems`, `systems-repeat`
5. `ai`, `ai-replay`, `overlay`, `console`, `review`, `quantity`

This is the working ledger for the nine-phase integration goal. A checked gate needs implementation, a reproducible check and evidence. Keep it separate from the earlier graphics release. Keep the existing visual language, client-side simulation, local deployment and project formats. No new analysis domains.

## Starting point

The [mission roadmap](MISSION-ROADMAP.md) sets out the Live to Studio journey. The [product audit](ROADMAP.md), [engineering](MISSION-ENGINEERING-ROADMAP.md), [attitude](ATTITUDE-ROADMAP.md), [automation](AUTOMATION-ROADMAP.md) and [graphics](GRAPHICS-ROADMAP.md) ledgers establish prior tests and limits. Preserve those capabilities. See [Studio](STUDIO.md), [workspace controls](WORKSPACE-CONTROLS.md), [exports](STUDIO-EXPORT.md), [graphics guide](VIEWER-GRAPHICS.md), [architecture](ARCHITECTURE-BOUNDARIES.md) and [project guide](PROJECT-GUIDE.md). Use the [STK Object Browser](https://help.agi.com/stk/Content/gettingstarted/GetStart_ObjectBrowser.htm) as a reference for acting directly on a selected object.

Live uses app, flight and the sky renderer. Studio owns scenario edits and selection in studio.mjs. studio-desk, studio-actions and workspace-ui supply overlapping actions. studio-properties dispatches specialized editors. Studio documents, comparisons, monitor windows and the main renderer each have their own lifecycle. The graph, component definitions, Workbench operations, command catalog and existing project validator are the authority for compatibility. Prefer shared descriptors and pure changeset builders over new duplicate menus or a parallel store. Preserve worker cancellation, source revisions and lazy loading.

### Baseline GUI audit

[Guarded Aurora walkthrough](tests/cohesion-review.browser.mjs) · [log](output/Cohesion/baseline/cohesion-review.log) · [measurements](output/Cohesion/baseline/review.json). The satellite [inspector](output/Cohesion/baseline/satellite.png) used 1682 px of content for 563 px of available height at 1220 × 760. Eight tool actions preceded orbital state. The [compact case](output/Cohesion/baseline/compact.png) used 1701 px for 459 px. [Properties](output/Cohesion/baseline/properties.png) opened a separate multi-page editor. The [active window](output/Cohesion/baseline/view.png) had different names in the tab strip, menu, toolbar and inspector. The context menu discarded a graphics action already offered by the object registry. Results, window settings and properties competed for the same space. Peak private job commit was 1400.3 MiB. Baseline recorded before product changes.

## Gates and order of work

Each phase builds on the preceding interface contracts. Architecture and GUI regression checks run alongside feature work. Test the workflow through real controls and compare the saved state or rendered output with independent observations. Include incompatible, empty and cancelled cases.

### 1. Application design

- [x] Align command names, buttons, icons, keyboard shortcuts, search and menu availability across Live and Studio. Check keyboard focus, Escape and overflow at desktop, compact and narrow layouts.
- [x] Align heading hierarchy, spacing, dialogs, error and progress feedback. Compare screenshots at 1220 × 760 and 960 × 650. No inspector horizontal overflow. Critical selection actions must be visible before scrolling. Make room for the scene when results are open.

### 2. Object inspector

- [x] One selection inspector for every graph kind. Contextual access to dynamics, attitude, graphics, equipment, constraints, calculations and connections. Verify all applicable routes against the registry, reach properties and linked inputs without hunting through unrelated tools.
- [x] Exercise insertion, editing, duplicate, multi-selection and bulk changes, dependency-safe delete and undo. Verify active object, selected set and saved project after each. Preserve existing specialized editors and in-progress work.

### 3. Reusable quantities

- [x] Share a type-aware action catalog across browser, inspector, quantity explorer and results. Account for scalar, vector, axes, expression, attribute, condition and interval producers. Every applicable source must be discoverable. Test both eligibility and rejected combinations.
- [x] From a source, reach chart, table/report, spatial map, style, annotation, condition, derived calculation, parameter study and export where compatible. Preserve IDs, units, interval semantics and input roles. Compare emitted results at start, boundary and end.

### 4. Workspace

- [x] Synchronize selection, focus, time and camera context across main 2D/3D, charts, timeline, comparisons and detached windows. Verify independent, fixed and offset clocks and views through seek, edit and close.
- [x] Verify keyboard and pointer resize, dock, float, restore and reusable workspace layouts after reload. Recover off-screen panels and keep scene controls reachable in compact layouts.

### 5. Persistence

- [x] Display scope, inheritance, override and reset behavior. Distinguish project settings, browser preferences, shared styles and independent copies. Test draft, preview, Apply, Cancel, undo/redo, preset transfer and save/reload against actual state.
- [x] Recover edits after interruption. Verify changed source, incompatible input and stale output behavior without overwriting unrelated work. Check old fixtures.

### 6. Results

- [x] Consistent exploration and styling across plots, tables, coverage maps, pinned graphics and annotations. Navigate from output to its exact source, select a row or instant, and confirm clock, units and highlighting across views.
- [x] Reproduce comparisons and exports with selection, formatting and revision provenance. Verify unavailable and stale cases. Decode images and compare exported rows with displayed data.

### 7. AI and human collaboration

- [x] Inventory GUI actions against documented scripting routes. Share command construction and validation. Offer copyable, executable versions of meaningful actions with stable IDs, inputs, dependencies and scope. Check clipboard fallback on LAN HTTP and avoid leaking private data.
- [x] Run a scripted mission, inspect and change it in Studio, capture the changes, replay them on the same baseline and compare the resulting scenario, graphics and numerical results. Check rejected actions and cancellation.

### 8. Architecture

- [x] Extract coherent responsibilities from oversized modules including inspector rendering, action availability, property definitions, shared state and validation. Remove duplicate execution paths without introducing dependency cycles. Check imports, old public commands, scenario round trips and worker isolation.
- [x] Keep all calculation paths browser-side. Verify installed static assets against localhost and LAN with no unnecessary service interruption. Preserve H: installation and caches.

### 9. Release validation

- [x] Build through the GUI from blank projects and analyze a constellation, Earth observation mission, communications link, navigation mission, maneuver sequence and spacecraft systems case. Preserve project files, screenshots, measured results, script round trips and fixes. Test the AI-created case separately.
- [x] Repeat affected regression suites individually. Publish guide, acceptance matrix and known gaps. Check the full goal against current evidence. Sustained hardware stress and physical-device benchmarks are deferred.

## Operating constraints

Use the existing Windows guard for one test tree at a time, offline fixture feeds, compact Earth imagery, and isolated output folders. No parallel browsers, stress runs or automatic server restarts. Stop a job under memory pressure. Do not attribute shared GPU memory to the job's private memory number. Record corrections and test failures with the affected gate.

## Evidence log

### Live, analysis and viewer integration

- [x] [Live navigation](tests/live-navigation.browser.mjs) with a 37-object offline feed. The [combined run stopped](output/Cohesion/live/live-navigation.log) at 1725.4 MiB. With the original guard in place the individual [catalog](output/Cohesion/workspace-catalog/catalog.png), [mobile access](output/Cohesion/workspace-mobile/mobile.png), [Studio return](output/Cohesion/workspace-handoff/handoff.png), [layer reload](output/Cohesion/workspace-layers/live-navigation.log) and [ride to sky](output/Cohesion/workspace-ride/live-navigation.log) runs passed. Peak across these fresh browsers was 1462.2 MiB. These checks do not establish sustained memory use.
- [x] [Globe and map](output/Cohesion/missions/cohesion-views.log) with [script replay](output/Cohesion/missions/cohesion-views-repeat.log). Verified ECEF to ECI preview without moving the original camera, a custom map grid, close, undo and recorded settings. [Reopened map](output/Cohesion/missions/reopen-map.png) and [globe](output/Cohesion/missions/reopen-orbit.png) matched display, layers, graphics and camera, rotation tolerance 1e-10.
- [x] Tern inheritance and persistence. Checked twelve vehicles, three overlapping rules, [scope and precedence](output/Cohesion/inheritance/Tern-history.png), preview, cancel and undo/redo. Fresh [import](output/Cohesion/inheritance/graphics-inheritance.log) matched scripts. Reverting one member to inherited sizing left the other two at 17. Layer preview and saved state agreed.
- [x] [Vector components](output/Cohesion/missions/axes-resolved.png). Bound radial X at Skylark and local up Z at Fairbanks on separate axes of one report. [Replay](output/Cohesion/missions/cohesion-axes.log) retained the references. Rejected invalid frame and reference pairs. Shortened axis labels after inspecting the first capture.
- [x] [Comparison](output/Cohesion/missions/overlay-comparison.png) of GEO reports at two cadences. Fixed an overlay name collision and checked every source for stale names and revisions. The [386 CSV rows](output/Cohesion/missions/overlay-samples.csv) contained 97 and 289 samples with exact agreement at 97 shared instants. Editing the second series marked the [last run](output/Cohesion/missions/overlay-last.json) stale. [Fresh CSV](output/Cohesion/missions/overlay-updated.csv) contains the revised name. [Log](output/Cohesion/missions/cohesion-overlay.log).
- [x] [Command search](output/Cohesion/missions/console-palette.png), [context](output/Cohesion/missions/console-context.json) and [pending command](output/Cohesion/missions/cohesion-console.log). Editing a delayed command cancelled the write. One retry added exactly one object. Sample previews preserved the console draft. [Schema and ownership](output/Cohesion/current/cohesion-unit.log) checked every example and verified that previews skip unrelated samples while recording detects in-place edits.
- [x] Moved selection navigation and type-specific inspector rendering into [studio-inspect](public/studio-inspect.mjs). The desk owns tool lifetimes and selection. Shared frame validation and edit generation across UI and scripts. [Architecture](output/Cohesion/current/architecture-unit.log) found no cycles or missing imports. Replaced the outdated zero-import assertion for workspace-view with exact assertions for its two existing dependency-free unit and vector modules. Preserved contract hashes, restricted inspector boundaries and worker protocol checks. [Desk](output/Cohesion/current/desk-unit.log), [specialists](output/Cohesion/current/specialist-unit.log), [properties](output/Cohesion/current/properties-unit.log), [catalog](output/Cohesion/current/catalog-unit.log) and [automation](output/Cohesion/current/automation-unit.log) passed.

### Layout and recovery

- [x] [Workspace exercise](output/Cohesion/missions/cohesion-layout.log) · keyboard limits, reset, arrow nudging, pointer resize, capture and [replay](output/Cohesion/missions/layout-commands.json) of 228 and 310 px side panels with timeline visible. [Compact docking](output/Cohesion/missions/layout-compact.png) at 960 × 650 and task restoration. Checked the saved layout against the current layout script and checked the task command.
- [x] [Separate window](output/Cohesion/workspace-popup/graphics-detached.log) · detached sky, 125% scale, clock offset, annotation limits, [PNG](output/Cohesion/workspace-popup/detached-print.png), two marker drafts through minimize and docking. [Projection checks](output/Cohesion/workspace-projections/graphics-detached.log) cover sky, globe, map, saved map, reset, rollback and cleanup. [Panel movement](output/Cohesion/workspace-drag/graphics-docks.log) passed after changing the regression to read the visible line's computed color, since a CSS shorthand included clipping properties. Checked leader alignment, Escape rollback and arrow-key edits.
- [x] [Interrupted editor test](output/Cohesion/missions/cohesion-recovery.log) · minimized and reopened the sensor via Properties, reloaded the browser, opened the [persisted draft](output/Cohesion/missions/recover-library.png) with the new name and 5° field, then verified that the [preview](output/Cohesion/missions/recover-preview.json) matched the recorded change. The original sensor remained in use until Apply. [Restored project](output/Cohesion/missions/recover-project.json).
- [x] [Equipment checks](output/Cohesion/missions/cohesion-equipment.log) · receiver prerequisite [guidance](output/Cohesion/missions/parts-dependencies.png), shared RF system from a saved link, receiver channel, [phased array](output/Cohesion/missions/parts-beam.png), bus and shielding settings. Checked all five previews against the [recording](output/Cohesion/missions/parts-commands.json). The communication mission also reproduced the [service interval](output/Cohesion/missions/cohesion-link-repeat.log) on a fresh browser run.

### Estuary imaging mission

- [x] [From blank](tests/cohesion-coast.browser.mjs) · [build log](output/Cohesion/missions/cohesion-coast.log). Built a two-day 475 km, 97.55° J2 mission, a [two-burn raise](output/Cohesion/missions/coast-sequence.png) to 550 km with 15.373 kg propellant remaining, a [nadir camera](output/Cohesion/missions/coast-imager.png) and a [daylight survey](output/Cohesion/missions/coast-coverage.png). [Burn states](output/Cohesion/missions/coast-burns.csv) · [blank project](output/Cohesion/missions/coast-blank.json) · [recorded commands](output/Cohesion/missions/coast-commands.json) · [finished project](output/Cohesion/missions/coast-project.json).
- [x] [Opened project](output/Cohesion/missions/cohesion-survey.log) and [replayed commands](output/Cohesion/missions/cohesion-replay.log) in separate fresh browser sessions. [Checks](tests/cohesion-survey.mjs) verified the spacecraft, lab, coverage definition and output definitions, and byte-identical [original CSV](output/Cohesion/missions/survey-map.csv) and [replay CSV](output/Cohesion/missions/replay-map.csv). Recomputed area-weighted metrics from 120 rows. 76 cells had a pass, 63.386% by area. Average access time was 0.01% of the period. These are reproducibility checks, not an external accuracy validation.
- [x] [Map](output/Cohesion/missions/survey-map.png) now distinguishes the two metrics and gives direct [source access](output/Cohesion/missions/survey-sources.png) to the definition, sensor and spacecraft. Checked viewer layer toggle, [contacts](output/Cohesion/missions/survey-contacts.png) and [contact export](output/Cohesion/missions/survey-contacts.csv). The recorder remains visible when the toolbar overflows. Removed repeated device edit controls. Results can be defined without computing immediately.
- [x] Combined build and computation initially hit the guard at [1667.8 MiB](output/Cohesion/missions/initial-memory-stop.log) and [1642.6 MiB](output/Cohesion/missions/single-worker-stop.log). Shared the compact day raster and released preview resources. [Full run](output/Cohesion/combined/cohesion-coast.log) passed with the unchanged guard at 1539.3 MiB, one day raster fetch, one worker, 4 MiB scratch, 8 MiB checkpoints. [Combined CSV](output/Cohesion/combined/combined-map.csv) matches both split runs. Headroom remains small.

### Crosswind constellation

- [x] [Created twelve spacecraft](tests/cohesion-fleet.browser.mjs), restored a minimized graphics tool on a three-object selection, [previewed marker edits](output/Cohesion/missions/fleet-preview.png), applied them, hid and showed the selection and verified that the [dependency check](output/Cohesion/missions/fleet-dependency.png) prevented deletion. Duplicated, renamed and removed a spare. Undo and redo restored the expected tree counts. [Log](output/Cohesion/missions/cohesion-fleet.log) · [project](output/Cohesion/missions/fleet-project.json).
- [x] [Replay](output/Cohesion/missions/cohesion-fleet-replay.log) reproduced the records, group and marker settings. Compared six hours of refined coverage over 60 regional cells with a 5° mask. [Single visibility](output/Cohesion/missions/redundancy-single-map.csv) gave 15–17 contacts per cell and 47.38% mean time coverage. [Dual visibility](output/Cohesion/missions/redundancy-dual-map.csv) had no simultaneous contacts. [Project](output/Cohesion/missions/redundancy-project.json).

### Specialist workflows

- [x] [Skylark](tests/cohesion-link.browser.mjs) · 610 km Ku-band to Fairbanks. [Profile analysis](output/Cohesion/missions/link-metrics.json) predicted 465.715 MB in 466.514 s on the higher pass, falling to zero after increasing simulated interference. [Service export](output/Cohesion/missions/link-service.csv) agrees on duration after restoring the link. Save & inspect now [reveals results](output/Cohesion/missions/link-result.png) and offers direct navigation. [Commands](output/Cohesion/missions/link-commands.json).
- [x] [Kestrel](tests/cohesion-navigation.browser.mjs) · [navigation](output/Cohesion/missions/nav-overview.png) using synthetic GPS geometry and a 600 s outage, 221 of 241 fixes. Matched the modeled outage boundaries against the exported observations. [Replay](output/Cohesion/missions/cohesion-nav-repeat.log) matched all 2,422 measurement rows, excluding run metadata. [Commands](output/Cohesion/missions/nav-commands.json). A first attempt switched away from the console before completion. The test now waits for the actual spacecraft. The console suppresses overlapping runs and explains cancellation.
- [x] [Tern](tests/cohesion-systems.browser.mjs) · [Svalbard and example 6U hardware](output/Cohesion/missions/systems-project.json). [Review](output/Cohesion/missions/systems-review.json) recorded a battery floor of 84.817% against 30%. The overall design failed the mount check, margin −209.05 MPa. [Replay](output/Cohesion/missions/cohesion-systems-repeat.log) reproduced all 33 review metrics and the requirement. These are illustrative inputs, not flight qualification. [Commands](output/Cohesion/missions/systems-commands.json).

### Atlantic relay and AI handoff

- [x] [Created a GEO relay from a script](tests/cohesion-ai.browser.mjs), obtained a baseline report, [edited its orbit, name and marker](output/Cohesion/missions/ai-change.png) and [checked the commands before applying](output/Cohesion/missions/ai-script.png). Verified the manual copy fallback when clipboard access was unavailable. Fixed keyboard focus after OK. One undo removed both commands and redo restored them. [Log](output/Cohesion/missions/cohesion-ai.log) · [program](output/Cohesion/missions/ai-complete.json).
- [x] [Replayed](output/Cohesion/missions/cohesion-ai-replay.log) in a fresh browser. Identical records, targets, lab, graphics and 97 report samples. [Compared to baseline](output/Cohesion/missions/ai-replay-metrics.json), maximum absolute changes were 214.219 km in range and 3.014° in elevation. [Repeat application](output/Cohesion/missions/ai-replay-conflict.png) rejected with unchanged results. These checks measure reproducibility. They do not validate orbit accuracy.

### Result navigation and scripting

- [x] [Guarded inspector check](output/Cohesion/current/cohesion-review.log) · Aurora at 1220 × 760 and 960 × 650. No horizontal inspector overflow. Compact orbital summary cleared the bottom by 104 px. The settings shortcut no longer duplicates the tab action at desktop width. Job peak 1406.9 MiB.
- [x] [Result workflow](tests/cohesion-quantity.browser.mjs) · [source finder](output/Cohesion/current/report-sources.png) · [viewer setup](output/Cohesion/current/viewer-readout.png) · [script review](output/Cohesion/current/quantity-script.png) · [render](output/Cohesion/current/quantity-on-globe.png) · [log](output/Cohesion/current/cohesion-quantity.log). Used keyboard plot selection, linked table header, alternate source lookup by ID, inspector shortcut, unit conversion, revised precision, script review, Apply and undo/redo. [Three cursor samples](output/Cohesion/current/readout-values.json) ranged from −0.25079 to −1.17143 rad. This checks UI synchronization, not physical accuracy. Job peak 1375.3 MiB.
- [x] 30 checks in six serial suites passed. [New replay checks](output/Cohesion/current/cohesion-unit.log), [explorer](output/Cohesion/current/explore-unit.log), [study outputs](output/Cohesion/current/study-outputs-unit.log), [published quantities](output/Cohesion/current/published-unit.log), [workspaces](output/Cohesion/current/workspace-unit.log) and [recipes](output/Cohesion/current/recipe-unit.log). Only changed lab rows enter the script preview. Existing measurement payloads are shared read-only. No hardware benchmarks.
- Script previews capture project changes. Opening result windows, parameter study tools and timeline pinning are separate actions. See the comparison, separate window, inspection and relay tests above.

### Initial findings

- Initial inspector pass (1, 2, 5, 8) · [review](output/Cohesion/current/review.json) · [inspector](output/Cohesion/current/satellite.png) · [compact](output/Cohesion/current/compact.png). The first iteration reduced content height from 1682 to 1214 px and from 1701 to 1217 px. The Aurora check exercised focus restoration, switching property pages with an unfinished draft, cancellation and navigating dependency links. Inspect remaining object kinds separately. The review exposed a duplicate View settings shortcut when both toolbars fit.

