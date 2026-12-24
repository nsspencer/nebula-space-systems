# Studio and automation inventory

Review the [workflow crosswalk](operation-matrix.csv) or load [inventory.json](inventory.json) for exact Studio paths, browser routes, scripts, scope and a proposed comparison per row. A row records the interface identified in source. The status does not certify a GUI run or numerical equivalence.

| Surface | Direct | Partial | Gap | Local UI |
| --- | ---: | ---: | ---: | ---: |
| menu | 89 | 0 | 0 | 11 |
| object | 19 | 0 | 0 | 0 |
| workflow | 63 | 0 | 0 | 2 |

Menu commands include contextual selection actions and toolbar aliases. Object rows inspect the Insert object dialog. Workflow rows identify deeper controls, so totals overlap across surfaces. Do not sum them into a percentage of application coverage.

- **direct** A dedicated public route exists for the stated operation. Functional equivalence still requires the specified comparison.
- **partial** Some inputs, results or substeps are accessible. A full workflow cannot be issued through the stated route.
- **gap** No dedicated browser-session route was identified. A headless function alone does not provide it.
- **ui** Operator-facing authorization, navigation or local interface behavior. These rows remain visible for review.

The browser column uses of_ names for session tools, bare verbs for v1 commands, kind: for insert specifications and op: for public Workbench component operations. A route is the closest entry point for the stated scope. The scripts column lists related exports of analysis.mjs for comparison only. Those helpers never authorize a remote calculation. Generic replayEdit is counted as a settings transfer, never as a solver.

## Gaps to investigate first

All listed mission operations have a public route within the scope shown. Check new dynamic controls and alternate paths first. The 11 local menu entries, pairing and Python approval stay with the operator.

## Scientific analysis and live controls

The tests in tests/science-workflow.test.mjs exercise the shared workflow through the browser command handler, including review, recovery and undo. tests/result-channel.test.mjs checks typed publication. sdk/test_science.py compares sample statistics with local NumPy. tests/agent-live.test.mjs and tests/panel-layout.test.mjs exercise panel authorization and placement. Inspect tests/science-studio.browser.mjs and tests/panel-layout.browser.mjs for the separate GUI comparisons.

## Drift and verification

The scan identified 54 session tools, 27 v1 actions, 19 insert kinds, 185 public Workbench operations and 26 worker modules. Literal button labels from 70 selected modules provide an additional change signal. Dynamic forms, conditional controls and workflows absent from these modules need manual review.

Run `node --test tests/operation-inventory.test.mjs` before refreshing. Compare changed interfaces with the affected rows. Update the assessment and tests in `validation/operation-inventory.mjs`, then run `node validation/operation-inventory.mjs --write` and rerun the tests. The command without --write prints the current counts and leaves files unchanged.

A workflow fixture names a nearby GUI test as a starting point. To close a workflow, run that GUI path and its paired-session counterpart on clean copies with the same epoch and input files. Record command documents, revisions, units, source hashes, selections, tolerances and differences. Exercise denial, stale writes, missing resources and job interruption where applicable. A pre-existing GUI test alone does not close a gap.
