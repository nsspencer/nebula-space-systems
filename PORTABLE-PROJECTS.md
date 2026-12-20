# Portable projects

In Analysis, choose **Scenario → Files → Preview portable project**. Preview the scope, number of locations, checkpoint status, actual file bytes and expanded payload before downloading. Use **Open portable project** in the scenario chooser on another device. The index preview checks the file length and advertised chunks. **Verify & open copy** verifies content and creates a new scenario ID. Save the copy to keep it locally.

Both JSON and .ofp default to orbit-only. Scenario and spacecraft names, elements, orbit inputs and force settings may disclose mission information. The default omits locations, sampled trajectories, derived analysis, private data and views. Review names before sharing. Including private data exports the full workspace with embedded environmental data, settings and frozen results. Neither format encrypts files. Only open files from trusted sources. Checksums detect corruption and cannot authenticate an author.

When a compatible study is present, opt into checkpoint export and restore separately. Restore validates the study against the current inputs and solver schema. It does not certify externally computed result values. The copy can be opened without a checkpoint. Local drafts, browser preferences, external reference sets, tiles and live feeds remain separate. Expanding a project and rebuilding the graph still requires RAM and saving requires sufficient browser storage. A storage failure aborts the combined project and directory transaction. Retain a separate file backup.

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

The GUI runs the codec in a local worker. Cancel ends the worker before opening the project. SHA-256 uses Web Crypto or the bundled local implementation on plain HTTP. The OFP1 file has four ASCII magic bytes, a big-endian uint32 index length, 64 ASCII hex bytes for the index digest, the UTF-8 JSON index and unique binary chunks in index order. Each chunk is at most 1 MiB. Ephemeris rows use seven little-endian float64 values in UTC milliseconds, km and km/s. Force inputs and station environments are independent streams. Other data uses UTF-8 JSON with paged long arrays. The expanded size counts encoded payload bytes. Browser heap usage can be much larger.

## Verification

Run `node --test tests/portable-project.test.mjs` and `node tests/portable-project.browser.mjs`. The browser exercise uses a random 26 MiB payload in a base64 report attachment to avoid artificially high deduplication. It compares the decoded field's SHA-256 in a second clean context, checks public omission, catches corruption and truncation and injects quota and interruption failures during an overwrite. See output/Portable/result.json. The separate state-vector case verifies page ordering, exact equality, and chunk reuse across a name edit. These are correctness checks, not capacity guarantees.
