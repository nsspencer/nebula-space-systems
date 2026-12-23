# Exporting Studio data and plots

Native exchange downloads have their own format controls. In **Frames & time**, choose the OEM frame, pin Earth orientation data and export an orbit or Earth-fixed CZML. Keep the frame report with it. In the attitude editor, **Export AEM** writes the body motion. A separate hinge history cannot be represented in that body series. The signal laboratory exports simulated complex samples in a SigMF archive. The capture timestamp, where available, is the simulated observation time. The archive description identifies the run. Keep the source scenario and settings for replay. See [independent file checks and limitations](output/Exchange-followup/Validation.md).

**File → Export data…** (Ctrl+Shift+E) starts with the Object Browser selection. Select a different scope to get the entire directory, a class of items, dependencies, scenario settings or applied properties. Compare items side by side or keep one property per row. Confirm before creating more than 64 value columns. The Properties window and Inspector have shortcuts for the selected object.

**RF link settings** resolves shared equipment. Mounted antennas take precedence over the fallback pattern fields. **RF time histories** recomputes the link budgets in a browser worker for the checked paths. Choose a UTC interval and step or use **At cursor**. The step starts at the scenario sampling cadence. The RF status is measured before allocation. Use **Receiver operations → Channel timeline** for the recorded intervals and their costs.

For long histories the footer estimates the row count, formatter memory and CSV size. The estimates depend on field lengths. The browser asks for confirmation from 128 MiB and allows you to proceed. Stop a run from the dialog or Active jobs. Editing a selection cancels sampling.

- **Format & export…** retains typed values in memory and opens the standard export dialog.
- **Stream CSV** processes 512 rows per batch and retains only the encoded download and current working data. The browser still needs space for the complete file. It works on HTTP home networks.
- **Stream to disk…** appears when the browser provides a secure file picker. It waits for each write to finish before computing the next batch. This keeps memory use independent of the row count.

Both streaming options include all fields, UTC, units, 12 significant digits, spreadsheet formula protection and an initial `# Nebula Space Systems` JSON metadata line. The filename identifies the run revision. Metadata can contain sensitive coordinates and RF equipment settings. Use the formatter if you need to omit it.

**Pinned timeline events** exports complete events or clips them to the displayed interval, marking partially visible events. Its metadata stores the original lane signatures, search steps and chosen bounds. **Table on screen** captures the currently rendered cells. Use the report's own export for full precision across pages.

**Parameter study → Table, plot & export options** controls the case filter, sort order and decimal places. Export the filtered set, all cases, chart points, sensitivity bins or differences from the chosen reference. The plot image records the axes and case legend. The quick CSV and summary statistics still cover all cases.

Use **File → Export data** to choose a dataset. Select **Format & export…** to open the shared export window. In an analysis or plot, use **Export…** to start with that result. Existing quick downloads retain their original formats.

For example, export a time history as a spreadsheet.

1. Choose **CSV** and enter a filename. Studio supplies the suffix.
2. In **Columns**, check the fields to keep. Edit a heading in place. Clear the search box before using the arrows to reorder fields. **All** and **None** act on the current search.
3. Choose **ƒ** beside a column to change its precision, scientific notation or output unit. A range in km can be exported in m, and power in W can be exported in dBm. Check the revised heading and values in the preview.
4. Use **Range, filter & order** to restrict source rows or values. Select **Download** or **Copy**. The window stays open so you can save another format.

The preview shows up to seven rows and eighteen columns. The row count and column count describe the full selection. A source labeled **Table on screen** supplies the rendered cells, which may already be rounded or paged. For full data, start from the original analysis, report or time history.

## Report windows

1. In **Reports & Graphs**, choose your fields and set the display unit and precision beside each column. To edit an existing report, choose **Style…** in its toolbar. Under **Curve styles, precision and pane limits** select a series, choose its number format, and adjust the stroke, width and optional Y limits. Choose **Automatic limits** to clear the limits. Separate Y panes support independent ranges.
2. In **Period, sampling and chart options**, choose how to handle missing samples, fit Y to the visible X range, and set paging and cursor behavior. Connecting points over gaps changes the line only. Missing samples stay missing and separate passes remain separate.
3. On the graph, click a legend entry to hide or show its series, or Shift-click to isolate one. Press Enter or Space on a focused entry to toggle it. Drag across the graph to zoom. **Fit** restores the full range. Graph exports use the visible series and X range. The companion table keeps all columns.
4. In **Table**, filter the samples and click a column heading to sort. The export contains matching rows across all pages. In **Events**, select a channel or enter a minimum duration in seconds. **Passes** exports the complete statistics, including the UTC times of sampled extrema.
5. Use **Export…** for the format and column options above. **CSV** still downloads immediately. A report's display precision does not round the source numbers supplied to **Export…**.

A Workbench map captures one frame when you open **Export…**. The image uses the displayed height. The data contains all heights. To export one altitude, select the height field and enter the same value for minimum and maximum. Coverage maps also offer a **Histogram** view with bin bounds, counts and weighted shares. **Dependencies** exports the displayed objects and their inputs. Both the histogram and dependency graph support SVG and PNG.

## Choosing a format

| Format | Output |
| --- | --- |
| CSV, TSV, text | UTF-8 text. CSV offers comma, semicolon, tab or pipe separators. TSV uses tabs. Text uses spaced vertical bars. Fields containing separators, quotation marks or line breaks are quoted. |
| JSON | Typed records with unique keys, or arrays if headings are disabled. With **Embed source metadata**, the file includes metadata, column labels and rows. |
| HTML table | A standalone table with escaped text and optional metadata. Copy produces HTML source. |
| PNG | A snapshot of the supplied figure at 1×, 2× or 3×. Canvas scaling enlarges existing pixels. Background changes affect transparent areas only. |
| SVG | Available for native vector figures. Copy produces editable XML. Fonts depend on the receiving system. |

## Formatting and selection

- **Values & headings** defaults to full numeric precision. Set 0–20 decimal places globally or override individual columns. Explicit fixed notation defaults to six places when no precision is specified. JSON keeps numeric values and omits trailing zeros. Undefined logarithms and nonfinite values use the missing-value setting, normally blank in text files and null in JSON.
- Studio offers conversions for numeric columns with supplied units or recognizable unit suffixes. **Treat numeric text as numbers** can convert plain numeric text from visible tables. Enable this only when losing leading zeros is acceptable. Keep identifiers as text. Report formatting and export options do not change the simulation.
- **Timestamps** accepts source ISO timestamps. Choose UTC, Unix seconds or milliseconds, elapsed seconds from a given UTC epoch or a custom pattern. For example, `YYYY-DOY hh:mm:ss.SSS` includes the three-digit day of year. Other tokens are `MM` and `DD`. Numeric timestamps already supplied as numbers stay numeric. Rename the heading if the time convention changes.
- **Decimal mark** and **Thousands** control punctuation for text formats. Choosing punctuation groups thousands with the opposite of the decimal mark. Space uses a nonbreaking space. For decimal commas, a semicolon separator is convenient. JSON always uses standard numeric syntax.
- **File conventions** controls line endings and an optional UTF-8 byte order mark. Spreadsheet protection is on by default. It adds an apostrophe before formula-like text when writing delimited files. The preview shows the values before file quoting and protection.
- Row numbers start at one, excluding headings. Studio applies the inclusive source range, then filtering, sorting and sampling. Bounds use the source units and accept numbers or ISO timestamps. **Every Nth** starts with the first remaining row. Sorting is stable with missing values last. **Exclude incomplete rows** checks the selected columns. These controls affect table files. Images capture the displayed figure at opening.
- **Save…** stores a named format and column layout in the current browser, subject to its storage quota. Column settings are applied only to matching headings and source units. Data, filenames, metadata, filters and reference epochs are excluded. **Reset** restores defaults. **Delete** removes the selected preset.

All formatting runs in the browser. Review exported properties and metadata before sharing files. They may include coordinates, object names or sensor settings. Some browsers restrict clipboard access on home-network HTTP pages. At 16 MB or more, Studio asks before copying a table. Use **Download** if memory or clipboard capacity is a concern.

The [format tests](tests/studio-export.test.mjs) check precision, filtering, conversion and safe text. The [browser test](tests/studio-export.browser.mjs) exercises nested dialogs, a simulated clipboard, presets, images and a 390 px viewport.

## Computed revisions

Access exports carry the worker’s input record, including the scenario epoch, applied mask, UTC window, event search cadence, boundary precision and upstream inputs. The mask applies only to a location endpoint. When editing, use **Export last run** or **Last run CSV** for the previous settings. Compute again to export the edits. A valid search with zero contacts still exports headings and the run record. An unavailable search has no valid position time.

For delimited files with embedded metadata, strip the `# Nebula Space Systems ` prefix from the first line and parse the rest of that line as JSON. Older files use `# Orbital Field `. Pass the remaining lines to a CSV parser. JSON bundles contain metadata, columns and rows. HTML embeds the metadata above the table. The metadata can include station coordinates, imported observations and orbital elements. Review it before sharing.

Studio report, grid, coverage and overlay export dialogs include source metadata by default. Save run JSON separately for images. Plain quick CSV keeps the original rectangular data format and identifies the revision in the filename. The short revision is a change indicator. Use the full input record to compare settings. Frozen reports store the original inputs. Legacy snapshots retain only the provenance available when they were saved.

### Which run does the file describe?

- **Current** identifies a completed computation tied to the active inputs. **Stale** identifies the saved computation after an edit. **Frozen** identifies a fixed snapshot such as an imported study or pass preview. **Unavailable** means the source cannot establish a complete run. Stale and unavailable files retain their context automatically. **Table on screen** captures rendered cells and reports unavailable provenance. Use the original analysis for authoritative values.
- **Engineering** assigns different revisions to a flight, its design trade, the resolution audit and the lifetime projection. A projection records its parent flight revision and settings. Filtering telemetry to zero rows keeps the same flight revision and includes the filter. **Validation dashboard** records the original thresholds alongside any active overrides and pinned comparison metrics.
- In the live **Access** or **Lighting** panel, choose **Export…** for a snapshot of the selected orbit and requested interval. Access also records the station and mask. Standalone lighting omits the observer. The spacecraft designer offers **Export…** for a sequence preview. **Export correction** includes the initial orbit and any reference orbit.
- In coverage **Compare stages**, **Image ledger** or **Compare policies**, choose **Export…** for the data and inputs. The comparison includes a separate parent run. For standalone coverage reports, check the private-data box to enable **Export figures…** and **Export trade…**. The latter describes the full sweep, even while inspecting one case.
- In JSON table exports, read `metadata.run`. A native solver JSON file can have a top-level `run`. For an `orbital-field/run/1` record, `inputs` is a serialized string. Decode JSON inputs with `JSON.parse(run.inputs)` when applicable. Review the payload before sharing. Removing columns or filtering rows does not redact the stored inputs.

[Scope and tested downloads](output/Provenance-followup/README.md)

## Large Workbench reports

Use **Stream…** in a running Workbench report. A large estimated matrix opens this choice before an in-memory calculation. The 128 MiB marker is advisory. The size estimate covers sample arrays and display copies. Orbit state, event searches, explicit time lists, extremum searches, plot rendering and final downloads can require more.

**Browse first block** keeps the report cadence. Earlier and Later advance through emitted rows, even when a pass crosses the block boundary. Pass times and event groups use the complete search interval. Sample statistics and integrals in this view only use the current block. A block's integral omits the edge between adjacent blocks. For overall integration process the contiguous samples of each pass together.

**Stream & download** saves checkpoints in this browser by input revision and format. Stop, reopen the same report and resume with the same inputs. You may change the block size. A second tab cannot overwrite a block committed since it began. CSV contains a metadata comment followed by the ordinary sample CSV. JSON Lines contains a metadata record and then row arrays. Streaming exports all source channels in native units. Ordinary Export uses the current view, including hidden plot channels, display units, filters and user-defined file formatting. A plot's hidden series remain hidden when switching views and reopening a saved workspace. The table has its own visibility settings.

Use **Clear saved blocks** when finished or before sharing a device. Blocks include scenario data and consume origin storage. They are separate from the saved project. Storage failures leave previously committed blocks available. The browser must have room for both the blocks and the final file.

```js
for (const block of reportBlocks(engine, project, {id: reportId}, {
  count: 20000, offset: savedRowCount, signal
})) {
  await consume(block)
}
```

Object commands accept `request.block` with the same zero-based offset and positive row count. The iterator checks for cancellation between blocks. Use a worker for immediate stop. See tests/report-stream.browser.mjs and tests/wide-reports.test.mjs.
