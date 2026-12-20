# Mission corrections and trajectory forecast replay

`of_campaign` uses the paired browser's native differential corrector and forecast replay workers with the `run` grant. A successful solve returns frozen results. Only a separate `of_commands` commit under the `write` grant changes a scenario. Review the active session revision with `of_status` before every edit.

## Solve a rendezvous

The following case starts at 2026-12-15 00:00 UTC. Use `of_new` in a fresh session with `start` and `epoch` both set to `1797292800000`, `end` set to `1797897600000`, a name and the current revision. Use the returned revision and this `document` with `of_commands`, preview first and then commit.

```json
{
  "version": 1,
  "commands": [
    {"action":"insert","kind":"vehicle","id":"sat:3000000401","spec":{
      "kind":"ideal","name":"Inspector","epoch":1797292800000,"propagator":"two-body",
      "inclination":51.6,"raan":100,"perigeeKm":540,"anomaly":0,
      "sequence":{"massKg":100,"propellantKg":20,"ispSeconds":310,"segments":[
        {"type":"impulse","ricMps":[-25,10,10]},
        {"type":"coast","seconds":900},
        {"type":"coast","seconds":900},
        {"type":"impulse","ricMps":[0,-10,-5]}
      ]}
    }},
    {"action":"insert","kind":"vehicle","id":"sat:3000000402","spec":{
      "kind":"ideal","name":"Research lab","epoch":1797292800000,"propagator":"two-body",
      "inclination":51.6,"raan":100,"perigeeKm":550,"anomaly":0.1
    }}
  ]
}
```

1. Send `{"mode":"inspect","id":"sat:3000000401","reference":"sat:3000000402"}` to `of_campaign`. Inspect the returned controls and bounds, measurement units, segment UIDs and profile. Providing `reference` requests the native two-impulse rendezvous template in `rendezvous`. Omit it for general inspection.
2. Call `of_campaign` with `mode: "targeting"`, `id: "sat:3000000401"` and the complete returned `rendezvous` object as `profile`. Other missions can supply an independent profile. Omitting the profile uses the saved mission sequence's targeting settings.
3. Poll `of_job` with the returned job ID. Its estimate lists variables, residuals, matrix bytes and evaluations per iteration. To stop, add `action: "cancel"`. After completion use `of_results` with that ID and follow `next` for more pages. `summary.run` contains the profile, dependencies and solver outcome.
4. Request other tables with `of_campaign` and `{"mode":"table","job":"<original job ID>","table":"goals"}`. Poll the new job and page its results. These requests reuse saved pages. `of_transform` accepts these tables as inputs. `of_export` with the `export` grant can save each page as JSON or CSV.
5. Inspect the continuous replay, tolerances, path samples, shooting defects, propellant and delta-v. Request `{"mode":"proposal","job":"<original job ID>"}`. Only a successful, current correction is eligible. Preview the returned `document` with `of_commands` at the returned revision. Commit the reviewed edits using that same revision. The guarded record replacement retains the targeting profile. Repeat the solve with only the spacecraft ID to verify the saved design.

A general correction can vary any eligible orbital or segment input from `inspect`. Control bounds and perturbation are in each control's native units. A goal can name an existing segment `uid` or default to the terminal boundary. Relative goals use `profile.referenceId` without the `sat:` prefix. For example, a simple altitude and inclination solve for a circular coasting vehicle could use the following profile if those controls are available.

```json
{
  "iterations":12,
  "controls":[
    {"key":"perigeeKm","min":200,"max":1000,"step":0.01},
    {"key":"inclination","min":30,"max":120,"step":0.001}
  ],
  "goals":[
    {"key":"altitudeKm","target":650,"tolerance":0.001},
    {"key":"inclination","target":55,"tolerance":0.00001}
  ],
  "paths":[{"key":"perigeeKm","relation":"min","limit":200,"tolerance":0.001,"stepSeconds":30}]
}
```

| Targeting table | Interpretation |
| --- | --- |
| `summary` | Acceptance, reason, accepted iteration count, evaluation count, rank, delta-v and mass ledger. Indexed control and goal columns have individual units. |
| `goals` | Requested values, achieved measurements, signed residuals and tolerance ratios from uninterrupted replay. |
| `controls` | Initial and solved values, perturbations, bounds and sensitivity diagnostics, when computed. |
| `history` | Accepted steps including the initial seed. Multiple shooting can use temporary independent states during the search. |
| `paths` | Worst sampled value, UTC instant, sample count and violation for each path constraint. Between-sample extrema can be missed. |
| `continuity` | Shooting boundary position and velocity defects in km and km/s. Tolerances apply to each component. |

## Replay forecast errors

Use one or more uncompressed UTF-8 OEM or SP3 reference files. For large files, supply the bytes via `of_transfer` with kind `reference`, byte count and SHA-256. The local helper `uploadArtifact(client,'reference',blob)` in [agent-client.mjs](agent-client.mjs) performs these steps. Each file entry contains `name` and exactly one of `text` or `transfer`. Keep file names distinct within each group and omit paths. This API accepts plain text. Unpack gzipped products first.

```json
{
  "mode":"forecast",
  "references":[{"name":"positions.oem","transfer":"<finished reference upload>"}],
  "aliases":"Research lab = LAB",
  "recovery":"none",
  "table":"checks"
}
```

Without `scenarios`, the worker analyzes the active project's orbits. For a frozen batch add `scenarios` containing local exported scenario JSON files with the same entry format. Upload scenario files as kind `project` using the write grant. The active scenario remains unchanged. Unmatched spacecraft appear in `issues`. Keep `summary.run.files` and the original files together for reproducibility. Paged metadata contains file identities and hashes, with raw uploaded contents retained locally.

| Forecast table | Interpretation |
| --- | --- |
| `summary` | One row per matched orbit with 1, 3 and 7 day errors in metres, number scored, gap count, overlap and missing start flags. |
| `checks` | One row per horizon, including the exact UTC sample, errors, file, reference flags and optional new post-gap forecast statistics. |
| `gaps` | Reference discontinuities, end-point errors, bridge error and optional recovery diagnostics. |
| `issues` | Unreadable products, missing references and spacecraft excluded by the replay solver. Inspect even after a completed job. |

Missing or ambiguous reference epochs and forecasts outside the available period remain null with an explicit reason. Check both `run.scored` and `run.issues`. The `fit25` and `end9` options request a separate post-gap initialization where supported by the native Advanced solver. The original forecast retains its score. Recovered-vehicle insertion remains a GUI action. Forecast jobs support cancellation and fresh execution. A partial solver state cannot be resumed.

## Validation

Run `node --test tests/automation-campaign.test.mjs` and `node tests/automation-campaign.browser.mjs`. The first exercises the schema, exact horizon selection, gaps, ambiguity and correction tables. The second uses the paired browser to solve, diagnose an unsuccessful design, refuse stale proposals, commit a successful solution, repeat the saved correction, upload a reference and compare active and imported forecast results.

The rendezvous case used an [existing independent Orekit 13.1.9.1 fixture](validation/inputs/mission-rendezvous.json). Delta-v differed by 8.4263 × 10⁻⁶ m/s, the largest impulse component by 1.7719 × 10⁻⁵ m/s and final mass by 2.7632 × 10⁻⁷ kg. Tolerances were 5 × 10⁻⁵ m/s and 2 × 10⁻⁶ kg. The saved solution reproduced delta-v exactly. The separate [closed-form circular orbit control](tests/campaign-case.mjs) applied deliberate 0, 125 and 500 m offsets at 1, 3 and 7 days. Maximum discrepancy was 7.51 × 10⁻⁸ m against a 10⁻⁴ m tolerance. This checks the scoring path. Real forecast accuracy depends on force models, initial conditions and observations.

See [browser evidence](output/Automation/campaign/campaign.json), [correction trace](output/Automation/campaign/search.csv) and [forecast scores](output/Automation/campaign/forecast.csv).
