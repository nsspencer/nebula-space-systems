# RF charts and data exports

Open the [shared receiver example](http://127.0.0.1:4173/?studio=sable-system) on the host or add `?studio=sable-system` to your local Studio address. The example uses three simulated beacons and one receiving platform. Calculations and downloads run in your browser.

## Compare coverage in time with available channels

1. In receiver operations, choose **Per-path availability**. **Link budget only** uses each path’s RF result. **Also require each hop’s geometry and constraint** adds each hop’s elevation, range and assigned event at reception UTC. **Availability** applies a common event to every path. For an end-to-end service requirement, choose the chain’s event there, including its minimum duration.
2. Choose **Run paired study** and open **Channel timeline**. On each path, **RF** shows intervals that meet RF requirements. **Use** shows what happened after availability, setup, contention and resource limits. Select a bar to move the scenario clock. Fit the timeline to the opportunities or show the entire analysis window.
3. Select **All paths · resource totals** and **Export…** to compare qualified and locked time. Select **All paths · schedule and chart** for individual intervals, limiting reasons and an image of the chart. Rows include the RF qualification flag, so you can identify missed opportunities independently of channel assignment.
4. In **Trade results**, switch the plot between joint success, shortest lock and best share. The shortest-lock bars span the 5th to 95th percentiles. The joint-success bars show 95% Wilson intervals. Choose the case summary for the plot or individual draws to inspect variability.
5. Open **Calibration** to inspect simulated samples and fitted estimates. Compare observed and fitted residuals using the same vertical scale across paths. A manual limit flags clipped points. Exporting numerical rows retains the original values even when the plot clips them.

Availability events are resolved at the scenario times and reused across paired draws. RF perturbations change link results and allocation in each draw. A scenario event that depends on a budget retains its nominal timing. The sample observations and normalized tone represent simulated data.

## Choose a dataset

| Panel | Data available through Export… |
| --- | --- |
| RF equipment and link properties | Settings, equipment connections and dependencies, manual signals |
| Antenna | Sampled signed cut, 3D preview directions and gains, antenna settings |
| Spectrum analyzer | Current frequency bins, waterfall matrix or individual time-frequency samples, contributors, settings |
| Chain or route | End-to-end service, individual route opportunities, totals and saved properties |
| Pass budget | Geometric passes, segments, qualified intervals, filtered source contributions and selected midpoint values |
| RF coverage and trades | Validation results, case summaries, individual draws and run inputs |
| Channel timeline | All paths, one path, locked intervals, RF qualification without lock, resource totals and settings |
| Calibration | All paths’ observations with estimates, selected residuals, statistics, normalized tone, matched differences when available and settings |
| Paired study | Cases, draws, per-path results, correlations and settings |

Choose the source beside **Export…**, then choose CSV, TSV, JSON, HTML or text. For a chart source, select PNG or, for vector plots, SVG. Set display units, plot quantity, visible range or 3D preview angle before opening the dialog. Images capture the displayed plot. Use the data format for full sample values.

Use the preview to check column order, headings, number precision, missing values and UTC timestamps. Filter rows by range, text or a column bound. A browser preset saves format and column choices locally. It excludes data, row filters and filenames. Quick CSV actions remain available.

For reproducibility, keep the scenario and **Study JSON** with your exports. Study files include location and trajectory details. Review them before sharing. See [Receiver operations](RF-OPERATIONS.md) and [RF system modeling](RF-SYSTEM.md) for modeling assumptions.

## Verification

Run `node tests/rf-export.browser.mjs` with Playwright Core and Chrome or Edge installed. The test uses a local offline server and verifies typed downloads, plotted images, data across multiple paths, paired cases and a narrow display. It rejects upload requests.
