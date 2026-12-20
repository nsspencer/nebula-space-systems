# Separate windows in Studio

[Open the window manager on the local network](http://127.0.0.1:4173/?studio=aurora&tool=monitors) or choose **Window → Separate windows…** while a scenario is open.

## Build a two-screen workspace

1. In the manager choose **3D Earth**, **2D world map** or a copy of a saved viewer. Select the refresh limit and click **Open Earth window**. Move the new browser window to another screen. An existing docked comparison also has a **Detach** button.
2. Turn the globe or pan the map by dragging. Scroll to zoom or use the arrow keys and +/− with the canvas focused. Click an object to select it in Studio. Change **Path**, **Labels** and **Clouds** independently for each view. A globe also has **Borders** and a frame switch. The map has a **Day/night** toggle.
3. The globe frame button displays the current frame. Switch between Earth-fixed (ECEF) and inertial (ECI) without changing the instantaneous viewpoint. Advance the clock to see Earth rotate in ECI. The selected orbit trace uses the chosen frame.
4. Open a computed report or a frozen report. Use **Separate** in its toolbar, or choose the report in the manager and click **Open plot** and **Open table**. Each window has its own display mode, zoom and table controls. Click a sample time or select a point on the plot to move the scenario clock. Use **Show source** to find the original tab.
5. In a report, **CSV** downloads the current data directly. **Export…** opens the shared options in the main Studio window. The report supplies its own zoom, filter and visible channels. **Refresh** recomputes the source and updates its linked displays. With **Auto** enabled an input change also refreshes a linked report whose source tab is in the background. Frozen results stay fixed.
6. **Pause** holds that camera's last frame. The top clock shows current scenario UTC and the lower corner shows the image time. **Resume** returns to the shared time. Use **Reset camera** to return that camera to its original viewpoint.
7. **Dock** or closing a camera's browser window returns its canvas to Studio. The camera toolbar’s × removes the comparison. Closing a report window leaves its source available. Closing the source tab closes its linked displays. **Bring all back** closes the separate windows and retains the comparisons inside Studio.

![Separate globe with local controls](output/Separate-windows/globe.jpg)

[Window manager](output/Separate-windows/manager.jpg) · [Map](output/Separate-windows/map.jpg) · [Engineering plot](output/Separate-windows/plot.jpg) · [Engineering table](output/Separate-windows/table.jpg)

## Operational limits

- The browser decides where new windows appear. Move them manually. Opening requires a click on each window. If pop-ups are blocked, Studio keeps the view docked or shows the source report. Allow pop-ups for this site to retry.
- The windows share the existing browser calculation graph and renderer. No second scenario, renderer, server-side solver, cross-origin messaging or desktop screen permission is required. Local HTTP works. A browser that turns pop-ups into background tabs may suspend one of the views. Keep the main Studio tab visible.
- Comparison cameras share one GPU and only one comparison draws per main frame. Their labels include measured and requested frame rate and estimated skipped refreshes. Pause secondary cameras to allocate more time to the others. Comparison resolution is bounded by the main buffer, device pixel ratio and a 2560 × 1440 ceiling.
- Separate plots, tables and event lists reuse source samples. Field maps, coverage and dependency diagrams move their interactive document to the window. Dock returns the same controls and canvas. Scenarios restore docked views. The browser owns physical screen placement.

## Return to an analysis task

Choose **Window → Workspace layouts → Save task**. Use a name such as Station review. Save the scenario to persist the task. Unlike reusable panel layouts, tasks belong to one scenario. **Open task** recalls the primary viewer and layer settings, independent comparison cameras, object selection, clock, timeline, linked documents, table filters, chart zoom and field map position. Results use current inputs. Use a frozen report for a historical result. Missing objects are skipped and clock times outside an edited interval are clamped.

Choose **Window → Camera & stored views → Capture at clock** at two or more UTC instants. Pan the map or rotate the globe between captures. Use **Follow clock**, then scrub or play. Drag or choose **Release** to stop. Keys use one projection and reference frame. Globe rotations follow the shortest quaternion arc and map longitudes wrap at the dateline. These are display paths only. Camera samples use the same scenario clock as analyses. Use cameraAt, captureWorkspace and restoreWorkspace from analysis.mjs for scripted scenarios.

## Review checklist

- [x] Verify a fresh offline loopback server can open both an independently movable 3D globe and a 2D map with nonempty rendered pixels.
- [x] Switch ECI/ECEF, drag, zoom, pause, resume, dock and re-detach one comparison while leaving the other operational.
- [x] Open a chart and table for the same synthetic engineering report. Seek via table row 21 and check UTC 00:03:20 in all four child windows and Studio. Verify a paused image holds its old time.
- [x] Switch plot/table modes independently, invoke the export settings in Studio, and refresh both displays from a single source.
- [x] Select another Studio tab, change the engineering model's initial battery temperature from 284 K to 282 K, and check the linked table's first sample and both revision identifiers. Keep the previous Studio selection during the background update.
- [x] Exercise browser-close, source-close, blocked-popup and main-page navigation cleanup. Reject calls to the remote compute path and fail on uncaught browser errors.
- [x] Check that previously supported in-app comparison, saved camera, pause, restore and timeline functions still work.

Run `node tests/studio-monitor.browser.mjs` and `node tests/studio-scenes.browser.mjs` to repeat these checks. Set `SAVE_MONITORS=1` to update the synthetic screenshots. These automated tests use separate browser windows on a headless Chrome instance. Physical placement across monitors and operating-system window manager behavior require a desktop.

## Screen movement checks

The detached ECI globe and engineering plot followed three table selections at 00:03:20, 00:05:00 and 00:06:40 UTC in both runs below. Each move preserved the selected object, source report and current revision. Both canvases showed rendered pixels and returned to their original dimensions. The plot resized from 1092 × 492 to 866 × 804 and the globe buffer changed from 1112 × 577 to 613 × 616. The globe buffer shares the main renderer's height budget.

| Check | Result | Repeat |
| --- | --- | --- |
| [Chrome virtual displays](output/Physical-displays/virtual-ZV1jV9/evidence.json) | Passed. Both windows moved from a 3840 × 1600 landscape display to a 1440 × 2560 portrait display and back. Chrome reported screen origins at x = 0, 3840 and 0. | `node tests/physical-displays.browser.mjs --virtual` |
| [Windows desktop](output/Physical-displays/desktop-nLB1jR/evidence.json) | Passed on one physical 3840 × 1600 display. Window positions changed from x = 54 to 2884 and back. | `node tests/physical-displays.browser.mjs` |

The desktop test opens a temporary Chrome profile and moves only its own windows. Windows reported one active display at test time and at the follow-up inventory. Physical transfer between two active monitors remains unverified. A desktop run with two active displays checks both monitors and records `dual: true` and `virtual: false` in its own evidence directory. Neither check changes Windows display settings.
