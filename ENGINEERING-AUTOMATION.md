# Engineering campaigns in the paired browser

Use `of_analysis` on `@engineering` for the nominal mission telemetry. Use **`of_engineering`** for Studio’s Compare designs workflow, including paired uncertainty, gates, convergence and opening a selected design as a separate scenario. Both take their settings from the same saved mission. A Studio draft must be applied first. The local bridge transports commands and results. The paired browser creates the same worker request as Studio and executes the same seeded trials and ranking code.

## Configure a campaign

An agent needs read and run grants, plus write for edits and promotion. Checkpoints and exported artifacts require export. Read `of_catalog` with `{"section":"studyConfig"}`. For a new project, the engineering row contains scenario dates, spacecraft setup commands and a working `configureStudy` example. Run those commands in order with `of_commands`, preview first, then commit on the same revision.

Call `of_engineering` with `{"mode":"inspect","query":"battery","offset":0,"count":50}`. The result includes the saved study, trade choices, an example update command and paged scalar paths with types, reference values and inferred units. Follow `paths.next` until null. Omit the query to see all paths. The GUI keeps budget, gate, requirement and approval definitions common across designs. The API enforces the same restriction. Use the following command with the reference hardware example.

```json
{
  "action": "configureStudy",
  "domain": "engineering",
  "source": "@engineering",
  "mode": "update",
  "spec": {
    "study": {
      "seed": 713,
      "draws": 9,
      "sampler": "SHA-256",
      "parallelism": 1,
      "requireCompliance": true,
      "objective": "minBatteryPct",
      "direction": "maximize",
      "ranking": "mean",
      "alternatives": [
        {"enabled":true,"name":"Reinforced","path":"vehicle.battery.capacityWh","value":"240"},
        {"enabled":true,"name":"Reinforced","path":"qualification.mechanics.fasteners","value":"12"},
        {"enabled":true,"name":"Reinforced","path":"qualification.mechanics.sectionPerFastenerMm3","value":"180"}
      ],
      "uncertainties": [
        {"enabled":true,"path":"vehicle.battery.initialPct","distribution":"uniform","low":70,"high":85,"group":"","rho":0}
      ],
      "criteria": [
        {"metric":"minBatteryPct","operator":"atLeast","limit":65}
      ]
    }
  }
}
```

Group edits by giving them the same name. Alternative values are strings converted to the original scalar type by the engineering solver. A numeric uncertainty takes lower and upper bounds for uniform sampling, mean and standard deviation for normal sampling, and log mean and log standard deviation for lognormal sampling. Nonzero rho loads a shared normal factor for the group. Every design uses the same draw indices. For generated designs, set `search` to `grid` or `Latin hypercube`, set `designBudget` and grid `levels`, and supply numeric `variables` rows with `enabled`, `path`, `low`, `high`. Keep uncertainty and variable paths distinct.

## Run, resume and inspect

1. Send `{"mode":"estimate"}`. The response includes design count, draw count, evaluations, a summary storage estimate, the experiment recipe and a SHA-256 fingerprint of the worker inputs. Allow additional space for workers, ranking fields, page indexes and stored evidence.
2. Send `{"mode":"run"}`, optionally with a primary `table` and positive integer `pauseAfter`. Poll `of_job` with the returned ID. Use `action:"pause"` during trials or `action:"cancel"` to abort. A paused job retains completed trials only. In-flight trials restart at their original seeded draw indices.
3. Resume in the same session with `{"mode":"resume","job":"…"}`. For portable recovery call `{"mode":"checkpoint","job":"…"}` while paused, download the transfer using `downloadArtifact` from `agent-client.mjs` and save the original project. Upload the checkpoint with `uploadArtifact(client,"checkpoint",bytes)` and call `{"mode":"resume","transfer":"…"}` with the exact matching inputs. The digest detects corruption. It cannot authenticate a malicious producer. Use trusted local checkpoints. A new `pauseAfter` counts additional trials.
4. Read `of_results` for the completed job. To open another table send `{"mode":"table","job":"…","table":"paired"}` with the **original completed campaign ID**, then poll and page that new job. Tables are `summary`, `trials`, `gates`, `sensitivity`, `convergence`, `paired` and `designs`. The designs table shows nominal parameter values, while trials include sampled uncertainties. Gate units vary per row. Preserve their `units` column. `passPct` uses the selected criteria and compliance switch. Always inspect `status`, `feasible`, `engineeringPassPct` and the detailed gates separately.
5. Export pages through `of_export`. Preserve the run metadata, project and checkpoint if applicable. Results retain their original revision and can be read after edits. An edited worker input makes prior studies stale for promotion and resume.

## Open a candidate safely

Call `of_engineering` with `{"mode":"preview","revision":"…","job":"…","design":"Reinforced"}`. Inspect the parameter deltas, score, warning and proposed name. Only the latest preview for that campaign is valid. Promotion requires explicit write access, the same revision, job, exact design name and matching token. Send those fields with `mode:"promote"`. The browser reconstructs the candidate from the saved engineering model, opens a new scenario without prior runs or reports and consumes the token. `of_history` with `direction:"undo"` restores the source. Like Studio, an analyst can open an unsuccessful candidate to diagnose it.

## Working memory and checkpoint compatibility

During an `of_engineering` campaign the browser encodes each worker result before dispatching the next trial. It groups evidence into immutable Blob pages of up to 64 records or 512 KiB. An oversized record gets a page of its own. On completion the browser reads the pages in original draw order, writes separate trial and verification pages and releases processed entries. Pauses save only completed indices. A resumed job shares immutable evidence with the paused original. File recovery reads 64 KiB blocks and accepts the original single-line `orbital-field/engineering-checkpoint/1` JSON. The state digest covers the same canonical JSON as before.

Inspect `of_results.summary.run.paging` for the page limits and the `raw`, `trials` and `gates` counters. Each reports rows, total bytes, page count, largest serialized record and peak rows and bytes per page. `rankingBytes` counts serialized ranking fields used for exact sorting, paired statistics and sensitivity. The counters measure encoded payload sizes. Browser heap and disk use depend on the runtime. The rank records, page indexes and total stored evidence still grow with trial count. The ordinary Studio comparison path retains its existing in-memory behavior.

## Reproduction and limits

Run `node --test tests/engineering-pages.test.mjs tests/engineering-batch.test.mjs tests/automation-engineering.test.mjs` and `node tests/automation-engineering.browser.mjs`. The browser test interrupts a campaign, compares all seven tables and column definitions across uninterrupted, file-resumed and session-resumed runs, checks damaged and stale inputs and verifies promotion and undo. Evidence is in [engineering.json](output/Automation/engineering/engineering.json) and [trials.csv](output/Automation/engineering/trials.csv).

The page test replays two native worker results at 2,048 trial indices to exercise 22,528 gate rows. It measured 14,994,148 bytes of raw records and 650,225 bytes of ranking fields. The largest raw, trial and verification pages were 468,657, 190,707 and 27,327 bytes respectively. This checks storage behavior through repeated inputs. The separate nine-draw test compares all seven output tables to native calculations, including a failed draw and a late-appearing channel.

The example changes only the stated model parameters. It does not infer new mass, cost or coupled hardware properties from a different battery or mount. The reference case failed the mounting stress gate in all nine draws. The revised case passed all nine, with an approximately 70.1% lower bound on its two-sided 95% Wilson interval. This checks API behavior and reproducibility on a ten-minute synthetic scenario. It does not qualify a spacecraft or independently validate the underlying physics.
