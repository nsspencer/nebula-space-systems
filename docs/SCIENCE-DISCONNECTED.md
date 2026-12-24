# Disconnected scientific workspace validation

The desktop browser must be able to reach the local static site. No internet access or calculation service is required for these tests. Scenario storage belongs to the browser profile and origin. Keep the same hostname, protocol and port when reopening a project. For moving projects between sites use a portable project with the intended sharing scope.

## Reproduce the checks

Follow [the disconnected installation guide](../DISCONNECTED.md) to build and verify the bundle with the local assets and required headers. Run the following developer checks separately, from the repository root, in the same environment as the other guarded Studio tests. They do not deploy a site. Use a new directory for each build.

```powershell
$env:SCIENCE_BUNDLE = '.orbital-cache/science-offline-check'
npm run build:disconnected -- --out $env:SCIENCE_BUNDLE
npm run verify:disconnected -- --from $env:SCIENCE_BUNDLE
node tests/science-disconnected.browser.mjs
node tests/science-disconnected-reopen.browser.mjs
node tests/science-disconnected-refit.browser.mjs
node tests/science-disconnected-hdf.browser.mjs
node tests/science-offline.browser.mjs
```

For an existing verified bundle, set `SCIENCE_BUNDLE` to its directory containing `www` and `headers.json`, then run the five Node commands above in order. Stop at the first failure. Leave `SCIENCE_STATIC` unset to test the disconnected edition. Every command starts its own temporary preview with the packaged headers and a fresh Chromium profile. The normal Windows graphics guard applies. End users of an existing installation need only a browser.

## What the GUI test verifies

The [shared browser fixture](../tests/science-disconnected-fixture.mjs) exercises Studio with service workers blocked. It uses the built-in agent entry point to defer live globe startup, then closes the pairing dialog without connecting any agent. It permits HTTP GET and HEAD on the temporary site origin, rejects other HTTP requests and records script, asset and content security errors. It checks local scientific worker and HDF5 library responses. This is application-level evidence for the tested workflow. It does not monitor unrelated operating system traffic.

Each browser test terminates before the next one begins. Stages log Node resident memory and the browser's approximate page JS heap. These diagnostic values exclude some workers and graphics memory. The Windows guard separately measures peak private commit for the whole job. The stages exchange only synthetic projects exported through Studio's full-study option. The first writes `.orbital-cache/science-disconnected-linear.ofp` and the refit writes `.orbital-cache/science-disconnected-refit.ofp`. These are unencrypted local test artifacts. Use the files from the same validation run.

1. [Initial fit](../tests/science-disconnected.browser.mjs) creates **Local calibration**, docks Custom Analysis and uses the keyboard at 440 × 765 CSS pixels. Loading the example must not request Python runtime assets. Approve the fit and verify the five estimates and the saved RMS check. Open **Scientific plots**, save a histogram of residuals, then save the scenario and export a full project.
2. [Reopen](../tests/science-disconnected-reopen.browser.mjs) verifies and opens the first project, saves it locally, reloads the page and reopens the saved scenario from the start screen. Confirm the same run, values, palette, title and plot settings. Export a PNG locally. Neither inspecting the result nor declining **Replay saved inputs** may request new Python assets or replace the original fit.
3. [Refit](../tests/science-disconnected-refit.browser.mjs) opens the first project in another fresh profile. In **Exchange**, preview a notebook containing a typed JSON display output and an intentionally failing code cell. Confirm replacement of the example's bound dataset. Notebook code must stay inert. A masked reading of 999 must appear as excluded and an absent reading as missing.
4. Change the polynomial order to zero and replace the expected RMS with the independent constant-fit value below. Review and authorize a fresh run. The changed analysis must produce a different run ID. Masked samples must retain their distinct statuses throughout the history output.
5. [HDF5](../tests/science-disconnected-hdf.browser.mjs) opens the second project, exported after refitting. Preview the export disclosure for the history output, save HDF5, check its signature and import it using a new dataset ID. Compare every displayed cell, including the two mask types. Return to the original fit and verify its full preview is intact. No further execution is required to inspect these outputs.

| Fit | Usable data at seconds 0–4 | Expected estimates | Expected RMS in degrees |
| --- | --- | --- | --- |
| First order | 11, 11, 14, 15, 19 | 10, 12, 14, 16, 18 | √(4/5) |
| Constant | same five usable samples, plus excluded and missing rows | 14, 14, 14, 14, 14 | √(44/5) |

The RMS comparison uses absolute tolerance 10⁻¹⁰ degrees. The HDF5 GUI comparison covers displayed precision and status labels. Use [the exchange tests](../tests/science-exchange.test.mjs) for numerical and metadata assertions and [the browser exchange fixture](../tests/science-exchange.browser.mjs) for MCP artifact transfers.

## Guarded validation results

All four GUI stages passed on the disconnected bundle. The network checks recorded zero disallowed HTTP requests. Each stage ran in its own guarded process tree. The earlier combined test stopped at 1,643.2 MiB. Splitting the test kept the largest observed peak 150.9 MiB below that stopped run, with the same guard settings.

| Stage | Peak private job memory | Verified result |
| --- | ---: | --- |
| Linear fit | 1,492.3 MiB | Five estimates matched 10 + 2t. RMS passed against √0.8. The saved project included the residual histogram. |
| Reopen | 1,475.7 MiB | Full archive and local reload preserved the run and histogram. PNG width was 960 px. The declined replay requested no runtime assets. |
| Refit | 1,483.8 MiB | Fresh approval produced a distinct retained run with five estimates of 14. RMS passed against √8.8. Both masked rows kept their flags. |
| HDF5 | 1,256.2 MiB | The 9,200-byte HDF5 file round-tripped all seven displayed rows, including excluded and missing flags. The original linear fit remained available. |

These peaks characterize this test environment and its process trees. They are not memory requirements for an individual calculation.

## Complementary checks and limits

[science-offline.browser.mjs](../tests/science-offline.browser.mjs) exercises the static page with application startup removed to isolate the browser session API. It verifies private, results-only and orbit-only archive scopes, IndexedDB reload and explicit replay. The GUI test covers the actual launch screen and editing experience.

A disconnected static site still needs its packaged files. These tests do not promise a cold launch after removing the static host, browser storage survival after clearing site data, arbitrary Python package availability, all browsers, live internet feeds, or hardware stress capacity. Keep the bundle's response headers intact. If runtime or worker assets fail, verify the bundle, its asset paths and the origin policy before troubleshooting the analysis itself.
