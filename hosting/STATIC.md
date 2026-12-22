# Static Orbital Field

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

## What changes

| Feature | Static behavior |
| --- | --- |
| Mission analysis, reports, projects and scripting | Same browser modules, Web Workers and WebAssembly. No project upload. Settings and storage belong to each browser origin. Export projects from the original site and import on a new domain or port. Local automation tools still require their own local setup. |
| Globe, sky, maps and ride-along | Same shaders, models, textures and relief grids. The browser decompresses local elevation files as needed. NASA GIBS and EOX requests use the existing direct tile queue and browser caching. External services see requests, including the geographic tiles requested. |
| Catalog | Start from packaged elements and the browser's latest usable sources. Visible tabs check the small revision file every five minutes. The browser also checks Above Us hourly and CelesTrak Active at most every two hours when due. Publication times and cached status are shown per source. An unchanged catalog does not reset propagation. |
| Cloud imagery and motion | A browser worker decodes NASA GIBS and EUMETSAT imagery, classifies coverage and keeps two recent scans per region. It requests earlier observations after the first image for motion estimation. The same cloud, shadow and motion code renders the results. Older or missing data can yield partial coverage, cached observations or reference imagery. |
| Lightning | Fetch NOAA GOES GLM files in the browser, decode with HDF5 WASM and use the same quality filtering and playback logic. Coverage depends on the instruments and availability of recent files. No synthetic strikes fill gaps. |
| Earth orientation and space weather | On-demand CelesTrak daily tables use 24-hour and 3-hour cache periods respectively. CSV import remains available. |
| Updates and writes | Static files cannot receive a POST to `/api/elements`, send an event stream or share server caches. Browser polling replaces the event stream. Use the trusted local server for pushes. |

Static mode needs a modern browser with module workers, WebGL 2, WASM, OffscreenCanvas and gzip DecompressionStream. Keep the device clock correct. A new client may need more bandwidth, memory and startup time for weather than a shared Node host. Browser Cache Storage and Web Locks coordinate catalog refreshes where available. Independent devices do not share these locks. This is a static website with online feeds, not an offline mirror.

## Site configuration for a future release

1. Review [data and publishing restrictions](README.md), including the rights to distribute the bundled snapshots, maps, examples and spacecraft models. A private Git repository does not make the served files private.
2. Use `npm ci` and `npm run build:static` from the repository root. The normal build uses the tracked seeds and makes no feed requests. The output contains only allowed browser files, bundled examples and public inputs. The default observer is Greenwich. It excludes private observer settings, project output, local caches and server code.
3. Serve **only** `.orbital-static/` at the root of its own HTTPS origin. A subdirectory or a file URL will break absolute paths. Preserve URLs, query strings, case, the custom 404 page and the rules in `_headers`. On other hosts configure the equivalent headers, especially the network restrictions for the inspection and extension workers. Serve JS and MJS as JavaScript and WASM as `application/wasm`. Enable text compression and ETag revalidation. Do not rewrite missing modules to HTML.
4. Publish a complete directory atomically. The build rejects unexpected files, symbolic links in output and files above 25 MiB. The tested export was about 398 MB across 1,120 files, with a largest file of about 19.1 MB. This includes optional examples, models and global elevation cells loaded on demand.
5. The repository workflow verifies both builds. It has no static publishing step. Set up a separate static host connection only after approval. A commit marked `[no deploy]` also skips the existing Node release step on push.

### Data freshness and provider limits

A refresh can return older data than expected even when the HTTP request succeeds. Check the displayed source dates and individual element epochs before using results. A source with an acquisition error or a publication date more than a day old is marked cached. Browser requests omit credentials and referrers. Providers can restrict CORS, change content or enforce quotas, especially for users sharing one public IP.

An optional `npm run build:static -- --refresh` requests updated catalog seeds at build time. It works independently from local server data. It exits on provider failure before writing the export. Keep the last successful build. Do not attach this option to every commit or retry a blocked download. Follow the [CelesTrak usage policy](https://celestrak.org/usage-policy.php) for the entire network, including other clients and servers. The normal build, tests and GitHub checks use bundled or synthetic data. No scheduled network job is enabled.

If a CelesTrak request returns a visible HTTP error, browser refresh for that source pauses. Inspect the source tooltip or editor message. After resolving the provider issue, close other tabs and remove only the affected entry in browser developer tools under Cache Storage → `orbital-static-feeds-v1`, then reload. Clearing all site data would also erase local projects. For a larger audience plan shared, permissioned feed distribution before launch.

## Verification

- `npm run test:static` compares exported assets with the source allowlist, compares browser cloud resampling with sharp, boots the real sky and editor from a files-only server, checks relief and exercises synthetic catalog updates, cache recovery, provider refusal, daily tables, weather and lightning decoding. External requests are intercepted.
- For a controlled visual comparison run `node tests/static.browser.mjs` separately with `ORBIT_TEST_GLOBE=local` and then `ORBIT_TEST_GLOBE=1`. Each writes globe and map screenshots under `output/static-preview/` using the same fixed clock, one satellite, compact graphics and reference clouds. On Windows the browser tests use the memory guard.
- `node tests/static-providers.browser.mjs` is an optional network check for individual tiles, observation dates, catalog metadata and a historical NOAA scan. It is excluded from CI. Run only when permitted by provider request limits.
- Local and versioned Node verification uses `npm run build:production`, `npm run test:hosting` and `node tests/hosting.browser.mjs`. Test hardware and live provider availability independently before rollout.
