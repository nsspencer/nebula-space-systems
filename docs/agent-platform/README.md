# Agent platform validation · 23 December 2026

The local candidate used Node 22.18 and Chrome 159. Tests launched one Windows Job Object at a time with the existing 2,048 MiB private commit limit and 6,144 MiB reserve. The largest successful run in the original local campaign used 1,499.5 MiB of private job memory across two browser tabs and two clients. These are measurements on one machine. Shared GPU memory is outside that measurement. The guarded launcher stopped an earlier full-globe workflow attempt. The automation tests now use the deferred-graphics route and exercise the isolated renderer separately. Hardware stress tests remain deferred.

## Codex extension in VS Code

The Windows [extension test](../../tests/hosted-mcp.browser.mjs) used the installed extension's own Codex executable (0.164.0-alpha.11.1), VS Code's bundled Node runtime (24.22.1), a temporary Codex home and an isolated PATH containing neither the desktop app nor standalone Node. It verified the [generated configuration](../../BRIDGE.md#codex-in-vs-code), discovery of 53 mission tools plus pairing, matching schemas, read-only denial, a 361-sample look-angle report, CSV export, Studio handoff, live panel minimization and restoration, and revocation. It exercised the IDE's app-server protocol without a model turn. The VS Code chat UI, other operating systems, remote hosts and managed editor builds remain unverified.

To reproduce, build the Pages candidate, set `NEBULA_VSCODE_CODEX` to the absolute extension backend path, `NEBULA_VSCODE` to the editor executable, and `NEBULA_VERIFY_SCHEMA=yes`. Run `node tests/hosted-mcp.browser.mjs`. The default serves the local candidate. Set `NEBULA_CHECK_LIVE=yes` only to check the deployed site and compare the served bridge with the local artifact.

## Browser site tools

The current [registry audit](MCP-COVERAGE.md) covers 53 tools, 27 commands, 19 object kinds, 185 operations and 98 Studio menu entries. Counts below describe earlier runs. The guarded [site test](../../tests/site-tools.browser.mjs) checks native registration, a 361-sample report, access and lighting tables, custom calibration and filtering, percentile and validation tables, Studio views, chart and geographic exports, file integrity and revocation. Chrome 159 on this machine needs its experimental platform flag for WebMCP.

Run `node tests/site-tools.browser.mjs` locally with installed development dependencies. Set `NSS_BUNDLE` to a disconnected site directory to block external requests, or `NEBULA_CHART_OUTAGE=yes` to exercise a missing chart asset. Set `NEBULA_LIVE_SITE=yes` only for a production verification with synthetic data. With `NEBULA_SITE_CODEX=yes`, an installed Codex app-server uses a temporary test adapter between its MCP client and browser-native tool invocations. This verifies the protocol and the browser tools. It does not verify the desktop product's own browser handoff, model selection or prompt interpretation.

### Public release and result windows

On 23 December 2026 [the production workflow](https://github.com/nsspencer/nebula-space-systems/actions/runs/51377970352) published `6e33c52`. The public domain and the Cloudflare deployment matched after propagation. An anonymous GitHub request returned the repository, commit and Apache-2.0 license. [Desktop and mobile link checks](../../tests/public-links.browser.mjs) confirmed that showing the source link makes no GitHub request.

The installed Codex client discovered 53 site tools. The [live plotting run](windows-live.json) exercised all eleven chart types, two SVG exports, a six-panel PNG, presentation in Studio tabs, paging, comparison, replacing one result, selecting Earth windows, releasing jobs and revoking tools. The [test](../../tests/plot-mcp.browser.mjs) made 79 calls using Chrome 159 with the experimental WebMCP flag and the temporary Codex adapter described above. Local, disconnected and production runs had identical export hashes. The browser job peaked at 1,462.9 MiB on production.

The [Studio journey](../../tests/field-journey.browser.mjs) built a station and lighting scenario, verified four contacts, 347 samples and 61 lighting events, and exercised the tab picker, reorder, save, reopen and import. The [editor check](../../tests/window-editor-check.browser.mjs) used the local stdio bridge to dock, minimize and restore a tool, verified protection against remote closure, and checked that a background chart released its canvas buffer and restored the selected zoom. The Windows guard stopped an earlier run of the Studio journey. Its final run used compact Earth settings and omitted the unused live catalog, with the same memory guard. The focused Node suite passed 209 tests.

The [live mission run](windows-mission.json) made another 98 calls using the same adapter. It checked a 361-sample look-angle report, event intervals, formula results, tabular output, geographic rendering, animation and switching between live 2D and 3D views. It made no bridge download requests. This verifies the Codex MCP client and site tools. The native Codex app handoff from a natural-language prompt was not tested.

### Earlier production release check

On 23 December 2026 [production checks and the Pages upload](https://github.com/nsspencer/nebula-space-systems/actions/runs/51351520976) passed for `4586482`. Cloudflare confirmed that revision on `www.nebulaspacesystems.com`. A fresh session loaded the deployed modules over HTTPS. The installed Codex client discovered 52 authorized tools and made 98 calls across 18 of them using the temporary adapter. The [record of the run](site-live.json) includes the tool names and file digests. No local bridge or skill was downloaded. Revocation removed all registrations.

The first browser check ran during propagation. A subsequent combined run reached the job guard's early stop. The successful run used a 930 × 690 test viewport, a memory-conscious Chrome profile and collection between stages. Peak private job memory was 1,516.4 MiB with the guard unchanged. The in-app browser could not start on this machine. A natural-language request through that app's built-in handoff remains unverified.

![A synthetic mission with the custom map and globe, a range comparison and a table](site-dashboard.png)

The 900 × 540 dashboard PNG and WebM matched the offline bundle byte for byte. The separate geography-only PNG matched across production, the disconnected bundle with all external requests blocked, and the local test with the ECharts asset deliberately blocked. No chart runtime was requested for the geography-only export. These are checks of the dedicated export renderer. Live view checks covered the selected camera mode, dashboard, layer controls and coverage display separately. The 175 focused tests included map projection, gap handling, linked report cursors and offline packaging.

## Earlier three mission studies

[Mission inputs and quantitative results](missions.json) · [Codex test driver](../../tests/hosted-mcp.browser.mjs) · [Scenario construction and assertions](../../tests/agent-acceptance.mjs)

The test installed the candidate bridge and skill in a temporary Codex home. Codex app-server registered 50 tools. All mission requests went through its MCP tool interface, including element insertion, previews, commits, reports, plots and controls. A deterministic driver supplied requests without a paid model turn. Browser automation served the local Pages build at the canonical origin in an isolated test context. No production account, public deployment or user workspace was involved. The three mission cases including renders and regression checks took 6.09 seconds together, excluding startup, pairing and interactive handoff. The job peaked at 1,400.1 MiB.

| Question | Setup | Observation and interpretation |
|---|---|---|
| How often can at least two orbital assets see a cell? | Three 550 km vehicles, 53° inclination, 15° node separation, 5° elevation mask. Two hours starting 2026-12-13 12:00 UTC. | Mean area coverage 2.47505% on 648 cells using a 60 second sample. Cell centers represent full areas. The named station is excluded from that statistic. This intentionally small grid verifies workflow integration. |
| Does a near-geostationary relay remain high in Singapore? | Two-body orbit, 35,786 km, zero inclination. Same two hours with one-minute samples. | 121 elevations from 82.749421° to 82.749461°. All samples were within physical bounds. An absent aligned reference was explicitly reported unavailable. |
| Can the agent identify a failed requirement and refine sampling? | Elliptical relay from 600 to 39,700 km, 63.4° inclination. Require 700 km WGS84 height and at most one hour from element epoch. | Both checks failed. The sampled minimum was 617.11252 km at the initial instant and the final epoch distance was two hours. Steps of 30 and 10 seconds agreed within 10 m. Relaxing the example thresholds to 550 km and two hours passed on the unchanged design. That is a sensitivity test. The original requirements still fail. |

![Live UTC time in the globe and report](dashboard.png)

![Paired globe and 2D ground track](coast.png)

[Four-frame animation](coast.apng) · Chromium decoded every frame. Pillow independently decoded four distinct 640 × 240 frames. The test checked hashes on the PNG and the chunked animation. The renderer uses the agent's authorized mission and a static basemap. Geographic views are orthographic or equirectangular. The plot reuses the source time series.

## Independent references and consistency checks

- The bundled GMAT R2022a and frame/time controls returned 120 gated comparisons and zero failures. With matched gravitational constants the largest position differences were 0.007735 m for Earth and 0.0177555 m for Moon against a 0.02 m tolerance. The largest Earth velocity difference was 0.00000833 m/s against 0.00002 m/s. [Results and gate policy](missions.json) retain additional diagnostic rows with null limits. Those rows are outside the pass count. In particular the approximate GCRF-to-ITRF diagnostic reaches 2.77 km and the lunar orientation diagnostic reaches 3.14 km.
- The [lunar case](lunar.json) used the [Orekit fixture](../../tests/automation-lunar.browser.mjs), 361 epochs and 48 event boundaries. Worst Earth TEME position difference was 0.01713 m with tolerance 0.1 m. Worst contact or shadow timing difference was 0.000957 s with tolerance 0.5 s. The check covered the supplied models, epoch range and event definitions. No external solver was rerun and these comparisons do not establish general forecast accuracy.
- A separate [targeting and forecast test](../../tests/automation-campaign.browser.mjs) compared the maneuver solution with its saved Orekit case. Total delta-v differed by 0.00000843 m/s and mass by 0.000000277 kg. The three analytic translation cases differed by at most 0.000000076 m.
- The [coverage test](../../tests/automation-coverage.browser.mjs) processed 16,200 cells and 241 events, with 4,235 qualified cells. Two reductions of the same coverage data differed by 8.88 × 10⁻¹⁵ percentage points. This is an internal consistency check.
- The [reference MCP SDK](sdk.json) ran a separate power calculation from a local Studio origin and received 80 W. It checked stale writes, denied export, revocation and resource discovery.
- The [Python notebook](../../sdk/notebook.py) compared all three browser percentiles of 361 elevation samples with NumPy using an absolute tolerance of 10⁻¹⁰ degrees. The median was −53.68013633°. The [handoff test](../../tests/agent-handoff.browser.mjs) imported a different 121-row headless Python report through the Studio file chooser. All original, frozen and recomputed timestamps were identical and all elevations agreed within 10⁻¹⁰ degrees.
- The [streaming test](../../tests/automation-stream.browser.mjs) emitted 36,001 rows across 99 pages and seven transfer chunks. The 1,694,102 byte CSV took 1,115 ms in the final run. Resumption reproduced identical bytes. Stale data, cancellation, exclusions and permissions were checked.

## Reproduction

Use a disposable, trusted checkout with installed dependencies. Install the reference client into the isolated cache described in [BRIDGE.md](../../BRIDGE.md#verification). Ensure the Node and Python prerequisites in the [SDK guide](../../sdk/README.md) are available. The notebook also needs NumPy and pandas. Run one guarded process at a time.

```powershell
npm.cmd run build:static
node sdk/generate.mjs --check
node sdk/validate.mjs
node --test --test-concurrency=1 sdk/test.mts sdk/preflight.test.mjs
python -B sdk/test.py
python -B sdk/notebook.py
node sdk/smoke.mts
$env:NEBULA_HANDOFF_FIXTURE='yes'
python -B sdk/smoke.py
$env:NEBULA_VERIFY_SCHEMA='yes'
$env:NEBULA_TEST_AGENT_ONLY='yes'
node tests/agent-handoff.browser.mjs
node tests/mcp-reference.browser.mjs
$cases = 'automation-flow-graph','automation-review','automation-recovery','automation-coverage','automation-lunar','automation-stream','static'
foreach ($case in $cases) {
    python -B validation/guarded_graphics.py $case
    if ($LASTEXITCODE) { throw $case }
}
```

For the staged web check, prepare a public build with the existing rights-cleared release configuration. Keep `NEBULA_CHECK_LIVE` unset. Set `NEBULA_AGENT_MISSIONS=yes` and `NEBULA_VERIFY_SCHEMA=yes`, then run `node tests/hosted-mcp.browser.mjs`. An installed Codex CLI is required. Results go to `output/agent-platform` and the standalone reference check writes `output/Automation-bridge/sdk.json`. Review artifacts for private data before copying new snapshots here.
