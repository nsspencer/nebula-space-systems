# Local project and checkpoint transfer

Pair through [the MCP bridge](BRIDGE.md). `of_transfer` stages UTF-8 files and binary OFP1 archives inside that browser session. No transfer accepts a file path, URL, host command or JavaScript. The transport carries bounded JSON messages. A staged upload does not edit a project or launch a study. See [portable projects, templates and trajectory files](AUTOMATION-ARTIFACTS.md).

## Download from a browser workflow

In [Run workflow](BROWSER-WORKFLOWS.md), select an export step with a ready download. **Download file** checks the byte count and SHA-256 before saving the original bytes. **Descriptor JSON** saves the complete response for inspection, including the file digest and transfer handle. A trajectory download appears on the `of_results` step that contains `summary.file`. Inline files and ordinary result pages still use **Download**.

Download the files you want to keep before changing the script, rerunning it or closing the workflow. Handles expire with their session. A saved descriptor alone cannot restore a file. Downloading locally leaves the transfer available to later steps and preserves the byte offset for range reads.

For example, select **Copy open scenario** in a workflow opened from Studio's script console. The following workflow saves the isolated copy and prepares a redacted Studio file. To retain a complete approved project, set `private` to `true` on the final step.

```json
{
  "version": 1,
  "steps": [
    {"id":"start","tool":"of_status"},
    {"id":"save","tool":"of_portable","args":{
      "action":"save","label":"Before edits","revision":{"$ref":"start.revision"}
    }},
    {"id":"file","tool":"of_portable","args":{
      "action":"exportVersion","versionId":{"$ref":"save.data.version.versionId"},"private":false
    }}
  ]
}
```

Select **file → Download file**. Review the resulting `.ofstudio.json` in **File → Project library → Choose project files**.

## Agent client

The helpers in [agent-client.mjs](agent-client.mjs) take a paired client from `openAutomation`. Supply text, a Uint8Array or a Blob. For a large file, callers can provide their own file-backed Blob. The helpers never open a path. Use the latest scenario revision for import.

```js
import {uploadArtifact, downloadArtifact} from './agent-client.mjs';

async function call(name, args = {}) {
  const reply = await client.call(name, args);
  if (!reply.ok) throw Object.assign(Error(reply.error.message), reply.error);
  return reply;
}

async function importMission(blob) {
  const {transfer} = await uploadArtifact(client, 'project', blob);
  try {
    const {revision} = await call('of_status');
    return await call('of_import', {revision, transfer});
  } finally {
    await call('of_transfer', {action:'drop', transfer});
  }
}

async function resumeStudy(blob) {
  const {transfer} = await uploadArtifact(client, 'checkpoint', blob);
  try {
    return await call('of_study', {mode:'resume', transfer});
  } finally {
    await call('of_transfer', {action:'drop', transfer});
  }
}

async function downloadMission(writeToStaging) {
  const {data} = await call('of_export', {kind:'project', chunked:true});
  try {
    return await downloadArtifact(client, data, writeToStaging);
  } finally {
    await call('of_transfer', {action:'drop', transfer:data.transfer});
  }
}
```

`writeToStaging(bytes, offset)` may be asynchronous. The next range waits for that function to resolve. Publish the staged artifact only after the download promise resolves and the independent byte count and SHA-256 check pass. Discard staged bytes on checksum failure.

The default project export is redacted. To resume a study elsewhere, explicitly request `private:true` for the matching project when authorized, and save the checkpoint separately with `kind:'checkpoint'`. Restore the matching project first. Checkpoints and job files can include private inputs. Keep these together on an authorized local device.

## Wire protocol

All calls require the session's read grant. Project and portable uploads require write. Checkpoint and reference uploads require run. Downloads require export. Result, checkpoint, portable and trajectory downloads additionally require run. Existing `of_import` revision checks, `of_study` resume checks and `of_export` privacy rules remain in force.

Choose `project` for scenario, template or [Studio version JSON](AUTOMATION-ARTIFACTS.md#exchange-versions-with-the-project-library), `checkpoint` for study recovery JSON, `reference` for a UTF-8 reference file such as OEM or SP3, or `portable` for an OFP1 binary archive. Use a Blob or Uint8Array for archives. Byte ranges and SHA-256 always refer to the original raw bytes. Only binary archives bypass the UTF-8 check. Read and write permissions remain separate, so a reference upload cannot be used as an editable scenario.

| Tool and arguments | Response and handling |
| --- | --- |
| `of_transfer {action:'begin', kind:'project', bytes, sha256}` | Use `kind:'checkpoint'` for study checkpoints. Send exact UTF-8 byte length and the SHA-256 of the original bytes as 64 hex digits. Save the opaque `transfer` ID. |
| `of_transfer {action:'append', transfer, offset, base64}` | Append canonical padded standard base64 for one nonempty range of up to `chunkBytes` raw bytes. The returned `offset` is the next raw byte position. The advertised chunk budget is 262,144 bytes. |
| `of_transfer {action:'status', transfer}` | Returns direction, kind, declared digest, length, chunk budget, readiness and progress. Use after a lost response to resume at the accepted offset. |
| `of_transfer {action:'finish', transfer}` | Validate complete length, incremental SHA-256 and UTF-8. Digest or encoding failure discards the upload. Missing bytes can still be appended. Calling finish again on a complete upload is safe. |
| `of_import {revision, transfer}` or `of_study {mode:'resume', transfer}` | Use the completed upload ID in place of inline text or checkpoint data. Other kinds, incomplete uploads and download handles are rejected. |
| `of_export {kind, chunked:true, ...options}` | Returns a descriptor including `transfer`, `bytes` and `sha256`. For result pages, the descriptor's original `offset` and `next` refer to **rows**. Request each additional result page explicitly. |
| `of_transfer {action:'read', transfer, offset:0, count:65536}` | Read sequentially, continuing at the returned **byte** offset `next` until null. Start every artifact at byte zero. Count is optional. Earlier offsets may be replayed after a lost reply. Verify the complete digest, including empty files. |
| `of_transfer {action:'drop', transfer}` | Release the handle and its Blob storage. Disconnecting also revokes all handles. |

To interrupt an upload, pass `{signal,onProgress}` as the fourth argument to `uploadArtifact`. Save the handle reported at `stage:'upload'`. Retry with `{transfer}` and the original input. The helper first rehashes the input and verifies the handle's file identity. The download helper can be repeated from byte zero with a fresh staging sink. A custom client can resume at a prior byte offset if it retains and verifies the previous bytes.

## Limits and verification

The transfer code keeps one mutable byte buffer, a streaming hash and logarithmically many references to immutable browser-managed Blobs per active upload. Blob contents still require browser backing storage proportional to artifact size. Release unused handles promptly. Whole-project JSON serialization and import parsing still require the project or checkpoint to fit browser memory. Transfers are session-local. Lost sessions require new uploads. The checksum catches accidental corruption and mismatched sources. It does not authenticate the sender. Only pair a trusted local client.

- `node --test tests/automation-transfer.test.mjs` verifies split hash blocks, independent checksum agreement, permissions, malformed input, exact byte offsets, UTF-8 boundaries, cancellation, retries, checksum tampering and revocation.
- `node tests/automation-projects.browser.mjs` checks [local file downloads](output/Automation/projects/verified.json) for a Studio version, its transfer status, an OFP1 archive and a CZML trajectory. The chunked CSV matches the inline export byte for byte.
- `node tests/automation-transfer.browser.mjs` exercises a real stdio MCP child and Chrome operator pairing. The [observed run](output/Automation/transfer/verified.json) includes a 6,001-location mission padded with whitespace to exceed the normal 32 MiB frame budget, a resumed upload, a multichunk download, paged CSV equivalence and exact study-case replay from a checkpoint in a fresh session. Padding tests transport size independently of mission complexity.
