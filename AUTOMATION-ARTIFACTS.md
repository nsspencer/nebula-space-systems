# Portable missions, scenario templates and trajectory files

Use the [paired local MCP client](BRIDGE.md) and [verified transfers](AUTOMATION-TRANSFER.md). All three tools operate on the paired browser session. They cannot enumerate the user's project library, personal templates or host files. Heavy packaging, validation and trajectory work runs in browser workers. The transport only moves requests, responses and byte ranges.

## Choose the artifact

| Goal | Operation | Data carried |
| --- | --- | --- |
| Save, branch and revisit named designs | `of_portable` with `save`, `copy`, `versions` and `reopen` | Full session versions, including scenario preferences. Export a version before disconnecting. |
| Exchange a [Studio library file](PROJECT-LIBRARY.md) | `of_portable` with `exportVersion` or `importVersion` | A single `.ofstudio.json` version. Downloads default to orbit-only. |
| Reopen a mission elsewhere, including sampled paths | `of_portable` with `action:"pack"` and `private:true` | Full OFP1 project with embedded data and deduplicated binary chunks. A matching study checkpoint is optional. |
| Share a limited project | `of_portable` with `action:"pack"` | Orbit-only archive. Names, orbit definitions and force settings remain visible. Private locations, sampled ephemerides, views and analyses are omitted. |
| Make independent designs from a common baseline | `of_templates` with `action:"save"` followed by `instantiate` | A named, session-local scenario snapshot using Studio's template format. |
| Exchange one spacecraft trajectory | `of_arc` with `format:"OEM"` or `"CZML"` | UTC state vectors, frame assumptions, source digest and run revision. |

**Privacy.** OFP1 files and project JSON are unencrypted. A full archive may contain private targets, measurements, weather, study rows, environment settings and camera views. Live feeds, map tiles, external reference datasets, the browser's template library, drafts and unrelated analysis jobs stay separate. Package only data you intend to share with your paired client.

## Example client

Use these helpers with a connected `client` returned by `openAutomation`. The caller owns the input Blob and staging sink. The helper makes no filesystem or network requests beyond the authenticated local bridge.

```js
import {uploadArtifact, downloadArtifact} from './agent-client.mjs';

async function call(name, args = {}) {
  const reply = await client.call(name, args);
  if (!reply.ok) throw Object.assign(Error(reply.error.message), reply.error);
  return reply;
}

async function saveArtifact(descriptor, writeStagedBytes) {
  const transfer = descriptor.transfer;
  try {
    return await downloadArtifact(client, descriptor, writeStagedBytes);
  } finally {
    await call('of_transfer', {action:'drop', transfer});
  }
}
```

Publish staged bytes only after the helper resolves. Keep the verified file SHA-256 alongside the artifact. Local digests detect corruption but cannot authenticate a sender.

### Save and reopen Studio versions

Studio's **Save** and **Save a copy** have counterparts in the paired workspace. **Session saves disappear when the session ends.** To keep a version, download it or ask the operator to use **Open copy in Studio → Save**. Only the operator can open or modify the browser's personal library and choose a local folder.

The following calls use the helpers above. The baseline keeps all project inputs. The copy gets a new project ID and becomes active. Leaving out `scenarioName` adds the word “copy” to the project name.

```js
const version = options => call('of_portable', options);
const current = await call('of_status');
const baseline = await version({
  action:'save', label:'Reference', revision:current.revision
});
const branch = await version({
  action:'copy', label:'Trial 1', scenarioName:'Short cadence',
  revision:baseline.revision
});
const document = {version:1, commands:[
  {action:'scenario', spec:{mask:12.5}},
  {action:'configureWorkspace', spec:{
    timeScale:'GPS', units:{angle:'rad',distance:'m',speed:'m/s'},
    calculation:{stepSeconds:15,eventStep:5,inputFrame:'GCRF',boundaryTolerance:0.003}
  }}
]};
const preview = await call('of_commands', {mode:'preview', revision:branch.revision, document});
console.log(preview.data.changes);
// After reviewing the proposed settings
const applied = await call('of_commands', {mode:'commit', revision:branch.revision, document});
const trial = await version({action:'save', label:'Trial 2', revision:applied.revision});
const versionId = baseline.data.version.versionId;
const reopened = await version({action:'reopen', versionId, revision:trial.revision});
console.log(reopened.data.scenario, trial.data.version.preferences);
```

- Use the `scenario` command for name, start, end, epoch, current time and elevation mask in degrees. Supply times as UTC Unix milliseconds even when the display uses a different input time scale. The `workspace` inspection command shows stored settings. `configureWorkspace` replaces each supplied preferences group. Copy any fields you want to retain, including an advanced spacecraft’s `environmentId` when applicable. Existing reports keep their original cadence.
- `save`, `copy`, `reopen`, `importVersion` and `removeVersion` require **write** and the current scenario `revision`. Only `copy` and `reopen` switch the active project and advance its revision. Each reopen creates a fresh project ID. Undo and redo affect the active project. Saved files stay frozen.
- `versions` returns pages in insertion order with optional `offset`, `count` and exact `label` filter. Labels may repeat. Select a file by `versionId`. Each row includes its parent version ID, creation time, scope, file size, file SHA-256, scenario bounds and object counts. Full workspace rows include effective calculation, unit and time-scale preferences. A new save records the previous save or reopened version as its parent.
- To discard a session version use `{action:'removeVersion',versionId,revision}`. This leaves opened projects, descendants, downloaded files and separately issued transfer handles intact. Drop unused transfers with `of_transfer`.

### Exchange versions with the Project library

The [browser workflow example](AUTOMATION-TRANSFER.md#download-from-a-browser-workflow) exports a version without pairing an agent.

`exportVersion` requires **export**. By default it creates a fresh orbit-only version and omits the private label. Scenario and spacecraft names remain visible. Use `private:true` only for an authorized download of the exact saved bytes, including any private data. The original file may contain sensitive labels, observations, trajectories, views and stored results.

```js
const {data:file} = await version({action:'exportVersion',versionId,private:true});
await saveArtifact(file,writeStagedBytes);
```

In Studio choose **File → Project library → Choose project files**. Select the `.ofstudio.json` file, review its scope and checksum, then choose **Open as new local project**. For the reverse direction use **Preview new version → Download version** in Studio. Supply only the approved file as `studioBlob`.

```js
const {transfer} = await uploadArtifact(client,'project',studioBlob);
try {
  const {revision} = await call('of_status');
  const imported = await version({action:'importVersion',transfer,revision});
  console.log(imported.data.version);
  // After checking the scope and version metadata
  await version({action:'reopen',versionId:imported.data.version.versionId,revision});
} finally {
  await call('of_transfer',{action:'drop',transfer});
}
```

Import validates the Studio schema, advertised scope and embedded checksum when present. It rejects a duplicate version ID and leaves the active project unchanged. The `checksum` status is `included` for generated files, `verified` for checked imports and `absent` for older unhashed versions. The separate file SHA-256 covers all bytes including revision metadata. Use `of_import` for plain scenario JSON. To preserve a study checkpoint or package large binary trajectories use OFP1.

The [browser comparison](output/Automation/projects/verified.json) covers both file exchange directions, local library isolation, full and orbit-only projects, stale revisions, duplicate imports, tampering and denied grants. Run `node tests/automation-projects.browser.mjs` and `node --test tests/automation-projects.test.mjs tests/studio-library.test.mjs`.

### Preserve a study across reconnects

Start with a paused, resumable study on the current project. `pack` requires run and export. Omit `checkpoint` for an ordinary full mission.

```js
const {data:descriptor} = await call('of_portable', {
  action:'pack', private:true, checkpoint:true
});
const receipt = await saveArtifact(descriptor, writeStagedBytes);
```

After pairing again, use the original binary file as `archiveBlob`. The new session requires write to upload and open a mission and run to restore a study. Transfer IDs do not survive disconnect. A transfer interrupted within the same session can resume at the accepted byte offset.

```js
const upload = await uploadArtifact(client, 'portable', archiveBlob);
const transfer = upload.transfer;
try {
  if (upload.sha256 !== receipt.sha256) throw Error('Different archive');
  const {data:info} = await call('of_portable', {action:'inspect', transfer});
  const {indexSha256, expandedBytes} = info;
  const firstPage = await call('of_portable', {action:'parts', transfer, count:25});
  const verification = await call('of_portable', {
    action:'verify', transfer, indexSha256, expandedBytes
  });
  const {revision} = await call('of_status');
  const {data:copy} = await call('of_portable', {
    action:'open', revision, transfer, indexSha256, expandedBytes,
    restoreCheckpoint:true
  });
  const {data:job} = await call('of_study', {mode:'resume'});
} finally {
  await call('of_transfer', {action:'drop', transfer});
}
```

`inspect` checks the index digest, section references and file length. It reports the declared scope, part count, file byte count and expanded logical bytes. `parts` accepts `offset` and `count` and returns section paths and sizes. `verify` additionally checks actual chunk hashes, reconstructs the project and validates its schema without publishing. `open` repeats the full verification against the supplied index hash. It creates a fresh project ID and can validate and restore the checkpoint for that ID. An invalid study prevents the requested restore. To intentionally open only the verified project, omit `restoreCheckpoint`. Restored study values depend on the trustworthiness of their source. Verification is not an independent recomputation.

Each successful `open` appends one entry to `of_portable {action:"history"}` with the copy's identity, scope, digest and opening time. Importing the same file twice produces separate copies. History is an import log for this session only. It does not expose saved versions from the user's browser library. Undo or redo the active scenario change with `of_history`.

### Reuse a named scenario template

```js
const name = 'Survey baseline';
let {revision} = await call('of_status');
const {data:snapshot} = await call('of_templates', {action:'save', name, revision});
const a = await call('of_templates', {
  action:'instantiate', name, scenarioName:'Survey A', revision
});
const b = await call('of_templates', {
  action:'instantiate', name, scenarioName:'Survey B', revision:a.revision,
  priorSha256:snapshot.sha256
});
```

`list` pages metadata. Saving, importing, instantiating and removing require write plus the current revision. Use `priorSha256` from `list` to replace an existing template. `export` requires export permission and returns a project JSON transfer. Explicitly set `private:true` to keep the full scenario. Import an exported template with a `project` upload and `{action:"import", name, transfer, revision}`. A template's digest identifies its serialized bytes. Fresh copies get new identities. The named collection is cleared on disconnect.

For workspace-only settings, use the existing workspace command and its `task` save or restore operation. Object property inheritance uses the separate object template commands.

### Export a trajectory

```js
const options = {
  id:'sat:3000000701', format:'OEM', objectId:'2026-300A',
  frame:'GCRF', stepSeconds:30
};
const {data:estimate} = await call('of_arc', {...options, action:'estimate'});
const {data:started} = await call('of_arc', {...options, action:'start'});
const job = started.id;
for (;;) {
  const {data:state} = await call('of_job', {job});
  if (state.state === 'complete') break;
  if (state.state !== 'running') throw Error(state.error?.message ?? state.state);
  await new Promise(resolve => setTimeout(resolve, 150));
}
const {data:{summary}} = await call('of_results', {job});
const {samples, metadata, file} = summary;
const verified = await saveArtifact(file, writeStagedBytes);
```

Both actions require run and export. Resolve the actual `sat:` ID through `of_catalog` and supply your own exchange identifier for OEM. `start` and `end` are UTC Unix milliseconds inside both the scenario and the available trajectory. Both endpoints are included. The requested maximum step rounds to the nearest millisecond, with a minimum of 1 ms. The exporter distributes integer millisecond epochs evenly and stops on unavailable or nonfinite state data. It never fills gaps with artificial states. `created` optionally fixes the OEM creation timestamp for repeatable byte comparisons. Leave it out to record the current creation time. Cancel a running export with `of_job {action:"cancel",job}`.

- OEM uses the existing CCSDS KVN Cartesian writer, kilometers and kilometers per second. Choose TEME, GCRF, EME2000 or ITRF. ECEF is an internal alias and the provenance warns against using it for exchange.
- CZML uses fixed ITRF coordinates, meters and meters per second, absolute UTC times and cubic Hermite interpolation. The format has no independent `created` option.
- Read `summary.metadata.output` for EOP coverage, time conventions, frame conversion chain and warnings. An optional `forces` override affects frame conversion settings. The underlying trajectory still uses its own force model. Browser UTC timestamps omit a leap second itself.
- `of_results` carries an artifact summary and no table rows. `of_job` reports trajectory sample counts. `of_transfer` reads bytes from the returned `file`. The file descriptor is valid in its original session until dropped.
- A new export records `recordEncoding:"json-sorted-keys-v1"` in the serialized run inputs. It hashes UTF-8 JSON with recursively sorted object keys and preserved array order. Restoring binary histories can change key insertion order without changing data. This convention preserves the digest in that case. Older OEM comments and earlier provenance remain readable, but historical raw JSON fingerprints can differ from the new canonical digest.

## Resource limits and evidence

Trajectory jobs generate blocks of 1,024 rows and use a browser-managed Blob with incremental SHA-256. They have no fixed sample ceiling. The older synchronous API retains its existing default string allocation guard. The estimate reports approximate bytes, not a guaranteed compression ratio. Browser Blob backing storage, source trajectory memory, project reconstruction, full scenario JSON and checkpoint parsing still require capacity. The transport's page budget applies per message. Assess `expandedBytes` before opening a large archive.

Run `node --test tests/automation-artifacts.test.mjs tests/automation-transfer.test.mjs tests/analysis-api.test.mjs tests/frame-metadata.test.mjs tests/portable-project.test.mjs` and `node tests/automation-artifacts.browser.mjs`. The [recorded browser run](output/Automation/artifacts/verified.json) exercises stdio MCP, explicit grants, cancellation, 51,430 samples, GCRF-to-TEME round trips, CZML, binary corruption, missing bytes, stale revisions, named template copies, a reconnect and all 60 reloaded study cases. This confirms exchange consistency. It does not independently validate the underlying dynamics.
