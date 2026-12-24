# Planning and reviewing custom analyses

In Studio, open **Custom analysis → Plan**. Select a definition and inspect dependencies and resource estimates. Choose an individual property by path, preview it, then commit or add it to a batch. The batch editor accepts the same ordered JSON changes as the browser command. A newer scenario revision invalidates the preview. Undo reverses an entire committed batch.

For example, use these edits with `of_custom` in a paired project.

```json
{
  "mode": "plan",
  "id": "angle",
  "edits": [
    {"mode":"capture","id":"raw","dataset":{"version":1,"columns":[{"id":"bearing","unit":"deg"}],"rows":[[10],[20],[30]]}},
    {"mode":"define","definition":{"version":1,"id":"angle","name":"Calibration","engine":"transform","inputs":[{"id":"data","dataset":"raw"}],"spec":{"version":1,"derive":[{"id":"value","unit":"deg","refs":{"v":"bearing"},"formula":"2*v"}]},"outputs":[{"id":"history"}]}},
    {"mode":"patch","id":"angle","changes":[{"op":"set","path":"spec.derive.value.formula","value":"v+2"}]}
  ]
}
```

Read `plan.valid`, `plan.issues`, the ordered `steps`, `dependencies`, `affected` and each step's `estimate`. Incomplete estimates flag inputs that still need computation. Validation checks edits and contracts without invoking an interpreter. It cannot prove the program succeeds. A Python run always needs local permission when a script executes. Never send approval fields.

To apply a reviewed plan, call `of_custom` with mode `batch`, the same edits, `revision` equal to the preview revision and `commit:true`. Omit the target id. Preview a batch with commit omitted when the changes don't have a single target. Each nested edit must be valid in order. Use capture of inline data, define, patch, style, remove, link or detach. A patch addresses a saved definition by id. Each change has a dotted path and operation set (include value) or remove (omit value). Array segments accept a zero-based index or stable item ID. For a conflict, reread and preview the intended changes at the new revision.

Use `run` with id `angle`, then `of_wait` and `retain`. Inspect the new run's history in Results. A summary of column `value` returns mean 22. Summary and compare in Results use the same `of_custom` commands as the SDK.

```json
{"mode":"summary","runId":"RUN","output":"history","columns":["value"]}
```

```json
{"mode":"compare","runId":"RUN","output":"history","otherRunId":"LATER","otherOutput":"history","columns":["value"]}
```

Use `id` or `otherId` for saved datasets instead of a run and output. Comparisons subtract first from second. They reject incompatible coordinates, sample times, units or frames. Change counts, paired coverage, excluded and missing counts expose where values could be compared. Align different grids explicitly before comparing. Saved evidence remains accessible for historical inputs. Recheck its current status before use.

## Reproducing the local benchmark

Run `node tests/science-automation.browser.mjs` on the Windows development machine with the existing graphics guard. It pairs Studio over stdio MCP on loopback. It alternates six fresh scenarios, times only the five-edit setup, then compares definitions, a known mean of 28 and paired raw angles with zero RMS error. Bytes cover serialized logical requests and replies, excluding transport framing and pairing. Results depend on machine, browser and workload.
