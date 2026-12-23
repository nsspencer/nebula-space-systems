# Radiation, navigation and spacecraft comparisons

Use `of_compare` for direct access to the existing browser workers and their detailed comparison outputs. Use `of_analysis` and `of_bind` to publish individual quantities into the Workbench. Both use saved `configureStudy` inputs. Discover definitions from `of_catalog` sections `studyConfig` and `sources`.

## Run and review

Supply a saved `source` in every `mode: "run"` request. Optional `sources` lists additional configurations in the same domain, in comparison order. Select a table immediately with `table`, or use the default `summary`. Poll `of_job` with the returned ID. Cancel with `action: "cancel"`. After completion, page `of_results`, inspect `summary.run` for revisions and settings, and use `summary.tables` to discover alternatives.

Use `{"mode":"table","job":"<original comparison job>","table":"<table ID>"}` with `of_compare` for another frozen table. Each view gets its own job ID and shares immutable pages. Pass that ID to `of_transform` or `of_export`. Input edits mark affected results stale and preserve the old pages. Repeat an analysis after changing a model. The run grant is required. Settings edits require the write grant. File downloads and exports require the export grant.

| Domain | Example request | Outputs |
| --- | --- | --- |
| Radiation | `{"mode":"run","domain":"radiation","source":"@radiation:3000000701","refine":true}` | `summary`, `shielding`, `sectors`, `spectra`, `spectralResiduals`, `doseResiduals`, `warnings` |
| Navigation | `{"mode":"run","domain":"pnt","source":"@pnt:main","sources":["@pnt:highMask"],"signals":"both"}` | `summary`, `gaps`, `ensemble`, optional `measurements` and `links` |
| Spacecraft systems | `{"mode":"run","domain":"spacecraft-systems","source":"bus","sources":["economy"],"refine":true}` | `summary`, `refinement`, `energy`, `states` |

### Radiation and spectral comparison

Saved orbit comparisons run alongside the requested configuration. `refine: true` evaluates sampled belt environments at half step. Imported integrated spectra have no time series to refine. Review geometry, material, exposure, threshold and the reported pedigree before interpreting the curves. A null headroom or residual represents unavailable information. For the native comparison, set `electronReference`, `protonReference` and `spectrumReferenceSource` through `configureStudy`. Each reference contains ascending MeV and differential mission fluence in particles/cm²/MeV. The spectral residual table records the interpolation method and excludes extrapolation. A depth-dose reference uses `reference`, `referenceUnit`, `referenceGeometry` and `referenceDays`. The model withholds percentage differences when supplied durations disagree.

### AE9 and AP9 exchange

The official IRENE environment model runs separately. The paired browser prepares its trajectory and controls, validates returned products and performs dose calculations locally. The bridge executes no external command. Without external products, use the built-in empirical environment options and inspect their limitations.

1. Send `{"mode":"decks","source":"@radiation:3000000701","arc":{"step":60,"offset":0,"duration":600}}`. Arc values are seconds. Omitted values use the saved sampling controls or defaults. Review the resulting sample count, time range and SHA-256.
2. Send `{"mode":"download","job":"<deck job>"}` to receive a verified ZIP transfer descriptor. Retrieve bytes with `of_transfer` or `downloadArtifact` from [agent-client.mjs](agent-client.mjs). The archive contains the orbit, two input decks and a README for official local processing.
3. Use `of_transfer` with `kind: "reference"` or `uploadArtifact` to provide two uncompressed UTF-8 native products. Inline text is also accepted. Submit both together. Product ordering is immaterial.

```json
{
  "mode":"pair",
  "source":"@radiation:3000000701",
  "toleranceKm":0.1,
  "files":[
    {"name":"electrons.txt","transfer":"<electron upload>"},
    {"name":"protons.txt","transfer":"<proton upload>"}
  ]
}
```

4. Check the `summary` and `spectra` tables. Review `run.files`, `run.binding`, `count`, `maxErrorKm`, `bound` and `matchedName`. Nebula Space Systems output names carry the trajectory identity. Only supplied positions can be checked, so a terminal-only product cannot verify intermediate samples. Files without a Nebula Space Systems binding require the explicit `allowUnbound: true` option and retain unverified provenance.
5. Request `{"mode":"proposal","job":"<successful pair job>"}`. Supply its returned `revision` and `document` to `of_commands` with `mode: "preview"` and then `mode: "commit"` after review. The proposal uses a matched mission exposure, clears unrelated orbit comparisons and preserves existing shield and reference settings. Confirm these settings before applying. Rerun the saved radiation study and compare the spectral residuals and shielding curve.

### Navigation and vehicle systems

Navigation compares the inspected realization of each requested study. The `ensemble` and optional signal tables belong to the primary source. Select `signals` as `none`, `measurements`, `links` or `both`. The native worker streams batches into immutable pages. Measurement epochs are UTC milliseconds. Gaps use elapsed seconds from each receiver's selected study start. The summary reports 95th-percentile position, velocity, PDOP and clock metrics, mean tracked signals and hardware-dependent mean C/N₀. Check fixes, gaps and availability before comparing conditional errors. Candidate links include blocked and rejected channels when provided by the receiver model.

Vehicle comparisons run the saved buses sequentially. `refine: true` also evaluates shorter integrator and orbit steps, with the same native minimum steps as Studio. `refinement.delta` is finer minus baseline. `percent` divides that difference by the finer result, or remains null when the finer result is zero. The `energy` table holds integrated Wh by source and metric. `states` stores the baseline time series. Use the ordinary per-source analysis API to bind any state history.

## Reproducible evidence

Run `node --test tests/automation-comparison.test.mjs` and `node tests/automation-comparison.browser.mjs`. The browser test downloaded a four-file deck ZIP, constructed **synthetic format fixtures** using its eleven positions, rejected a 1 km perturbation, checked all six native spectral nodes and compared three shield depths. Total dose agreed exactly with the standard specialist path. The native-format data exercise input validation and transport. They provide no independent AE9 or AP9 prediction.

The same browser run compared two navigation masks with three active receiver trials, 245 measurement rows and 245 link rows. It also compared two bus loads with four base and refined summaries and 50 paired metrics. Results are in [the evidence file](output/Automation/comparisons/comparisons.json) and [the synthetic shielding CSV](output/Automation/comparisons/synthetic-shielding.csv). Large solver jobs retain native summary state in memory. These comparison jobs support cancellation and reruns, with no persistent partial-solver checkpoint.
