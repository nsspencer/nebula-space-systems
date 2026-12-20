# Replaying agent studies through Studio

On 17 December 2026, Studio recovered the same winning designs as both independent automation clients. Two separate replay paths reproduced **all 3,076 baseline and selected report rows exactly** in clean browsers. Both 64-case trades reproduced all full-precision metrics, case rankings, feasibility flags and reasons. See the [one-file replay record](output/Automation/acceptance/replay/workflow.json) and the [recorder, numerical and layout checks](output/Automation/acceptance/replay/evidence.json).

## Run one file

Choose either [Pelagic bloom survey](output/Automation/acceptance/replay/first/author/mission.workflow.json) or [Borealis relay](output/Automation/acceptance/replay/second/author/mission.workflow.json). On the Studio landing page select **Run workflow → Load JSON**, choose the file and review the steps. Leave **Empty workspace** selected and press **Run**. Each file includes the scenario dates, object IDs, calculation definitions, extension bindings, study settings and selected case. No manual scenario setup is needed.

After all ten steps complete, select `baselineRows`, `studyRows` or `selectedRows` and press **Download**. Review the [example result](output/Automation/acceptance/replay/first/workflow/complete.png). Choose **Open copy in Studio** to inspect the resulting mission. Download any result files you need before closing the workflow or opening that copy.

### Export your own

1. Open **Analysis → Parameter study**, define the study and expand **Save runnable workflow** on the right. Downloading during setup or execution saves the inputs to start a fresh study. Interrupted progress and prior rankings are separate artifacts.
2. To compare designs, finish the study, select a complete case on the plot or in the table, then expand [Save runnable workflow](output/Automation/acceptance/replay/first/author/workflow.png). Pick a report and choose **Apply case** under **After the study**. The workflow runs that report before and after applying the selected case. **Keep baseline** omits promotion.
3. Set **First rows per result** to the desired page size. Every case still runs. Both examples request enough rows for the entire study and each report. Larger results include a `next` offset. Add another `of_results` step with the job ID and offset to request subsequent pages, or increase `parameters.pageSize`.
4. Choose **Download private workflow**. These files contain actual project data, including private locations, embedded models and frozen quantities. Review before sharing. The session requests the saved execution preferences. Device-wide resource limits remain local.

The workflow stores `parameters.caseIndex` as the original zero-based index. Changing dimensions, seeds or optimization controls can assign a different design to that index. Review the case again after changing the study. Extension calculations run from the scenario's embedded definitions. Frozen specialist outputs retain their recorded values and provenance. Recompute those outputs separately if you want a new physical study for the changed design.

## Recreate the editable recorder path

Use the scenario name, UTC epoch, start and end below. Epoch and start coincide. Keep the script and recipe from each pair together. The recipe references object IDs generated during authoring.

| Mission and UTC span | Editable inputs | Report |
| --- | --- | --- |
| Pelagic bloom survey, 2028-02-16 02:20 to 06:20 | [Script](output/Automation/acceptance/replay/first/author/recorded.json) and [study](output/Automation/acceptance/replay/first/author/saved-study.json) | Image opportunity screen, 10 s |
| Borealis relay, 2027-03-21 00:00 to 2027-03-22 00:00 | [Script](output/Automation/acceptance/replay/second/author/recorded.json) and [study](output/Automation/acceptance/replay/second/author/saved-study.json) | Borealis latency, 900 s |

1. In **Utilities → Script console**, choose **Load script**, review the commands, **Check** and run. A check leaves the blank mission unchanged. The scripts carry seven or eight recorded edits, including the custom calculations.
2. For Borealis, open **Analysis → Study outputs** and run the spacecraft systems source `relaybus`. Choose frozen bindings for `summary/minCharge` and `summary/maxBalanceW` to preserve those baseline values before changing the design.
3. In **Analysis → Report Designer**, select the named report, choose **Run design**, then **JSONL**. The download includes all pages. **Graph** shows the current page. Set Page size to 1,441 for the entire survey. Use **Edit design** to change settings and **Expand graph** to return.
4. In **Analysis → Parameter study**, load the paired study, verify the 64 cases and run it. Export CSV and save a study package for the original numerical precision. Open the top case as a scenario and rerun the report. Keep the baseline separately.
5. To capture your own scenario changes, use **Record**, make edits, then **End**. **Use edits** replaces the editor contents and **Previous script** restores them. Choose **Append edits** only to extend an existing script. Save a script and a study recipe separately. Review coordinates and other private data before sharing any export.

The edit recorder captures changes to the scenario. For this path, the scenarios' UTC bounds, study execution, freezing specialist outputs, promotion, plot choices and downloads are separate steps. The [browser test](tests/agent-replay.browser.mjs) exercises those steps in order and exports the runnable workflows above.

## Results and tolerances

| Check | Pelagic | Borealis |
| --- | --- | --- |
| Feasible designs | 29 of 64 | 37 of 64 |
| Selected case and zero-based index | 29, index 28 | 4, index 3 |
| Design variables | 312° RAAN, 301° mean anomaly | 0° inclination, 176° mean anomaly |
| Baseline → selected | 172.382 → 327.009 s of combined opportunity | 254.659 → 250.857 ms peak one-way delay |
| Rows in each report | 1,441 | 97 |
| Largest CSV rounding difference in native units | 4.97 × 10⁻¹¹ or less | 4.82 × 10⁻¹⁰ or less |
| Full precision study metrics versus automation client | 0 | 0 |
| [Survey](output/Automation/acceptance/replay/first/author/graph.png) and [relay](output/Automation/acceptance/replay/second/author/graph.png) plots at 1440 × 960 | 7 channels | 6 channels |

- **Pelagic.** The [survey plan](output/Automation/acceptance/first/PLAN.md) allows 10⁻⁹ absolute plus 10⁻¹⁰ relative repeat error. Every baseline and selected value matched the agent's report exactly. Each reported width matched range in km × 0.01 within 10⁻⁹ m. The flag matched the union of the two 8.5 m screens at every sample. The [independent survey checks](output/Automation/acceptance/first/README.md) include interval timing. Only 0.300 s separates the first two candidates. The width is an angular sampling proxy. Cloud, illumination, foreshortening, pointing constraints and perturbations could change the outcome.
- **Borealis.** Against the [independent orbital calculation](output/Automation/acceptance/second/physics.mjs), maximum differences stayed below 0.00000734 km, 0.000000088° and 0.000000021 ms. The [predefined limits](output/Automation/acceptance/second/transcript.md) were 0.002 km, 0.00005° and 0.00001 ms. The interface checked repeated metrics and delay arithmetic to 10⁻⁹ in native units. The delay uses simultaneous geometry and vacuum propagation. Atmosphere, electronics and motion during transit are omitted.
- **Spacecraft systems.** The [baseline study](output/Automation/acceptance/replay/second/author/systems.png) exposed 105 outputs. The two frozen quantities reproduced 84.419982% minimum charge and a 2.0532 µW peak balance residual, below the 100 µW limit. This is a repeatability and balance check over 1,800 s with a 45 W base load. It provides no independent validation of the hardware assumptions.
- **Graph layout.** The desktop and [390 × 840](output/Automation/acceptance/replay/first/author/narrow-graph.png) checks require at least 50 px per visible channel and less than a pixel of UTC axis clipping. The phone layout pages through two survey channels at a time. The test advances the page, restores the original window dimensions and checks that all seven channels return. These are browser viewport checks.

## Repeat the tests

Run from the installation directory with Playwright Core and Chrome or Edge installed. Preserve the external acceptance files in [first](output/Automation/acceptance/first) and [second](output/Automation/acceptance/second). The scripts there supply the original inputs, benchmarks and independent calculation. Use `ORBITAL_TEST_OUTPUT` to direct the generated artifacts to another directory. The one-file test reads the authoring fixtures from that directory when present, otherwise it uses the published examples. Set `ORBITAL_REPLAY_INPUT` to select an explicit authoring directory when running profiles separately.

```powershell
node tests/agent-replay.browser.mjs
node tests/agent-workflow.browser.mjs
node tests/report-designer.browser.mjs
node tests/report-map.browser.mjs
```

The recorder test launches four fresh browser sessions on temporary offline loopback ports. It creates the missions with Studio forms, inserts and edits locations, uses both orbit builders, enters geometry and report commands in the visible script editor, imports extension packages via the file picker, and binds their inputs in the GUI. It then loads each saved script and paired study through the GUI in a separate session.

The [one-file test](tests/agent-workflow.browser.mjs) launches another two empty browsers. Only the corresponding workflow file crosses into each browser. The test downloads the three result envelopes from the GUI and compares their ordered values to the original reports and study package. It opens the selected mission and checks the frozen Borealis bindings. Both harnesses reject non-read HTTP calls and the legacy study endpoint. The one-file harness also rejects non-local web requests. All mission calculations execute in the browser. Node checks the downloaded evidence against the published benchmarks. Invalid input recovery, authorization failures and interrupted trade resumption are separate tests documented in the agent reports.

The [output folders](output/Automation/acceptance/replay) separate authoring, recorder replay and one-file workflow replay. JSONL pages include run metadata. The equality checks cover ordered row values and timestamps. Run identifiers, wall-clock timestamps and generated object IDs can vary. Earlier debugging traces, if present under `development`, are excluded from the passing evidence.
