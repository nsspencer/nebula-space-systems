# Nebula Space Systems launch review

December 23, 2026 UTC · Windows, Chrome 159, Node 22.18, local Codex CLI. This is a sampled operational review. It does not certify scientific accuracy, load capacity or every browser.

## Live observations before the changes

| Area | Evidence | Action |
| --- | --- | --- |
| Hosted agent access | Studio and the bridge both excluded the HTTPS site. Codex also rejected discovery without MCP cache metadata. | Fixed in the candidate. Test both ends together after publication. |
| Public data | All five feed files matched the manifest hashes and uncompressed sizes and allowed the correct site origin. Revision 1 contained 54 launch sites and two overlapping catalogs. | Continue checking freshness separately from download integrity. |
| Orbital accuracy | Active contained 16,956 records dated Dec 23 at 00:06 UTC. The broad catalog contained 33,018 records dated Dec 1 at 15:27 UTC. The public Above Us manifest confirmed that same older Space-Track source timestamp. | Use recent elements for quantitative work. The merge picks the newest available epoch per ID. The candidate flags selections beyond the existing sky-view 3.5-day threshold in the globe, map and ride. That threshold is a display hint, not an accuracy guarantee. |
| Viewer | Loaded the globe, found ISS by NORAD ID, opened the 2D map, and separately searched and selected a visible object in the sky. | Keep automated runs in separate guarded sessions. |
| Project inspector | Loaded a synthetic scenario on the production inspector page and exported its inventory. | Retain the isolated local-file workflow. |
| Links | The apex redirect lost the query in a Studio deep link. | Share canonical HTTPS www URLs. Fix the forwarding rule separately and verify that path and query survive. |

## Candidate acceptance

- Used the installed Codex executable with a disposable configuration. No paid model turn or personal configuration change. The real client discovered 43 tools including pairing, refused workspace access before pairing, and could not edit with read-only permission.
- With explicit grants, created a scenario, previewed and committed the look-angle example, ran the job, checked 361 samples and a paginated CSV, opened a separate Studio copy and revoked access. The computation completed before Earth graphics initialized. The test grants local-network permission in the disposable browser. Real users may see a prompt.
- Rechecked numeric-loopback pairing, denial of another browser origin, Unicode transport and revocation. The hosted listener accepts only the configured canonical site and remains bound to loopback. See [setup and privacy](../BRIDGE.md).
- 210 targeted tests across 35 suites/files and 13 publisher tests passed. Guarded browser checks covered the static header layout, sky, editor modules, source outages, weather raster, lightning decoding, metadata, EOP, space weather and rejection of a corrupt update. The public file audit passed.
- Cold starts prefer a verified published catalog before falling back to the bundled copy after a short wait. Warm starts retain the local cache. The fixture checked that a healthy data host avoids a redundant bundled download.

## Remaining priorities

1. **Catalog freshness.** Investigate a fresh, authorized full-catalog source if the upstream archive stays frozen. The publisher supports optional direct Space-Track credentials. Confirm access and public redistribution terms before switching. No new credentials or data agreements were configured.
2. **Memory.** The guarded ISS ride opened and its map controls worked in the candidate. The guard subsequently terminated the browser job around 1.7 GiB private memory, including automation overhead. Some earlier combined runs also exceeded the guard. This is not a clean ride endurance pass or proof of a leak. Profile allocation by stage before expanding device support. Reduced memory mode now bounds spacecraft texture resolution and keeps only one vehicle, with no change to automatic texture quality.
3. **Compatibility.** Verify the released site with a fresh profile and the downloaded bridge. Test other browsers, local-network policies and agent clients separately. No remote/cloud-only agent connection, DNS edit, hardware stress test or fleet-scale benchmark was included.

## Repeatable checks

Run `npm run build:static`, `npm run test:static`, `npm run test:publisher` and the configured `npm run build:pages`. Run `node --test tests/bridge-transport.test.mjs tests/globe.test.mjs`. Use `node tests/hosted-mcp.browser.mjs` for the release candidate with Codex installed, or set `NEBULA_CHECK_LIVE=yes` after deployment. The live check compares the download with the locally built script before pairing. The candidate check serves local assets at the expected origin in an isolated test browser.

Set `NEBULA_REVIEW` to one of `globe`, `sky`, `inspect`, `studio` or `ride` and run `node tests/launch-review.browser.mjs` once per view. Set `NEBULA_CANDIDATE=yes` to substitute the local Pages build. Keep the Windows process-tree guard enabled.
