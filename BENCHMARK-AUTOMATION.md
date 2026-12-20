# Mixed workloads in a paired browser

Use `of_compute` for the same Advanced propagation and coverage workload available under **Utilities → Computation & benchmarks → Mixed load**. The fixture is synthetic. Its orbital and coverage calculations run in the paired browser’s workers. It does not use spacecraft from the active mission.

## Session policy and estimates

1. Inspect the current policy with `{"mode":"inspect"}`. To try a temporary policy, submit `{"mode":"configure","revision":"…","settings":{"engine":"js","tileSize":32,"cacheMiB":8}}`. Configuring or resetting this override requires a write grant and the current scenario revision.
2. Use the following estimate payload. The estimate reports per-pass OEM samples, grid centers, asset–cell pairs, approximate visibility checks and OEM volume. The indicated worker memory reservations exclude retained data and integration intermediates. They do not predict peak process memory or elapsed time.
3. Change the mode to `mixed` to run. Estimate and execution require the run grant. Preferences remain local to the session, and browser-wide worker and memory admission still applies. The native fixture requests two independent jobs, each with one worker. A busy scheduler can serialize them. Check actual overlap before comparing timing measurements.

```json
{
  "mode": "estimate",
  "workload": {
    "days": 0.5,
    "stepSeconds": 59.9996,
    "hours": 0.02,
    "spacing": 10,
    "fps": 60,
    "measureCancellation": true,
    "comparison": false
  }
}
```

| Input | Unit and behavior |
| --- | --- |
| `days` | Advanced 550 km, 53° spacecraft arc in days. Minimum one hour. |
| `stepSeconds` | OEM sample spacing rounded to whole milliseconds. Minimum 0.001 s. |
| `hours` | Coverage interval in hours. Minimum 0.01 h. |
| `spacing` | World grid spacing in degrees from 0.05 to 90. The fixture uses 12 spacecraft in three planes with a 10° elevation mask. |
| `fps` | Target display Hz for estimating missed frames. This does not change a viewer’s refresh setting. |
| `measureCancellation` | After cold and warm runs, interrupt another pass at the first partial tile. Restore that checkpoint into a new worker and compare the completed grid digest. |
| `comparison` | Set true to count rendered frames from an existing active Studio comparison pane. The default measures the worker pair without opening a window. |

With `comparison:true`, an operator must already have a running comparison in Studio. If none is available the request returns `NO_COMPARISON`. The agent cannot open, resume or move someone’s panes. To reproduce the two-view GUI test, open the intended scenario, choose **Add comparison map** in the Mixed load tab and keep the tab visible. Battery readings, interactive input timing, browser identity and operator notes stay in the GUI workflow.

## Monitor and export

Poll `of_job` with the returned ID. Progress marks cold and warm worker starts, receipt of their first grid tiles, and optional cancellation and restore phases. The probe may finish early if a single tile completes the grid or the private tile cache is disabled. The cancellation table records the reason and a null verification result in that case. Send `{"job":"…","action":"cancel"}` to stop the entire job. The deliberate checkpoint test and operator cancellation are different actions.

Page `of_results` for the default summary or set `table` on the initial run. For another table use `of_compute` with `{"mode":"table","job":"…","table":"grid"}` and the **original mixed job ID**. Poll and page the new job.

- `summary` records pass timings, observed worker overlap, tile delivery, page frames, heap samples where supported, and optional comparison frame counts.
- `grid` records computed and cached pairs, mean coverage, execution engine and per-pass SHA-256 digests.
- `export` records GCRF OEM sample counts, byte size, elapsed time and SHA-256 digests.
- `cancellation` records termination acknowledgment, checkpoint bytes, restored work, resume time and equality to the cold grid.

Read `summary.run.identical`, `restoredIdentically` and `warnings` before interpreting timing. A signature mismatch invalidates a performance comparison. Short runs may not capture every display condition. The results test reproducibility and scheduling on this browser, independent of physical model validation.

Use `of_export` to export result pages. With an export grant, `of_compute` and `{"mode":"oem","job":"…"}` create a verified download descriptor for the warm OEM. Fetch it with `downloadArtifact` from `agent-client.mjs`. The session retains the result until the job is forgotten or the session ends. Use `{"mode":"reset","revision":"…"}` to discard temporary policy settings. No device preference is written.

## Evidence

Run `node --test tests/automation-benchmark.test.mjs tests/mixed-load.test.mjs` and `node tests/automation-benchmark.browser.mjs`. The browser fixture compares actual Studio and API cold/warm digests, verifies a cancellation checkpoint, checks scope denials and confirms unchanged local preferences. See the [measured results](output/Automation/benchmark/mixed.json) and [coverage CSV](output/Automation/benchmark/grid.csv).
