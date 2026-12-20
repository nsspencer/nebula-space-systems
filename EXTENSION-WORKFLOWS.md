# Extension packages and specialist studies

This guide covers two ways to add calculations to a scenario. A package describes a reusable calculation graph, report and study objectives in JSON. A specialist configuration selects an existing physical solver and supplies its inputs. Both workflows produce Workbench quantities.

## Try a model in the Console

1. Start a scenario spanning at least ten minutes and open **Utilities → Script console → Generate commands & register providers**.
2. Expand **Write a package or try an example**, then choose **Load power model example**. The editor shifts the example to the current scenario start. You can also select [power-reserve.extension.json](examples/power-reserve.extension.json) for 15 December 2026 00:00–00:10 UTC.
3. Click **Check package**. Inspect the provider values, input bindings, timing and study objectives. A successful check leaves the scenario unchanged. Missing live inputs require a matching scalar in the destination workspace. Select one and check again.
4. Choose **Use editable commands** to inspect or save the installation document. To try a study instead, select Array power and enter `90,120,180` under **Trial values**. Choose **Install and review study**. This installs the fields and opens the editable parameter grid. Click **Run study** when ready.
5. Inspect `reserveChart` in the object tree. The two regulator instances reuse the same formula. The threshold named `sufficient` is a Workbench condition and can gate other analyses. For another trial, edit the grid or a constant. To install a changed package over the same IDs, use **Replace matching IDs**.

The demonstration models a primary supply, 30 W of auxiliary power and 80% conversion efficiency. The synthetic load rises linearly from 60 to 150 W and returns to 60 W. The minimum reserve is 0.8 times the sum of both supply powers, less the 150 W peak.

| Primary | Minimum reserve | Time with nonnegative reserve | Meets minimum of 0 W |
| ---: | ---: | ---: | --- |
| 90 W | −54 W | 40% | No |
| 120 W | −30 W | 66.667% | No |
| 180 W | 18 W | 100% | Yes |

These are deterministic control values for a ten-minute window. A longer scenario can contain unknown time outside the supplied measurements. The test allows 0.0002 percentage points in event coverage to account for endpoint rounding to milliseconds.

## Compile and install through the paired API

Start with `of_status` and `of_catalog` section `extension`. The first catalog row contains the v2 `inputSchema`, `example` and a compatible `studyExample`. Use the example’s `from` and `until` as the proposed scenario start and end. Work on a fresh scratch scenario for this walkthrough. Keep revisions from each successful response and request only the grants your workflow uses.

- Submit `of_extension` with `package` set to the JSON object and optional `bindings`, `previewTime`, `action`, `budgetMiB` and `timeSeconds`. Compilation requires the run grant. The browser checks structure, formulas, units, time overlap, dependencies and the result budget in a disposable worker. Worker time and working-data estimates are safeguards. They cannot measure an exact peak memory footprint.
- Review `preview`, `unbound`, `reports`, `objectives` and the generated `document`. `unbound` lists external inputs for destination validation, including aliases already mapped by the caller. Their preview values remain unknown until the destination evaluates them. For example, use `"bindings":{"powerInput":"arrayRating"}` to map an external package name to a scenario scalar ID.
- Submit the returned `document` to `of_commands` in preview mode with the current revision. Confirm the expected inputs and impacts. Commit the same document at that revision with write permission. A changed revision requires a fresh preview.
- Call `of_run` on `reserveChart` to retrieve the underlying samples. For the study call `of_study` with `mode` set to `start` and `recipe` set to the returned catalog `studyExample`. For a different model, set `recipe.metrics` to the compiler’s `objectives` and supply compatible dimensions. Use `of_job` and `of_results` for status and pages.
- Archive the original package, the bindings, generated document, model revision and study recipe alongside the results. The `sha256` field hashes the JSON serialization of the installation document. The v2 `packageSha256` hashes the parsed package reserialized as JSON, including the metrics. Formatting whitespace is immaterial, while object key order matters. Neither hash authenticates the author.

### Composition contract

| Field | Semantics |
| --- | --- |
| `parameters` | Named editable constant components with finite values and checked units. They can vary in a study independently of the validity window. |
| `inputs` | External scalar ports with declared units and optional frame. Runtime bindings must match the contract. |
| `models`, `instances` | A named formula, output unit and typed port names. Each instance supplies exactly those names in `refs`. Compatible units are converted by the checked expression engine. |
| `providers` | Measured series, formulas or threshold events from the original provider format. Missing samples retain gaps. |
| `constraints` | Thresholds with a unit, finite value and `gte` or `lte`. They become reusable event channels. A study feasibility test is specified independently in a metric. |
| `objectives` | Scalar or event statistics to minimize or maximize. Optional relation and threshold apply to the chosen statistic in its own unit. Example event coverage uses percent. |
| `visualizations` | Reports with selected channels, cadence, optional scalar X, overlay, reference line and per-column colors, precision, stroke and axis bounds. Display choices include line, points, bars, live values and table. |

The version 1 package format remains supported. Version 2 compiles to normal Workbench components and checked v1 providers. A saved project remains usable without the source package because the installed calculation graph is self-contained. Unknown provider metadata can be inspected without execution. Missing models, undeclared dependencies, cycles, incompatible dimensions, URL fields and arbitrary script expressions cause rejection. Extensions are limited to this declarative model and the built-in formula grammar. They cannot add new numerical integrators, execute third-party code, access the network or supply custom HTML.

## Configure and run specialist studies

Request `of_catalog` section `studyConfig`. Each domain provides a complete example, prerequisite commands, source ID, sample scenario, initial settings and input schema. Start a fresh scenario with the supplied timing. Insert the prerequisite vehicle once if trying several domain examples. The native validators remain authoritative for orbit eligibility, dependent inputs and cross-field limits.

A ten-minute mission engineering study with explicit reference hardware can be configured using the following document after the catalog example’s spacecraft has been inserted.

```json
{
  "version": 1,
  "commands": [{
    "action":"configureStudy",
    "domain":"engineering",
    "source":"@engineering",
    "mode":"create",
    "spec":{
      "spacecraft":"3000000701",
      "setup":{"hardware":"reference"},
      "operations":{"timing":{"durationS":600}}
    }
  }]
}
```

Creation rejects existing sources. Use `update` to merge changed properties, including nested records. Arrays replace whole lists. Shared PNT clock profiles merge by their profile ID, which can affect other studies. Use `replace` to rebuild an existing study with the domain’s starting settings. The bus and spacecraft links use graph IDs. Engineering uses a bare spacecraft record ID. The sample hardware is illustrative and should be replaced with reviewed mission settings.

| Domain | Source | Example output |
| --- | --- | --- |
| `spacecraft-systems` | `bus` | `state/sun` |
| `pnt` | `@pnt:main` | `history/positionM` |
| `radiation` | `@radiation:3000000701` | `dose-3000000701-worst/total` or `belt-3000000701-worst/tid` |
| `engineering` | `@engineering` | `flight/altitudeKm` or `metrics/minBatteryPct` |

After committing, run `of_analysis` with the selected catalog row’s `request`, for example `{"request":{"id":"engineering","source":"@engineering"}}`. Inspect `of_job` and page the field metadata from `of_results`. Use the selected `quantity` and analysis job ID in `of_quantity`, then page the returned job for values. Consult the run summary for warnings and source details. The radiation lifetime total can include scaling, solar events and integrated spectra. The sampled belt history covers only the modeled trajectory interval. An imported mission spectrum alone cannot supply time-resolved dose.

To bind a result, call `of_bind` with a new component ID, display name, request, quantity, revision, mode and `behavior` of `live` or `frozen`. Preview, then commit. Inspect `of_catalog` section `bindings` after editing an input. Live fields refuse stale values. Use `of_refresh` to preview and then commit a recomputation. Frozen copies retain their source revision. The GUI entry point is **Analysis → Study outputs**.

Single-study adapters do not cover every specialist interaction. Examples include engineering uncertainty campaign orchestration, radiation file pairing, reference spectral comparisons and special export layouts. See [the workflow inventory](output/Automation/inventory/README.md) for individual gaps.

## Reproduction evidence

- [GUI study rows](output/Automation/extensions/gui.json) and [paired-session output](output/Automation/extensions/paired.json) compare the power model results. [Model preview](output/Automation/extensions/model-preview.jpg) and [study results](output/Automation/extensions/model-results.jpg) show the browser run.
- [Specialist configuration evidence](output/Automation/specialist-config/results.json) records a separate one-hour mission with a 600 s engineering segment. All four workers produced paged fields. The test independently changed shield depth and engineering duration, checked selective staleness and refreshed the affected channels.
- Run `node --test tests/extension-composition.test.mjs tests/extension-schema.test.mjs tests/specialist-config.test.mjs`. Browser reproduction uses `node tests/extension-composition.browser.mjs`, `node tests/specialist-config.browser.mjs` and `node tests/extension-schema.browser.mjs`. These verify integration and the specified analytic controls. They do not constitute independent validation of the underlying physical models.
