# Portable projects

In Analysis, choose **Scenario → Files → Preview portable project**. Preview the scope, number of locations, checkpoint status, actual file bytes and expanded payload before downloading. Use **Open portable project** in the scenario chooser on another device. The index preview checks the file length and advertised chunks. **Verify & open copy** verifies content and creates a new scenario ID. Save the copy to keep it locally.

Both JSON and .ofp default to orbit-only. Scenario and spacecraft names, elements, orbit inputs and force settings may disclose mission information. The default omits locations, sampled trajectories, derived analysis, private data and views. Review names before sharing. Including private data exports the full workspace with embedded environmental data, settings and frozen results. Neither format encrypts files. Only open files from trusted sources. Checksums detect corruption and cannot authenticate an author.

When a compatible study is present, opt into checkpoint export and restore separately. Restore validates the study against the current inputs and solver schema. It does not certify externally computed result values. The copy can be opened without a checkpoint. Local drafts, browser preferences, external reference sets, tiles and live feeds remain separate. Expanding a project and rebuilding the graph still requires RAM and saving requires sufficient browser storage. A storage failure aborts the combined project and directory transaction. Retain a separate file backup.

## Sharing scientific analyses

| Goal | Action in Scenario → Files | Contents |
| --- | --- | --- |
| Share an orbit | Leave **Include locations, study data and views** off | No Custom Analysis data |
| Share selected results | **Share selected results…** after saving a run, check individual outputs and review the numbered names | The chosen output datasets in a blank project |
| Preserve a study for review and reruns | Enable **Include locations, study data and views** and choose **Preview portable project…** | Entire project with definitions, historical source, data, parameters, seeds, runtime locks, hashes, diagnostics and saved views |

Results-only export creates **Result 1**, **Result 2** and so on in the order shown. Open Custom Analysis in the new copy to inspect or reuse them. This path keeps valid values (including text), field IDs, units, frames, clock and epoch, shape and cell quality. Review these for sensitive information before sharing. The writer replaces excluded and missing measurements with nulls, even when the original archive contained raw samples behind the flags. It omits axis annotations, provenance, source, run IDs, other outputs, inputs, views, mission objects and checkpoints. Shared datasets carry no independent validation claim.

Coordinate axes are omitted by default. To preserve a grid, select the output, check **Include coordinate axes** under it and review the ranges and text samples before downloading. This shares every axis ID, type, unit, optional frame and coordinate value for that output, including locations or times at masked cells. A preview shows just the first and last text samples, truncated for long strings. Inspect all text coordinates in the source before sharing. Coordinates already present as ordinary output columns follow the same rules as other cells. The archive declares `coordinates: true` when axes are present. Readers verify the declaration and reject unexpected annotations.

Opening a full project reads saved results without executing code. The recipient can review the source and inputs and decide whether to authorize a new run. Execution permissions and Python binaries stay outside the project. A rerun needs a compatible local runtime and packages. If they are unavailable, the archived values remain readable. Full scenario JSON and full `.ofstudio.json` library revisions also retain the complete scientific workspace, with binary pages encoded in base64. Use `.ofp` for separate binary chunks and results-only sharing.

## Scripting

```js
import {packProject, inspectProject, unpackProject} from './portable-project.mjs';
import {checkpoint, restoreCheckpoint} from './studio-jobs.mjs';
const state = await checkpoint(project);
const {blob} = await packProject(project, {
  includePrivate: true,
  checkpoint: state?.signature ? state : undefined,
  progress: ({section,bytes}) => console.log(section,bytes)
});
const {manifest} = await inspectProject(blob);
const copy = await unpackProject(blob,{expectedBytes:manifest.expandedBytes});
if (copy.checkpoint) await restoreCheckpoint(copy.project,copy.checkpoint);
```

For selected results, use saved run and port IDs. An empty or invalid selection fails. The results option excludes private mode and checkpoints.

```js
const selection = [{run: savedRun.id, output: savedRun.outputs[0].id}];
const file = await packProject(project, {results: selection});
// MCP / WebMCP with run and export scopes
const request = {action: 'pack', results: selection}; // of_portable
```

To share coordinate axes through MCP or WebMCP, first call `of_portable` with `{action: 'previewResults', results: [{run, output, includeAxes: true}]}`. Review the counts, ranges, text samples, units and frames. If approved, call `of_portable` with `{action: 'pack', results, previewSha256}` using the identical ordered selection and digest from the latest preview in this session. The digest binds the complete selected files, including interior coordinates. A changed selection or file requires a new preview. Both calls require run and export grants.

Custom Analysis archives use `science.files` for descriptors and `scienceData.<file digest>` for ordered binary pages. Each page fits one chunk. Equal payloads share the same chunk even when they belong to different runs. Verification checks the stream owner, order, page lengths and SHA-256, the decoded content and the run evidence. The results-only reader additionally checks that the project is blank and that the files match the restricted export format. See [Scientific datasets](docs/SCIENCE-DATA.md) for the typed row format.

The GUI runs the codec in a local worker. Cancel ends the worker before opening the project. SHA-256 uses Web Crypto or the bundled local implementation on plain HTTP. The OFP1 file has four ASCII magic bytes, a big-endian uint32 index length, 64 ASCII hex bytes for the index digest, the UTF-8 JSON index and unique binary chunks in index order. Each chunk is at most 1 MiB. Ephemeris rows use seven little-endian float64 values in UTC milliseconds, km and km/s. Force inputs and station environments are independent streams. Other data uses UTF-8 JSON with paged long arrays. The expanded size counts encoded payload bytes. Browser heap usage can be much larger.

## Verification

The GUI and automation paths use Studio’s device memory allowance for admission. The maximum encoded science payload is one fifth of the allowance to leave headroom for queued input, temporary rows, base64 and output chunks. The maximum index is one twelfth of the allowance. These checks count each expanded scientific page, including duplicates. They estimate resource use without guaranteeing a hard upper bound on browser memory. If a file exceeds the allowance, share fewer outputs or increase the memory setting on a machine with sufficient resources. Browser storage quotas still apply when saving a copy. The standalone codec accepts `maxIndexBytes` and `maxScienceBytes` explicitly.

Run `node --test tests/science-data.test.mjs tests/science-portable.test.mjs` to check page identity, projected data and quality, reproducible snapshots, redaction, corrupted streams and export authorization.

Run `node --test tests/portable-project.test.mjs` and `node tests/portable-project.browser.mjs`. The browser exercise uses a random 26 MiB payload in a base64 report attachment to avoid artificially high deduplication. It compares the decoded field's SHA-256 in a second clean context, checks public omission, catches corruption and truncation and injects quota and interruption failures during an overwrite. See output/Portable/result.json. The separate state-vector case verifies page ordering, exact equality, and chunk reuse across a name edit. These are correctness checks, not capacity guarantees.
