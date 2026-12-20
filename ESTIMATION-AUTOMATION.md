# Position fits and estimated orbit insertion

`of_estimate` runs Studio’s **Orbit comparison → Single orbit** in the paired browser. The session needs read and run access. Accepting the proposal requires write. The original trial and reference remain separate objects. This workflow fits reference positions. Station measurements use the `tracking` action, and historical forecast replay uses `of_campaign`.

## Fit and review

1. Call `of_estimate` with `{"mode":"inspect","id":"sat:3000000489","reference":"sat:3000000403"}`, substituting two IDs from your mission. Inspect available fit groups, the common interval and any saved position-fit evidence.
2. Run a comparison or fit. Omit `fit` to compare without estimating. For a fit use a cutoff inside the common arc. Positions through the cutoff train the model. Later epochs are reserved for prediction. Times are UTC Unix milliseconds. This example assumes two trajectories starting at 2026-12-15 00:00 UTC.

```json
{
  "mode": "run",
  "id": "sat:3000000489",
  "reference": "sat:3000000403",
  "start": 1797292800000,
  "end": 1797300000000,
  "fit": ["state"],
  "cutoff": 1797296400000,
  "sigmaM": 1,
  "stepSeconds": 60
}
```

3. Poll `of_job` with the returned job ID. Use `action:"cancel"` to stop. Read `of_results` when complete. The summary separates training and held-out three-dimensional RMS position errors in metres. Read warnings about overlapping maneuver windows and worsened predictions.
4. Call `of_estimate` with `{"mode":"table","job":"…","table":"residuals"}` using the original job ID. Poll the new job and page its results. Other tables are `summary`, `parameters`, `covariance` and `history`. Residuals are trial minus reference, in reference RTN coordinates. Parameter units appear on each row. Covariance units are the product of the row and column units. The fitted state is TEME at the original epoch. Formal uncertainties depend on the supplied per-axis sigma and model assumptions.
5. Call `of_estimate` with `{"mode":"proposal","job":"…"}`. This returns a new satellite ID, revision and editable insertion document. Review the warnings and `document.commands[0].changes[0].after[16].positionFit`. Call `of_commands` with that document, the returned revision and `mode:"preview"`, then `mode:"commit"` at the same revision. An edited source invalidates the job for new proposals. Treat an already generated document as a frozen insertion and keep its original revision guard. Duplicate application conflicts with the inserted ID. Use `of_history` to undo.
6. Inspect the new ID to verify the stored fit, then compare it on the held-out interval or export the trajectory with `of_arc`. Use `of_export` for residual tables. Save the scenario and any external reference files for reproduction.

## Reference files and settings

Replace `reference` with `"file":{"name":"truth.oem","transfer":"…","segment":0}` for a completed `reference` upload. Inline UTF-8 `text` can replace `transfer`. Supply a zero-based segment for multi-arc products. Decompress gzip before transfer. Studio’s OEM/SP3 parser uses native epochs for external or imported ephemerides. The run records the file digest, arc metadata and frames. The reference file itself stays out of the returned job metadata. For large products, the browser still needs memory for parsed rows, the estimator and diagnostics.

Only eligible designed orbits support state fitting. Enabled Advanced forces may expose `drag` for drag area, `srp` for solar area or `ecom` for seven empirical solar-pressure terms. The last two cannot be estimated together. A failed fit or comparison without a fit cannot produce an estimated orbit.

## Evidence

Run `node --test tests/automation-estimate.test.mjs` and `node tests/automation-estimate.browser.mjs`. The browser test runs both the Studio controls and the paired API on the same two-body case. It compares all six fitted values, all 36 covariance entries and both RMS summaries, inserts through both interfaces and scores the API-inserted orbit. It also tests an uploaded synthetic OEM, duplicate application, malformed data, stale results and export. The [test evidence](output/Automation/estimation/estimate.json) shows the held-out RMS fell from 456.70 m to approximately 5.0 × 10⁻¹⁰ m. These synthetic trajectories use identical dynamics, so the test checks reproducibility and insertion fidelity. Real tracking accuracy requires independent observations.
