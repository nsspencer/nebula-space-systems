# Viewer graphics

Start in **View → Graphics manager** for shared appearance rules or open **View settings** for one Studio window. In Live, choose **Layers**, **Sky graphics** or **Ride graphics**. See the [capabilities by viewer, verified projects and remaining differences from STK](output/Graphics-manager/ACCEPTANCE.md).

To explore a complete example, import [Northern Relay](output/Graphics-manager/verification/acceptance/Northern-relay.json) in Analysis. Switch between the globe and map, click an apsis or node and inspect the time. In **Presentation & export**, preview the approach and return. For equipment directions, import [Arc directions](output/Graphics-manager/verification/acceptance/Arc-directions.json) and inspect **Vectors & geometry**.

**Reducing Earth texture memory.** In the main viewer, open Live **Layers** or Studio **View settings**. Expand **Earth textures · this browser**, choose **Reduced memory** and click **Save browser setting**. Save any open work and reload. This uses smaller base images and a smaller cache of detailed terrain tiles. Wide views may look softer and moving the camera can reload tiles more often. Automatic is the default. This preference stays in the current browser for this site and applies across the shared Earth renderer. It does not travel with a project.

For a one-session override, add `earthMemory=compact` or `earthMemory=auto` to the URL query. With `graphicsApi=1`, use `orbitalGraphics.earthMemory()` for the saved preference, requested mode and current renderer setting. `orbitalGraphics.saveEarthMemory('compact')` saves the preference for the next reload. The URL takes priority.

**Small windows.** Use **Show legend** or **Hide legend** in narrow views. Each pane has its own control. Long legends split into pages based on available space. Use **Previous** and **Next** to select a page before taking an annotated capture. The current page is included without the navigation buttons. A single unusually tall entry can still scroll. The full window setting **Show data legends** controls whether a legend is available. Select a spacecraft in the Object Browser to populate the local sky look angles and range.

**Object names and crowding.** In Studio **View settings** or a comparison's settings, expand **Motion trails & markers**. **Avoid label overlaps** looks for room beside, above or below markers. It checks nearby names, readouts, plots and legends. Names that cannot fit are omitted while their markers remain selectable. Instrument and link captions use the remaining space. Clear the checkbox when you need to see overlapping names. **Label gap** adjusts the space from the marker edge in CSS pixels. These settings are per window. Object and layer visibility still determine which objects can be labeled.

In a window display patch use `{"avoidLabels":true,"labelGap":5}` for the defaults. For an open comparison use `await orbitalGraphics.styleComparison(0,{display:{avoidLabels:true,labelGap:8}})` with the graphics API enabled. A fitted map or cropped export aligns docked stacks to the output edges by default. [Floating readouts](#floating-readouts) can follow that layout or keep viewer positions.

In **Live explorer**, open **Layers** or press **L**. Changes take effect while editing. The browser remembers the 2D and 3D settings separately. **Restore defaults** resets layers and styling and keeps your text blocks.

In **Studio**, choose a window and open **View settings**. **Apply view** saves these settings with the window. A new window starts from the current window's display settings. For a comparison with the same annotations, choose the saved window in **Compare**. A comparison takes a copy of the settings when opened.

## Graphics manager

In Studio use **View → Graphics manager**. Choose a preview window. Search by object name, group name or ID. Click a name to inspect the winning source of each property. Check rows or use **Select matches** across pages. **Objects** changes properties for one window, an entire projection, selected objects across windows or the scenario defaults. **Inherit** clears a local property. **Layers** finds and toggles layers. The preview shows static styles. A data binding can further change a marker at the current time. **Cancel** discards edits. **Apply graphics** updates the project in one undoable change.

Capture a marker under **Presets**. Under **Rules**, choose a group or a whole class, add a rule and link the preset. Changes to the preset flow through to current and future members. Copying preset values under Objects makes an independent copy. Removing a linked preset retains its values in each rule.

Color, size, label and visibility each resolve separately. The order is model, scenario defaults, all-window rules, projection rules, object, object projection, window rules and individual window override. In each rule scope the class comes first and groups follow in listed order. The last assignment wins. A disabled layer hides even a locally visible object.

Live **Layers → Catalog styles** controls the color and relative size of each orbit class. **Group markers** applies rules to lists of catalog IDs. These preferences are local to the browser and projection. See [Style a Live group](#style-a-live-group).

### Select a spacecraft without a label

On the Studio globe or Earth map, click the disk to select a spacecraft. Right-click the disk for its object menu, including **Properties**, **Focus in window** and **Hide in this window**. In **Properties**, turn off **Show name** to keep the marker alone. Use visibility to hide both. In a crowded field, zoom in or select the spacecraft from the object browser to give its name priority.

The marker size is a diameter in CSS pixels before the window's **Marker scale** multiplier. For example, a 32 px marker at 1.25× occupies a 40 px disk. Changing the name setting leaves the disk unchanged. Selection can add a separate ring. Clicking near the edge works in comparison windows too. Pointer and touch input keep a minimum selection tolerance for small markers.

Static Studio markers use the same displayed positions for the disk, its caption and transparent PNG export. Grid and boundary strokes sit behind satellite markers on the primary Earth map. In dense fields, captions are placed periodically and reused between passes. They may move to avoid overlaps. A transparent capture redraws the disk on the output canvas, so antialiasing at the rim can differ slightly from a scene capture.

### Move marker styles and effects between missions

If more than one destination has the same name, check the ID alongside the source and each candidate. For large lists, type part of the name or ID and use **Next matches** to go beyond the first 30. Two sources cannot use the same destination. **Find unresolved** jumps to a page with missing or conflicting choices. Reopen Graphics manager after changing the scenario inputs in another editor.

In Studio choose **View → Graphics manager → Themes**. A marker theme can carry 2D and 3D scenario defaults, ordered rules and their linked presets, object overrides, and per-window stacks of data effects. Cameras, clocks, paths, images, instruments and analysis results remain in the project. For paths, readouts and layers, use [Display presets](#display-presets).

1. In the source project, choose the preview window. Under **Themes**, choose all windows or only the preview window. Choose **All targets** to include inherited styles. Choosing a class, group or checked objects includes their direct assignments. Scenario defaults and rules for all windows retain their original scope when those sections are included.
2. Check the sections you want, review the counts, then **Export theme JSON**. This captures the current manager draft. A file can reveal object names, IDs, quantities, units and thresholds. Review it before sharing.
3. In the receiving mission choose **Open theme…**. Match source windows, groups, spacecraft, locations, scalars and events. Suggestions use matching IDs and names or unique names. Check the semantics, especially which station, frame and clock a calculation uses. Compatible units alone cannot establish that two quantities have the same meaning. Create any missing Workbench quantities first. Each source ID needs a distinct destination within its namespace.
4. **Replace matched stacks** replaces the incoming targets' rules in the same scope and effects in the same window. **Append after existing stacks** keeps those assignments and evaluates incoming ones after them. Individual properties merge. Existing links keep their original values if two presets have the same ID and different settings. The incoming rules link to a separate preset.
5. Choose **Load into draft**. Inspect the preview in each destination window. **Cancel** discards the entire manager draft. **Apply graphics** commits all changes together. Use Ctrl+Z and Ctrl+Y to undo and redo.

Try the [Survey theme](output/Graphics-manager/verification/Survey.markers.json) on the Aurora example. Match **Survey fleet** to **Aurora fleet** and choose **3D Earth**. The [saved example](output/Graphics-manager/verification/Aurora-themed.json) has the result. The [signal delay theme](output/Graphics-manager/verification/Signal-delay.markers.json) uses calculations from [Survey light time](output/Graphics-manager/Survey-light-time.json).

### Find competing marker rules

In Studio open the [Tern survey project](output/Graphics-manager/verification/Tern-constellation.json). The twelve spacecraft belong to the Tern group. One spacecraft per plane also belongs to Calibration. Both groups specify a color.

1. Open **View → Graphics manager**. Set **Show** to **All objects** and **Review** to **Competing rules**. The three calibration members remain. The other review options find object defaults, projection overrides, individual window overrides and data effects.
2. Click a name, expand **Style history** and choose **Color**. [The history](output/Graphics-manager/verification/Tern-history.png) shows each value in order, its source and the effective static assignment. Rule 2 sets amber after Rule 1 supplies cyan from a preset. Choose **Edit rule 2** and **Earlier** to see the winner change. **Edit preset** changes the shared definition. **Cancel** leaves the saved project unchanged.
3. Choose **Size**. The all-window object size is 14 px and the globe override is 17 px. **Edit this object** selects only the inspected member and opens the corresponding scope. Set **Inherit** to expose the earlier value. **Reset to inherited** clears the four properties at the selected scope. Resetting object defaults preserves projection and window settings.
4. For bulk changes use the checkboxes. **Select matches** adds all matching pages to your selection. Filtering keeps prior checks. The [selection warning](output/Graphics-manager/verification/Tern-selection.png) counts checked objects outside your filter. **Select only matches** replaces the selection. Checking an object and clicking its name have different purposes. The first includes it in edits and the second opens its preview.
5. With **Competing rules** selected, **Export conflicts CSV** downloads every matching assignment across pages from the draft, independent of checkboxes. The [example CSV](output/Graphics-manager/verification/Tern-conflicts.csv) contains six assignments for three objects. Rule numbers start at one. The columns identify the winner at that priority level and the final static source. Changing the draft cancels an active export.

You can also start in the object inspector under **Graphics → Inspect style history…**. The quick **Apply graphics** form changes only edited object defaults. A more specific projection or window override can still win. In a comparison the history includes inherited settings. Only the comparison's own overrides are editable there.

Competition means different values from two or more matching rules of the same priority. Class and group assignments have separate priorities. A linked preset's overridden property is shown in the chain and only its replacement enters the comparison. An individual override can supersede the winning rule. Data effects, layer switches and camera visibility are separate checks. A conflict may be intentional.

With `graphicsApi=1`, review committed Studio settings through [the marker inspection API](output/Graphics-manager/verification/Tern-marker.json).

```js
const g = orbitalGraphics
const issues = await g.markerConflicts({view:'main'})
console.table(issues.map(({name, property, winner, staticValue}) =>
  ({name, property, rule:winner + 1, staticValue})))
if (issues.length) {
  const marker = await g.inspectMarker(issues[0].id, {view:'main'})
  console.table(marker.chains[issues[0].property])
  console.table(marker.steps)
}
```

Omit the view to use the active window or pass `{comparison:0}` for the first comparison. Script rule indices are zero-based. The standalone `analysis.mjs` module exports `markerInheritance(project, id, view)`, `markerConflictIds(project, view)` and the iterable `markerConflicts(project, view)`. Each defaults to the active view.

In `configureWorkspace`, `spec.graphics[id]` accepts `color`, `size`, `visible` and `label` for the object across windows. A null property clears just that assignment. A `map` or `globe` entry replaces the specified projection's properties and null clears that projection. Setting the entire object entry to null clears the object and both projection overrides. Per-window entries in `spec.views[].graphics` are separate.

### Explain a marker at a specific time

Open **Data effects**, select a time in **Preview at UTC**, and click a name on the left. The inspector shows the resolved properties and the effects in evaluation order. It identifies the driver, its value in the chosen unit, the condition and any missing-value fallback. Click an effect to edit the corresponding class, group or individual entry. **Edit object effects** adds or edits the last stage just for the focused object. This works independently of the checkboxes used for bulk static edits.

In **View settings → Motion trails & markers**, **Panel callout reach** sets how far a marker name may move when a panel covers its anchor and the usual positions are occupied. The default is 90 CSS pixels. A short line connects the displaced text to the original marker. Set the reach to zero to disable this fallback. The layout can still suppress a label if there is no room.

With `graphicsApi=1` on a Studio page, use the following in the themed Aurora example.

```js
const g = orbitalGraphics;
const report = await g.inspectMarker('sat:3000000010', {view:'main', time:Date.parse('2026-12-15T00:00:00Z')});
console.table(report.steps);
const theme = await g.captureMarkerTheme('Aurora', {targets:['fleet'], sections:['rules','effects']});
console.table(g.graphicsThemes.inputs(theme));
const command = g.graphicsThemes.command(theme, {remap:{fleet:'survey'}, windows:{main:'main'}});
```

The command is plain data. Submit it in a version 1 actions document in the destination scenario. The destination windows must already exist. Use `sections` to limit the import and `append:true` to retain existing stacks. Explicit edits in the same workspace command follow theme application. For local scripts, import `graphicsThemes` from `analysis.mjs` and call `graphicsThemes.create(project,name,options)` on a loaded project. The GUI, browser capture and local wrapper record native Workbench units. The low-level creator in `workspace-view.mjs` needs a source graph as its fourth argument to include those units and readable names.

The inspection report includes the inherited and final style, last writers in `sources`, and contributing step indices in `contributors`. The steps use zero-based indices. Driver time can differ from the display clock. A gate always tests the display clock. The `enabled` and `labelEnabled` fields describe style and layer visibility. A point can still be behind Earth, outside the field of view or obscured by a panel.

## Display presets

Open **View settings** in Studio, **Layers** on the Live Earth or the settings for a comparison. **Find a graphics setting** searches the controls available in this view, including collapsed sections. Try `tail length`, `path-width` or a spacecraft name and a property together. Press Enter to jump to the first result, or choose a result to reveal its control. Add a path, shape or panel first to search its individual properties.

1. Expand **Display presets**. Choose **Current controls**, give the preset a name and check the sections to capture. The counts show how many items each list contains. A checked empty list can clear a destination list when loaded.
2. **Save preset** adds an independent copy to this browser's library. A duplicate name is refused. The library is specific to this site, including the port, and clearing site data removes it. **Export JSON** and **Open JSON** transfer a copy to another device or browser. Review names, text and embedded images before sharing. Deleting a library entry leaves applied settings intact.
3. Select a source and uncheck sections to keep your current settings. Pick compatible replacements for objects or Workbench components. **Follow selection** works for path targets and panel attachments. For large scenarios type part of a name or an exact ID. Use **Append** to keep existing paths, geometry, panels and Live catalog overrides. Other checked properties, including section visibility, are applied directly.
4. In Studio, **Load into draft**, inspect the changes and apply the window. In Live, **Apply to view** updates immediately. **Undo load** restores the snapshot taken before the last load in this projection and discards later edits. To save a modified copy after loading, switch the source to **Current controls** and enter a new name. Saving or exporting a library or file source uses its original identifiers.

Only supported layer switches transfer. Cameras, clocks, observer locations, display hardware preferences, export settings, Studio appearance rules and binding stacks remain separate. A preset references existing objects and calculations by ID. Share the project too if the recipient needs the underlying scenario. Try the [Equinox project](output/Graphics-manager/verification/Equinox-pair.json) with its [display file](output/Graphics-manager/verification/Equinox-review.display.json). Select Equinox East in place of Equinox West to move both the path and axes together.

With `graphicsApi=1` on a Live globe, the following creates a portable snapshot and copies its trails and annotations into the active viewer.

```js
const g = orbitalGraphics;
const library = g.displayPresets;
const preset = library.create('Orbit watch', g.status(), ['motion', 'orbit', 'annotations', 'layers']);
await library.save(preset);
const saved = await library.get('Orbit watch');
console.table(library.inputs(saved));
await g.applyDisplayPreset(saved, {sections: ['motion', 'annotations']});
```

The section keys are `motion`, `orbit`, `paths`, `annotations`, `geometry`, `catalog` and `layers`. Use `library.parse(json)` for files, `await library.list()` for names and `await library.remove(name)` to delete a saved copy. For a Studio comparison, pass `comparison: 0` in the application options to address the first open pane. For a saved Studio window, submit a `configureWorkspace` command with the preset embedded. The following function constructs the command using the destination window ID and a map from source IDs to destination IDs. Explicit layer and display edits in the same command take precedence.

```js
function transfer(viewId, preset, remap) {
  return {action:'configureWorkspace', spec:{views:[{
    id:viewId, displayPreset:{preset, sections:['paths','geometry'], remap, append:true},
    layers:{track:true}
  }]}};
}
```

## Propagated paths

Open **View settings → Propagated paths** in Studio or **Layers → Propagated paths** in Live. Add independent cards. Follow the selection or choose a specific Studio vehicle or group. A card replaces the automatic trace for the same target. Multiple cards can show the same orbit in different frames. Earth-fixed ground tracks are used on maps. On a globe choose viewer frame, inertial, fixed, or ground.

Set **Start** and **End** on each path. The end initially uses the same mode as the start. Zoom and curvature refine the chosen step. The tolerance is a screen-scale target. Equator crossings are AN and DN. Pe and Ap mark radial extrema. Maneuver markers use solved segment starts. The orbital plane guide is a circle in the instantaneous angular momentum plane at the current radius.

Past and future colors and strokes meet at the propagated position for the displayed time, even on a backward seek between sampled vertices. On the globe, the renderer refines crossings at the WGS84 horizon and clips ground projection lines there. The test uses the reference ellipsoid. It excludes terrain and cloud obstruction. On a polar map crossing, the line ends near the pole and resumes on the outgoing meridian. At the date line, the two visible map edges belong to the same path.

### Choose independent path boundaries

| To show | Start | End |
| --- | --- | --- |
| Thirty minutes behind and a quarter revolution ahead | Minutes, past 30 | Revolutions, future 0.25 |
| A particular pass while scrubbing the clock | Fixed UTC and a date | Same · Fixed UTC and a later date |
| Progress since the start of the scenario | Scenario start | Seconds, future 0 |
| The next day from the viewer time | Seconds, past 0 | Days, future 1 |
| The entire Studio period | Scenario start | Same · Scenario end |

Choose **Use viewer time** under a fixed date to copy that viewer’s instant, including the time of an independent comparison. You can edit the UTC fields to millisecond precision. For a mixed fixed and moving path, use **Refresh estimate** after changing the clock. If the end is at or before the start, that path has no visible length. The estimates describe requested work before clipping and adaptive refinement.

Each relative edge uses the displayed clock of its own window. Revolutions use each group member’s nominal period, derived from the initial mean motion. They do not count actual node crossings through burns or orbital decay. Seconds, minutes, hours and days are elapsed time, with 86,400 seconds per day. The scenario boundary options follow Studio period edits. Use explicit UTC dates in Live. A fixed interval fixes the sampled times. A rotating frame, moving camera, changing observer, lighting or time-driven style can still change how it looks.

Enable **Mark path start and end**. Select a dot to inspect it or Shift-click when another object covers it. **Pause at event** jumps to the corresponding millisecond where allowed. Captions round to seconds. The inspector and JSON preserve more precision. Endpoints use the intersection of the requested interval with available trajectory bounds, including finite ephemeris and insertion limits. A missing position, hidden segment or occulted point can suppress a dot. Filtering internal portions of an arc does not turn each gap into a start or end. Event summaries group nearby markers of the same kind.

[Import Sundial](output/Graphics-manager/verification/Sundial.json) to compare two arcs of a navigation satellite. The amber interval is fixed from 00:30:00.123 to 02:15:00.456 UTC on 9 April 2027. The dashed arc spans half an hour behind the clock and a quarter revolution ahead. Compare [04:00](output/Graphics-manager/verification/Sundial-early.png) and [08:00](output/Graphics-manager/verification/Sundial-late.png), or [watch the video](output/Graphics-manager/verification/Sundial.webm).

#### Script a path interval

Use the same path entries in `configureWorkspace`, the display patch for a comparison, or Live graphics settings. `units` controls the start. An empty or omitted `futureUnits` inherits it. Each accepts `seconds`, `minutes`, `hours`, `days`, `orbits`, `utc`, or `scenario` in Studio. Only provide the corresponding date if an edge uses `utc`. Existing minute and revolution settings retain their meaning.

```js
const paths = [
  {target:'@selected', units:'utc', startUTC:'2027-04-09T00:30:00.123Z',
   endUTC:'2027-04-09T02:15:00.456Z', endpoints:true, eventLabels:'utc',
   pastColor:'#ffac5b', futureColor:'#ffac5b', dash:'solid', fade:0},
  {target:'@selected', units:'minutes', past:30, futureUnits:'orbits',
   future:0.25, endpoints:true, eventLabels:'utc', dash:'dashed', fade:0}
]
const g = orbitalGraphics
const pane = await g.openComparison({source:'map',display:{paths}})
const events = await g.pathEvents({comparison:pane.index, waitForRender:true})
console.table(events.groups.map(({closest}) => closest))
```

Call `estimatePathWork(path, records, {time, scenario, comparison:true})` on the graphics API or import the function from `analysis.mjs`. Pass the viewer’s Unix milliseconds as `time` for a mixed absolute and relative interval and `{start,end}` in Unix milliseconds as `scenario` for Studio boundaries. A fully relative or fully specified UTC interval needs neither. Estimation uses catalog rates, so exact SGP4 period recovery can change the requested work slightly.

### Fit a ground track

Select a spacecraft in a 2D Earth window. Open **View settings → Fit track** in Studio or **Fit track** in Live. This frames the selected spacecraft's visible path segments together, including disjoint event windows. Other spacecraft, captions and geometry do not enlarge the requested area. The map can pull back below 1× to fit a global trace or move across 180° for a short pass. Refit after rearranging the panels. A full-world trace still has a map seam.

For a propagated path, pause and let that vehicle's pages finish before fitting. The fit uses the strokes that pass the visibility rules, including geometry outside the old camera view. Without a propagated path the viewer measures the selected ground track using its configured past and future limits. A panel covering the whole view can prevent a fit.

With `?graphicsApi=1`, call `orbitalGraphics.fitSelected()` after selecting the vehicle. On the map the returned camera includes `map: { x, y, zoom, framed: true }`. The optional `framed` setting allows vertical offsets and a smaller world strip. Save the camera with the window or reuse it in a shot. Ordinary map poses retain the original zoom floor. On the globe the same command starts the camera transition.

[Short-pass example](output/Graphics-manager/verification/Harrier.json) · [Global track](output/Graphics-manager/verification/Harrier-global.png) · [Short pass](output/Graphics-manager/verification/Harrier-local.png)

### Style orbit strokes

Choose **Stroke → Custom pattern**. In **Dash & gap · px**, enter pairs of positive lengths separated by spaces or commas. For example, `14 5 3 5` draws a long dash, a gap, a short dash and a gap. **Offset · px** shifts the starting point within the repeated pattern. Negative offsets work too. The preview shows the pattern in the second color. **Flat** ends preserve the requested gap. **Round** or **Square** ends extend into the gap by half the stroke width from each side.

- **Dash future** starts the dashes at the displayed time. Other patterned strokes start at the first projected segment of the requested span. Spacing follows the projected line across color changes, event gates, fades, time pages and the date line. Invisible arcs behind Earth add no length. Panning, changing zoom or changing the time window can move the dashes. Use time marks for physical time spacing.
- Lengths are in CSS pixels and scale with the rendered view. Cycles narrower than one drawing pixel use their average coverage. **Blend past to future** interpolates time colors within each chord. A selected path quantity overrides this color gradient wherever values are available.
- **Fit orbit** in the main Studio globe measures the space around the center when you click. It accounts for visible side panels, tabs and the timeline. Click again after rearranging them. A panel covering the center itself still needs to be moved or closed.
- At insertion, recorded ascent and propagated flight can have different positions at the same time. Each part ends or starts at its own state. The gap creates no crossing symbol. A time mark at the handoff uses the propagated state. Imported ephemerides retain their recorded times between regular steps.

Try the [Strait crossing scenario](output/Graphics-manager/verification/Strait-crossing.json), [path preset](output/Graphics-manager/verification/Strait.display.json), [settings](output/Graphics-manager/verification/Strait-settings.png), [fitted globe](output/Graphics-manager/verification/Strait-globe.png) and [map export](output/Graphics-manager/verification/Strait-map.png).

With the scenario open and `?graphicsApi=1` enabled, the following script adds a second map with an independent clock. The same pattern fields work in a Studio `configureWorkspace` command under `display.paths`. Scripts may pass an array or text. Saved files normalize the array to text.

```js
const graphics = window.orbitalGraphics
const [original] = graphics.status().display.paths
const pane = await graphics.openComparison({
  source: 'map', name: 'Forecast', mode: 'offset', offsetSeconds: 628.125,
  display: {paths: [{
    ...original, dash: 'custom', dashPattern: [7, 4], dashOffset: 1,
    dashCap: 'butt', pastColor: '#ffb73f', futureColor: '#dbffe2',
    eventLabels: 'relative'
  }]}
})
const frame = await graphics.pathEvents({
  comparison: pane.index, waitForRender: true, includeStatus: true,
  signal: AbortSignal.timeout(10000)
})
console.table(frame.groups.map(g => ({event: g.caption, time: g.closest.time})))
console.table([frame.status])
```

`includeStatus` returns rendering counters with the events from the same frame. It also works without a comparison. `waitForRender` waits for the next interactive paint in the main Earth or sky viewer. A visible Studio comparison can return immediately if the current pose, size and time have already rendered. Check `frame.partial` and `frame.status.errors` before using the frame as a complete result. A progressive paint can still be incomplete. The optional signal cancels waiting. Use the separate path controls to stop sampling.

### Animate dashes with the timeline

In **Propagated paths**, select a patterned stroke and change **Dash travel · px/s**. Positive values move dashes toward later points on the path. Negative values move them toward earlier points. Zero keeps the pattern stationary relative to the start of the projected stroke. **Offset origin · UTC** sets the instant at which **Offset · px** applies. A blank origin uses 1970-01-01 00:00 UTC. Scrub the preview slider to inspect the pattern a second either side of the origin.

The phase uses each viewer's rendered time. Pausing holds it, a backward seek retraces it and a comparison offset advances it. Motion is measured along the projected curve in CSS pixels per simulation second. A changing camera, moving path origin or different window size can also move the dashes. The pattern is a visual direction cue and does not measure physical velocity. If the pattern appears to reverse at high playback rates, reduce the speed or the export step. For a single dash and gap pair, travel less than half a cycle between frames helps avoid that ambiguity.

For example, give a path `{ dash: 'custom', dashPattern: '18 18', dashCap: 'butt', dashRate: 9, dashEpoch: '2026-12-15T00:00:00Z', dashOffset: 0 }`. A whole cycle takes four simulation seconds. [Editor preview](output/Graphics-manager/verification/Petrel-motion-editor.png) · [Preset for Harrier](output/Graphics-manager/verification/Petrel-motion.display.json) · [Reverse comparison recording](output/Graphics-manager/verification/Petrel-motion.webm)

### Estimate path work

The path card estimates sampling steps, recorded intervals, optional time marks, time pages and nominal cache space as you edit. The estimate uses each available spacecraft's nominal orbital period, the maximum step and the time mark spacing. Unavailable records are counted separately. The primary view shares 24 MiB across its paths. Each comparison uses 4 MiB. Above the estimate warning you can still apply the path. Pause to let the viewer draw additional pages beyond its retention budget.

These figures describe an unrefined path. The `recorded` count uses mean sample spacing. An irregular ephemeris or a window outside the ascent can differ from this estimate. Finer curvature sampling, observer motion, event boundaries and partial pages can increase work. Shared samples, gaps and finite trajectory limits can reduce it. Cache charges are planning figures. They exclude the Earth renderer, browser memory, solver workspaces and backing canvases.

Use `estimatePathWork` from `analysis.mjs` or the browser graphics API with an array of the spacecraft records that you want to include. For a group pass its member records. The function takes a single path specification. It skips loading any missing catalog elements.

```js
const g = window.orbitalGraphics
const path = {units: 'orbits', past: 0.5, future: 2, stepSeconds: 90,
  ticks: true, tickSeconds: 30}
const work = g.estimatePathWork(path, project.records, {sky: false, comparison: false})
console.table(work)
const status = await g.pathRendering()
console.table([status])
```

During a path build, `pagesSampled` counts new page sampling attempts and `pagesReused` counts cache hits during preparation. `pagesStreamed` counts pages drawn beyond retention while paused or capturing. `refinementHits` and `refinementMisses` describe lookups for additional globe samples. `refinementBytes` is their current charge inside the existing viewer budget. Regular pages take precedence. The counts describe the current render pass. A completed stationary image keeps its counts until the next build. Use `pagesDrawn`, `partial` and `errors` to check the displayed result. Replacing a group or an individual record refreshes the target list. Unchanged orbital rows can reuse samples when the frame, sampling resolution and event inputs still match.

Enable **Equator crossings**, **Apsides** or **Maneuvers** to expose **Event labels**, **Radius** and **Event color**. Show the event name, append UTC or signed seconds from the displayed frame, or choose symbols alone. Times round to whole seconds. UTC labels include the date when it differs from the frame date. Relative labels follow the clock of their own window, including reverse playback.

Event names share available space with marker names, geometry and readouts. If several events of the same kind fall in one 8 px cell, the label nearest the displayed instant takes priority. Individual dots remain at their projected locations. Zoom in or reduce the number of revolutions to separate them. Clearing **Include labels & text** keeps the dots in the output. In a path specification use `eventLabels` with `type`, `utc`, `relative` or `off`, `eventRadius` in CSS pixels and `eventColor` in six-digit hex.

Example for **configureWorkspace** with a fleet group and a window with ID main

```json
{
  "action":"configureWorkspace",
  "spec":{
    "appearance":{
      "presets":[{"id":"survey","name":"Survey","style":{"color":"#72e7ca","size":10}}],
      "rules":[{"target":"fleet","preset":"survey"}]
    },
    "views":[{"id":"main","display":{"paths":[
      {"target":"fleet","frame":"ECI","past":0.25,"future":0.75,"gradient":true},
      {"target":"sat:3000000010","frame":"ground","past":20,"future":40,"units":"minutes","nodes":true,"eventLabels":"utc","eventRadius":4,"eventColor":"#e4fc53"}
    ]}}]
  }
}
```

Use **workspace** to inspect current IDs first. Sending appearance replaces the preset and rule library. Sending paths replaces that window's path list. Use an empty list to return to the built-in selected trace.

### Time marks on a propagated path

Open the [Clock relay project](output/Graphics-manager/verification/Clock-relay.json) in Studio. Switch between **3D Earth** and **2D map 2**. The large dots are an hour apart and the smaller dots are 15 minutes apart. Notice how they cluster near the high point of the orbit. The two windows use the same instants and different time labels.

1. Open **View settings → Propagated paths** or the corresponding Live graphics panel. Choose **＋ Add path** and a spacecraft or group. Turn on **Time marks** near the bottom of the path card.
2. Enter **Spacing · s** and **Major every**. For an hourly label with a dot every 15 minutes, enter 900 and 4. The grid uses exact simulation times at whole millisecond resolution. Marks are independent of the adaptive step size. Closer spacing increases the number of propagation calls.
3. Set an optional UTC origin. A date alone means midnight. **Use scenario epoch** is available in Studio. **Clear origin** returns to a grid aligned to 1970-01-01 00:00 UTC. For elapsed labels enter an explicit origin. Negative indices run before it and positive indices after it.
4. Choose UTC, seconds from the window clock, elapsed seconds, elapsed H:MM:SS or dots only. The elapsed clock continues past 24 hours. Set the label precision, color and major radius. Automatic precision keeps the grid's fractional seconds on relative labels. Changing precision affects text alone.
5. In 3D, enable **Drop lines · 3D** to connect the path to Earth at the marks. Choose **Drop lines at major marks only** for a less crowded view. Legacy paths without marks keep their original drop lines.
6. Shift-click a dot. If several events are nearby, use [the picker](output/Graphics-manager/verification/Clock-inspect.png) to select the time or orbital event. **Pause at event** uses the full timestamp. When repeated marks share one 8 px cell the inspector retains their count and closest, first and last occurrences. Major and minor marks have separate groups. Zoom in to separate crowded marks.

[3D example](output/Graphics-manager/verification/Clock-globe.png) · [Map export](output/Graphics-manager/verification/Clock-export.png) · [Live example](output/Graphics-manager/verification/Clock-live-globe.png) · [Reusable path preset](output/Graphics-manager/verification/Clock.display.json)

Here is a path entry for a Studio window's `display.paths` or a Live `styleLive` call. Use the selected spacecraft or replace `target` with a specific ID. A path list replaces the existing list.

```json
{
  "target":"@selected", "frame":"ECI", "past":0, "future":1,
  "ticks":true, "tickSeconds":900, "tickEvery":4,
  "tickEpoch":"2026-12-15T00:01:00.125Z", "tickLabels":"clock",
  "tickPrecision":"0", "tickRadius":4, "tickColor":"#ff57db",
  "projections":true, "tickMajorDrops":true
}
```

`tickLabels` accepts `utc`, `relative`, `elapsed`, `clock` or `off`. `tickPrecision` accepts `auto` or the strings `0` through `3`. On a page with the graphics API enabled, inspect the last drawn frame as follows.

```js
const snapshot = await orbitalGraphics.pathEvents()
console.table(snapshot.groups.filter(g => g.closest.label === 'Time mark')
  .map(({closest:m, count}) => ({
    object:m.name, utc:new Date(m.time).toISOString(),
    index:m.tickIndex, major:m.major, altitudeKm:m.altitudeKm, count
  })))
```

Check `snapshot.partial` before using the values. This is a screen inspection of rendered groups. Time windows, visibility gates, missing data, Earth occlusion and sky masks can exclude marks. Orbital event labels and instrument captions take priority over time labels.

## Three controls to start with

1. **Motion trails & markers** controls the short streaks behind the fleet. On the 2D map, **Tail length** sets how many seconds of propagated ground history to show. Trails follow Earth-fixed positions and split at the map seam. On the 3D globe, tail length multiplies each object's instantaneous projected speed. The screen limit in pixels helps keep nearby objects from drawing across the screen. A larger fade exponent concentrates brightness near the marker. Turn off Trails to leave just the markers.
2. **Selected path** controls the propagated orbit in 3D and ground track in 2D. Set past and future independently in minutes. For example, use 15 and 5 to see the last quarter hour and next five minutes. Zero hides a direction. Blank restores the full available span. Specify individual color overrides, line width and opacity. You can still gate a spacecraft path with a condition or interval under **Track & model**.
3. **On-screen text** adds one or more multiline blocks. Place them at six anchors, control their font size, color, precision and backdrop, and hide any block independently. **Insert** adds values at the cursor. Studio adds Workbench quantities and a **Show when** condition or interval. This can display an alert only while a ground station has access. Use the time slider to inspect the result alongside a report.

The 2D map has separate grid, coast, country border and US state switches. The 3D viewer has separate star and Moon switches. Older saved map views inherit their grid, state and coast visibility from Borders until edited.

## Text examples

In Live or Studio, select a spacecraft and try

```text
{name}  /  {clock} UTC
Altitude  {altitude|1} km
Speed     {speed|3} km/s
Subpoint  {latitude|2}°  {longitude|2}°
```

In the **Aurora** sample project, try

```text
{window}  /  {utc}
{title:elevation}  {value:elevation|2} {unit:elevation}
Contact  {value:contact}
```

Create a formula or other quantity in Workbench to use your own calculation. The selector uses stable node IDs, so renamed nodes keep working. Use scalar, vector, condition or interval results. A missing value renders as a dash. A missing visibility condition hides the block. Text is literal and cannot execute HTML or JavaScript. Values use native units. Speed is inertial, even when the bottom telemetry shows speed relative to Earth. Fixed XYZ uses kilometers. The built-in clock updates with the simulation and the main display refreshes about six times per real second. Large computations can take longer.

## Script example

Send this action to the existing command API, replacing the view ID and Workbench IDs as appropriate.

```json
{
  "action": "configureWorkspace",
  "spec": {
    "views": [{
      "id": "main",
      "layers": {"trails": true, "track": true, "moon": true},
      "display": {
        "trailSeconds": 18, "trailPixels": 75, "trailFade": 1.5,
        "trailOpacity": 40, "markerScale": 1.2,
        "pastMinutes": 15, "futureMinutes": 5,
        "pathWidth": 1.4, "pathOpacity": 85,
        "pastColor": "#75dcff", "futureColor": "#ffc777",
        "blocks": [
          {"text": "{name}  {altitude|1} km", "anchor": "top-left"},
          {"text": "Contact  {value:elevation} {unit:elevation}", "when": "contact",
           "ink": "#90efc8", "size": 15, "precision": 2, "background": 60, "anchor": "top-right"}
        ]
      }
    }]
  }
}
```

A display patch preserves unspecified keys. Providing blocks replaces the block list. Use null for display to reset a window, for a color to restore inherited styling, or for a duration to restore the native span. Scripted properties live on workspace.views and are included in full scenario exports and saved task workspaces.

## Automatic orbit preview

**Add path** in [Propagated paths](#propagated-paths) replaces the automatic preview with your own intervals. The following limits apply only to the automatic preview.

The automatic selected trace uses the existing sample buffer. Each direction covers up to one orbital period in 3D ECEF, half in 3D ECI, or about half on the map (up to 12 hours). Finite ephemerides can shorten these. Comparison windows have separate controls for motion streaks and propagated paths. Start from a saved view to copy its graphics. Use the gear in a comparison to edit it independently. Live sky, the ride-along inset and report images retain their own graphics.

## Additional viewer settings

- In **Live → Layers → Catalog styles**, select a satellite and turn on **Override selected marker** to set its diameter, color or visibility. Live stores these per catalog ID and projection, independently of Studio.
- In **Studio → View settings**, use **Fit orbit** to turn an edge-on orbit face-on. Select **Path event** and choose **Highlight during** under **Event display** to color arcs inside a Workbench condition or interval. **Follow marker data effects** uses the current marker tint, visibility, opacity and relative size. A configured interval highlight takes precedence over the path color.
- **Custom polyline** accepts one X, Y, Z offset per line in kilometers. The points move with the chosen origin and frame. Choose Earth and ECEF to enter absolute Earth-fixed vertices. **Close outline** joins the last vertex back to the first. You can also [drag the points in the scene](#edit-points-in-the-scene). For Earth surveys you can also [enter latitude and longitude and measure each leg](#measure-surface-geodesics).
- **Ride graphics** in Live controls the surrounding objects, propagated streaks, readouts and export. The inset ground map has separate controls. Studio rides use the active window display for readouts.
- In **Sky → Sky graphics**, edit trail duration, fade, opacity, marker scale, forecast duration, paths, readouts and exports. Readout fields include `{elevation}`, `{azimuth}`, `{range}` and `{rangeRate}`. For a square print, select **Fit sky circle**. To trim unused space in Earth map exports use **Fit map extent**.

## Style 2D map lines

Open a 2D Earth map in Live, Studio or a comparison window. In **Layers**, switch the latitude / longitude grid, country borders, US state lines and coastlines independently. Expand **2D map lines** in the display editor to set the color, width in screen pixels and opacity of each. **Reset map lines** restores the default styling and leaves your layer switches in place.

- For a regional view, set **Spacing · degrees** to 0 to adapt the grid to zoom. A positive value sets an angular interval up to 180°. Lines stay anchored to the equator and prime meridian. Dense grids skip multiples that would merge. Older views default to a 30° grid without captions.
- Enable **Label coordinates** to change caption size, color and opacity. Set grid opacity to zero for captions alone. Keep the grid layer on. With collision avoidance enabled, captions try the opposite map edge when a readout or name occupies their slot. They disappear when both edges are busy.
- Export with annotations to include coordinate captions. Cropping moves the captions to the retained map edges. Turn annotations off to keep only the geographic strokes and other non-annotation layers. A missing local coastline or boundary file can prevent a complete export. Disable the affected layer or reload once it is available.
- Save only **2D map lines** in a display preset to transfer colors and intervals without replacing layer visibility, camera or telemetry. Include **Layers** as well to transfer the switches. Exclude the map section when applying a mixed preset to another projection.

From a Studio scenario, create two maps with the same palette and different geographic layers.

```js
const g = orbitalGraphics
const a = await g.openComparison({
  source: 'map', name: 'Coastal context',
  layers: { grid: true, borders: true, states: false, coasts: true },
  display: { gridLabels: true, gridSpacing: 0, gridOpacity: 38,
    gridLabelSize: 10, gridLabelColor: '#e0f2fe', gridLabelOpacity: 95,
    coastsColor: '#a8ebff', coastsWidth: 0.85, coastsOpacity: 80 }
})
const source = (await g.comparisons()).find(p => p.index === a.index)
const palette = g.displayPresets.create('Survey', source, ['cartography'])
const b = await g.openComparison({
  source: 'map', name: 'States',
  layers: { grid: true, borders: true, states: true, coasts: false }
})
await g.applyDisplayPreset(palette, { comparison: b.index })
```

Try the [Pelican project](output/Graphics-manager/verification/Pelican.json) or [map preset](output/Graphics-manager/verification/Pelican.display.json). Compare the [global](output/Graphics-manager/verification/Pelican-global.png), [regional](output/Graphics-manager/verification/Pelican-regional.png) and [date-line](output/Graphics-manager/verification/Pelican-dateline.png) exports. The bundled vectors are generalized geographic context. Zooming or increasing the export resolution cannot recover details absent from those files.

## Color an orbit by a changing value

In **Propagated paths**, add a trace and choose **Color along path**. Start with **Geodetic latitude** and choose **Split at midpoint** with limits of -90 and 90 degrees to see ascending and descending equator crossings. Switch to **Inertial speed** to see how a spacecraft accelerates near periapsis. Use **Discrete bands** for fixed classes or **Smooth** for a continuous scale. Changing the display unit converts the bounds.

Each built-in quantity follows each spacecraft independently. By default a Studio Workbench scalar keeps its named inputs. Choose **Replace with tracked vehicle** to vary one spacecraft in that scalar for each path. A range to a site can then follow each satellite independently. The renderer evaluates the field at vertex times, then interpolates between neighboring samples. Short events may be missed when the sampling interval is too long. Reduce **Max step** or choose **Highlight during** for a computed interval with explicit boundaries. Missing values can skip a segment, mute it or use the time colors. Event highlights override the scalar. With a scalar enabled, marker effects still control visibility, width and opacity.

Under **On-screen text**, toggle **Show data legends** independently of **Show text**. Legends use the same bounds and colors as the paths and markers. Use Previous and Next to browse large sets. Exports with annotations include the visible page, cropped to the visible legend area. A trend plot accumulates displayed samples in the current playback direction. When direction changes it restarts from the last sample.

For a Live view with a selected satellite, this example replaces the current path list. Use the same display properties under `configureWorkspace` in a Studio view. Studio also accepts a scalar ID as `quantity`.

```js
window.orbitalGraphics.styleLive({
  legendVisible: true,
  paths: [{
    target: '@selected', frame: 'ground', past: 0.5, future: 0.5,
    quantity: '@latitude', unit: 'deg', low: -90, high: 90,
    ramp: 'steps', bands: 6, pastColor: '#35c5f0', futureColor: '#ffad55',
    missing: 'muted', stepSeconds: 30, nodes: true
  }]
})
```

| Built-in quantity | Value | Native unit |
| --- | --- | --- |
| `@altitude` | Geodetic height | km |
| `@latitude` | Geodetic latitude | deg |
| `@speed` | Magnitude of the inertial velocity | km/s |
| `@radial` | Signed velocity away from Earth's center | km/s |
| `@sunlight` | Visible area of the solar disc from the vehicle | % |
| `@solarClearance` | Angle of the Sun’s center above the Earth limb | deg |

### Show sunlight and eclipse along an orbit

Try [Solstice navigation](output/Graphics-manager/verification/Solstice.json) in Studio. Its medium Earth orbit passes through full shadow for about 51 minutes and 47 seconds. The [3D view](output/Graphics-manager/verification/Solstice-globe.png) and [2D map](output/Graphics-manager/verification/Solstice-map.png) use gold for full sunlight and magenta for total eclipse. The vehicle can be in sunlight while its ground point is dark.

1. Open **Propagated paths** in your view settings and add a trace. Choose **Visible solar disc** under **Color along path**. Keep the default 0–100% scale or narrow it to inspect a transition. **Sun center above Earth limb** uses degrees. Zero places the center on the limb while some sunlight still reaches the vehicle.
2. Under **Show path during**, choose a lighting condition. **Any sunlight** includes partial illumination. **Partial or full shadow** includes all occultation. The filter applies to this path, its time marks, head and drop lines. The satellite marker, orbital plane and other paths are independent. A second trace of the same object can emphasize a different phase.
3. Enable **Partial shadow boundaries** to see **Shadow in** at the first loss of full sunlight and **Shadow out** at its return. **Full shadow boundaries** marks **Umbra in** when the disc disappears and **Umbra out** as it reappears. A grazing pass can have only the first pair. Selected boundary dots stay visible on either edge of an included arc.
4. Shift-click a dot to [inspect the event](output/Graphics-manager/verification/Solstice-event.png). Use **Nearby path events** when contacts are close. View the UTC, position, percentage and solar clearance, seek to the event or save the screen group as JSON. To reuse the styles, import the [paths preset](output/Graphics-manager/verification/Solstice.display.json) in the same project or remap the vehicle.

The same two inputs can drive width, opacity and color in **Along-track effects**. Studio supports these controls together with Workbench rules. In sky views the elevation mask still clips the trace.

This example replaces the current path list in Live on the globe or map. For the sky use `styleSky`. In Studio supply the same paths under the window’s display settings. The filter accepts `all`, `sunlight`, `lit`, `penumbra`, `shadow` and `eclipse`.

```js
const g = orbitalGraphics
await g.styleLive({paths: [{
  target: '@selected', units: 'orbits', past: 0.25, future: 0.75,
  quantity: '@sunlight', unit: '%', low: 0, high: 100,
  pastColor: '#e456ff', futureColor: '#ffca39', fade: 0, dash: 'solid',
  penumbra: true, umbra: true, lightFilter: 'all', eventLabels: 'utc',
  effects: [{id: '@sunlight', effect: 'width', min: 5, max: 2}]
}]})
const frame = await g.pathEvents({waitForRender: true, includeStatus: true})
console.table(frame.groups.map(({closest: m}) => ({
  event: m.label, utc: new Date(Math.round(m.time)).toISOString(),
  visiblePercent: m.sunlightPercent, clearanceDeg: m.solarClearanceDeg
})))
```

Check `frame.partial` before interpreting a render. This API describes visible symbols, so use an analysis lighting report for a complete event list. The model uses a finite geometric Sun and the WGS84 limb. The percentage is the unobscured disc area. It excludes clouds, atmospheric transmission, occultation by the Moon, local terrain, panel pointing, self-shadow and electrical efficiency. Transitions can occupy less than one pixel. Zoom in or use the inspector to distinguish their times.

### Along-track effects

In **View settings → Propagated paths**, expand **Along-track effects** on a trace. Choose **Add path effect**, select the property and source, and set the input bounds and output range. Reverse the output range to make a line thinner or dimmer as the value rises. Duplicate an effect to reuse its source, then select another property. The legend follows the effect order.

Open the [Survey scenario](output/Graphics-manager/verification/Channel-survey.json) in Studio. Width and brightness indicate proximity to West. Pink indicates elevation of at least 45° at West on the globe and East on the map. To compare stations without changing the underlying calculation, edit **Event inputs** on the color rule. **Source inputs** controls what the rule measures independently. In either menu, use the tracked member for the satellite input to evaluate each path separately. The [paths preset](output/Graphics-manager/verification/Channel.display.json) restores the globe rules in another window of this scenario.

For scripting, place an `effects` array on a trace in `display.paths` using the existing Studio window configuration API. This example uses the Survey object IDs.

```js
const inputMap = { 'sat:3000000403': '@member' }
const delay = { id: 'survey-light-time', inputMap, unit: 'ms',
  low: 1, high: 6, ramp: 'smooth', missing: 'base' }
const effects = [
  { ...delay, effect: 'width', min: 12, max: 1.5 },
  { ...delay, effect: 'opacity', min: 100, max: 35 },
  { id: '@latitude', effect: 'color', from: '#ff32cc', to: '#ff32cc',
    when: 'high-pass', whenMap: { ...inputMap, 'point:west': 'point:east' } }
]
```

- Later active rules replace earlier settings for the same property. Width is in pixels. Opacity is a percentage of the underlying trace opacity, including time fade. A separate path highlight takes color priority. Use identical color endpoints for a single event color.
- Add `{ effect: 'visible', id: 'high-pass', inputMap }` to retain only the pass. Multiple visibility conditions must all pass. Set `invert: true` to select known time outside a condition. Unknown times satisfy neither direction.
- Missing scalar behavior can preserve the previous style (`base`), mute the color (`muted`) or suppress the segment (`hide`). Live supports built-in quantities. Named calculations and event conditions require Studio.
- Width and opacity use the mean of adjacent endpoint values before applying the ramp. Reduce **Max step** for fast changes. Solved event edges split the trace even between samples. An event missed by the event solver will also be absent from the trace.

## Pin spacecraft in Live

To compare several satellites while exploring others, open **Layers → Pinned spacecraft** in the globe or map. Search for a name or catalog number and choose **Add match**, use **Add selection**, or paste a list of NORAD IDs. Commas, spaces and line breaks work. Repeated IDs count once.

* Choose **Pin path** for one spacecraft. For several, first enter a group name. **Pin path** saves the group and opens its path settings. Under **Current position**, choose a dot, name, ID or no marker, and set the dot color and radius. New pins show names. Existing paths keep their previous appearance. Position comes from the simulation clock even with coarse path samples. Name placement depends on available room. Use **Follow selection** for an additional path that follows your clicks.
* To edit a saved group, choose it under **Saved groups**, change the IDs and choose **Save group**. A different name saves a separate group. Remove or retarget its paths and marker rules and clear its isolation filter before deleting a group. Fixed membership is the default. Use [Follow catalog](#follow-catalog-updates) to keep a search up to date.
* Enter one ID for **Pin axes** or **Link to observer**, or two for **Link pair**. These tools also work in **Ride graphics** and **Sky graphics**. A pair reports the straight-line separation at the same instant. This alone does not imply radio access. Edit **Origin** and **To** under **Vectors & geometry**. Live data effects use the spacecraft at the origin, then the spacecraft endpoint if there is one, then the current selection.
* To share paths and links between independent views, save both sections in **Display presets**. Referenced groups travel with the file. You can remap to a group already in the destination. The [Kestrel example](output/Graphics-manager/verification/Kestrel.display.json) uses synthetic IDs from the browser test. Replace the IDs with available catalog entries for real observations.
* If catalog elements are unavailable, check the warning under **Pinned spacecraft**. Correct the ID, hide that layer, or choose **Retry catalog**. Export waits for requested elements and reports missing entries. Canceling lookup also stops waiting exports.

With the graphics API enabled on the Live globe or map, this replaces the view's group, path and guide lists. It requires both catalog entries.

```js
orbitalGraphics.styleLive({
  fleets: [{ name: 'Pair', members: ['25544', '20580'] }],
  paths: [{ target: 'fleet:Pair', units: 'minutes', past: 15, future: 30,
            head: 'name', headRadius: 4, headColor: '#fff0a4' }],
  geometry: [{ kind: 'distance', origin: 'norad:25544', source: 'norad:20580' }]
})
await orbitalGraphics.livePins('ready')
```

Call `livePins()` for progress, missing IDs and errors. Other actions are `'cancel'` and `'retry'`. Catalog readiness covers elements. Use `pathRendering()` to check path refinement.

## Style a Live group

1. Open **Layers** on the Live globe or map, **Ride graphics** alongside a satellite, or **Sky graphics** at an observer. In **Pinned spacecraft**, search for a name or ID. Narrow the list by orbit class and object type. **Add all … matches** adds the IDs from every page to the current list. Start with **Clear list** for a fresh group. Give it a name and click **Style group**.
2. Choose the properties you want to change under **Group markers**. A rule can change color, diameter, visibility or a combination. For example, use the first rule for a 9 px constellation, then add a second group with just the color enabled for a subset. The subset keeps the 9 px diameter. **Apply rule** switches one rule on or off. Use **Move down** to give a rule higher priority.
3. Enter a number in **Inspect NORAD ID** to see the sources of the winning properties. Individual overrides in **Catalog styles** take priority. The global marker scale also multiplies an explicit diameter. Orbit class size applies when the diameter is automatic.
4. Choose **Isolate** to limit ordinary catalog markers, short trails and picking to one group. The existing orbit-class filter still applies. The selection reticle, selected orbit, custom paths, geometry and readouts are independent. Return to **All groups** to clear isolation.
5. Save **Live catalog styles** under **Display presets** to carry rules, the filter and the membership lists they reference between Live views. A name conflict with different members requires remapping or renaming. **Reset catalog styles** clears class changes, individual overrides, group rules and isolation while keeping the saved groups.

To edit a satellite you cannot currently pick, type its number into **Catalog styles → Edit NORAD ID**. Use **Existing overrides** to bring back a satellite that you hid. Clear **Override selected marker** to let the group rules apply again. A visible individual override still respects isolation.

### Sky and ride markers

In the sky, **Color by → Orbit class** uses the four class colors from **Catalog styles**. You can still color by sunlight, speed, range rate, owner, purpose or type. Class multipliers scale the chosen size mode. An explicit diameter uses CSS pixels before the global marker scale. The same color applies to the marker, short tail and selected forecast. Hidden objects leave the visible count, automatic selection and picking. Sky filters and the elevation mask still apply. Independently pinned paths can remain visible. If an isolated group has no members above your horizon, choose **All groups** to find other passes.

In a ride, **Color by sunlight** keeps the warm and cool lighting of nearby satellites. Clear it to use the class palette. Group and individual colors take precedence in either mode. Diameters control the point sprite including its soft edges, subject to your GPU's point-size range. The spacecraft model stays in view and has no duplicate catalog marker. A ride can show nearby trails, axes and links. Use another projection for propagated path layers.

The [sky preset](output/Graphics-manager/verification/Kestrel-sky.display.json) and [ride preset](output/Graphics-manager/verification/Escort.display.json) use synthetic IDs. Replace their groups with your own. The sky saves its color and size modes and the ride saves its lighting switch when present. Loading one in a different projection applies the shared rules without changing that projection's mode.

With `?graphicsApi=1`, inspect and restyle the current Live sky as follows.

```js
const g = window.orbitalGraphics
await g.styleSky({color:'orbit', size:'range'})
const saved = g.displayPresets.create('Pass review', g.status(), ['catalog'])
const marker = await g.inspectMarker('25544')
console.log(marker.drawn, marker.rendered, marker.sources)
await g.applyDisplayPreset(saved)
```

Sky inspection reports the last displayed sample time. For a drawn marker, `rendered` includes its base color, diameter and chart coordinates in horizon radii. The origin is overhead, east is positive x and north is negative y. In a ride, use `g.styleLive({rideLighting:false})` to choose the class palette. Inspection reports `rideSubject` for the host vehicle. The style visibility flag excludes its duplicate marker.

Marker rules reuse the existing rendered catalog and do not request additional ephemerides. Adding propagated paths to a large group separately requests its records and can be expensive. The [example preset](output/Graphics-manager/verification/Survey-groups.display.json) uses test IDs. Remap Survey and Priority to your own groups to see the [two-color map](output/Graphics-manager/verification/pins-groups-map.png) with your data.

With `?graphicsApi=1` on a Live Earth view, this example updates a named group without changing other groups. The query runs once. Re-run it to refresh membership.

```js
const g = window.orbitalGraphics
const members = await g.catalogIds({query:'STARLINK', orbit:'LEO', type:'payload'})
if (!members.length) throw Error('No matching satellites')
const {fleets = [], fleetStyles = []} = g.status().display
const name = 'My survey', target = 'fleet:' + name
g.styleLive({
  fleets: [...fleets.filter(f => f.name !== name), {name, members}],
  fleetStyles: [...fleetStyles.filter(r => r.target !== target), {target, color:'#39fbb3', size:6}],
  fleetFilter: target
})
console.log(await g.inspectMarker(members[0]))
// Clear isolation without removing the group or its rules.
g.styleLive({fleetFilter:''})
```

The inspection result includes catalog presence, class, winning properties, contributing rules and group filter status. Its `visible` flag covers style and group isolation. Layer switches, orbit-class filters, camera clipping and Earth occlusion can still hide the marker.

## Follow catalog updates

Use a fixed group when comparing a specific list across dates. Use a saved search to follow a changing population, such as every payload with a matching name and owner in LEO.

1. Open **Pinned spacecraft** from Layers on the Live globe or map, or from Sky graphics. Select an existing group or start a new one. Set the name or NORAD search, orbit class, object type, owner and purpose. Blank filters include every value. All active filters must match.
2. Enter a group name, check **Follow catalog**, then click **Preview membership**. Expand the preview to inspect the added and removed IDs. A search replaces the entire list. Changing a filter requires another preview. The viewer keeps the saved membership until you save the search.
3. Choose **Save group**, **Pin path** where available, or **Style group**. The group appears with **Auto** in its name. Future updates change the members of its paths, marker rules and isolation filter. Each projection saves its own settings.
4. Expand the latest change under **Pinned spacecraft** to see the ID differences. A valid search can have zero members and later repopulate. An unavailable catalog keeps the previous membership. Use **Retry group update** after an error. To freeze a nonempty group, select it, clear **Follow catalog** and click **Save group**.

Display presets include the saved filters and the last resolved IDs. Imported searches resolve against your browser's catalog. The [Earth](output/Graphics-manager/verification/automatic-earth.display.json) and [sky](output/Graphics-manager/verification/automatic-sky.display.json) examples use synthetic Lark satellites, so change the search to a name in your catalog before expecting results. A group with the same name and search reuses the local membership. Different definitions require a rename or remapping.

With the graphics API enabled, the following saves a search for a named subset of navigation satellites. Replace the search term to suit your catalog. The preview does not change the active viewer. Omitting `match` from a saved group creates a fixed list.

```js
const g = window.orbitalGraphics
const {match, members} = await g.liveGroups('preview', {
  query: 'GPS', type: 'payload', orbit: 'MEO'
})
console.log(members.length, members)
const {fleets = []} = g.status().display
const name = 'Navigation watch'
g.styleLive({fleets: [...fleets.filter(f => f.name !== name), {name, match, members}]})
const report = await g.liveGroups('ready')
console.table(report.changes)
```

For a sky view use `await g.styleSky(...)` in place of `g.styleLive(...)`. Use the catalog's owner code and exact purpose label in scripts. The worker matches a purpose anywhere in the satellite's purpose list. `liveGroups()` reports pending work, catalog version, automatic group count, per-group changes, errors and deferred notifications. `liveGroups('refresh')` rechecks the latest loaded catalog or retries an interrupted source update. `livePins('ready')` also waits for pinned elements required by paths and readouts. Path refinement has its own `pathRendering()` status.

## Plot a pass in the Live sky

1. Open **Sky** and choose an observer. In **Sky graphics**, set **Minimum elevation** in degrees. This changes the same value as **Filters**. Under **Motion trails & markers**, adjust the dashed ring's color, width and opacity. Zero opacity hides the ring while keeping the filter. A readout containing `{minElevation|2}°` displays the current limit.
2. Use **Pinned spacecraft** for a single ID or a named group, or **Propagated paths → Add path** to follow the current selection. Set past and future time independently. Pinned paths use catalog elements even if the regular catalog markers are filtered out. The elevation limit always applies. **Trails** controls the ordinary catalog streaks and selected forecast independently.
3. Enable **Rise and set at elevation limit** and choose **Name and UTC**. Click a dot for its timestamp, look angles and range. Shift-click gives an event priority over a spacecraft. **Pause at event** chooses the visible side of the crossing at millisecond resolution. Choose **Return to live** to leave the preview.
4. Under **Color along path**, choose elevation, slant range or one-way light time. The same choices work in Studio sky comparisons, including moving observers. Light time is simultaneous straight-line distance divided by the speed of light. These are geometric passes. Terrain, refraction, atmospheric delay, signal acquisition and optical visibility are separate considerations.
5. For crowded windows, adjust **Label gap** or **Callout reach**. A pause lets longer traces refine. An export waits for refinement and stops if a requested path fails. The [sample](output/Graphics-manager/verification/Overhead.display.json) uses two synthetic IDs. Remap to your own group when loading it. Save **Trails & markers** to carry the ring style. Observer location and minimum elevation stay with the destination.

With the Live sky open and the graphics API enabled, try the following example. It changes the minimum elevation and replaces the custom path list.

```js
const g = orbitalGraphics
await g.styleSky({
  minElevation: 12.5, maskColor: '#f1bb79', maskOpacity: 64, maskWidth: 1.2,
  paths: [{ target: 'norad:25544', units: 'minutes', past: 30, future: 180,
    head: 'name', maskCrossings: true, eventLabels: 'utc',
    quantity: '@elevation', low: 0, high: 90, unit: 'deg' }]
})
await g.livePins('ready')
console.log(await g.pathRendering())
console.table((await g.pathEvents()).groups.map(group => group.closest))
```

Use `@slantRange` with native km or `@lightTime` with native ms. Check `status().camera.minElevation` and the path frame's `time` and `partial` fields. An empty event list can mean no passes in the interval. The view returns a screen grouping of visible dots. Use access analysis to enumerate every pass without grouping.

## Live vectors and geometry

Open **Layers → Vectors & geometry** on the Live globe or map, **Ride graphics** alongside a satellite, or **Sky graphics** in the sky. Each view remembers its own list. Select a satellite, add geometry and change the frame, line style, labels or size. A new sky guide starts as a distance link to your observer. Each link seen end-on becomes a ring.

* Load [Lark axes](output/Graphics-manager/verification/Lark.display.json) in **Display presets** to try velocity, normal and binormal axes with a Sun vector. Switch spacecraft to reuse the guides. In the ride, select **Centered diagram** to fit the drawing around the spacecraft. The span is the distance in km across the shorter edge of the viewport. In **Actual positions**, a guide can leave the screen or pass behind Earth.
* Choose **Rendered spacecraft model** as the frame in a Live ride to see how the X, Y and Z axes follow the displayed mesh. They include the asset's mounting rotation, animated slews and simulated attitude. The axes can vary between models. TLEs contain no measured attitude. This frame is only available at the displayed ride instant. Use the vehicle's defined body frame in Studio for engineering work.
* Load [Lark pass](output/Graphics-manager/verification/Lark-pass.display.json) in the sky. The ring grows thicker as the spacecraft climbs. Its label shows range and one-way light time. **Data effects** can drive color, width, opacity, length or labels with a value or trigger visibility, highlighting or pulsing on an event. **Show when** controls the entire guide. Choose **Apply when** to gate one effect. Change the units to rescale the thresholds. The observer and selected spacecraft supply the data even if you draw a guide at Earth center.
* In a display preset, map a named Studio vehicle to **Follow selection**, a station to **Current observer**, and compatible scalar and event inputs to Live drivers. When moving a preset to Studio, map those roles back to actual objects and calculations. Complex Workbench input substitutions, equipment and attitude constraints require Studio.

With the graphics API enabled, run the following in the Live sky. On the Live globe, map or ride, use `styleLive` instead of `styleSky`. Sending a geometry list replaces the previous list in that view. Passing an empty list removes the guides.

```js
const link = {
  kind: 'distance', origin: '@selected', source: '@observer',
  when: '@live:visible', color: '#fa5cb2',
  effects: [
    {id: '@live:delay', effect: 'label', unit: 'ms', digits: 5},
    {id: '@live:elevation', effect: 'width', low: 0, high: 90, min: 1, max: 5}
  ]
}
await orbitalGraphics.styleSky({geometry: [link]})
const result = await orbitalGraphics.inspectGeometry(0)
console.table(result.steps)
console.log(result.recordId, result.time, result.style, result.primitives)
```

The inspector reports ECEF vertices in km before camera projection. The sky follows the featured visible TLE object, including an automatic selection. Without one, guides requiring the spacecraft are unavailable. In a ride, omit `time` for the actual displayed model pose. A diagram retains the physical endpoints in the inspector.

| Choice | Script identifiers |
| --- | --- |
| Origin or link endpoint | `@selected`, `@observer`, `earth` |
| Geometry | `axes`, `vector`, `distance`, `angle`, `plane`, `cone`, `polyline`, `range` |
| Frames | `TEME`, `ECEF`, `GCRF`, `EME2000`, plus observer `ENU`, spacecraft `RIC`, `LVLH`, `VNB` and Live ride `model` |
| Directions | `@x`, `@y`, `@z`, `@sun`, `@moon`, `@nadir` toward Earth center, and spacecraft `@velocity`, `@acceleration`, `@momentum` |
| Scalars with the `@live:` prefix | `elevation`, `azimuth`, `latitude`, `longitude` in degrees, `range` and `altitude` in km, `delay` in seconds, `rangeRate` and `speed` in km/s, `sunlight` as a fraction |
| Events with the `@live:` prefix | `visible` at or above the geometric horizon, `approaching` for negative range rate, `sunlit` for any direct sunlight, `eclipse` for full Earth shadow |

The horizon event uses zero degrees. The sky filter can hide additional objects. Range is simultaneous geometric separation. Delay divides it by the speed of light in vacuum. These guides do not solve signal reception time, terrain blockage or instrument access. Sunlight uses the simulated solar disc and Earth limb. The model frame and Sun direction can differ slightly because the renderer uses interpolated lighting.

## Data effects for geometry

Open the [Survey link project](output/Graphics-manager/verification/Survey-link.json) in Studio and move the timeline. Arc's line to East gets wider and turns cyan as the light time drops. Its caption gives the current range and one-way vacuum light time. [Map](output/Graphics-manager/verification/link-map.png) · [Globe comparison](output/Graphics-manager/verification/link-globe.png) · [Movie](output/Graphics-manager/verification/Survey-link.webm)

1. Open **View settings → Vectors & geometry** or the gear in an Earth comparison. Add a distance link, select its two endpoints and open **Data effects**. Choose **Add effect**.
2. For **Line color**, pick a Workbench scalar and display units. Enter low and high values in those units. Choose linear or smooth interpolation, discrete bands or a split at the midpoint. The ends clamp. Use **Calculation inputs** to substitute a terminal or follow the origin of this graphic without changing the source calculation. In this example the calculation originally refers to West. The substitution to East is essential.
3. **Duplicate effect** copies the driver and input choices. Try **Stroke width** and set the low output to 8 px and high output to 2 px. Decreasing output scales are valid. **Append value** adds the converted value to an enabled label. **Guide length** scales the displayed direction or outline in km. It cannot alter a physical instrument, the endpoints of a link or custom vertices.
4. **Require event** hides the graphic outside a condition or interval. **Highlight** replaces its color during the event. **Pulse** modulates opacity at the chosen period in simulation seconds. **Apply when** gates just one effect at the viewer time, including when its own driver samples the scenario epoch or start. **Show when** gates the whole graphic. Solved time intervals exclude the stop instant.
5. Use **Move up** and **Move down** to set order. Later scales replace earlier settings for the same property. Visibility requirements combine, labels accumulate and a pulse multiplies the current opacity. Choose whether a missing input keeps the current style, mutes its color or hides the graphic. Toggle the scales under **On-screen text → Show data legends**. Save the geometry section in a display preset to reuse it with compatible calculations.

Each comparison can run on its own clock. An axis triad uses its normal X, Y and Z colors until an effect sets a color. Keep-out alarms, enabled sensor status colors and obstruction warnings take priority. A sensor or antenna uses its parent as the optional `@member` input. Chains require explicit inputs because there can be several hops. RF antennas accept visibility, opacity and pulse with keep or hide fallback. The gain palette stays calibrated. With an effects stack the antenna opacity controls the 3D pattern as well as the map contours. With no effects the legacy opacity setting remains map-only.

For scripting, apply [these commands](output/Graphics-manager/Survey-link.commands.json) to [Survey passes](output/Graphics-manager/Survey-passes.json). This example also adds a pulse above 45° after the pass meets its minimum duration. Assign an ordered `effects` array to a geometry entry in `configureWorkspace` or `styleComparison`. Sending a geometry array replaces the list. In a viewer with the graphics API enabled, inspect the first layer as follows.

```js
const report = await orbitalGraphics.inspectGeometry(0, {
  view: 'surface',
  time: Date.parse('2026-12-15T00:01:00Z')
})
console.table(report.steps)
console.log(report.style, report.enabled, report.contributors)
// With a comparison open, omit time to use its own clock.
const pane = await orbitalGraphics.inspectGeometry(0, {comparison: 0})
```

The audit describes authored style and gates before projection. Visibility in a particular image still depends on the camera, Earth occlusion, label placement, valid physical geometry and service availability. Graphics do not change the reported physical quantities.

### Separate a condition from the displayed calculation

For example, color a spacecraft by the signal travel time to West only while East sees it above 45°. Both calculations can start with the same Workbench definitions for West. The viewer can substitute East in the condition without editing either calculation or the reports that use it.

1. Open **Graphics manager → Data effects**, or **View settings → Vectors & geometry → Data effects** for a guide. Choose the signal travel time as the value and the high pass interval as the condition.
2. Set up the shared inputs first. For a group, choose the spacecraft that each member replaces. Turn on **Separate condition inputs**. The editor copies the matching choices the first time you separate them. In **Condition inputs**, change West to East and keep the spacecraft set to each member.
3. Inspect the effect. The calculation and condition now have separate replacements. The condition uses viewer time even if the value is sampled at the epoch. An unavailable condition follows the effect’s missing data setting. Reversing the condition never turns missing data into a pass.
4. Under **On-screen text**, use **Separate visibility inputs** and **Separate accent inputs** to control a panel independently of its contents. Try showing East elevation while West has a high pass and switching the text to gold when East also has a high pass.

In a marker or guide effect, `inputMap` controls the calculation and `whenMap` controls its condition. In a text block, `inputMap` controls the contents, `whenMap` controls visibility and `conditionMap` controls the panel accent and conditional priority. Omit a condition map to share the main replacements as in older projects. Supply `{}` to keep the originally named inputs. All substitutions within one map are simultaneous. In Studio, independent maps apply to Workbench sources with replaceable spacecraft or location references.

```js
// The underlying calculations both name Arc and West.
const arc = 'sat:3000000403'
const inputs = {
  inputMap: { [arc]: '@member' },
  when: 'high-pass',
  whenMap: { [arc]: '@member', 'point:west': 'point:east' }
}
// Look for inputs and whenInputs on the color step in Estuary.
const audit = await orbitalGraphics.inspectMarker(arc)
console.table(audit.steps.filter(s => s.effect === 'color'))
```

Open [Estuary](output/Graphics-manager/verification/Estuary.json) in Studio. In the Earth intersections window compare [the start](output/Graphics-manager/verification/Estuary-map-0.png), [one minute](output/Graphics-manager/verification/Estuary-map-60000.png) and [179 seconds](output/Graphics-manager/verification/Estuary-map-179000.png). The [display preset](output/Graphics-manager/verification/Estuary.display.json) contains the guide and annotation settings. The full scenario also includes the group marker rule and the Workbench calculations.

### Inspect a guide before applying it

In **Vectors & geometry**, open **Inspect effects…** under the guide. The [inspector](output/Graphics-manager/verification/inspector-studio.png) samples just this entry, including its pending changes. Studio keeps the saved layer and the main clock intact. Live still applies valid changes from the ordinary settings form as you edit them.

* Enter **Preview at UTC** or use the Studio slider, **Start**, **Epoch** or **End**. **Use viewer time** takes a fresh sample. An open comparison uses its proposed time and observer. A relative offset stops at the scenario boundaries. An invalid fixed time shows an error. A Live guide in model axes requires the displayed ride frame.
* The summary shows the evaluated properties and whether a gate or visibility setting suppressed the guide. A missing [moving observer](output/Graphics-manager/verification/inspector-gap.png) or endpoint can also prevent drawing. A guide can pass these checks and still be outside the camera or below the horizon.
* Read **Effects in order** to see values, units, substitutions, gates, fallbacks and intermediate outputs. For example, **replaced by #3** means the third effect wrote a later value. **Edit** returns to that row. Use **Export JSON** to save the current sample, including its normalized settings. [Example report](output/Graphics-manager/verification/inspect-studio.json)

To test a change from a script, open [Survey sweep](output/Graphics-manager/verification/Survey-sweep.json) with the graphics API enabled. Use a full guide object as the first argument to `inspectGeometry` to sample proposed settings. A numeric index still samples the installed layer.

```js
const g = window.orbitalGraphics
const saved = await g.inspectGeometry(0)
const proposal = structuredClone(saved.base)
proposal.effects.push({...proposal.effects[1], min:24, max:62})
const sample = await g.inspectGeometry(proposal, {
  time: Date.parse('2026-12-15T00:03:00Z')
})
console.table(sample.steps)
console.log(sample.style.degrees, sample.sources.degrees, sample.primitives)
```

Use `{comparison:0}` for the first open comparison or `{view:'surface'}` for a saved window. Omit time to sample that window's clock. Proposed guides return `draft:true` and `index:null`. The `sources` and `contributors` indices start at zero. The interface numbers rows from one. The `output` on each step records its writes in display units, including percent opacity. Check `gateAvailable` to distinguish a missing gate value from a false one.

For ordinary guides, `primitives` contains the evaluated strokes in Earth-fixed kilometers before projection. Ride diagrams still use their configured diagram scale. The downloaded report contains coordinates and can include local station information. Review it before sharing.

### Inspect equipment and service

Open [Survey passes](output/Graphics-manager/Survey-passes.json) in Studio. Under **Vectors & geometry**, choose **Sensor, antenna or chain**, select equipment and open **Inspect effects…**. Move the preview slider to sample a different time without moving the scenario clock. **Style enabled** means the guide passed its visibility rules. Equipment status and camera visibility are separate.

* [Sensor](output/Graphics-manager/verification/equipment-sensor.png) shows the target's offset from the pointing axis, field angles, line of sight, mount status and any intersection of the orbital boresight with Earth. A rectangular field lists horizontal and vertical half-angles. A surface instrument can still have pointing data in a view without ground arcs.
* [Relay](output/Graphics-manager/verification/equipment-relay.png) lists each hop in order. Choose **Check service** for the whole scenario at its configured event step. The estimate counts coarse samples before event refinement. A path may have clear lines of sight and still [fail its duration requirement](output/Graphics-manager/verification/equipment-min.png). The active route includes light time and, when available, its weakest link margin. Each window includes its start and excludes its end. Outside known intervals the inspector reports an unknown status.
* [Antenna](output/Graphics-manager/verification/equipment-dish.png) shows gain at the display frequency. Set **Sweep ±°** to a positive half-span up to 180° and select **Update cuts**. Hover or focus the graph and use the arrow keys. Shift moves ten samples. Home and End jump to the edges. XZ crosses the axis from azimuth 180° to 0°, YZ from 270° to 90°. Curves for symmetric antennas overlap. **Export CSV** saves [all 361 rows](output/Graphics-manager/verification/equipment-dish.csv), including gains below the 60 dB chart range. These are principal cuts through the configured pattern. Evaluating them does not build another 3D mesh.

**Export JSON** includes the equipment sample, its UTC time in milliseconds and the display settings. Scripts can use a saved guide index or a draft. With the graphics API enabled, try the following in Survey passes.

```js
const g = window.orbitalGraphics
const controller = new AbortController()
const relay = await g.inspectGeometry({kind:'device', origin:'relay'},
  {service:true, signal:controller.signal})
const dish = await g.inspectGeometry({kind:'device', origin:'dish'},
  {time:relay.time, extentDeg:20})
console.table(relay.equipment.routes)
console.table(dish.equipment.cuts.samples)
```

Sampling alone reads any existing service windows. An explicit `service:true` requests missing windows in a browser worker. Use **Cancel check** or call `controller.abort()` during a request to stop an inspector-owned calculation. An independent calculation already running for the visible layer can continue. Results are reused for other times until the scene is rebuilt. The JSON contains the current service window and window count. Use the analysis reports for a full interval history.

### Follow a handover or a visibility condition

Import [Carrier selection](output/Graphics-manager/verification/Carrier-selection.json) into Studio. In **View settings → Vectors & geometry**, open the relay's **Inspect effects…**. Select **Check service**, or **Service timeline** if the scene has already calculated the windows. The [colored strip](output/Graphics-manager/verification/equipment-handover-route.png) spans the scenario. Click anywhere to preview that instant. Use **‹** and **›** to jump to the previous or next boundary, including events too brief to see at this scale. Focus the strip to use Left, Right, Home and End. Previewing leaves the main clock unchanged.

The three candidate links share the same endpoints. Route 1 has insufficient signal. Route 2 has strong signal but requires a reservation. Route 3 fills the remaining time. The route details show geometric visibility, constraints and RF checks separately. With **Color by active route** enabled, choose colors in priority order. **Include route number in labels** adds the selected route to visible hop labels. Workbench color effects can override the route's base color in the scene. The timeline keeps the route's identifying color. [Map and globe at different times](output/Graphics-manager/verification/equipment-handover-views.png)

For any Studio guide, choose **Show when** and open **Condition timeline** from **Inspect effects…**. In the example, try **Reserved carrier**. The [condition](output/Graphics-manager/verification/equipment-handover-gate.png) is true for 83.25 seconds. Service remains available for all 180 seconds. This helps distinguish a hidden link from a communications outage. A condition timeline describes that one gate. Other style effects, pointing and camera visibility still apply.

**Export windows** downloads [CSV](output/Graphics-manager/verification/equipment-handover.csv) for the entire displayed series, including inactive gaps and unknown periods. UTC end times are exclusive. A handover means a switch between adjacent active routes with no gap. The step shown in the legend controls the search for sampled events. Brief unscheduled events can be missed with a coarse step. Set the scenario event step to suit the duration of interest. Explicit schedule boundaries retain millisecond timestamps.

Scripts can request the full series once and then read individual samples without copying the full history. The CSV numbers routes from 1. In JavaScript, the first path has index 0.

```js
const g = window.orbitalGraphics
const pass = await g.inspectGeometry(0, {history:'service'})
console.table(pass.history.segments)
const transition = pass.history.segments.find(r => r.handover)
const point = await g.inspectGeometry(0, {time:transition.start})
console.table(point.equipment.routes[transition.path].hops)
const draft = {...pass.base, when:'reservation',
  routeLabels:true, routeColors:['#406aff','#21fed1','#ffab41']}
const gate = await g.inspectGeometry(draft, {history:'gate'})
console.table(gate.history.segments)
```

The history includes `activeMs`, `knownMs`, `handovers` and the event step in seconds. Use `signal` to cancel a requested calculation. A script retaining a history can pass the previous `historyToken` alongside the same `history` option to check for reuse without returning segments. A matching token confirms the same cached windows. If it is absent, request the series again. Tokens only apply to the current session.

### Drive guide orientation and cone angle

Open [Survey sweep](output/Graphics-manager/verification/Survey-sweep.json) and move the clock from 00:00 to 00:03 UTC. The magenta cone at East shows how the elevation measured at West changes during Arc's pass. Its direction and width encode that remote scalar. Its axis is an illustrative offset from local up. For an actual pointing vector or footprint, use the sensor and its physical pointing model. [Watch the exported movie](output/Graphics-manager/verification/Survey-sweep.webm) · [Map](output/Graphics-manager/verification/sweep-studio-legend.png) · [Ride diagram](output/Graphics-manager/verification/sweep-ride-legend.png)

1. In **Vectors & geometry**, add a guide and choose its origin, frame and source. Under **Data effects**, click **＋ Add effect** and choose **Rotate in frame**. Use **Rotate second arm** for the other arm of an angle. **Cone half-angle** controls a guide cone's opening.
2. Choose a Workbench scalar in Studio or a Live quantity. Set the input range in the displayed units. The two outputs are always degrees. They can decrease as the input increases. For an angular input, **Match input angles** copies the current limits to the outputs in degrees and sets a linear scale. Values outside the range clamp. Changing the range later leaves the chosen outputs intact.
3. Choose frame X, Y, Z or [Custom XYZ](output/Graphics-manager/verification/sweep-studio-editor.png). The axis must be nonzero. Turns are right-handed about axes of the selected frame. They act after the fixed offset in list order, starting fresh every frame. A turn about the vector itself leaves its direction unchanged. Try another axis if you see no motion.
4. For cone half-angle, both outputs must be strictly between 0° and 180°. The last active half-angle replaces the earlier value. Duplicate a rotation effect to reuse its driver, inputs and timing. Change the duplicate to **Cone half-angle**, then set the two outputs. Try smooth interpolation to slow the change at the limits.

**Edit guide in scene…** edits the base orientation with effects temporarily suppressed in the draft. A prime on an axis label or **offset** in a caption identifies a rotated guide. All changes are visual and leave attitude, sensor coverage, antenna gain and the original calculation intact.

Use these effects in a geometry entry. The Studio example maps West elevation in degrees. The [saved preset](output/Graphics-manager/verification/Sweep-studio.display.json) stores the equivalent radian input limits. The [Live preset](output/Graphics-manager/verification/Sweep-ride.display.json) uses the selected satellite's latitude.

```js
const guide = {
  kind:'cone', origin:'point:east', frame:'ENU', source:'@z', km:280,
  effects:[
    {id:'elevation', effect:'turn', axis:[1,-2,0], unit:'deg',
     low:10, high:80, min:-34, max:40, missing:'base'},
    {id:'elevation', effect:'aperture', unit:'deg', ramp:'smooth',
     low:10, high:80, min:44, max:12, missing:'base'}
  ]
}
```

Use `turnSecondary` for the second arm. Both rotation effects default to local Z. In `inspectGeometry`, each applied angular step gives `outputDegrees` and a turn also gives its normalized `axis`. Check `contributors.rotation` and `contributors.secondaryRotation` for the ordered turns, `sources.degrees` for the last active aperture, and `style` for the composed result.

## Geometry in ride-along and local sky views

For **Acceleration**, the display uses the change in inertial velocity across one second centered on the viewer clock. When one side falls outside the available trajectory, the arrow uses three samples over the available half-second to estimate the direction at the clock. The guide is omitted if the samples are unavailable. This finite difference is a visualization of direction. It can span a thrust change and should not be used to determine instantaneous force at an impulse.

Open [Survey ride](output/Graphics-manager/verification/Survey-ride.json), select **Arc** in the Studio tree and choose **Fly alongside**. Drag to orbit the vehicle. The axes rotate with the camera. The East link changes length, color and light time as you scrub. The gold Sun guide can leave the screen. See the [editor](output/Graphics-manager/verification/ride-guide-editor.png), [start](output/Graphics-manager/verification/ride-guide-start.png) and [end](output/Graphics-manager/verification/ride-guide-end.png).

**View settings → Vectors & geometry → Ride-along** controls each guide separately. Choose **Off** to keep an Earth layer out of the ride. This is the default for existing projects. Choose **Only in ride** to keep a guide off the map and globe. Apply changes without leaving the current ride.

* **Actual positions** projects the endpoints through the ride camera. Earth blocks the view. A long guide can extend beyond the viewport. Turn on **Hide behind spacecraft** to clip just the parts of the stroke behind the rendered vehicle. Leave it off to draw over the model, the default for existing guides.
* **Centered diagram** follows the spacecraft at the guide's origin or carrying its instrument. **Diagram span** sets the distance across the shorter viewport dimension in km. Zooming the model preserves the scale of the diagram. This is an orthographic drawing for comparing directions and lengths. Do not infer where it intersects the photographed Earth.

In scripts, add `ride: {mode: 'scene', occlude: true, only: true}` or `ride: {mode: 'diagram', spanKm: 3200}` to a geometry entry. Omit `only` to share it with Earth views. The default diagram span is 3600 km. Omit `ride` to disable ride display.

#### Edit directions and guide dimensions

In **Vectors & geometry**, choose a vector, coordinate axes, angle, guide cone or plane. Set the origin, frame and direction source first. Choose **Edit guide in scene…**. Pause the timeline if you need a fixed reference. Automatic camera drift pauses while editing, but the source still follows the viewer clock.

* Drag a mint point to aim. The selected point turns gold. Use **‹** and **›** to select overlapping handles, then nudge with the arrow keys. Hold Shift for ten pixels. **⇅** moves the toolbar. When the tip is out of view, look for a handle partway along the direction.
* **Length locked** keeps the size fixed while aiming. **Free length** also lets you resize. Drag a [cone rim](output/Graphics-manager/verification/handles-diagram-cone.png) to change its half-angle or an unlocked [plane rim](output/Graphics-manager/verification/handles-studio-plane.png) to change its radius. Each rim handle moves along one projected curve. Motion perpendicular to that curve has little effect. Enter exact dimensions in the toolbar when the projection is difficult to read.
* **Solo draft** hides other saved guide strokes in this view. Toggle it off to compare. The mint preview shows the authored geometry without visibility conditions, labels or data effects. Length starts locked when a binding controls size. Editing the base size leaves the binding in place, so its value can still override the size after applying.
* **Reset aim** removes both direction offsets. Use **Undo**, **Redo** or **Cancel** to revise or discard the draft. **Use guide** returns it to the form. In Studio, finish with **Apply view** or **Apply** in a comparison.

These are visual offsets only. They leave spacecraft attitude, sensor pointing, link calculations and Workbench data unchanged. Expand **Rotation in frame** for a precise right-handed rotation about a local XYZ axis. Angles have an independent **Second arm rotation**. The rotation follows the selected frame as it moves. New angular driver ranges start at ±90° for elevation and latitude, ±180° for longitude and signed angle, 0–180° for angle and 0–360° for azimuth. Saved limits are preserved.

With a satellite selected in Live and `?graphicsApi=1`, this example tilts a nadir cone 12° about the RIC cross-track axis.

```js
const g = window.orbitalGraphics
const base = {kind:'cone', origin:'@selected', frame:'RIC', source:'@nadir',
  km:1500, degrees:24, ride:{mode:'diagram', spanKm:4200}}
const offset = g.rotateGuide(base, [0,0,1], 12)
g.styleLive({geometry:[...(g.status().display.geometry ?? []), offset]})
```

`rotateGuide(guide, axis, degrees, part = 'primary')` returns a new guide with the additional rotation composed after the previous one. Use `'secondary'` for the second arm of an angle. The stored fields are `rotation: {axis:[x,y,z], degrees:n}` and optional `secondaryRotation`. Try the [ride preset](output/Graphics-manager/verification/Handles-diagram.display.json), [sky preset](output/Graphics-manager/verification/Handles-sky.display.json) or [Studio project with a driven plane](output/Graphics-manager/verification/Survey-rotated.json).

#### Edit points in the scene

Open **Vectors & geometry** in the relevant viewer settings. Choose **＋ Add geometry → Custom polyline**, then set **Origin** and **Frame**. Leave the coordinates blank for a starter shape or enter at least two rows. A closed outline needs three. Select **Edit points in scene…**.

* Drag a mint handle to reposition it. The gold point is selected. Use the previous and next buttons to reach points that overlap or are outside the view. Arrow keys nudge the selection by a pixel. Hold Shift for ten. **⇅** moves the toolbar to the opposite side.
* Enter exact X, Y and Z offsets in km, or set **Snap** to a spacing in km for pointer and arrow edits. For example, use 0.001 for a one-meter grid in the guide's frame. Blank or zero disables snapping. Surface projection follows snapping and can take the resulting point off the Cartesian grid.
* **Insert** adds a midpoint after the selection. At the end of an open line it extends the last segment by half its length. **Delete**, **Undo**, and **Redo** operate on this draft. **Cancel** or Escape discards it. **Use points** copies it to the geometry form. In Studio, choose **Apply view** or **Apply** in a comparison to commit the form.

| Projection | What stays fixed during a drag |
| --- | --- |
| [Free-space 3D](output/Graphics-manager/verification/vertices-ride.png) and [ride diagrams](output/Graphics-manager/verification/vertices-diagram.png) | Depth along the camera's viewing axis. Use XYZ to edit depth. |
| [Map](output/Graphics-manager/verification/vertices-map.png) | WGS84 ellipsoid height, including across the date line. |
| [Sky](output/Graphics-manager/verification/vertices-compare-detached.png) | Range to the observer. The elevation mask limits placement. |
| [Earth surface](output/Graphics-manager/verification/vertices-globe.png) | Zero ellipsoid height on the map or the near hemisphere of the globe. |

For ground outlines choose **Earth → Earth fixed** and enable **Follow WGS84 surface**. This option starts checked for a new Earth-centered ECEF outline in Earth views. Existing free-space guides retain straight segments. Surface points project radially onto the reference ellipsoid. The default arcs follow great circles in coordinates scaled to a unit sphere. For distances and areas enable **Shortest geodesics · WGS84**. Add an intermediate point between exactly opposite vertices. Turn off surface following to retain ECEF altitude.

Editing uses the displayed camera and clock. Pause for precision. The mint preview shows the shape independently of display effects and vehicle depth. Only the committed layer appears in an export. Try the [Survey project](output/Graphics-manager/verification/Survey-outline.json), [ground preset](output/Graphics-manager/verification/Horizon-globe-outline.display.json) or [spacecraft preset](output/Graphics-manager/verification/Horizon-ride-outline.display.json).

The script helper returns an edited copy. Operations use zero-based indices and take effect in order. Here is a Live globe or map example that keeps the other layers. For Studio, pass the edited shape in the window's display geometry through `configureWorkspace`.

```js
const g = window.orbitalGraphics
const outline = {
  kind: 'polyline', origin: 'earth', frame: 'ECEF', surface: true,
  vertices: [[6378, 0, 0], [6300, 900, 0], [6300, 900, 600]],
  closed: true, caption: 'Survey area', width: 2, color: '#71ecd5'
}
const updated = g.editVertices(outline, [
  {op: 'insert', index: 3, point: [6300, 0, 600]},
  {op: 'set', index: 1, point: [6300, 950, 0]}
])
g.styleLive({geometry: [...(g.status().display.geometry ?? []), updated]})
```

To delete a vertex use `{op:'remove', index:3}`. The helper validates edited coordinates and minimum counts. Applying the display checks the complete shape and normalizes all surface coordinates.

### Ground range rings and bearing sectors

Use **View settings → Vectors & geometry → ＋ Add geometry → Ground range rings / sector**. Choose a spacecraft or location for **Center object**. In Live, you can also follow the current selection, pin a NORAD object or use your observer. The center follows the object's geodetic subpoint at the window clock, including fixed and offset comparison times.

1. Set **Outer radius** in kilometers. Leave **Inner rings** empty for a single ring. Enter `25, 50, 75` to show the three intermediate distances. The percentages must increase and stay between 0 and 100.
2. **Start bearing** is measured clockwise from true north. A sweep of 360° gives a full ring. To draw from northwest through north to northeast, start at 315° and sweep 90°. Negative sweeps run counterclockwise. Turn **Draw sector sides** off for open arcs.
3. Set line color, width, opacity, caption, label units and precision. A caption is added to the outer distance. When the end of an arc is obscured, the viewer looks for room along the visible curve. In crowded views some labels may still be suppressed.
4. In **Data effects** choose **Outer radius** to map a scalar to kilometers. The inner distances scale with it. Add a visibility condition to restrict the guide to specific times. **Inspect effects…** lets you check the center and radii at another instant. Choose **Export range CSV** for the sampled vertices or **Export JSON** for the complete inspection.

The radius is a surface distance on WGS84. The center uses the ellipsoid normal through the object. It ignores terrain, obstruction and sensor pointing. Use access or sensor analysis to determine actual visibility. The editor uses a conservative upper radius of π times the polar semiaxis (about 19,970 km) to avoid ambiguous paths near the antipode. At an exact pole the center longitude uses the zero meridian. Bearings refer to Earth, independent of spacecraft attitude.

Import [Sounding](output/Graphics-manager/verification/Sounding.json) in Studio for a [Bering Sea example](output/Graphics-manager/verification/Sounding-globe.png). The 1,900 km display radius is illustrative. The [map](output/Graphics-manager/verification/Sounding-map.png) splits the view across the date line. In the [CSV](output/Graphics-manager/verification/Sounding.csv), start a new line at each `break_before=1`. Strokes and vertices start at 1. Coordinates and distances use degrees and kilometers regardless of label units. At the center itself the initial bearing is blank.

In a Live Earth window with a spacecraft selected and the graphics API enabled, this adds a sector and returns its CSV at the current clock.

```js
const g = window.orbitalGraphics
const sector = {
  kind: 'range', origin: '@selected', km: 900, caption: 'North',
  range: {startDeg: 315, sweepDeg: 90, levels: [25, 50, 75],
          edges: true, unit: 'nmi', digits: 1},
  effects: [{effect: 'length', id: '@live:altitude',
             low: 0, high: 1000, min: 200, max: 2200}]
}
const geometry = g.status().display.geometry ?? []
g.styleLive({geometry: [...geometry, sector]})
const report = await g.inspectGeometry(geometry.length)
const csv = g.rangeCSV(report)
```

For a Studio `configureWorkspace` command, put the same geometry in the window display with a scenario object ID for `origin`. Replace the Live effect with a named Workbench scalar or omit it. The default frame for this geometry is ECEF. The `rangeCSV` formatter is also exported by `analysis.mjs`.

### Measure surface geodesics

Open the [Pacific example](output/Graphics-manager/verification/Pacific-survey.json) in Studio or create your own outline on a map or globe.

1. In **Vectors & geometry → ＋ Add geometry**, choose **Custom polyline**, Earth as the origin and **Earth fixed** as the frame. Check **Follow WGS84 surface** and **Shortest geodesics · WGS84**.
2. Under **Coordinate entry** enter one latitude, longitude pair per line in degrees. West and south are negative. You can switch to ECEF X, Y, Z in kilometers. Surface projection discards height.
3. Choose **Edit points in scene…** to drag points, snap coordinates in degrees, insert a point halfway along a leg by distance, undo or redo. Choose **Use points** to return to the draft. **Close outline** adds the last leg back to the start. Enter at least three vertices for an area.
4. Enable **Show labels** and choose **Show on outline**. Display just the caption, length, area or both measurements. Set kilometers, meters or nautical miles and 0–8 decimal places. Area uses the square of the selected unit. Apply the view to include the outline in a [map export](output/Graphics-manager/verification/Survey-studio-export.png).
5. Open **Inspect effects… → Survey legs** to [compare legs](output/Graphics-manager/verification/Survey-reopen-inspector.png). Select a row to see endpoint coordinates. Step through eight rows at a time or enter a leg number. **Export survey CSV** and the inspector's **Export CSV** include every leg, even outside the current page.

The [CSV](output/Graphics-manager/verification/Survey-studio.csv) uses one-based point numbers, degrees, kilometers and square kilometers regardless of label formatting. Both bearings are forward directions clockwise from north, at departure and arrival. Coincident points have blank bearings. The final row includes the total distance and, for closed outlines, the area and signed area. Counterclockwise traversal is positive. Areas are reduced to half the ellipsoid's area in either direction. Self-crossings cancel algebraically. Labels show the magnitude. The reference surface excludes terrain, altitude and ocean depth.

The browser uses a local copy of [GeographicLib JS](https://geographiclib.sourceforge.io/html/js/) 2.2.0. Measurement uses the original vertices, independent of camera zoom and display sampling. Try this in the console without changing the view.

```js
const g = window.orbitalGraphics
const shape = {
  origin: 'earth', frame: 'ECEF', kind: 'polyline',
  surface: true, geodesic: true, closed: true,
  measure: 'both', measureDigits: 1, measureUnit: 'km',
  vertices: [[4,-85], [7,-81], [5,-77], [1,-78], [1,-83]]
    .map(p => g.surfaceVertex(...p))
}
const survey = g.measureSurface(shape)
console.table(survey.legs)
const csv = g.surveyCSV(survey)
```

`surfaceCoordinates([x,y,z])` returns latitude and longitude in degrees. `measureSurface` reads ECEF vertices and the closed flag. It returns coordinates, zero-based legs, `lengthKm`, `areaKm2` and `signedAreaKm2`. Both area values are null for an open line. For a survey in the first guide of the first comparison pane, `await g.inspectGeometry(0, {comparison:0})` includes the survey and sampled primitives. The [inspector JSON](output/Graphics-manager/verification/Pacific-inspection.json) records map breaks at pole crossings when present.

#### Hide behind spacecraft

In Live, fly alongside a satellite and open **Ride graphics → Vectors & geometry**. In Studio, open **View settings → Vectors & geometry → Ride-along**. Choose **Actual positions** and check **Hide behind spacecraft** on each guide you want the model to obscure. Rotate the camera to see which portions pass in front of the bus or behind a panel. Try the [Live model axes preset](output/Graphics-manager/verification/Horizon-depth.display.json) or the [Studio survey project](output/Graphics-manager/verification/Survey-depth.json). Compare [overlay](output/Graphics-manager/verification/ride-depth-overlay.png) and [hidden strokes](output/Graphics-manager/verification/ride-depth-model.png).

The globe and ride clip guides against the WGS84 ellipsoid, including a link with two visible ends and a hidden middle. Terrain and clouds do not contribute to this test. In the ride, `occlude` also uses the displayed model's scale and articulated pose. The model is sized for illustration. This display option has no effect on engineering obstruction, collision or access calculations. Captions, centered diagrams and regular overlays stay on top. A transparent PNG retains the cutout even though the spacecraft itself is omitted.

For the [sky example](output/Graphics-manager/verification/sky-guides.png), open **Compare**, create a sky pane with **East** as observer, then open its gear and **Vectors & geometry**. Add a **Distance** from **Arc** to **East**. A link seen end-on becomes a ring. Other segments follow the projected directions between endpoints. The observer's position and elevation mask apply at the pane's own time. A route gap suppresses geometry. These are geometric angles without atmospheric refraction. A new sky pane starts with no geometry. Use display presets to bring in a saved layer.

With Survey link open on its map, the following script adds the variable light-time ring and a closed outline in the observer's east, north and up frame. The outline is illustrative and does not restrict access calculations.

```js
const [link] = orbitalGraphics.status().display.geometry
await orbitalGraphics.openComparison({
  source: 'sky', observer: 'point:east', minElevation: 0,
  mode: 'fixed', time: Date.parse('2026-12-15T00:01:00Z'),
  layers: {track: false, grid: true},
  display: {legendVisible: false, blocks: [], paths: [], geometry: [
    link,
    {kind: 'polyline', origin: 'point:east', frame: 'ENU', closed: true,
     vertices: [[400,0,600], [0,400,600], [-400,0,600], [0,-400,600]],
     color: '#60d6ac', width: 1.7, label: false}
  ]}
})
```

For RF antennas in these views, enable ground contours. The contours show the pattern's Earth intersection. The full 3D gain mesh stays in the globe view. Label placement can omit text in a crowded pane. Detach or enlarge the pane for more room.

## Equipment and attitude overlays

Open [Arc equipment](output/Graphics-manager/Arc-equipment.json) as a Studio project for a three-minute example. Its [command document](output/Graphics-manager/Arc-equipment.commands.json) reproduces the objects and the two viewer configurations in a blank scenario starting 2026-12-15 00:00 UTC. Set the scenario end to 00:03 UTC. All locations and maneuvers are illustrative.

1. Open **View settings** and expand **Vectors & geometry**. Add **Sensor, antenna or chain**, choose an existing item and optionally set **Show when** to a Workbench event. **Draw** controls this overlay independently of object selection.
2. For a mounted imager, choose the combined display, the surface footprint or the beam volume. The 3D volume uses a wire outline, rays and boresight. The map shows the intersection of a spaceborne beam with WGS84. **Unbounded ray guide** sets the display length for rays that miss the Earth and have no physical range limit. The distance to the tracked target does not set the range. With status colors enabled, amber indicates a target outside the field and coral indicates a pointing or obstruction issue. Disabling obstruction outlines keeps the obstruction mask active.
3. For an RF antenna, set pattern, mount, steering and contour levels in its equipment properties. Both globes use the antenna pattern mesh. The map projects the enabled gain contours from a spacecraft onto Earth. Levels are in dB below the sampled peak. Labels, stroke width and opacity on the geometry card control the map. Ground transmitters have no space-to-Earth contour. A gain contour alone cannot establish link availability.
4. Select a relay chain to trace the first qualifying route. The client uses the chain solver's service intervals. The first instant of a handover belongs to the new route. On the map, a link connects projected positions. Labels use three-dimensional separation. [Color routes and inspect handovers](#follow-a-handover-or-a-visibility-condition)
5. Choose **Attitude keep-in / keep-out** for a spacecraft with zones in its scheduled slew plan. Select one constraint or all. The arrow follows the realized protected axis. The boundary uses the constraint direction, its angular radius, the source radius and slew reserve. The signed label gives the remaining margin in degrees after reserve. At or below zero the alarm color applies. The guide disappears outside the schedule or when the needed pose is unavailable. Edit physical constraints in the spacecraft's slew plan.

The footprint traces a sampled geometric field boundary on the reference ellipsoid with minimum elevation and maximum range applied. It can include the limb of Earth and projected body obstructions. A small feature can fall between angular samples. Terrain, local horizon masks, weather and signal thresholds require separate access or coverage calculations. Use **Show when** for a time condition. All visible equipment layers are computed locally.

## Comparing times

Use **Compare views** to add a copy of a saved 2D or 3D view. The settings button in each header opens an independent name, refresh ceiling, clock, path, annotation and geometry editor. **Follow scenario** uses the shared timeline. **Relative to scenario** applies a signed offset in seconds. **Hold at UTC** fixes an instant. Offset views stop at scenario bounds and indicate the limit. Pause preserves the last rendered instant and allows camera movement. Resume returns to the linked time with the previous offset. Save the project to preserve this setup.

Script comparisons with `configureWorkspace`. Each entry in `spec.cameras.scenes` accepts a positive `rate` in frames per second, `offsetSeconds`, `paused`, an optional fixed `time` in UTC milliseconds, and a `view` with its own camera, layers and display settings. Submitting a scenes array replaces the comparison list.

```json
{
  "action": "configureWorkspace",
  "spec": {
    "cameras": {
      "scenes": [{
        "rate": 5.5,
        "offsetSeconds": -30,
        "view": {
          "name": "Thirty seconds earlier",
          "camera": {"view": "map", "map": {"x": 0.28, "y": 0.482, "zoom": 12}},
          "display": {
            "geometry": [{"kind": "device", "origin": "camera"}],
            "blocks": [{"text": "{clock} UTC"}]
          }
        }
      }]
    }
  }
}
```

Comparisons share source imagery and the current weather dataset. Offsetting the clock moves the simulated objects and solar lighting. It does not retrieve historical weather. Refresh ceilings are requests subject to available frame time. Verify conversions and rendering on isolated graphics hardware before relying on comparison exports.

## Inspect an orbit event

Click a dot on a custom orbit, ground track or local sky path, including a dot with no caption. Shift-click gives the event priority over a spacecraft at the same spot. **Previous** and **Next** move between nearby groups. **Pause at event** sets the main timeline. In a comparison, **Pause this window at event** fixes only that pane. A sky crossing seeks to the visible side of the mask within a millisecond of the displayed timestamp. Press Escape to dismiss the inspector.

The panel is a snapshot. It shows UTC, offset from the displayed time, spacecraft altitude and the geographic subpoint at the event. A sky event also shows topocentric angles and slant range. Times identify geometric model samples. Their millisecond display precision does not establish orbit prediction accuracy.

**Save JSON** exports the groups near the selected dot. Each group summarizes one symbol class in an 8 px screen cell across the visible paths, with a count and the nearest in time, earliest and latest occurrences. A symbol count may include several paths showing the same event. Reduce the span or filter the paths to separate dense groups. A full chronological report requires the analysis tools.

With `?graphicsApi=1`, read the last drawn frame from the current Earth view or pass a zero-based comparison index. Coordinates and radius use CSS pixels relative to the canvas. Timestamps use UTC milliseconds since the Unix epoch, angles use degrees, distances use km. An empty frame can have a null time before the first paint. A partial frame can omit groups while paths refine.

```js
const g = orbitalGraphics
const frame = await g.pathEvents()
const dot = frame.groups[0]?.closest
if (dot) console.table((await g.pathEvents({x:dot.x, y:dot.y, radius:12})).groups)
const sky = await g.pathEvents({comparison:0})
console.table(sky.groups.map(group => group.closest))
```

## Fitting charts and legends

Use **On-screen text → Legend position and style** to choose any of six dock positions, preferred width, text color and background opacity. The legend shares a stack with text at that edge and follows the window's panel collision settings. Set a preferred width of at least 160 CSS pixels for page navigation. Narrow panes can reduce it further. Choose **Annotations** when saving the display preset to include these preferences. An export with annotations uses the visible page. Event labels and other annotations can still overlap the legend, so inspect the framing before recording.

The [Drift sky example](output/Graphics-manager/verification/pins-pass-motion.png) keeps rise and set labels visible by moving the legend to the lower right. Its [preset](output/Graphics-manager/verification/Drift.display.json) uses two synthetic catalog IDs. Remap them to your subjects. The same style can be applied to a Studio window's display settings, `styleSky`, `styleLive` or a comparison display patch.

```js
const legend = {
  legendVisible: true, legendAnchor: 'bottom-right', legendWidth: 270,
  legendInk: '#ffdc9e', legendBackground: 77
}
await orbitalGraphics.styleSky(legend) // in Live sky with ?graphicsApi=1
```

Open **View settings → On-screen text** in Studio, the settings for a comparison, or the equivalent graphics editor in Live. Dock cards by choosing an upper or lower corner or the center of an edge. Cards at the same anchor form a single stack, in authoring order.

- **Prevent docked panel overlap** fits those stacks inside each window and each exported frame. This is on by default. Disable it for the original fixed layout.
- **Keep center clear** prefers the opposite edge if two stacks compete for space. Disable it to keep the second stack close to its original edge. The setting only affects conflicts. A dense layout can still cover scene features.
- **Reserve center** keeps docked panels and legends outside a rectangle centered in the available panel area. It requires overlap prevention. A value of 26 reserves the middle 26% of the width and height, including when only one stack is present. A large reserve can shrink text. The default of 0 preserves existing layouts. Floating cards, moving objects and individual map labels can still cross the center.
- **Panel gap** is the separation between stacks in CSS pixels before scaling. The default is 6. It does not change the spacing within a stack.

Resize a window or detach a comparison to see the layout change without rewriting the anchors. If there is still too little room the stacks shrink together. Increase the window size or hide lower-priority panels if text becomes too small. The same settings travel with the annotations section of display presets. Floating cards have individual collision settings and share **Panel gap**.

For example, keep the sky chart center open in a comparison with the graphics API enabled.

```js
await orbitalGraphics.styleComparison(0, {
  display: {avoidPanels: true, clearPanelCenter: true, panelCenterReserve: 26, panelGap: 12}
})
```

Use these same display fields in a saved view through `configureWorkspace`. [See the map, ride and detached sky examples](output/Graphics-manager/VALIDATION.md#docked-panels-and-chart-resolution).

## Floating readouts

For a logo or illustration, add a text block. Open **Layout & content**, choose **Local image**, then select a PNG, JPEG or WebP. The size appears when the image is ready. A failed replacement keeps your previous image. The caption can contain tokens such as `{clock}`. The file is embedded in the display settings, so use a suitably sized image and review it before sharing a project or preset. Enable annotations in Presentation & export to include it. An unreadable saved image must be replaced or removed before exporting annotated frames.

In **On-screen text → Layout & content**, choose **Attach to**. Use **Screen** with **Drag & resize** for a free card, a named object for a fixed subject, or **Selected object** to follow the current spacecraft. Enable **Leader line** for attached cards. **Avoid overlap** finds the nearest available position horizontally or vertically. It accounts for docked panels, other cards and attachment points. Turn it off on a particular card to give that position priority. If you turn it off on two cards, they may overlap.

Drag the card to move it or the bottom-right handle to resize. Hold Alt at the start of a drag to bypass snapping. Escape cancels the drag. With the card focused, use arrows to move, Shift and arrows to resize, and Alt for one-pixel increments. Layout changes preserve the other panels' histories.

For gauges, color legends and mini plots, **Plot height** sets the graph area in CSS pixels. A zero uses the default. The title and footer add to the card height. Use at least 24 px for a mini plot or 1 px for a bar. Drag the lower right handle diagonally, or press Shift with Left and Right for width, Up and Down for plot height. The drawing buffer is bounded by the browser viewport even if an imported preset asks for a much taller plot. [Interactive chart](output/Graphics-manager/verification/readout-plot.png) · [Exported chart](output/Graphics-manager/verification/readout-plot-export.png)

For attached cards, choose **Line pattern**, **Line color**, **Line width** and **Line opacity**. **Follow text** switches colors with the card's accent condition. **Accent** always uses the accent color. **Custom** keeps the leader independent. [Handover readouts](output/Graphics-manager/verification/Handover-readouts.json) includes a dashed line attached to East terminal and a live RF margin.

**Try it in Studio.** Import [Survey switch](output/Graphics-manager/verification/Survey-switch.json). Select Arc, Cinder and Marlin in the Object Browser during playback. The gauge follows each selection and reports its one-way geometric light time to East in milliseconds. The two fixed curves still compare Arc with West and East. The gauge uses a Workbench calculation originally defined for Arc and West. Under **Readout inputs** the satellite role follows the selection and the terminal role is fixed to East. Changing the attachment alone only changes the visual anchor. Apply the corresponding input mapping when the calculation should follow too.

In **Presentation & export → Floating readouts** choose how to treat these cards.

| Setting | Script value | Result |
| --- | --- | --- |
| Follow docked layout | `auto` | Default. Refit cards when the docked layout moves to the output edges. |
| Fit to output frame | `frame` | Use horizontal and vertical percentages of the inset frame. Keep leaders on their projected objects and omit attachments whose objects are outside the crop. |
| Keep viewer positions | `viewer` | Preserve viewer coordinates, including intentional clipping. |

When fitting, free cards use the upper-left corner inside the margin as their origin. Attached cards use the projected object. The solver tries to keep full size before shrinking a card. If the frame is completely covered, a card can still overlap. Preview the output if the scene is crowded. The saved positions stay unchanged.

```js
const png = await orbitalGraphics.capture({
  format: 'png', width: 1080, height: 1920, fit: 'crop',
  annotations: true, panelPlacement: 'frame', floatingPlacement: 'frame',
  panelMargin: 4
})
```

[Compare layouts and watch the exported movie](output/Graphics-manager/VALIDATION.md#floating-cards-and-moving-attachments).

### Follow an object beyond the horizon

Import [Around the limb](output/Graphics-manager/verification/Limb-review.json) in Studio. Use the **Around the limb** export preset with the clock at the start of the scenario. The camera swings around Earth while Arc travels in a simulated circular orbit at 550 km. The second shot plays backward. [Watch the main viewer](output/Graphics-manager/verification/Limb-main.webm) or [compare a portrait window](output/Graphics-manager/verification/Limb-review.webm).

1. In **On-screen text → Layout & content**, use **Attach to** to place the card and the subject control to choose the source for its values. You can attach a card to a station while displaying a spacecraft's telemetry.
2. **When out of view** defaults to **Hide card**. Choose **Park on screen** to keep the card at a separate horizontal and vertical percentage of the usable area. The leader disappears. A parked card still respects its visibility condition and crowding rules. With **Drag & resize** on, moving the parked card changes only its screen position. Moving the attached card changes only the offset from the object. If the object disappears during a drag, the drag is canceled.
3. Add `{attachment}` to the text for **In view** or **Out of view**. This describes whether the viewer can place the anchor. An elevation mask, occultation, hidden marker, missing position or a camera crop can all affect it. For physical access use a Workbench interval. The readout keeps sampling its own subject while parked. Missing samples follow the usual missing-value rules.
4. **Follow hidden markers in comparisons** lets a card use the projected position when its marker or layer is switched off. The main Studio viewer already follows named positions independently. The comparison option defaults off for compatibility. Earth occlusion and the local sky mask still apply.
5. With **Leader line** on, choose **At object → Open ring** to frame the anchor or **Dot** to mark its center. **Diameter** uses CSS pixels. During capture, a frame refit evaluates the cropped image boundaries. Choosing viewer placement preserves the original arrangement, including clipping.

For scripting, the panel below keeps a card near an object and parks it near the bottom left. Change the ID to one in your scenario.

```js
const id = 'sat:3000000403'
const card = {
  subject: id,
  text: '{name}  /  {attachment}\n{altitude|0} km · {clock}',
  panel: {
    object: id, free: true, x: 14, y: -35, followHidden: true,
    offscreen: 'park', parkX: 5, parkY: 80,
    leader: true, leaderTip: 'ring', tipDiameter: 12
  }
}
const [pane] = await orbitalGraphics.comparisons()
if (pane) {
  const blocks = [...pane.display.blocks, card]
  await orbitalGraphics.styleComparison(0, { display: { blocks } })
  const snapshot = await orbitalGraphics.readouts({ comparison: 0, waitForRender: true })
  console.log(snapshot.blocks.at(-1))
}
```

The snapshot includes `parked: true` for a visible parked card. The card returns to the object when a valid anchor reappears. [Checks and examples](output/Graphics-manager/VALIDATION.md#horizon-crossings-and-parked-cards)

### Inspect a readout or exported frame

Open **On-screen text → Inspect readouts…** in an existing viewer. The inspector shows the last rendered frame. Apply draft changes before inspecting them. Use **Refresh** to sample again, **Hidden only** to isolate missing cards and the search box to find a source, station or condition. **Export JSON** saves the complete snapshot, including rows excluded by the search.

- Check **Visibility** first. A false condition hides the card. An unavailable result also hides it and is reported separately. In either case the renderer skips the accent calculation.
- Check **Accent** and **Inputs** to see which station or spacecraft each branch used. The Workbench calculation keeps its original name even if the viewer substitutes an input.
- Check the layout state for a switched-off layer, disabled or empty card, offscreen anchor, parking or collision. The inspector shows the ink, effective priority and scale where applicable. It reports layout decisions. An unrelated object can still overlap a visible card.
- In **Presentation & export → Frame preview**, render a frame with annotations enabled and choose **Inspect frame readouts…**. This samples the frame in the preview, including the output layout. After **Save frame PNG**, inspect the full-size sample. Changing the frame clears the prior sample. Use the reported dimensions to distinguish the two.

In a browser opened with `graphicsApi=1`, request diagnostics with the regular readout API. The zero-based panel index corresponds to the saved block order. The ordinary `blocks` list stays compatible. The additional `diagnostics` list includes disabled panels. Its branch states are `true`, `false`, `unavailable` and `skipped`. A null branch means no condition was configured.

```js
const g = orbitalGraphics
const snapshot = await g.readouts({
  diagnostics: true, waitForRender: true, signal: AbortSignal.timeout(5000)
})
console.table(snapshot.diagnostics.map(({index, state, ink, visibility, accent}) =>
  ({index, state, ink, visibility: visibility?.state, accent: accent?.state})))
```

For movies, use `onFrame` to record a time series. This hook runs **after** each newly rendered frame, before encoding. The encoder awaits its result so you can stream data to a writer without building an array. A rejected callback stops the capture. The existing progress callback announces work before the frame is ready. Copied frames from an earlier recovery job do not fire `onFrame`. Retain any earlier records when resuming. Clean exports have `readouts: null`.

```js
// With Estuary open at its start, show the surface view 20 seconds ahead.
const viewer = orbitalGraphics
const pane = await viewer.openComparison({
  source: 'saved', viewId: 'surface', mode: 'offset', offsetSeconds: 20,
  display: {panelCenterReserve: 26, legendVisible: false}
})
const movie = await viewer.captureComparison(pane.index, {
  format: 'webm', width: 600, height: 768, fps: 12,
  offset: 0, duration: 120, step: 2, shots: [],
  annotations: true, fit: 'contain', panelPlacement: 'frame'
}, {
  onFrame({index, time, readouts}) {
    const panel = readouts.diagnostics[0]
    console.log(index, new Date(time).toISOString(), panel.state, panel.ink)
  }
})
```

The hook uses zero-based indices. The preview UI numbers frames from one. Pass `shots: []` when using a single duration and step to override a saved camera sequence. Without that override the sequence supplies its own durations and steps.

[Inspector example](output/Graphics-manager/verification/Estuary-review-inspector.png) · [Preview report](output/Graphics-manager/verification/Estuary-review-frame.json) · [Annotation preset](output/Graphics-manager/verification/Estuary-center.display.json) · [Movie](output/Graphics-manager/verification/Estuary-center.webm) · [Frame data](output/Graphics-manager/verification/Estuary-center.frames.json)

### Prioritize readouts in a crowded view

To try a scheduled handover, import [Downlink review](output/Graphics-manager/verification/Downlink-review.json) into Studio and open the Downlink map. Scrub from 45 to 50 seconds. The amber Route 03 plot switches to mint Route 02. Both use a 20–35 dB scale so you can compare the simulated link margins directly. Route 03 returns just after 128 seconds. Use the **Downlink review** capture preset to recreate the [six-second movie](output/Graphics-manager/verification/Downlink-review.webm).

Under **On-screen text → Layout & content**, enable **Avoid overlap** for a floating card. **Placement priority** accepts positive or negative numbers. Higher values get the first choice of location. Cards with equal priority follow their original order. Fixed cards with **Avoid overlap** off reserve their space first.

**Use accent when** can also change placement priority. Set **Priority change when active** to the amount to add while the condition is true. For example, give an ordinary status card priority 3 and a communications warning priority 0 with a boost of 10. The warning will have first choice during the event. A negative change lowers priority.

| If space runs out | Script value | Behavior |
| --- | --- | --- |
| Allow overlap | `overlap` | Preserve existing behavior. The card stays available even without a free spot. Higher priorities draw on top when priorities are set. |
| Hide until space opens | `hide` | Suppress the card and leader until the full card fits. |
| Shrink, then hide | `shrink` | Try a smaller rendering down to **Minimum scale**. Hide below that floor. The default floor is 70%. |

Choose a rule for each card. An export using **Fit to output frame** places the cards again using the available area. A card hidden for space can return, and a temporarily smaller card can return to its authored size. **Keep viewer positions** preserves the screen result. [Compare the two exports](output/Graphics-manager/VALIDATION.md#crowded-readouts-and-leaders).

Try this in a Studio comparison of [Carrier selection](output/Graphics-manager/verification/Carrier-selection.json). The following example replaces that comparison's cards. The primary view is unchanged.

```js
const g = window.orbitalGraphics
const cards = [
  {text:'Route 3 · {value:downlink-path3-margin|2} dB',
   panel:{free:true, x:5, y:5, priority:3, crowding:'hide'}},
  {text:'Route 2 · {value:downlink-path2-margin|2} dB',
   panel:{free:true, x:5, y:5, priorityBoost:10, condition:'reservation',
          crowding:'shrink', minScale:75, kind:'trend', sampling:'scenario',
          source:'value:downlink-path2-margin', plotHeight:96}}
]
await g.styleComparison(0, {mode:'fixed', time:Date.parse('2026-12-15T00:01:00Z'),
  display:{blocks:cards}})
const sample = await g.readouts({comparison:0, waitForRender:true})
console.table(sample.blocks)
```

By default `readouts()` returns the last paint. With `waitForRender:true` the main Earth, ride or sky viewer waits for its next interactive paint. A visible Studio comparison waits if it has a pending interactive render. This synchronizes changes to the clock and display. Sampling a long trend or refining paths may continue after that frame. Pass an AbortSignal as `signal` to cancel. Closing the pane, replacing its settings or starting an export can interrupt the wait. Snapshots report `crowded:true` for cards hidden by lack of space and a fractional `scale` for smaller visible cards. Their saved positions, widths and heights stay intact.

## Memory and export

Under **Presentation & export → Docked readouts**, choose **Anchor to output edges** to place readouts and legends relative to the exported frame. Set **Edge margin** as a percentage of the shorter dimension. For example, a 4% margin on a 1425 × 915 image is 36.6 output pixels. **Keep viewer positions** preserves workspace placement where it fits. **Automatic** moves panels to the edges for cropped or map-extent exports. The same settings apply to stills, movies and saved output presets.

The exporter draws mini-plot curves, cursors, UTC ticks, gauges and panel gradients directly at output resolution. It reuses the preview samples. Increasing output dimensions sharpens the drawing without changing the analysis cadence or adding history points. The card text keeps the viewer's line breaks. Embedded raster images keep their source detail.

For scripts use `panelPlacement: 'frame', panelMargin: 4` in capture options. The other placements are `'viewer'` and `'auto'`. A `configureWorkspace` update that supplies `display.capture` replaces the capture configuration. Include any shot list you want to keep.

The primary view retains up to an estimated 24 MiB of path samples and track data. Each comparison has a 4 MiB cache target. These targets exclude GPU surfaces, application state, source ephemerides and working memory. If a moving view shows **Partial paths**, pause the clock. The stationary view processes the entire interval in batches. Cancel releases the path cache. The per-view budget does not shorten the requested time range.

The viewer checks the estimated working buffers before starting a capture. Larger movie downloads can exceed the in-memory output budget. **Save directly to disk** streams each encoded frame to a chosen file when the browser offers a file picker. On the host use localhost in a supporting browser. The HTTP LAN address may lack that API. Escape cancels an active job. Avoid concurrent exports and use only the resolution needed.

## Using the new viewer tools

In Studio, open View > Graphics manager to set shared appearance, then choose a specific window to override it. Inspect the source shown for a property before resetting it. Editing a linked style affects its users. Use Data graphics on an object to add ordered Workbench effects. Choose the quantity, its compatible unit, range, behavior outside the range and when data are missing. Text may use the same field as a report.

Open View settings for the active Studio window or Layers for Live. Under Propagated paths add a card for each trace. Time extents are measured on either side of the current clock in minutes or nominal periods. An ECI path uses TEME positions oriented at the current Earth rotation. ECEF uses the rotation at each sample. Maps use geographic ground tracks. Short streaks under moving dots use separate trail controls. Display steps specify maximum spacing and curved sections receive additional samples. The progress button cancels a trace build.

In Studio, Vectors & geometry adds local frames, directional arrows, planes, angles, links and cones. The length in km for a normalized arrow or guide is a display length. A distance link uses the real endpoint separation. A cone is a geometric guide. Actual instrument analysis uses the configured device.

Under On-screen text add a block and choose Layout & content. Use a token such as `{clock}`, `{altitude|1}` or a Workbench value from the picker. Separate table cells with | and rows with newlines. Free panels support dragging, horizontal resizing and arrow keys. Shift plus arrows changes width. The trend records playback samples. A panel pinned to an object hides while the object is out of view.

Apply changes before choosing Presentation & export. PNG captures a still. Transparent PNG contains the overlay pass only. WebM encodes opaque frames locally. The first frame is the current time plus the offset. Each following frame advances by the signed step. A shorter final step lands on the exact stop instant, rounded to the simulation clock's millisecond resolution. For example a 564 second span with 12 seconds per frame at 12 fps produces 48 frames and four seconds of video. Stay inside the scenario bounds. Fill and crop can hide items at the edges.

For local automation open the viewer with `?graphicsApi=1`. Run the following in the loaded page after Live has opened and a spacecraft is selected.

```js
const g = window.orbitalGraphics
g.styleLive({trailSeconds: 90, paths:[{target:'@selected',past:1,future:0.5,frame:'ECEF',nodes:true}]})
const still = await g.capture({format:'png',width:1920,height:1080})
const movie = await g.capture({format:'webm',width:1280,height:720,duration:60,step:2,fps:15},
  {progress:(frame,total,time)=>console.log(frame,total,new Date(time))})
```

The return value is a Blob. A writable stream writer passed as `writable` receives the encoded data directly. Pass an AbortSignal as `signal` to cancel. Project edits use `configureWorkspace`. See [the roadmap](GRAPHICS-ROADMAP.md) for verification and outstanding limitations.

These local automation examples change individual Live and sky settings. Open the corresponding view first.

```js
const viewer = window.orbitalGraphics
viewer.styleLive({objects:{'25544':{visible:true,size:11,color:'#ffd97a'}}})
await viewer.styleSky({trailSeconds:47,trailFade:2.1,futureMinutes:1.3})
```

See the [graphics validation and safety record](output/Graphics-manager/VALIDATION.md) for known limitations, evidence and which checks were performed after the latest changes.

## Shot lists and reusable exports

Open **Presentation & export** in the active viewer settings. For a comparison open its gear menu. In Live the current settings persist locally per view. In Studio apply the window settings and save the project. Draft recovery for a Studio window retains the shot list and preset collection.

1. Choose WebM, output dimensions, playback fps, quality and framing. A negative value for seconds per frame rewinds. The playback fps determines the movie duration independently of simulation speed.
2. Choose **+ Add shot** to build a sequence. Each offset is measured from the same starting viewer clock. The first shot copies the existing time controls. Adding another starts it at the preceding end instant. Edit names, reorder the shots and choose spans independently. A cut includes both adjoining endpoints. If they coincide, the same instant appears twice, once per shot. Remove all shots to return to the single range controls. PNG uses its own start offset.
3. **Follow viewer** uses the viewer camera, including active Studio tracking or keyframes. In a comparison it holds the starting pose. Choose the current camera or a compatible bookmark or keyframe to copy a pose. Select a destination for a smooth move, linear move, eased move or hold and cut. The endpoints must use the same projection and coordinate frame. A single movie uses one projection. Globe and ride poses use quaternion interpolation. By default maps take the short route across the date line and interpolate zoom logarithmically. Use **Extra turns** to take a longer route. Sky movies use the sky camera.
   - **Edit start pose** and **Edit end pose** change the copies. For a map enter longitude, latitude and zoom. For a globe or ride edit zoom and quaternion components in X, Y, Z, W order. **Normalize rotation** converts a nonzero vector to unit length. The original bookmark stays unchanged.
   - **Duplicate** inserts a copy after the current shot. **Add return shot** starts at the original endpoint, swaps the poses, reverses the simulation step and any turns, preserves an exact frame count and mirrors the transition. For seconds per frame, use a step that divides the span to retrace each sample. With a shortened last step, both directions reach the endpoints but may sample different intermediate instants. Following the viewer leaves camera motion under the original tracking rules.
4. Give the preset a unique name and choose **Save as new**. Use **Load** to recall it or **Remove** to delete the selected preset. Presets store presentation controls and pose copies. Layer styles, data bindings and readouts come from the applied view at render time.
5. Keep the viewer open. Choose **Export viewer**. To stop, choose **Cancel export** or press Escape. Comparisons use their own paused or offset clock. The main timeline continues normally during comparison export. Keep both windows visible and avoid detaching or resizing mid-export.

[Open the Arc review project](output/Graphics-manager/Arc-review.json) by importing the file in Studio. Start at the scenario epoch and pause. The globe and map each have an **Arc review** movie and **Midpass** PNG. The approach samples 0 through 120 seconds in two-second steps. The detail shot runs backward from 120 to 60 seconds in one-second steps. Together the 122 frames last about 10.17 seconds at 12 fps. Midpass selects the 90-second instant. [The command file](output/Graphics-manager/Arc-review.commands.json) applies both sets of settings to [Arc equipment](output/Graphics-manager/Arc-equipment.json).

With the optional graphics API enabled, use these examples independently. Supply a writable stream for direct output or consume the returned Blob. A named preset can be overridden per call. Set shots to an empty array to use a single span instead of the saved list.

```js
const graphics = window.orbitalGraphics
const still = await graphics.capture({preset:'Midpass'})
const windows = await graphics.comparisons()
if (windows.length) {
  const image = await graphics.captureComparison(windows[0].index,
    {format:'png',offset:0,width:800,height:450})
}
```

Comparison exports render the map or globe at the requested scale in sections of the shared GPU buffer. Each section uses the same camera, time and projection. The HUD and stroke widths scale with the pane. Choose a pane shape close to the output aspect ratio to keep symbols and labels legible. A tight crop magnifies them and may require a large intermediate canvas. If you reach the memory or GPU viewport limit, use fit with margins or resize the pane. Output resolution cannot add detail missing from source imagery. Transparent comparison PNGs omit the Earth and other geometry drawn directly in the WebGL pass. Keep the full scene for those layers. Live weather represents the available observation. Export does not fetch historical imagery.

### Turn the camera with the mission clock held

To inspect a satellite from every side at a particular instant, pause the ride at that instant. In **Presentation & export** choose WebM and **+ Add shot**. Choose **Freeze simulation time**, enter **65** frames and set playback to **16 fps**. Set **Camera from** to **Current camera**, leave **Camera to** at the start pose, and set **Extra turns** to **−1** about **Camera up**. Preview frame **33** to see the opposite side. The 65 frames play for 4.0625 seconds. Choose **Linear** for constant rotation or **Smooth** to ease in and out.

- **Exact frame count** divides the specified mission span into equal intervals, including both endpoints. **Time direction** changes which way the simulation runs. Each frame has its own camera position, even if the scenario clock rounds two instants to the same millisecond. **Freeze simulation time** uses a zero span. **+ Add shot** inherits the preceding timing and endpoint. **Add return shot** retraces the samples in reverse.
- Positive map turns travel east and negative turns travel west. Globe turns default to the Earth's polar axis. **Camera up**, **Camera right** and **Camera roll** rotate about the interpolated camera's local Y, X and Z axes. A destination adds its ordinary shortest move to these revolutions. Whole turns require a copied start pose and a moving transition. Clear the turn count to select a cut. Increase the frame count if the editor warns that rotation may appear reversed. The warning considers the extra turns and easing. Inspect fast underlying camera or spacecraft motion separately.
- In Studio's **Camera** dialog, capture two keyframes. Edit **Extra turns** on the first key, then select **Follow clock**. The timeline drives the turn between keys. For a frozen movie, copy a start pose in the shot editor so the camera can advance independently. The local sky uses its observer projection and has no turn axis.

Import the [Quay relay scenario](output/Graphics-manager/verification/Quay.json) in Studio. In **Longitude review**, load **At one instant** for a [map sweep and return](output/Graphics-manager/verification/Quay.webm). Compare the [frame log](output/Graphics-manager/verification/Quay-frames.json) with the two stored timeline keys, which turn west over four minutes of simulation instead.

With the graphics API enabled, run this in a ride window. The same options work with a compatible comparison via `captureComparison` for globe and map views. For a map, omit `turnAxis`.

```js
const g = window.orbitalGraphics
const from = g.status().camera
const movie = await g.capture({
  format: 'webm', width: 704, height: 448, fps: 16,
  shots: [{name: 'Around the vehicle', from, duration: 0, frameCount: 65,
           turns: -1, turnAxis: 'up', transition: 'smooth'}]
}, {
  onFrame({index, shotFrame, shotFrames, fraction, time, camera}) {
    console.log(index, shotFrame, shotFrames, fraction, time, camera)
  }
})
```

`frameCount` is an optional whole number of at least two. When present, the sign of the nonzero `step` controls time direction and its magnitude is ignored. Omit the count to sample by seconds per frame. `turns` is a signed integer. The axis names are `north` (globe only), `up`, `right` and `roll`. The callback reports zero-based movie and shot indices, shot length, progress before easing, UTC milliseconds and the viewer's camera controls. Map longitude may wrap. Preview numbers are one-based. To recover a movie with repeated times, use the stored checkpoint rather than seeking by UTC.

See the [globe movie](output/Graphics-manager/verification/Revolve-globe.webm) and [ride movie](output/Graphics-manager/verification/Revolve-ride.webm). Their [globe settings](output/Graphics-manager/verification/Revolve-globe.json) and [ride settings](output/Graphics-manager/verification/Revolve-ride.json) are capture options. They use the open viewer's subject, layers, clock and readouts.

## Data effects for a constellation

Import [Survey fleet](output/Graphics-manager/Survey-effects.json) into Studio. It contains Arc, Marlin and Cinder. All have the same color scale for altitude. Each marker uses its own value. Marlin is the lowest and fastest of the three, so its dot is larger and closer to cyan. The globe labels give altitude and the map labels give latitude. Arc dims outside the west station's pass.

1. Open **View → Graphics manager → Data effects**. Choose a preview window and the class or group to edit. **Show members** limits the list to that target. Change **Preview at UTC** to inspect another time without seeking the main timeline. **Use viewer time** samples the current clock again.
2. Choose a driver. **Each object** reads the current member's geodetic altitude, latitude, longitude, inertial speed or radial speed. Speed and radial speed require spacecraft state. A named Workbench scalar, expression, condition or interval keeps its authored inputs by default. **Replace with each member** can vary one of those inputs across a group.
3. Choose color, diameter, opacity, direction, numeric label, highlight, visibility or pulse as applicable. Change the display unit to convert the numeric limits. The color scale can use smooth interpolation, discrete bands or a threshold. Direction is a clockwise screen angle measured from up. Label effects respect the object and window label switches.
4. Use **Apply at viewer time** to limit any effect to a condition or interval. Choose **False / outside interval** for its complement. A false gate skips the effect. An unavailable gate follows the missing-value setting. A driver held at the epoch or start can still be gated or pulsed at the current time.
5. Use **Add effect** and reorder the stack. Class effects run first, then group stacks in scenario group order and then the object's own stack. To edit the last one use **Object properties → Data graphics**. Later assignments replace the same property, visibility conditions accumulate, pulse modulates opacity and numeric labels append in order. **Reset effects** removes only the selected stack. **Apply graphics** commits the changes. **Cancel** discards the draft.

The [command example](output/Graphics-manager/Survey-effects.commands.json) builds this three-vehicle case from [Arc review](output/Graphics-manager/Arc-review.json). A configureWorkspace command accepts bindings by class, group and object in each window. Set a target to null to remove its stack. New group members inherit its effects.

```json
{
  "action": "configureWorkspace",
  "spec": {
    "views": [{
      "id": "main",
      "bindings": {
        "@satellites": {"id":"@speed","effect":"size","low":7.3,"high":7.8,"min":6,"max":14},
        "survey": {
          "id":"@altitude","effect":"color","unit":"km","low":350,"high":900,
          "from":"#3dd2fb","to":"#ffd395","ramp":"smooth",
          "also":[{"id":"@latitude","effect":"label","digits":4}]
        },
        "sat:3000000403": {
          "id":"@altitude","effect":"opacity","low":350,"high":900,
          "min":35,"max":60,"when":"west-pass","invert":true
        }
      }
    }]
  }
}
```

The remaining native keys are `@longitude` and `@radial`. Numeric bounds use the display unit. See the command catalog for supported combinations. **Follow marker data effects** on a propagated path uses the current marker appearance, including its inherited effects. A path scalar samples along the trajectory separately.

The map and globe share the same state sampler. A comparison inherits the saved window at creation and evaluates at its own time. A Studio ride omits the host marker. The sky can still find bound objects and has its own styling controls. Bound spacecraft use the same motion trail settings as the rest of the fleet. In Studio rides these short streaks use instantaneous Earth-fixed velocity for the surrounding bound objects. Ordinary ride catalog streaks use propagated samples. Use **Propagated paths** for curved orbital history. The current screen direction effect does not change physical attitude.

### Motion trails in independent views

Open [Survey effects](output/Graphics-manager/Survey-effects.json) in Studio. Enable **Trails** in the Earth viewer. Under **Motion trails & markers**, try 90 seconds, 80 pixels, 65% opacity and a fade exponent of 1.5. The screen limit applies after projection. Faster objects reach it sooner. A zero duration, opacity or pixel limit hides the streaks. A reverse seek restores the same velocity indication for the same instant. It does not reverse the physical velocity.

Open a comparison from a saved view to carry over its graphics. In **Comparison settings → Layers**, control **Motion trails** and **Orbit paths** separately. You can also switch spacecraft, locations, labels and clouds independently. The globe offers stars, Moon and borders. The map offers day and night, a grid, country borders, US state lines and coastlines. See [Style 2D map lines](#style-2d-map-lines). Choose a fixed time or offset and click **Apply** before exporting. With annotations off, spacecraft markers remain in the image and captions are omitted.

For a frame comparison, hold two globes at the same UTC time and examine a geostationary spacecraft. Its Earth-fixed trail should be negligible. In ECI, Earth's rotation contributes to its motion. A globe streak is a local tangent and can depart from the curved path over long intervals.

To see curvature on the 2D map, try a high-inclination orbit, 600 seconds and 400 pixels. Time scrubbing and accelerated playback use the same historical Earth-fixed trajectory as a paused frame. The fleet renderer interpolates between propagated positions and velocities. It estimates the screen limit from the current angular speed, so the actual length can vary as the track bends. Sharp longitude jumps near a pole are omitted. Long durations and large fleets use coarser sampling to bound memory. Use **Propagated paths** for detailed multi-orbit tracks.

With `?graphicsApi=1` and a Studio comparison open, this example changes only that comparison. Pass UTC milliseconds as `time` in fixed mode. Use `mode:'linked'` to return to the scenario clock. Array fields such as paths replace the corresponding collection. Apply or close any open comparison draft first.

```js
const g = window.orbitalGraphics
const [pane] = await g.comparisons()
if (pane) {
  await g.styleComparison(pane.index, {
    name: 'One minute ahead', mode: 'offset', offsetSeconds: 60, fps: 8,
    layers: {trails: true, track: false, labels: false},
    display: {trailSeconds: 90, trailPixels: 80, trailOpacity: 65, trailFade: 1.5}
  })
  const image = await g.captureComparison(pane.index, {
    format: 'png', width: 800, height: 450, annotations: false
  })
}
```

### Reuse a calculation across a fleet

Import [Survey light time](output/Graphics-manager/Survey-light-time.json) in Studio. The globe and map show three spacecraft and two ground stations. One checked Workbench expression divides range by the speed of light. The labels and colors show one-way geometric light time in milliseconds.

- Spacecraft markers and paths use each vehicle's range to West. The location markers instead use Arc's range to each station. At the start, Arc and West show the same value because they describe the same pair.
- Size follows elevation. Markers dim outside the corresponding pass. The on-screen West elevation readout retains its original Arc reference, so you can compare a fixed reference with changing members.
- In **Graphics manager → Data effects**, choose **Survey fleet**. On the label effect, change **Replace with each member** from Arc to **Keep named inputs**. Apply. All three labels now show the Arc-to-West time. The color remains individual because each effect has its own selector. Undo restores the labels.
- In **Propagated paths**, choose a named scalar under **Color along path** and pick the spacecraft to replace. For a path following selection, the chosen input follows the selected vehicle. The event keeps its named inputs until you choose **Replace event input**.

The [command document](output/Graphics-manager/Survey-light-time.commands.json) builds this setup from [Survey effects](output/Graphics-manager/Survey-effects.json). The following excerpt illustrates the settings on a view that already has the group and scalar.

```json
{
  "id": "main",
  "bindings": {
    "survey": {
      "id": "survey-light-time", "memberInput": "sat:3000000403",
      "effect": "label", "unit": "ms", "digits": 5
    }
  },
  "display": {
    "paths": [{
      "target": "survey", "quantity": "survey-light-time",
      "memberInput": "sat:3000000403", "unit": "ms",
      "low": 1, "high": 6, "missing": "hide"
    }]
  }
}
```

### Compare multiple endpoints with one calculation

Open [Survey East](output/Graphics-manager/verification/Survey-east.json) in Studio, or apply [these commands](output/Graphics-manager/Survey-east.commands.json) to [Survey passes](output/Graphics-manager/Survey-passes.json). On **Earth intersections**, the spacecraft labels and path colors use one-way geometric light time to East. Pink segments show when each vehicle satisfies the East high-pass condition. The two corner charts compare Arc with West and East over three minutes on a common 1–5 ms scale. At the start Arc is much closer to West. At the end it is closer to East. The globe keeps its original West configuration.

![Survey East map with dual light-time charts](output/Graphics-manager/verification/inputs-export.png)

1. In **Graphics manager → Data effects** choose **Survey fleet**. Use **Replace with each member** for Arc. Open **Calculation and condition inputs**, find West terminal and choose East terminal. **Use for matching effects** updates the same input on the other effects in that stack. It skips effects without that input and respects an explicit member selector. Check the inspector before applying.
2. Under **View settings → Propagated paths**, choose **Path color inputs** and **Path event inputs** independently. The event can use a different station from the scalar. Leave an input at its original setting for a common reference.
3. Under **On-screen text**, make two blocks from the same Workbench source. In one block open **Readout inputs** and change the station. The substitution applies to text values, table cells, visibility conditions, accent conditions, gauges and mini plots. **Data source, attachment or selection** uses an explicit spacecraft first, then the panel's named attachment, then the selected spacecraft. Update literal text yourself. Workbench titles keep their authored names.

In a marker effect or readout block, `inputMap` maps original endpoint IDs to compatible spacecraft or location IDs. A path has separate `inputMap` and `highlightMap` fields. All replacements happen simultaneously. For example, this marker effect measures each spacecraft against East, using the same calculation originally defined between Arc and West.

```json
{
  "id": "survey-light-time",
  "effect": "label",
  "memberInput": "sat:3000000403",
  "inputMap": {"point:west": "point:east"},
  "unit": "ms",
  "digits": 5
}
```

Use `"@member"` as a replacement to follow the styled member, tracked vehicle or readout attachment. Each input can be assigned only once. The same original ID is replaced throughout the nested calculation and optional gate. Different occurrences of that ID cannot be routed separately within one effect. The gate always evaluates at viewer time, even when the scalar is pinned to the start or epoch. Missing data follows the selected policy. Inherited access limits follow the replacement endpoint. Marker themes and display presets carry the mappings. Saved results, specialist outputs and the original Workbench reports retain their original participants.

The example uses simultaneous positions and a constant vacuum speed of light. It omits light-time iteration, transponder delays, atmospheric delay and clock error. The colors represent geometric distance expressed as a travel time.

### Compare event windows across orbits

Import [Survey passes](output/Graphics-manager/Survey-passes.json) or replay [these commands](output/Graphics-manager/Survey-passes.commands.json) on Survey light time. The three paths use the same rule. Elevation at West must reach 45 degrees for at least five seconds. Pink marks the qualifying arcs. The underlying path colors still show geometric light time. Marker opacity uses the original lower elevation requirement.

In Studio, open **View settings → Propagated paths** for a globe or map, or open a comparison's settings.

1. Select an individual vehicle, a group or **Follow selection** under **Track**.
2. Pick the condition or interval under **Path event**. **Keep named inputs** compares all tracks against one common schedule. For individual passes, set **Replace event input** to the spacecraft used in the calculation. West remains fixed.
3. Choose **Event display**. **Highlight during** and **Highlight outside** replace the line color on the matching arcs. **Show only during** and **Show only outside** retain the path's original colors on those arcs and omit the rest. Outside requires a known false value. Missing data and times beyond the event domain do not qualify.
4. Set **Event color** for a highlight. Apply the view settings. Pause for full path refinement. The export renderer waits for requested windows.

Use **Cancel** on the progress button to stop building the current paths. **Resume paths** rebuilds them from the current instant. Resume before exporting. This temporary stop leaves the saved path definitions intact. Changing path definitions or switching views can start a fresh build. The last viewer using a highlight batch can interrupt the dedicated orbit event worker. A shared batch continues while another viewer needs it. Completed intervals remain in a bounded cache. The worker releases its pinned project after 30 seconds of inactivity. Separate analysis calculations and legacy track gates have their own lifetimes.

Scripts can query `await orbitalGraphics.pathRendering()` or pass `{comparison:0}`. Check `active`, `canceled`, `waiting`, `partial`, `errors`, `retainedBytes`, `pagesDrawn` and `pagesKnown`. The page estimate may increase as more targets are visited. Use `await orbitalGraphics.pathRendering({action:'cancel'})` and `await orbitalGraphics.pathRendering({action:'resume'})`. Include the same comparison index to act on a specific pane.

The color input and event input are independent. For example, this path definition uses a fixed spacecraft's pass as a template and substitutes the current vehicle in both calculations.

```json
{
  "target": "survey",
  "units": "minutes", "past": 3, "future": 3,
  "quantity": "survey-light-time", "memberInput": "sat:3000000403",
  "unit": "ms", "low": 1, "high": 6,
  "highlight": "high-pass", "highlightInput": "sat:3000000403",
  "eventMode": "highlight", "highlightColor": "#ff64bb"
}
```

Use `highlight`, `highlightOutside`, `inside` or `outside` for `eventMode`. Omit `highlightInput` for a shared event. Existing projects default to the shared highlight. The Workbench event search step determines which events are detected. **Max step** on a path controls trajectory sampling. Detected boundaries are inserted into the line even when an entire pass fits between trajectory samples. Time intervals include their start and exclude their end.

## Preview a frame

Pause at the intended start time. In the Live globe or ride view, open the custom playback speed control and choose **Pause here**. In **Presentation & export**, open **Frame preview**. Type a frame number and press Enter, release the slider or step one frame at a time. **Preview start** and **Preview end** jump to a shot boundary. Use these to check both sides of a cut. The first frame is 1.

The preview samples the movie's clock, camera and applied graphics at that frame without rendering the preceding frames. The editor thumbnail fits within 640 pixels on its longer side. Use **Save frame PNG** for the full movie output dimensions, including overlays. Escape cancels an in-progress render. Large outputs still require enough memory for a single frame.

For example, with the Northern Relay map selected and paused at its epoch, request a PNG Blob directly from a saved movie preset.

```js
const pngFrame = await orbitalGraphics.capture({preset:'Relay flyby'}, {previewFrame:24})
```

For a comparison use `captureComparison(index, options, {previewFrame:24})` with that pane's settings. Preview does not write a movie recovery checkpoint. Moving clocks, refreshed imagery, live data and graphics that depend on previously sampled history can change the result between renders. A WebM also introduces compression.

## Studio local sky

Open an analysis scenario with at least one location or moving platform. In **Compare views** choose **Local sky**, pick the observer and click **Add comparison**. Use **Separate windows** to open it directly on another display. Keep the main Earth view open. The sky window follows the scenario clock and can also hold a UTC instant or use an offset.

North is up, east is right and overhead is at the center. The rim is the geometric horizon. Open the gear to set **Minimum elevation**. A dashed ring marks a positive cutoff for spacecraft markers, streaks and propagated paths. The grid and the Sun and Moon have independent switches. The celestial symbols use the geometric horizon. A route outage clears the sky and a capture reports the unavailable time. Click a marker to select the spacecraft across windows.

- With no custom paths, the selected spacecraft has five minutes on each side of the pane time. Set past and future independently or add custom spacecraft and group traces under **Propagated paths**. The sky uses the observer position at each sample. Earth frame choices, drop lines, planes and equipment meshes belong to the Earth views.
- On a custom sky path enable **Rise and set at elevation limit** (`maskCrossings:true`). Set the color, radius and caption style, including UTC or relative time. The markers show geometric crossings of the pane's elevation limit. Terrain, refraction, sensor and RF constraints are excluded. A route gap or a path starting above the limit does not count as a crossing. The sampler checks elevation curvature separately from line smoothness. For unusual trajectories or near-tangent passes, verify convergence by decreasing the sampling step.
- Import [Date line pass](output/Graphics-manager/verification/Date-line-pass.json) and inspect **Deck sky** at 00:02:10 UTC. Look for the two crossings of 45° and the break in the path. At 00:02:50 UTC the ship's route is unavailable. At 00:03:10 UTC the view resumes.
- New sky windows copy the active view's marker effects and custom paths. Changing observer changes geometric angles and the mask. Workbench quantities still refer to their configured inputs. A West access event in an East sky remains a West access event.
- Add a text panel using `{observer}  {minElevation|0}°+`, `{name}  {clock} UTC`, `{azimuth|1}°  {elevation|1}°` and `{range|1} km  {rangeRate|3} km/s`. Negative range rate means closing. Values for the selection can remain available below the mask. Count and object-attached labels follow drawn markers. A gauge or trend can use these angles or a Workbench scalar.
- Apply settings before using the comparison's export controls. The sky is fixed north up. For video use the comparison clock and timeline controls. Earth camera moves do not apply here.
- Angles are geometric WGS84 values at the reference location. They exclude refraction, terrain blockage, light time, antenna mounting offsets and local attitude constraints. A visible dot alone does not establish optical visibility or a usable radio link. Use analysis results for those tests.

Try [Survey sky](output/Graphics-manager/Survey-sky.json) and select Arc. The dashed ring is at 30°. The pink paths show each member's 45° West access windows. [The command file](output/Graphics-manager/Survey-sky.commands.json) applies the same window to [Survey passes](output/Graphics-manager/Survey-passes.json). For browser automation, add `?graphicsApi=1` and open Survey passes first.

```js
const g = window.orbitalGraphics
const sky = await g.openSkyComparison('point:west', 8)
await g.styleComparison(sky.index, {
  minElevation: 30, mode: 'offset', offsetSeconds: 15,
  layers: { grid: true, moon: true, trails: true, labels: true }
})
const png = await g.captureComparison(sky.index, {
  width: 960, height: 720, format: 'png', annotations: true
})
```

Use `g.comparisons()` to discover current indices after closing a window. Pass `observer: 'point:east'` to `styleComparison` to switch stations. The standalone Live sky keeps its own preferences and forecast controls.

## Northern Relay example

Import [Northern Relay](output/Graphics-manager/verification/Northern-relay.json), pause at the scenario start, and select its 2D map. The globe shows UTC event times. The map shows four revolutions and signed seconds to upcoming events. Under **Presentation & export**, load **Relay flyby** and choose **Export viewer**. The [example movie](output/Graphics-manager/verification/Northern-relay.webm) advances 460 simulated seconds and returns to the same camera and time. With the graphics API enabled, `await orbitalGraphics.capture({preset:'Relay flyby'})` returns the WebM as a Blob.

## Detached comparisons and scripting

Choose **Detach** in a comparison to move its camera into a separate browser window. The gear opens settings there. Keep the main Studio tab visible so its renderer can supply frames. The top clock follows the last frame drawn in that window, including pauses and time offsets. **Dock** returns the pane to Studio. Closing the browser popup while editing brings the form back to Studio, preserving the unsaved values. Each comparison can have its own settings draft. The × in the comparison toolbar removes the pane.

### Independent comparison markers

Try the [Survey comparison](output/Graphics-manager/verification/Survey-comparison.json). Open the comparison gear and expand **Objects & data effects**. Check one or more objects to edit their overrides together. Click a name to inspect it. **Reset to inherited** removes the selected overrides. **Data effects** shows the resulting style after class, group and individual effects. To change only one object, use **Edit object effects**. **Use viewer time** samples the proposed comparison clock, including pending offset or fixed-time edits. **Apply** commits to that pane and **Cancel** discards the draft. Edit shared rules in the main Graphics manager.

The local sky lists spacecraft. Visibility in the inspector describes the style and layer gates. The observer mask, camera and Earth occlusion can still keep a marker out of sight.

For a script, the following example assumes the first comparison in the Survey project. The inspector defaults to that pane's clock. Supply `time` in UTC milliseconds to sample another instant. A driver can override the static `base` style. Check `style` and `steps` to see what took effect.

```js
const g = window.orbitalGraphics
const id = 'sat:3000000403'
await g.styleComparison(0, {
  graphics: {[id]: {size: 18, color: '#ff19ea'}},
  bindings: {survey: {id: '@altitude', effect: 'label', digits: 5}}
})
const audit = await g.inspectMarker(id, {comparison: 0})
console.table(audit.steps)
```

`openComparison` also accepts these two maps. Each supplied entry replaces the style or ordered stack at that ID. Omitted targets keep their settings. Set one entry to `null` to remove it, or pass `bindings: null` or `graphics: null` to clear the corresponding map. Use `await g.comparisons()` for a snapshot before editing.

### Comparison controls and capture

Use **Previous** and **Next** to choose a legend page before exporting. Narrow windows have a **Show legend** button. The export uses the displayed legend page and excludes navigation buttons. Expand the legend before capture if you want it in the image. Give unusually tall individual entries enough vertical space to fit.

With an analysis scenario open in Earth view and `?graphicsApi=1` enabled, run this in the browser. Map coordinates are normalized world fractions. The clock offset is in seconds and fixed times are UTC Unix milliseconds.

```js
const graphics = window.orbitalGraphics
const mapView = await graphics.openComparison({
  source: 'map', name: 'Forecast', mode: 'offset', offsetSeconds: 15,
  camera: {view: 'map', map: {x: 0.7, y: 0.45, zoom: 2}},
  fps: 8, layers: {labels: true}, display: {labelGap: 6}
})
await graphics.styleComparison(mapView.index, {
  camera: {view: 'map', map: {x: 0.7, y: 0.45, zoom: 3}}
})
console.table((await graphics.comparisons()).map(({index,name,time,renderedTime,detached}) =>
  ({index,name,time,renderedTime,detached})))
await graphics.closeComparison(mapView.index)
```

Use `source: 'globe'` for 3D, `source: 'saved', viewId: 'surface'` for a copy of an existing saved view, or `source: 'sky', observer: 'point:east'` for a local sky. The example IDs come from Survey timeline. Earth cameras take a complete pose for the current projection. A globe pose uses a unit quaternion in x, y, z, w order, a zoom and an inertial flag. Copy the camera from `comparisons()` to start. The opening pose is the reset position. Finish an export or apply or cancel a draft before editing or removing that pane through the API. Recheck indices after closing panes.

## Recovering an interrupted movie

Open **Presentation & export**, choose **WebM movie**, and enable **Keep a recovery copy in this browser**. Click **Export viewer**. This optional setting is independent of a project, draft or export preset. Each completed compressed frame and the count are saved together in the browser's IndexedDB. No upload is involved.

- With recovery alone, select **Movie recovery → Save frames** after rendering. Use the first and last fields for an inclusive range numbered from one. The default includes every finished frame. The excerpt starts at movie time zero. An incomplete movie can be saved this way.
- With **Save directly to disk** enabled, the viewer also streams the complete movie into a file. On resume choose a destination file. Completed frames are copied into the new file, then rendering continues. Where the file picker is unavailable, save smaller ranges to stay within the browser download budget.
- Cancel with **Cancel export** or Escape. For a later restart use the same address, browser profile and viewer. Choose **Movie recovery → Refresh copies**, select the recording and click **Resume**. The original time, settings, shot list and static pose take precedence over the current export form. Restore the original project, selection and viewer size. The list shows the required dimensions in CSS pixels. Finished frames remain available for saving even if the source can no longer be recreated.
- **Delete copy** frees the saved frames and recipe. A movie can contain private imagery, readouts and location details. Recovery is local to this browser origin. Localhost and a LAN IP use separate stores. Clearing site data and browser eviction can affect copies. Keep an exported file for archival use.

The revision check covers core scenario, graphics and viewer inputs. Primary Earth and sky exports defer new catalog notifications until recording finishes or is canceled. For Live views with automatic groups, recovery also checks the catalog version, even if the member IDs are unchanged. If the version has changed, save the completed frames or start a new movie. Imagery, current weather and transient rendering state can still change. Displayed-frame history can restart at the resume point. Scenario-sampled mini plots rebuild from the timeline. For the most repeatable output use a saved Studio scenario, explicit shot poses and stable layers. Storage estimates exclude database overhead. A failed write leaves the prior committed frame count intact.

With `?graphicsApi=1`, use the same controls in scripts. This example needs ten seconds of valid time in the open viewer.

```js
const g = window.orbitalGraphics
const stop = new AbortController()
const job = await g.capture(
  {format:'webm', width:960, height:540, fps:12, duration:10, step:1},
  {recovery:true, signal:stop.signal, onCheckpoint:r=>console.log(r.id, r.count, r.total)}
)
const file = await g.saveMovie(job.id, {first:1, last:job.count})
```

After interruption find the copy with `await g.savedMovies()`. Resume with `await g.capture({}, {recovery:id})` in the original viewer or `await g.captureComparison(index, {}, {recovery:id})` in the original comparison. Pass `writable` to stream the result to disk. Without a writable stream a recovery capture returns a job summary. `saveMovie` returns a WebM Blob or streams to a supplied writable. Remove a verified copy with `await g.removeMovie(id)`.

## Mini plots synchronized to the scenario

Choose **View settings → On-screen text** or use the gear on a comparison. Add a text block, expand **Layout & content**, and choose **Mini plot**. Pick a spacecraft property or a Workbench scalar. The cursor follows the viewer clock. The number below the trace uses the actual value at that instant, even between plotted samples. Use the unit selector to change the plot and its numeric limits. A literal unit added to your text stays literal.

| Time range | Behavior |
| --- | --- |
| Moving time window | Set a duration in seconds. Use 0% ahead for history, 50% for a centered plot, or 100% for a forecast. Space outside the scenario remains empty. |
| Entire scenario | Keep the x axis fixed and follow progress with the cursor. |
| Displayed frames only | Record the frames you watch. A reversal resets the displayed history. Existing projects retain this mode and it works in Live. |

New Studio and Live mini plots start with a moving window and an automatic vertical scale. Disable **Fit vertical scale to data** to compare two plots on the same limits. Missing samples and angular wrap crossings break the line. The horizontal times are UTC. Hover over the plot for the actual sample spacing. Zero minimum spacing allows about one grid step per horizontal CSS pixel. A positive minimum can reduce sampling work. Short events can fall between points. Use an interval analysis or a higher-resolution report for extrema and precise boundaries.

### Compare lines on a mini plot

In **Layout & content → Mini plot**, set **Value**, **Display units** and the time range. Choose **＋ Add plot line** for each comparison. Each line gets a label, color, pattern and data source. Reorder the added lines with the arrow controls or remove them independently. The first line takes its color from the block. A single scale fits all lines and their current values. You can also set fixed limits. The additional value menus filter by compatible units. Use another card for a different dimension.

- **Same as panel** follows the block’s spacecraft. To compare against a specific satellite, use **Data from**. In Live you can choose **Enter NORAD ID…** even if the object is outside the visible catalog selection. A missing record produces a gap and an em dash. Check pinned spacecraft before exporting a Live image or movie. Unresolved pins can prevent capture.
- A Studio calculation normally keeps its authored endpoints. Expand **Line inputs** to substitute a station, spacecraft or another supported input on just that line. Bind the calculation’s spacecraft input to the line’s member to follow the **Data from** choice. Changing a line’s subject alone leaves hardwired endpoints unchanged.
- Scheduled plots share a time grid. The cursor evaluates each source at the viewer's exact time. **Displayed frames only** keeps a visual history limited by the time span and plot width. On reversal it keeps the turning point. When a subject changes its history starts over. For repeatable analysis and recoverable captures, use **Entire scenario** or **Moving time window**.
- In a Live Earth view, **Prevent docked panel overlap** also moves obstructed stacks clear of navigation, selection and map controls when space permits. A stack can shrink to 75% of its fitted size in this step. When the window is too small for a clear position, the original dock placement is preserved. Frame-fitted exports lay out panels against the image edges.

Try [Duet](output/Graphics-manager/verification/Duet.json). Import this saved Studio project and inspect **Earth intersections**. The amber and cyan curves compare Arc’s one-way light time to two terminals. The dashed pink curve uses Marlin and the eastern terminal. All three use the same Workbench calculation. See the [map image](output/Graphics-manager/verification/Duet-studio.png), [movie](output/Graphics-manager/verification/Duet.webm) and [sample export](output/Graphics-manager/verification/Duet.csv).

In a narrow **Local sky** comparison with a docked plot, **Keep center clear** lets the compass move and resize to use the remaining space. This works with dock collision handling enabled. It preserves the north-up orientation, mask and angle scale. If less than 48% of the normal compass width fits, the viewer falls back to its centered layout. Detach the pane or reduce the plot height if needed. Floating and object-attached cards remain independent.

Two more examples are [Dawn](output/Graphics-manager/verification/Dawn.json), which follows your selection against a pinned reference, and [Deck](output/Graphics-manager/verification/Deck.json), which compares range rates from a moving ship. Dawn builds its history as you play. In Deck, the 16-second route outage breaks both lines. See the [export](output/Graphics-manager/verification/Deck.png).

#### Inspect and export

Apply your edits and choose **On-screen text → Inspect readouts… → Export plot CSV** on a visible, fully rendered plot. The CSV has one cursor row per line and a row for each plotted sample. It includes the source, subject, resolved record when present, input substitutions, units, UTC and Unix milliseconds. Missing values are blank. CSV preserves up to 12 significant digits for fractional numbers and prefixes formula-like strings with an apostrophe. For exact numeric and identifier round trips, use JSON. A named calculation can have fixed endpoints even when the panel's selection has no record.

```js
const g = orbitalGraphics
const report = await g.readouts({waitForRender:true, samples:true})
const block = report.blocks.find(b => b.visible && b.series?.length)
if (block && block.series.every(line => !line.pending)) {
  const csv = g.plotCSV(report, block.index)
  console.log(csv)
}
```

Pass `comparison` with a comparison index to inspect that viewer’s clock. The block index is zero based. CSV panel and line numbers start at one. `readouts()` normally returns compact current values for multi-line plots. Opt in to `samples:true` to include `data` pairs of milliseconds and value or null, including for single-line plots. Each call reads a snapshot. If a scheduled grid is still pending, request the next rendered snapshot. The standalone `plotCSV` helper is also exported from `analysis.mjs`.

For scripting, use a block with a trend panel. The following panel reproduces the three lines in Duet. The scenario provides the calculation and object IDs.

```js
const panel = {
  kind:'trend', source:'value:survey-light-time', unit:'ms',
  sampling:'scenario', sampleSeconds:2, autoRange:true,
  width:278, plotHeight:106, seriesName:'Arc · West',
  series:[
    {source:'value:survey-light-time', name:'Arc · East', ink:'#41f6ed',
     inputMap:{'point:west':'point:east'}},
    {source:'value:survey-light-time', name:'Marlin · East', ink:'#ff66db',
     pattern:'dashed', subject:'sat:3000000491',
     inputMap:{'point:west':'point:east','sat:3000000403':'@member'}}
  ]
}
```

### Pin a spacecraft readout

In Live, open **Pinned spacecraft**, enter one NORAD ID and click **Pin readout**. In Studio, add a block under **On-screen text**. Choose **Data from** for the spacecraft providing the name, position, speed and other native values. **Follow selection** preserves the original behavior. Studio Workbench quantities keep their own endpoints unless you change **Readout inputs**. The `@member` mapping uses an explicit data spacecraft first.

**Layout & content → Attach to** controls where the panel appears. Leave it on **Screen** to keep a fixed readout while the spacecraft is out of view. An attached panel hides when its anchor cannot be projected. Choose different spacecraft for data and placement to label one with information about the other. Display presets retain these choices and can remap both.

For a Live pass, choose **Mini plot → One-way light time**, set units to **ms**, duration to **900** seconds and **Window ahead** to **50%**. Add `{name} · {range|1} km` as the caption. Choose **Approaching observer** for the accent and **Above geometric horizon** for visibility. This gate uses zero degrees. Sky attachments also respect the configured elevation mask. Range divided by light speed gives geometric delay. This estimate omits atmospheric, clock and hardware delays. Live curves propagate the current catalog elements over the window, including its past portion. They do not retrieve historical element sets.

With the graphics API enabled, the following example adds an ISS panel to the active Live Earth view. In Live sky replace `styleLive` with `styleSky`. The readout snapshot reports the last painted time, panel index, subject, attachment, visibility, record ID, text and plot footer. A hidden panel has no rendered text. Disabled blocks are omitted. For an open Studio comparison use `await orbitalGraphics.readouts({comparison:0})`.

```js
const graphics = window.orbitalGraphics
const prior = graphics.status().display
await graphics.styleLive({
  textVisible: true,
  blocks: [...prior.blocks, {
    subject: 'norad:25544',
    text: '{name} · {range|1} km',
    anchor: 'bottom-left',
    panel: {
      kind: 'trend', source: 'value:@live:delay', unit: 'ms',
      sampling: 'window', seconds: 900, ahead: 50, autoRange: true,
      condition: '@live:approaching'
    }
  }]
})
await graphics.livePins('ready')
// Inspect after the next viewer update.
console.table((await graphics.readouts()).blocks)
```

Live numeric fields use `@live:altitude`, `speed`, `latitude`, `longitude`, `range`, `rangeRate`, `azimuth`, `elevation`, `delay` and `sunlight`, each with the same `@live:` prefix. Boolean events include `@live:visible`, `@live:approaching`, `@live:sunlit` and `@live:eclipse`. For example, `{value:@live:sunlight|2}` gives the modeled fraction of the solar disc visible from the spacecraft.

In Studio, globe, map, ride and comparison views use the scenario calculation at each sampled time. A sky comparison can also plot azimuth, elevation, range and range rate for its observer. Switching observers changes the built-in sky quantities. A named Workbench scalar keeps its original inputs unless you change **Readout inputs**. Captures with annotations wait for the sampled plot to finish. A resumed recording can rebuild these curves from the scenario. Displayed-frame history still starts over on a fresh session.

Plots in one view share calculations when they use the same source and time grid, even when you choose different display units. A slow source can take several repaints to fill in. The cursor reports a dash while its value is unavailable. Pause the timeline to let the curves finish. Hiding a plot releases its sampling history unless another visible plot needs the same grid. Reopening it rebuilds the curve.

Open [Survey timeline](output/Graphics-manager/Survey-timeline.json) or apply [the example commands](output/Graphics-manager/Survey-timeline.commands.json) to [Survey sky](output/Graphics-manager/Survey-sky.json). Compare the full three-minute signal delay with the centered 90-second elevation window on the map. The sky comparison shows the whole elevation history. Seek backward and compare the time cursors. The following block can also be placed in a viewer's `display.blocks` array in a `configureWorkspace` command.

```json
{
  "text": "Arc · signal delay to West",
  "anchor": "bottom-right",
  "precision": 3,
  "panel": {
    "kind": "trend",
    "sampling": "window",
    "source": "value:survey-light-time",
    "unit": "ms",
    "seconds": 90,
    "ahead": 50,
    "sampleSeconds": 1,
    "autoRange": true,
    "width": 226
  }
}
```
