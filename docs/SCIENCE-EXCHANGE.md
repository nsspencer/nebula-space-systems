# Exchanging scientific measurements

In Studio choose **Analysis → Custom Analysis → Exchange**. All conversion happens on this device in a worker. No notebook server or cloud conversion is involved. Formats move measurements. To transfer a complete investigation, use a [portable project](../PORTABLE-PROJECTS.md).

## Review a file before sharing

1. Select a retained run and output, or a captured dataset. Choose the format, fields and a public name. Replace sensitive field identifiers in the source first.
2. Coordinate axes and notebook source start unchecked. A latitude, longitude, clock or other field you select explicitly is still a column. Axis sharing includes *every coordinate*, including those associated with unavailable measurements. Omitting axes does not anonymize observations. Check the epoch, units, shape and frame too.
3. Choose **Preview disclosure**. Inspect the field list, axis endpoints, warnings and byte estimate. An endpoint is a sample, not a bound. Check the full dataset if the intervening coordinates could be sensitive.
4. Choose **Save reviewed file**. Changing options invalidates the review. The worker redacts missing and excluded values. The content digest binds the plan to the data, field order and options. The digest is a consistency check. It does not substitute for reviewing the data or restricting who can access a project.
5. Under **Import a scientific file** select a local file, verify its format and destination, and choose **Preview file**. For a multi-variable file choose a variable by name as needed. For a CCSDS file choose a zero-based arc. Check shape, units and axes before **Import dataset**. Replacing an ID affects live dependents. Save the scenario to persist the change.

For results-only projects, the **separate** portable sharing controls can retain coordinate axes on a per-output basis. The default strips them. Sharing a full project discloses much more, including saved code and history. A plot or map can reveal the same coordinates in labels or outlines.

## Supported variants

| Format | Data and limits |
| --- | --- |
| Arrow IPC and Parquet | Flat scalar columns, with a schema manifest, clocks in milliseconds, nullable fields and optional companion masks. Ordinary external readers see nulls. Mask 1 means missing and 2 means excluded. Reimport needs the manifest to distinguish them. Use self-contained files. Flatten nested or repeated data first. Unsupported compression and unsafe integers can require conversion. |
| [NumPy and MATLAB](SCIENCE-ARRAYS.md) | NPY preserves matrix shape and numeric values. Invalid cells become NaN. Use NPZ or MAT for additional schema information. No object deserialization. |
| [NetCDF and HDF5](SCIENCE-EARTH-FILES.md) | Classic fixed-size NetCDF and supported root HDF5 datasets. Choose the variable if ambiguous. Check packed values, time scales, missing flags and coordinate ordering. |
| CCSDS OEM and AEM | Earth-centered KVN arcs using Studio’s existing orbit importer. The time column is UTC milliseconds. OEM takes x, y, z in km and vx, vy, vz in km/s. AEM takes qx, qy, qz, qw as a unit quaternion. Supply one common supported frame on the state fields, complete samples and an object ID. Export is UTC with scalar last for quaternions. This is not a general CCSDS XML converter. |
| Jupyter notebook | Version 4. Reads the first saved display with a typed JSON table in application/vnd.nebula.table+json or application/json. It never runs cells or installs a kernel. Export produces a table and a Python reader. Opting into source adds the saved main Python text, which can contain literals and comments. Helper modules and original inputs belong in the project. |

Pages are verified during transfer. Codecs still materialize expanded arrays inside a memory-limited job. Preview estimates are approximate. Use a smaller selection for large data. The runtime cannot guarantee an OS-level cap on malformed or highly compressed input. Prefer trusted files.

## Import performance

Studio passes the selected file directly to a local worker. The worker reads it and calculates its checksum. The session can reuse one small decoded preview when you click **Import dataset** with the same file, options, resource settings and scenario revision. The retained preview is limited to 1 MiB or one eighth of the active buffer allowance, whichever is smaller. Larger reviews can require a second decode. Changing the scenario or dropping the transfer clears the cached preview. MCP file transfers retain their chunk and digest checks.

Saving data updates the analysis without resetting the globe. With **Auto** frame rate, Studio spaces out expensive redraws of a stationary, paused 3D Earth after consecutive slow frames. Moving the camera, changing time, playing the mission or capturing an image bypasses that delay. Rendering resolution stays unchanged.

### Reproduce the timing comparison

Use a developer checkout with dependencies installed. Run one browser at a time. The default `node tests/science-exchange.browser.mjs` tests ten file formats and two figure formats against a local server. To test the Pages build locally, first build the public candidate and set `NEBULA_EXCHANGE_STATIC=yes`. To test the deployed site instead, unset that flag and set `NEBULA_SCIENCE_LIVE=yes`. The live test requires a matching public bridge checksum. Use `NEBULA_VERIFY_SCHEMA=yes` for SDK response validation.

For timings, set `NEBULA_EXCHANGE_PROFILE=desktop` or `software` before running the same script. Live timing profiles observe browser requests passively. Prefix either profile with `routed-` to include the acceptance harness's request interception. Check the reported renderer, animation intervals and long tasks. These are synthetic tests in a disposable browser profile.

- Measure scenario startup separately. For each Parquet round trip, sum the six stage timings from disclosure through the final transfer drop. The two passes share one session. They include export, verified MCP download and upload, decode, and cleanup.
- Add the GUI preview and import timings for click-to-completion. The desktop profile also imports a 32,768-row NPY ramp and verifies its maximum. Run several fresh profiles and compare medians on the same hardware.
- Module counts are observed script requests. A cached response may transfer no body. The hosted worker combines its dependencies into one script and loads the HDF5 runtime on demand.

### Separate scenario creation from Earth rendering

Opening [Studio](https://www.nebulaspacesystems.com/?mode=analysis) skips the sky departure animation. You can create a scenario and start calculations while the Earth loads. Compact and automatic memory modes both draw an initial globe before detailed surface and cloud shading are ready. The two materials switch together between frames. A 3D export waits for the detailed materials. Weather and local imagery still depend on data availability.

Run `node tests/scenario-startup.browser.mjs` after building the public candidate. The default test holds back an ocean texture until two new scenarios have opened, releases it, and checks that a preview and a full frame render. Set `SCENARIO_CASE` to `direct-compact`, `direct-auto` or `home-auto` for ordinary timings. Append `-live` for the public release, or `-serial` to exercise the fallback without the parallel shader extension. The 720 × 650 profile restricts network resolution to the site and loopback for repeatability. Use `direct-compact-wide-live` for a 1440 × 970 run with normal DNS.

- Compare `form`, `first3d` and `full` in milliseconds since navigation. Subtract `submit` from `presented` for scenario creation after the form is open. The first draw measures command submission. Neither rendering mark measures display scanout or the arrival of every tile.
- To verify analysis independently of imagery, set `NEBULA_EXCHANGE_STATIC=yes` and `NEBULA_EXCHANGE_HOLD_EARTH=yes` for the local MCP exchange test above. The test checks that pairing creates no renderer and that the data survives export, reimport and comparison while the image is pending.
- Run `node tests/earth-quality.browser.mjs` with `EARTH_SNAPSHOT=save` on the reference build and `EARTH_SNAPSHOT=compare` on the candidate using the same GPU and driver. The three fixed views use local imagery. Do not compare changing live weather this way.
- Run browser tests serially. On Windows the guard measures the whole job's private commit. It does not measure all shared or GPU memory.

## MCP and SDKs

Use the same `of_custom` operations in the paired workspace.

1. Request `{"mode":"disclosure","id":"sample","format":"parquet","columns":["z"],"includeAxes":false}`. Substitute `runId` and `output` for `id` to read a retained result.
2. Present `preview` for review. Repeat the same options with `mode:"encode"` and `disclosure:preview.digest`. Download the returned file descriptor in chunks with `of_transfer` or the SDK. Export requires the export grant. Drop the transfer when done.
3. Upload with transfer kind `science`. Preview `{"mode":"decode","id":"copy","format":"parquet","transfer":"…"}`. Commit the identical request with `commit:true` and the current revision to capture the dataset. Then drop the upload. Inspect `summary` and `compare` before using the new data.
4. Use `mode:"show"`, `tab:"Exchange"` and `datasetId` with Follow enabled to hand off in the GUI. See [figure publication](SCIENCE-FIGURES.md) for SVG and PNG.

The bundled [Flechette](https://github.com/uwdata/flechette), [Hyparquet](https://github.com/hyparam/hyparquet), [Parquet writer](https://github.com/hyparam/hyparquet-writer) and [fflate](https://github.com/101arrowz/fflate) dependencies are pinned. Run `node hosting/science-vendor.mjs --check` from a developer checkout to compare their build and notices. The offline client does not need npm. Independent fixtures are in tests/science-columnar.test.mjs, tests/science-arrays.test.mjs and tests/science-earth-files.test.mjs.
