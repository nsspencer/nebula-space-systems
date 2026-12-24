# Science dependencies

The Studio Dependencies tab and `of_custom` graph command show the same dependency-to-consumer graph. Graph inspection reads saved definitions, Workbench metadata and run identities. It never launches a solver, runs a script, changes a link or supplies consent. The command handler may also recheck saved validation cells, which is separate from numerical recomputation.

```json
{"mode":"graph","focus":"analysis:load"}
```

Select a node to see its direct inputs, consumers, downstream effects and stale paths. A stale live channel requires an explicit refresh. Review the source and input changes before approving a Python run. A frozen quantity keeps its saved values when the original analysis changes. Use a frozen copy for a deliberately historical or disconnected input. The state of the original run remains visible independently.

## Reading the graph

| Prefix | Meaning |
| --- | --- |
| `analysis:`, `dataset:` | Custom definition and named input |
| `wb:` | Workbench objects, including native platforms, formulas, conditions, channels, reports, coverage and grids |
| `solver:`, `clock:` | Native study definitions and PNT clocks |
| `plan:`, `study:` | Saved study recipe and frozen study evidence |
| `run:`, `snapshot:`, `frozen:` | Saved execution, immutable input file or frozen report |
| `display:`, `view:`, `tab:`, `plot:`, `timeline:`, `scene:`, `workspace:` | Viewer, result presentation, desk document, exploration, timeline lane, camera scene or saved workspace |

- `edges` go from `from` to `to`. A formula using the same quantity twice has separate input roles and one scheduling dependency. An output edge also identifies the source port. A live Workbench node has `link` metadata binding the exact retained run, output, column and sampling settings.
- `order` lists resolvable IDs with inputs before consumers. `cycles` contains closed path witnesses. A cyclic path and its dependents have no valid topological order. Mixed cycles are checked on scenario validation before a live link can be committed.
- `effects` gives a shortest path from the focus to each downstream object in `affected` order. It describes what could be affected by an input edit. It is not a request to recompute every consumer. Actual reuse requires matching content, contracts, parameters, environment and Workbench request identity. Changing a result style creates no reverse computational edge.
- `stale` gives an explanation and path for each node requiring attention. `blockers` filters these to the selected branch. `refresh` contains stale live channels in process order across the graph. A node can have current numerical data and a blocked validation policy at the same time.
- `current` on a native object means its dependency definition is usable. `frozen` means saved evidence, `uncomputed` means no saved numerical result, `stale` marks changed dependencies, `unavailable` marks missing or invalid sources, and `cycle` identifies a loop. Graph display never certifies scientific accuracy.

The graph projects saved definitions and static bindings. It cannot infer arbitrary logic inside Python or transient unsaved dashboard edits. Selection-dependent visualization variables resolve at view time. If Workbench validation rejects a proposed edit, the graph uses the raw structural references to expose missing inputs and cycles, with a `warning` indicating that the complete native graph could not be built. This fallback authorizes no calculation.

## Regression

```powershell
node --max-old-space-size=192 --test --test-concurrency=1 tests/science-graph.test.mjs
```

The suite traces a retained power calculation through named formula arguments, a threshold, report, derived analysis and viewer. It tests a changed dataset, disconnected publication, historical evidence, mixed cycles in valid and invalid drafts, missing sources, native study inputs and coverage. Graph building uses no Python execution.
