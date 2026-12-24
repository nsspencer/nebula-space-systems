# Scientific datasets

Studio stores a calculation's numerical evidence separately from its editable presentation. Reopening data never imports Python. The pure codec lives in [science-data.mjs](../public/science-data.mjs). Native reports share the same typed fields and quality readers through [report-chunks.mjs](../public/report-chunks.mjs).

## Capture and inspection

```js
import {
  freezeDataset, restoreDataset, validateDataset,
  datasetPageCount, datasetPages, scriptPages
} from './science-data.mjs';

const snapshot = await freezeDataset({
  version: 1,
  name: 'Pointing offsets',
  columns: [{ id: 'utc', type: 'time' }, { id: 'angle', unit: 'deg', frame: 'GCRF' }],
  time: 'utc', epoch: 0,
  rows: [[0, 0], [1000, null], [2000, 12]],
  quality: [{}, { angle: 'missing' }, { angle: 'excluded' }]
}, { kind: 'series', pageRows: 2 });

validateDataset(snapshot);
const capture = await restoreDataset(snapshot);
for await (const page of datasetPages(snapshot)) console.log(page.offset, page.quality);

const approved = { columns: ['angle'], pageRows: 1 };
const batches = datasetPageCount(snapshot, approved);
for await (const data of scriptPages(snapshot, approved)) console.log(data.rows, batches);
```

- `freezeDataset` accepts a v1 inline dataset, a Report Designer capture with a table, total and chunks or cases, a table with iterable pages, or another snapshot. Use `captureJob` on a completed authorized job before freezing it. The caller enforces project access, revision and execution permissions.
- Capture options include `columns`, `kind`, `shape`, `axes`, `signal`, `progress`, `maxBytes` and `pageRows`. The byte limit applies to the complete binary payload before base64. Budget separately for source data, JS overhead, temporary rows, strings and runtime memory. Cancellation or any invalid row rejects the entire capture.
- `restoreDataset` reconstructs an ordinary report capture. `datasetPages` yields only the current page of arrays and sparse quality objects. Parsed pages are fresh copies. Consumers must discard partial data on cancellation or an error.
- `scriptPages` gives an authorized runtime batches containing only kind, complete shape, zero-based row offset, typed column IDs, units, frames, selected clock, epoch, values and dense quality masks. The original column labels, settings, provenance, arbitrary metadata, and unselected values stay outside the runtime. Invalid observations become null even if an excluded source reading was finite. A selected quality field can still be passed explicitly. `scriptDataset` materializes the entire dataset in memory and suits small bounded calculations.
- `includeAxes: true` on a Python input binding additionally transfers its coordinate axes. Both `scriptPages` and `scriptDataset` default to omitting all axes. With explicit authorization each axis retains only its ID, type, unit, optional frame and coordinate values, in dimension order. An unnamed dimension receives a generic ID such as `axis1`. UTC coordinates use milliseconds. All approved coordinates, including text values, reach the script. Review them before granting access. Full axis vectors accompany each page. For row `i` in the page, convert `offset + i` to multidimensional indices using the complete row-major shape. Results-only sharing requires a separate opt-in for each output.
- `scriptAxes(snapshot, options)` returns the sanitized axes and the extra serialized byte count. The standalone default `maxAxisBytes` is 1 MiB. Studio uses the current input budget and includes the axis size in its memory estimate. Supplying `maxBytes` to the projection helpers also limits the combined binary source and serialized axes. Oversized axes are rejected before the first batch.
- `datasetPageCount(snapshot, options)` returns the exact number of batches for an intact snapshot. A read with a smaller `pageRows` splits each saved page separately. Empty tables have zero batches. A batch always retains the full source shape. A calculation requiring the full time series must run in batch mode or explicitly carry a reduction over batches.

## Representation

Each finite numeric value or UTC time uses one little-endian float64. UTC inputs are Unix milliseconds or ISO timestamps with Z, normalized to Unix milliseconds. Boolean values occupy one byte. Text uses UTF-8 with a little-endian uint32 byte count. A one-byte status precedes each cell. The low bits encode valid (0), missing (1) or excluded (2), and bit 2 indicates a stored original value. Values appear in column order within each row. The alignment clock, when declared, must be present. Joining distinct histories still requires an explicit time-alignment policy.

Tables, series, events and intervals can keep their natural report columns, including typed start and end times. Scalars contain one row and shape `[]`. A vector, matrix, array or grid can use a single value column and row-major shape. A matrix with shape `[3, 4]` contains 12 rows per field. Optional axes name dimensions and may carry matching coordinate values. Use a series with three numeric columns for a vector history over time. A geographic grid can include geodetic latitude, longitude and height in their original units.

Pages default to 1,024 rows and split at 4,096 rows or 1 MiB, whichever comes first. This bounds individual decoding buffers independently of overall dataset length. A single row exceeding 1 MiB requires splitting the wide or text fields. Metadata and page descriptors remain resident.

## Local pages and interrupted studies

Use `of_custom` with `mode: "storage"` to inspect this project's checkpoint list, compatibility, approximate bytes, cache hits, misses and warnings. To remove one checkpoint, preview `{mode:"purge",id}`. To remove every checkpoint and cached binary page for this project, preview `{mode:"purge",all:true}`. Supply the current revision and `commit:true` to confirm. Clearing local data leaves the scenario, retained runs and exported projects intact.

Studio writes cache pages and study checkpoints in the current browser profile on this origin. Other project IDs have separate compound keys. Copies carrying the same project ID on the same origin share that namespace. Treat these records as private working data. Someone with access to the browser profile may be able to read them. The store holds no operator grants or credentials. Opening a project cannot grant permission to resume a script.

The [storage module](../public/science-store.mjs) exposes `await openScienceStore(projectId)`. Its asynchronous `put`, `get`, `delete` and `entries(prefix)` methods operate on checkpoint records. Each accepts an optional final `{signal}` argument. Checkpoint records have a default 32 MiB decoded working allowance per write or list. Read large journals by key. On a failed write, earlier committed records remain readable. A study advances its recovery pointer only after the corresponding cases have been stored. Canceling between these operations can leave an unreferenced case batch until another write or a purge.

Pass the handle as `{store,signal}` to `freezeDataset`, `datasetPages`, `restoreDataset`, `scriptPages` or `scriptDataset`. Close the handle in a `finally` block. Each full binary page waits for its own transaction before the producer can supply more rows. Verified SHA-256 keys deduplicate identical pages. A canceled capture can leave verified, replaceable pages in local storage. On a read, the bytes must match the portable page and its digest. A cache miss or damaged cache entry falls back to the original. A damaged original still fails integrity checks. An optional `onStorageWarning(message)` callback reports cache failures. The snapshot retains its base64 payload in memory so it works after a purge, on a different origin or in an offline `.ofp` archive. A cache hit still incurs byte and hash checks.

`status()` reports the backend, persistence, record count, estimated record bytes, page count, exact page bytes, cache allowance, known quota, lifetime evictions for this project, per-handle hits and misses and the latest warning. The shared browser quota includes other origin data and can change at any time. IndexedDB caches up to 64 MiB of binary payload per project by default, reduced to one sixteenth of estimated free origin storage if smaller. It also bounds tiny page entries to 16,384. When space runs low, the least recently used pages go first. An actual quota error triggers one retry after releasing this project's page cache. Checkpoint writes still over quota report a storage error. Page cache failures preserve the project data.

If IndexedDB is unavailable, the in-memory fallback defaults to 8 MiB per project and a 32 MiB aggregate working allowance in the current JavaScript realm. It survives reopening the handle in that realm only. Reloading loses this fallback. Even IndexedDB can be cleared by browser policy or the user. Save important results in a portable project. Cache and checkpoint data stay out of exported archives.

Run `node --max-old-space-size=176 --test --test-concurrency=1 tests/science-store.test.mjs tests/science-data.test.mjs` for the bounded fallback, cancellation, quota, integrity and portable round-trip cases. Run `node tests/science-store.browser.mjs` separately to exercise IndexedDB through a reload, deliberate damage to a cache entry and an isolated project purge using synthetic data.

## Mapping and coverage

Use **Custom Analysis → Results → Charts, maps & exports** to open the native Report Designer. In its Map tab select latitude, longitude and the result field. Choose **2D / 3D layer** to display the field on Earth. The map can follow the nearest UTC sample to the timeline, display a selected height and distinguish missing or excluded values. Complete, regularly spaced global cell centers support automatic cell rendering. Use points or explicit angular cell spans for partial grids.

Declare geographic coordinates as typed columns or numeric axes with explicit angular units. The following layout represents eight row-major cells per epoch, with longitude varying fastest.

```json
{
  "kind": "grid",
  "shape": [2, 2, 4],
  "axes": [
    {"id": "utc", "type": "time", "values": [1781395200000, 1781395320000]},
    {"id": "latitude", "unit": "deg", "values": [-45, 45]},
    {"id": "longitude", "unit": "deg", "values": [-135, -45, 45, 135]}
  ],
  "columns": [{"id": "coverage", "unit": "%"}]
}
```

Studio and agent result views use `restoreDataset(file, {includeAxes:true})` to append numeric coordinates or explicit time axes as ordinary report columns. Existing columns win name conflicts. Shape alone cannot locate a cell. Source data and runtime projections keep their original columns. For results-only sharing, use the [per-output coordinate preview](../PORTABLE-PROJECTS.md) to disclose axes separately. Axis annotations stay private. Axis values are independent of cell masks, so enabling the option shares all coordinates for that output.

Studio limits expanded report captures to the smaller of one eighth of its device memory budget and twice its scratch allowance. The limit includes repeated coordinate values. For larger results, inspect individual pages or narrow the selection before opening a full report.

A results-only `.ofp` sets the timeline from the earliest and latest valid time cells and explicitly shared UTC coordinate axes in the selected outputs, with a minimum span of one minute. Missing and excluded time cells cannot move the preview clock. Private scenario dates and hidden coordinates never determine the shared timeline. With no valid timestamps the timeline defaults to January 1, 2000 UTC. Opening an older fixed-date results archive also aligns the new editable copy to the shared samples.

To use a calculated time history in coverage, choose **Publish a quantity to Analysis Workbench**, select the numeric field and specify its interpolation and maximum gap. Create a Workbench formula and threshold on the frozen quantity. In a spatial figure under a coverage definition, choose **Extend** and use the threshold as the extra condition. The figure applies this gate to eligible contacts. Editing the original calculation requires publishing a new snapshot. A separate [parameter study](SCIENCE-STUDIES.md) can optimize a scalar output across bounded cases.

## Storage and history

Each capture keeps the dataset's latest named version. Saving over a name releases its previous file from the current revision unless another name or a retained run still needs it. Retained runs keep their exact input projections and outputs, including runs saved before a definition was removed or changed. Undo and redo keep separate revisions. An open job, undo stack or saved copy can still hold data after the active project shrinks.

Older projects may contain unused snapshots. In MCP, call `of_custom` with `{"mode":"list"}` to inspect `storage`, or `{"mode":"reclaim"}` for a cleanup preview. Submit `{"mode":"reclaim","commit":true,"revision":"…"}` with the preview's revision and write permission to apply it. Both calls return the pre-cleanup counts under `preview`. A new capture or newly retained run also removes unused files. A full `.ofp` export excludes unused files from its copy without editing the source. On import the reader checks all stored pages, including unused legacy data. Results-only files reject unrelated files entirely.

`scienceStorage(model)` counts each file digest once, even if several ports or names refer to the same snapshot. All byte figures count decoded binary data in the selected revision. Metadata, encoding overhead, shared archive chunks and other revisions can change actual storage and memory use.

| Fields | Meaning |
| --- | --- |
| `files`, `bytes` | All scientific files in this revision |
| `reachableFiles`, `reachableBytes` | Files needed by dataset names or retained runs |
| `historyOnlyFiles`, `historyOnlyBytes` | Subset of reachable files kept exclusively by retained runs |
| `reclaimableFiles`, `reclaimableBytes` | Unreferenced snapshots eligible for removal |

Run `node --max-old-space-size=192 --test --test-concurrency=1 tests/science-storage.test.mjs` to reproduce five captures under one name, alias retention, undo and redo, a full archive round trip, replay after definition deletion and rejection of corrupted or hidden files.

## Integrity and identity

`validateDataset(snapshot)` checks the schema, extents, offsets, storage size, page digests, binary encoding, declared quality and total content digest. Its shallow mode `{deep:false}` is for checking the manifest of previously verified evidence. Every reader verifies the individual page before using it and verifies the content hash on reading the final page.

The `sha256` digest includes the table and its provenance plus an ordered list of page descriptors and hashes. The separate `contentSha256` identifies computational input independently of page boundaries, labels, capture dates and temporary job IDs. It covers the binary cell stream, column IDs, units, types, frames, interpolation, clock, epoch, dimensions and axes. Both are integrity checks. Neither authenticates a contributor or establishes numerical validity.

Run `node --test --test-concurrency=1 tests/science-data.test.mjs tests/science-portable.test.mjs tests/science-coverage.test.mjs` to verify the contract, shared timelines, privacy, two-epoch Earth layer data and a time-dependent gate that reduces a known pass from 100% coverage to 50%.

### Compatibility check

The import audit checks both eager and deferred imports. The static feed protocol lives in `feed-reader.mjs`. The site module holds the reviewed origin and loads the reader only for configured feeds. Local and disconnected launch-site requests use the packaged catalog. The original `published-feeds.mjs` entry point remains available.

The ten regression scenarios and their original manifest live in `examples/bundled`. Both full and restricted exports are checked byte for byte against the combined SHA-256 at commit `8768555`. A separate test verifies the exact current analysis label, then restores the original label only at `project.provenance.analysis` in a test copy. All 20 historical export hashes must match. Production serialization and the original reference hashes are unchanged.

Run `node --test --test-concurrency=1 tests/architecture.test.mjs tests/site-mode.test.mjs tests/solar-provenance.test.mjs` from a clean checkout. The production workflow runs these checks together with the science tests before publishing.
