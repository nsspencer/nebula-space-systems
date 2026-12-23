# Register data, formulas and events

This page covers version 1 provider packages. For model instances, constraints, objectives, report templates and the version 2 contract see [Extension workflows](EXTENSION-WORKFLOWS.md). Query the current schema in the paired browser with of_catalog section extension.

Open **Utilities → Script console → Generate commands & register providers**. Choose a JSON extension, set the preview UTC, review the memory and time allowances, then click **Check package**. If the file declares external inputs, assign them to scenario scalars and check the package again. Click **Use editable commands**, review the recipe, then **Run script**. Nothing enters the scenario until you run the commands. Choose **Replace matching IDs** for an update to existing providers. Successful installs become ordinary Workbench channels usable in reports, conditions and calculations.

Try the [cryocooler extension](examples/cryocooler.extension.json) in a scenario starting on 2024-04-14 at 00:00 UTC. Take the preview ten minutes after the start. A measured 120 W heat load and a constant coefficient of performance of 0.2 give 600 W electrical load. The package compares the result against 0.5 kW. The condition holds from five through fifteen minutes. Data ends after twenty minutes. An unavailable value stays missing outside that range.

Use **Generate object command** in the same panel to turn an existing point, designed orbit, standard calculation, report, coverage definition, grid or provider into an editable insert or replace command. Referenced inputs must exist in the destination. Inspect private station data and observations before sharing. For a self-contained analysis choose **Include inputs**. To move the complete project with its layout and archives, use the portable project workflow.

## Replay an analysis with its inputs

1. Choose **Utilities → Script console → Generate commands & register providers**. Pick the quantity, instrument, relationship, study, coverage definition, grid or report. Choose **Include inputs**. The browser checks the generated command by opening its inputs in an isolated scenario.
2. Review the script and its counts. Use **Save script**, then **Load script** in another project. Review private coordinates, observations and frozen run metadata before sharing. A frozen record may include its original input snapshot.
3. Choose **Run script**. The default **Source settings** policy applies the source epoch, analysis interval, elevation mask and sampling settings to an empty destination. A populated destination must have matching settings. **Destination settings** keeps the current clock, mask and cadence. Explicit measurement epochs, orbit epochs and study bounds remain absolute. Results can change. A fixed window outside the destination is invalid.
4. The generated command combines matching IDs once. Conflicting definitions, limits or changes to implicit coverage membership stop the transaction. A separate **Replace matching IDs** control affects single commands and extension packages. It cannot force a merge. Empty projects keep their own identity, window layout and views. The script carries the selected definition and referenced inputs, including grouped outputs that must be edited together. It omits unrelated objects, UI layout, solver caches and unreferenced result archives.

To generate the same JSON from a script, run the following as an object command after inserting the cryocooler providers.

```json
{"version":1,"commands":[{"action":"recipe","id":"cold-demand","clock":"source"}]}
```

The response contains a `document` for replay and a `summary`. Use the GUI generator for long scripts because the log only previews the beginning. The optional local API uses the same browser-compatible functions.

```js
import {analysisRecipe, applyActions} from './analysis.mjs'
const {document} = analysisRecipe(sourceProject, 'cold-demand', {clock:'source'})
const {project} = applyActions(destinationProject, document)
```

A version 1 series accepts JSON `null` for a missing observation. It is stored as `NA` and remains missing during replay. Checked formula and event providers inherit the intersection of their external inputs' time bounds. The bounds alone cannot guarantee valid values at individual epochs.

[Replay checks and limits](output/Recipe-followup/Verification.md)

## Version 1 package

The format is orbital-field-extension. Required keys are format, version, source, revision, from, until and providers. UTC bounds are inclusive integer Unix milliseconds. The optional inputs dictionary declares scenario scalar IDs and their type, unit and optional frame. References within the package can be out of order. Cycles and unknown references fail compilation. Every channel has an id, kind, unit and optional name, frame and narrowed validity.

| Kind | Fields | Meaning |
|---|---|---|
| series | samples, interpolation, gapSeconds | Strictly increasing [UTC ms, number] rows. Interpolate linearly, hold, match exactly or choose nearest. Zero gap limit permits interpolation over any span. |
| formula | formula, refs | Named scalar inputs, checked dimensional arithmetic, output scaled to the requested unit. The variable t is seconds since scenario start. |
| event | value, relation, threshold | Scalar ID, gte or lte, and threshold in the declared unit. Valid inputs convert to this unit before comparison. |

The preview evaluates self-contained fields only. Bound scenario quantities resolve in the analysis graph. The inserted requireInput commands check type, physical dimensions and coordinate context before any edits. A version 1 recipe applies atomically. External revision metadata is embedded with the native channels. A saved project needs no external plugin download. If a future provider version cannot be interpreted, use **Project library → Inspect file read-only** to view the stored inventory without evaluating expressions.

~~~js
// Browser module on the Nebula Space Systems origin
import {prepareExtension} from '/extension-client.mjs'
const controller = new AbortController()
const checked = await prepareExtension(file, {
  scenarioStart: project.start, previewTime: project.time,
  bindings: {powerInput: 'lab-power'},
  budgetMiB: 64, timeSeconds: 10, signal: controller.signal
})
// Review checked.preview, checked.sha256 and checked.document.
// Omit bindings for self-contained packages like the cryocooler.
~~~

For trusted local automation, analysis.mjs exports compileExtension, commandFor, applyActions and describeProvider. Send the generated document to the same versioned object-command interpreter used by Studio. The browser preview uses a short-lived module worker, admission estimates on input and output data volume, the shared job scheduler, a wall-clock timeout and immediate termination on cancellation. Its response CSP denies network connections and nested workers. The only accepted language is the existing bounded expression grammar. JavaScript, WASM binaries, external URLs and executable imports are outside the package schema. Installed channels execute as native calculations under the regular Workbench scheduler. Browser heap reservations are estimates and cannot impose a process-level memory sandbox. The synchronous module compiler for trusted code provides no worker isolation.

## Verification

Run **node --test tests/extension-schema.test.mjs tests/analysis-api.test.mjs tests/architecture.test.mjs** and **node tests/extension-schema.browser.mjs**. The [browser record](output/Import-audit/Cryocooler-commissioning-GhqqDC/result.json) contains the checked document, intervals and response policies. The test starts with a blank scenario, forces memory and timeout errors, cancels a delayed worker, registers the extension, solves the event, and regenerates its command from the GUI. It checks the resulting commands against the script compiler. The event ended at 00:15:00.001 UTC because the threshold comparison includes equality and returned intervals have exclusive stop times.
