# Static Nebula Space Systems

Use this build for a dedicated HTTPS site with no running application server. Use [the Node installation](README.md) for shared feed ingestion, the LAN tile proxy, offline caches or trusted local element pushes. The source checkout and both output directories can coexist.

## Preview

From the repository root with Node 24 or 22.18+, run

```sh
npm ci
npm run build:static
npm run test:static
npm run preview:static
```

Open [the globe](http://127.0.0.1:4180/), [the map](http://127.0.0.1:4180/?view=map) or [the sky](http://127.0.0.1:4180/?view=sky). Stop the preview with Ctrl+C. The preview reads files from `.orbital-static/` and listens only on loopback. No application API runs on that port. For the existing local application use `npm start` on port 4173. Existing LAN and offline launchers still use Node.

## Scheduled updates

For a Pages launch without a database, select `ORBIT_DATA_MODE=standalone` and `ORBIT_PUBLISH=disabled`. For shared updates, select `ORBIT_DATA_MODE=scheduled` and follow the release checklist. Public feeds are static files on a second Pages project. Only the publisher can access D1. The public Pages workflow runs `npm run build:pages` and checks its own restricted output. Use `build:static` for a local, full-asset preview.

For the [Pages and D1 pipeline](PIPELINE.md), a dedicated Actions workflow updates the catalog, owner and purpose labels, launch sites, Earth orientation and space weather. The site uses a fixed HTTPS feed origin. Browsers check the release pointer every five minutes while visible, verify compressed files and retain good copies. They never request CelesTrak or Above Us directly in this configuration. The packaged catalog and sites still work on a cold start without the data domain. Daily tables need one successful load or a CSV import. Weather imagery, lightning and Earth tiles keep their direct browser paths.

## What changes with a standalone static build

| Feature | Static behavior |
| --- | --- |
| Mission analysis, reports, projects and scripting | Same browser modules, Web Workers and WebAssembly. No project upload. Settings and storage belong to each browser origin. Export projects from the original site and import on a new domain or port. Local automation tools still require their own local setup. |
| Globe, sky, maps and ride-along | Same shaders, models, textures and relief grids. The browser decompresses local elevation files as needed. NASA GIBS and EOX requests use the existing direct tile queue and browser caching. External services see requests, including the geographic tiles requested. |
| Catalog | Start from packaged elements. Visible tabs check the site revision every five minutes and can check the public Above Us manifest hourly. The Active feed comes from published snapshots only. A source that fails or is more than a day old is marked cached. |
| Cloud imagery and motion | A browser worker fetches NASA GIBS and EUMETSAT WMS imagery independently. The two Meteosat regions start with smaller infrared and classification maps, then upgrade in place. Each pair uses one timestamp. A failed upgrade retains the preview. The weather readout identifies reduced resolution and missing regions. Motion estimation uses a separate earlier scan. The globe and map share the resulting raster. |
| Lightning | Fetch NOAA GOES GLM files in the browser, decode with HDF5 WASM and use the same quality filtering and playback logic. Coverage depends on the instruments and availability of recent files. No synthetic strikes fill gaps. |
| Earth orientation and space weather | On-demand CelesTrak daily tables use 24-hour and 3-hour cache periods respectively. CSV import remains available. |
| Updates and writes | Static files cannot receive a POST to `/api/elements`, send an event stream or share server caches. Browser polling replaces the event stream. Use the trusted local server for pushes. |

Static mode needs a modern browser with module workers, WebGL 2, WASM, OffscreenCanvas and gzip DecompressionStream. Keep the device clock correct. A new client may need more bandwidth, memory and startup time for weather than a shared Node host. Browser Cache Storage and Web Locks coordinate catalog refreshes where available. Independent devices do not share these locks. This is a static website with online feeds, not an offline mirror.

## Site configuration for a future release

1. Resolve the [public release checklist](PUBLIC-RELEASE.md). A private Git repository does not make the served files private.
2. Use `npm ci` and `npm run build:static` from the repository root. The normal build uses the tracked seeds and makes no feed requests. The output includes allowlisted assets, notices, the matching Above Us manifest, bundled examples and public inputs. The default observer is Greenwich. Private observer settings, user projects, push data, server code and cache directories are excluded.
3. Serve **only** `.orbital-static/` at the root of its own HTTPS origin. A subdirectory or a file URL will break absolute paths. Preserve URLs, query strings, case, the custom 404 page and the rules in `_headers`. On other hosts configure the equivalent headers, especially the network restrictions for the inspection and extension workers. Serve JS and MJS as JavaScript and WASM as `application/wasm`. Enable text compression and ETag revalidation. Do not rewrite missing modules to HTML.
4. Publish a complete directory atomically. The build rejects unexpected files, symbolic links in output and files above 25 MiB. The tested export was about 398 MB across 1,130 files, with a largest file of about 19.1 MB. This includes optional examples, models and global elevation cells loaded on demand.
5. The repository workflow verifies both builds. The optional Cloudflare Pages and Node delivery paths are mutually exclusive and disabled by default. A commit marked `[no deploy]` skips both delivery paths on push. Data refresh has separate controls.

## Data freshness and provider limits

### One Active publisher

The normal build is reproducible from the repository and never contacts CelesTrak. To update the Active snapshot run `npm run build:static -- --refresh` on **one designated machine with persistent storage**. Its default cache is `.orbital-cache`. If using `CATALOG_CACHE`, point it at the same trusted directory as the local Node ingestion process. Use a single responsible operator per external IP. A second clean CI runner, separate cache directories or another app behind the same router cannot coordinate automatically. The [CelesTrak policy](https://celestrak.org/usage-policy.php) applies across the network.

The publisher acquires an exclusive lock, honors existing poll timestamps, reuses valid cached Active records and checks for a newer publication when due. Only the validated orbital rows, publication time, retrieval time and publication identifier are included. The build separately checks the Above Us manifest. A refused request stops the refresh before the export is written. Keep the last verified export. Do not run the network option on every Git push.

For a future public site, refresh the public data independently from source releases. Publish the complete verified `feeds/` set together, with `revision.json` changing last if the host lacks atomic updates. Keep the most recent accepted publication when rebuilding the code. A fresh checkout with the normal build otherwise restores the older tracked snapshots. Static clients pick up feed changes without application-server requests. Without an operator or scheduled publisher, the Active overlay remains at its last published epoch. The broad Above Us feed can still update independently. No schedule or deployment has been enabled.

### Recovery

On a provider HTTP error the publisher records a pause in `active-poll.json`. Check the diagnostic, network ownership, provider publication time and [usage guidance](https://celestrak.org/NORAD/documentation/gp-data-formats.php) before resuming. Correct duplicate jobs first. After review, with publishers stopped, remove only the `paused` property from that JSON file, preserving the `next` timestamp and `active.json`, and restart the service. An abandoned `active-publisher.lock` may be removed only after confirming no publisher is running. Do not delete the shared catalog to force a download.

EOP and space weather are separate on-demand browser requests. After resolving a provider refusal, close other tabs and remove only the affected `cached-space` or `cached-eop` entry under Cache Storage → `orbital-static-feeds-v1`. Reload. Clearing all site data would erase local projects. Independent browsers can still share provider limits on these requests.

## Verification

- `npm run test:static` compares exported assets with the source allowlist, compares browser cloud resampling with sharp, boots the real sky and editor from a files-only server, checks relief and exercises synthetic catalog updates, cache recovery, provider refusal, daily tables, weather and lightning decoding. External requests are intercepted.
- Run `node tests/static-clouds.browser.mjs` after `npm run build:pages` to check all five geostationary regions, the Indian Ocean to Himawari overlap, and both Aqua AIRS polar composites. The worker samples the 75° and 85° latitude bands, then reports spherical area with valid data before and after blending. This optional check requires working upstream feeds and uses no WebGL scene.
- For a controlled visual comparison run `node tests/static.browser.mjs` separately with `ORBIT_TEST_GLOBE=local` and then `ORBIT_TEST_GLOBE=1`. Each writes globe and map screenshots under `output/static-preview/` using the same fixed clock, one satellite, compact graphics and reference clouds. On Windows the browser tests use the memory guard.
- `node tests/static-providers.browser.mjs` is an optional network check for individual tiles, observation dates, catalog metadata and a historical NOAA scan. It is excluded from CI. Run only when permitted by provider request limits.
- Local and versioned Node verification uses `npm run build:production`, `npm run test:hosting` and `node tests/hosting.browser.mjs`. Test hardware and live provider availability independently before rollout.
