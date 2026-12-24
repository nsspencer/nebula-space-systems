# Nebula Space Systems SDKs

Use Python 3.10+ in a notebook or Node 22.18+ with TypeScript. Both clients speak MCP over stdio. Calculations stay inside Studio workers. No SDK implements its own orbital models. Use a trusted checkout. Interactive pairing starts a dedicated local bridge. It cannot attach to a Codex process or inherit another application's permission grants.

## Connect an interactive Studio workspace

Open [AI session](https://www.nebulaspacesystems.com/?mode=analysis&tool=agent) on the same computer. From the checkout, run `cd sdk` for Python imports or install with `python -m pip install -e ./sdk` from the repo root. A wheel installed outside the checkout needs `NEBULA_HOME` pointing at the repo or `Session(bridge=".../nebula-mcp.mjs")` for a standalone bridge. Both SDKs accept an explicit `origin` such as `http://127.0.0.1:4173` for a local app.

```python
from nebula import Session

with Session() as studio:
    pair = studio.pairing()
    # Show only in a private local terminal. Never log codes.
    print(pair["origin"], pair["port"], pair["code"])
    status = studio.wait_connected()
    print(status["data"]["scenario"])
    print(studio.call("of_catalog", section="commands", query="insert")["data"])
    input("Open a copy in Studio before ending the session. Press Enter to disconnect. ")
```

In Studio choose the empty scenario or a private copy, grant only required scopes, and connect. Review and save results before closing. `Session.open()` from `sdk/index.mts` provides the same interaction via `pairing()` and `waitConnected()`. Always `close()` in a TypeScript finally block.

## Run an unattended study

Run `npm ci` and `npm run build:static` from the checkout with `ORBIT_FEED_ORIGIN` unset before first use. Rebuild after code changes. Startup checks the staged app modules and computation kernels against the checkout, then checks Studio's advertised schemas against the bridge. An outdated build stops the session. Use a trusted local build directory and avoid rebuilding during an active run.

Chrome or Edge must be installed. Set `CHROME_PATH` if necessary. Windows also requires Python on PATH for the existing process-tree memory guard. Only one managed browser at a time on Windows. The headless service uses the same memory limits as GUI tests, with a lifetime tied to the stdio client. Non-Windows hosts lack Windows Job Objects.

Start from [Python](smoke.py) or [TypeScript](smoke.mts). Run `python -B sdk/smoke.py` and `node sdk/smoke.mts` separately at the repo root. Both build a synthetic one-hour spacecraft and site scenario through a private Studio tab, preview and commit edits, check stale revisions, run a report, verify pagination, freeze the result, pack a full project and restore it through the browser. No operator clicks or model credentials required. The temporary profile vanishes at close. Each invocation uses new ports and a fresh empty scenario.

To retain the mission from `smoke.py`, save the verified in-memory archive with `Path("mission.ofp").write_bytes(file.getvalue())` (import Path from pathlib). In `smoke.mts` write `Buffer.concat(chunks)` to an .ofp file after pack resolves. Import the package into Studio for review. For large outputs pass a staging file to `session.pack` or a streaming sink to `session.pack` in TypeScript, then publish only after successful verification. The default portable export excludes private data. Explicit full exports may include sensitive inputs. Freeze relevant results with `of_reports` before packing. Set `checkpoint` on a private pack to include a resumable study checkpoint when available. Temporary handles, arbitrary running jobs and bridge secrets are outside the package.

To use any local MCP host, configure the command as `node /absolute/path/to/sdk/headless.mjs --grants read,write,run,export`. This opts into the listed permissions only in the private disposable tab. Default is read only. Do not grant private access to an untrusted agent. Browser requests are restricted to the loopback static app and its paired transport. Use saved data for inputs that would require external services. No new public endpoint, credentials or billable service is required.

## API

- `tools()` returns current schemas. `resources()` and `resource(uri)` read documentation on supporting bridges. `call("of_name", ...)` in Python and `call("of_name", args, options)` in TypeScript cover the complete registered surface. Success returns a revision and data. On failure inspect `NebulaError.code`, `.detail` and `.revision`.
- `preview(document, revision)` retains a private copy of the reviewed commands. Inspect `.review` and invoke `.commit()` to apply to the same revision. Re-inspect on STALE. Optional request_key in Python or requestKey in TypeScript forwards a request identifier to compatible servers. Never blindly retry an interrupted edit.
- `run(request)` returns the job handle. `wait(job)` follows progress through of_wait or polls older deployments. A Python timeout or TypeScript AbortSignal stops waiting. Cancel work explicitly with of_job action cancel. Keep progress callbacks brief and avoid re-entering the synchronous Python session.
- `pages(job, count)` yields pages with summary, units, quality and provenance. `rows(job, count)` yields rows. Use async iteration in TypeScript. Python `dataframe(job)` optionally imports pandas and materializes all rows. Use pages for large studies. In notebooks pass the resulting frame to local SciPy/NumPy analysis and use of_design with a typed dataset to bring values back into Studio.
- `upload`, `download`, `pack` and `restore` use chunked transfers with SHA-256 verification. Use of_transfer action drop after custom transfers. Helpers for portable projects release handles automatically.

To share just one saved Custom Analysis output, pass the run ID and output port ID to `studio.pack(sink, results=[{"run": run_id, "output": output_id}])` in Python or `await studio.pack(sink, {results: [{run: runId, output: outputId}]})` in TypeScript. Results-only archives contain the selected values, field IDs, units, frames, timestamps and quality flags. Inspect the fields for sensitive information before sharing. Omit private mode and checkpoint options. For reruns, use full mode with `include_private=True` or `{includePrivate:true}`. This includes scripts, inputs and historical runs. See [portable projects](../PORTABLE-PROJECTS.md).

The [scientific analysis guide](../docs/EXTERNAL-SCIENCE.md) covers `custom`, reviewed edits with `preview_custom` or `previewCustom`, and `custom_job` or `customJob` for typed jobs. It includes an optional local Python example with one-time terminal approval.

## Plan, review and compare a scientific analysis

Use these helpers from an already connected session. Studio evaluates the dependency graph, validates designs, computes statistics and runs the calculations. The SDK transports requests and preserves the revision for operator review. Read helpers return the complete reply. Check `data.plan.valid` and `data.plan.issues` even on a successful planning request.

| Python | TypeScript | Purpose |
| --- | --- | --- |
| `custom_graph(focus)` | `customGraph(focus)` | Trace affected objects, stale inputs and refresh order. Omit the focus for the entire graph. Example node IDs include `analysis:screen`, `dataset:survey` and `wb:altitude`. |
| `estimate_custom(id, ...)` | `estimateCustom(id, options)` | Inspect the resource estimate for a saved definition before starting a job. Unresolved inputs can leave the estimate incomplete. |
| `plan_custom(id, ...)` | `planCustom(id, options)` | Check proposed edits, dependencies, approval needs and projected resource use without applying edits or running scripts. |
| `preview_patch(id, changes, revision)` | `previewPatch(id, changes, revision)` | Stage updates to a single definition. A path can use a named array item or a zero-based index, such as `parameters.gain.value` or `parameters.0.value`. Use `set` with a value or `remove` without one. |
| `preview_batch(edits, revision)` | `previewBatch(edits, revision)` | Stage ordered edits in one atomic project change. Supported edits include capture, define, patch, style, remove, link and detach. Use an inline dataset for capture in a batch. |
| `summarize_custom(ref, ...)` | `summarizeCustom(ref, options)` | Read column statistics, valid, missing and excluded counts and the source identity. |
| `compare_custom(left, right, ...)` | `compareCustom(left, right, options)` | Read paired differences, bias, MAE, RMSE, worst rows and quality changes. Differences are right minus left. |
| `custom_storage()` | `customStorage()` | Inspect local storage and available checkpoints. Use a reviewed `purge` edit to remove an unwanted checkpoint. |
| `resume_custom(checkpoint_id)` | `resumeCustom(checkpointId)` | Start a job from a compatible checkpoint. Browser Python requests fresh human approval. |
| `refresh_custom(link_id)` | `refreshCustom(linkId)` | Start a job to refresh a live Workbench quantity, using its bare ID. Review and retain the result to apply the update. |

For a saved analysis named `screen`, inspect a proposed change to its `floor` parameter. This Python example stops at the review step.

```python
changes = [{"op": "set", "path": "parameters.floor.value", "value": 0}]
edits = [{"mode": "patch", "id": "screen", "changes": changes}]
reply = studio.plan_custom("screen", edits=edits)
plan = reply["data"]["plan"]
if not plan["valid"]:
    raise ValueError(plan["issues"])
review = studio.preview_batch(edits, reply["revision"])
print(review.review["data"]["preview"])
```

The equivalent TypeScript code uses the exported edit type.

```ts
import type {CustomBatchEdit} from './index.mts';
const edits: CustomBatchEdit[] = [{
  mode: 'patch', id: 'screen',
  changes: [{op: 'set', path: 'parameters.floor.value', value: 0}]
}];
const reply = await studio.planCustom('screen', {edits});
if (!reply.data.plan.valid) throw Error(JSON.stringify(reply.data.plan.issues));
const review = await studio.previewBatch(edits, reply.revision);
console.log(review.review.data.preview);
```

After checking the preview, invoke `review.commit()` in Python or `await review.commit()` in TypeScript. The commit sends the frozen edits against the reviewed revision. On `STALE`, review the latest inputs and plan again. For invalid edits, inspect `NebulaError.path`, `.hint`, `.code`, `.detail` and `.revision`. Nested issue paths such as `edits[1].changes[0]` identify the failing operation.

Start a run with `studio.custom_job("run", id="screen")` or `await studio.customJob({mode:"run", id:"screen"})`. Use `wait` and `pages` for inspection, then preview a `retain` edit with the job ID before committing. To select a saved study for the estimate or plan, pass `use_default_study=True` in Python or `{useDefaultStudy:true}` in TypeScript. Raw MCP calls, including Python's `custom_job`, use the field `useDefaultStudy`. To supply a new study instead, pass `study` with the desired [design and solver controls](../docs/SCIENCE-OPTIMIZE.md).

For a retained output, pass its **run ID** as a string. For a captured dataset, pass an object containing only its `id`. For example, `studio.compare_custom(run_id, {"id":"survey"}, output="data", columns=["x"])` compares a retained port against a dataset. In TypeScript use `await studio.compareCustom(runId, {id:"survey"}, {output:"data", columns:["x"]})`. The result is in `data.comparison`. Supply `other_output` or `otherOutput` if the right side is another run with a particular port. Inspect both source digests and their current or historical status. Comparisons require aligned kinds, shapes, axes, times, units and frames. Studio reports mismatches instead of silently resampling values.

## Notebook verification

For a small notebook example, open [notebook.py](notebook.py) as cells after building static Studio and installing pandas and NumPy in your Python environment. Run `python -B sdk/notebook.py` for the equivalent check from the repository. This computes the report and percentiles in the private browser, uses column IDs in the dataframe and checks the percentiles locally with NumPy. Source metadata and sparse quality flags are in `frame.attrs["nebula"]`. Inspect the flags before computing statistics. Use a paged reader when the result may exceed local memory.

## Maintenance

Run `python -B sdk/test_science.py ScienceTests.test_analysis_plan_atomic_patch_summary_and_reference` for a small browser-free integration test through the real Studio command handler and worker. It verifies atomic changes, rollback, original revisions, dependency impact, typed execution and an exact match against a captured reference.

Run `node --test sdk/test.mts sdk/preflight.test.mjs` and `python -B sdk/test.py` for transport, build, network and permission checks without starting a browser. Install the optional validation cache in [BRIDGE.md](../BRIDGE.md) to run `node sdk/validate.mjs` for the MCP response contracts. Setting `NEBULA_VERIFY_SCHEMA=yes` enables the same checks for every tool reply received by the shared browser test fixture. Tests that do not need graphics can also set `NEBULA_TEST_AGENT_ONLY=yes` to use the lightweight Studio tab. Keep guarded browser tests sequential.

`node sdk/generate.mjs` regenerates TypeScript declarations from the browser registry. `node sdk/generate.mjs --check` detects drift. With TypeScript 5.9 and @types/node 22 available locally, run `tsc --noEmit --target es2022 --module nodenext --strict --allowJs --allowImportingTsExtensions sdk/index.mts sdk/smoke.mts`. Node 22.18 can run the source .mts files directly without this compiler.
