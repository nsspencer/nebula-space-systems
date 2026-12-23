# Nebula Space Systems on a disconnected network

Use **Portable Studio** on one Windows computer or open a shared site's internal HTTPS URL. Both work under an ordinary user account. The browser runs mission calculations, projects, workers, visuals and approved tools. Chat needs a running model service on the computer or internal network. A browser with a compatible agent can use site tools. A conventional MCP client can use an existing relay or an explicitly enabled local bridge.

## Portable Studio for Windows

1. Extract the **entire** `Nebula-Portable.zip` to a local folder. Double-click **Start Nebula.exe** under your usual account, then **Open Studio**. Leave that window open. The included launcher uses Windows .NET Framework 4.8 and binds only to `127.0.0.1`. There is no installer, system service, certificate installation, Node requirement or firewall change.
2. **Local defaults** enables the standard Ollama, LM Studio and vLLM addresses on `localhost` and `127.0.0.1` at ports 11434, 1234 and 8000 respectively. An existing legacy MCP bridge can pair on port 4174. Nothing probes these ports at startup.
3. For another address, select the provider **in the launcher before opening Studio**. Enter its full URL, such as `http://127.0.0.1:9000/v1` or `https://models.internal:8443/v1`. Studio preselects it. One extra origin is available per run. Use a private IPv4 address or a name ending in `.internal`, `.lan`, `.local` or `.home.arpa` with an already trusted HTTPS certificate for LAN services. HTTP is limited to loopback. Keep credentials out of URLs. The launcher never needs model tokens.
4. In **Connect AI**, choose **Test connection** for a model, select a tool-capable model, review permissions and connect. Enter tokens here only. An MCP relay requires the room URL and a separate tab credential. Close the panel to use Studio without AI. If a service rejects browser connections, it must allow the exact Studio origin (normally `http://127.0.0.1:4186`) through CORS. Use a service approved for your data and disable cloud fallback for disconnected work.
5. Save your project, disconnect the agent in Studio and close its tab before stopping the launcher or switching services. The browser connects to AI directly. Stopping the local file server alone cannot end a connection in an open tab. Reuse the same browser and Studio port for saved data. On a port conflict, close your other launcher or select a different Studio port and open an exported project.

The launcher runs [as the invoking Windows user](https://learn.microsoft.com/en-us/windows/win32/sbscs/application-manifests). The local build is unsigned. Use a trusted copy and follow your organization's application policies. It checks the bundled files against its embedded inventory at startup. Keep the folder unchanged while it runs. The extra origin and preselected URL are applied to in-memory responses only. Dedicated workers and extension sandboxes keep their existing network restrictions. No models or weights are bundled.

### Preparing a personal distribution

On a Windows build machine with the repository dependencies, run `npm run build:portable -- --zip`. Transfer the ZIP under `output` and verify its printed SHA-256 through a trusted channel. The recipient only needs the extracted folder. For refreshed data use the same optional `--pack DIRECTORY --digest TRUSTED_SHA256` inputs described below and a fresh `--out DIRECTORY`. Transfer and extract the new bundle together. The launcher refuses mismatched site files.

For a cross-platform static build with the standard loopback ports, use `npm run build:disconnected -- --personal --out .orbital-cache/personal` and serve it as below. This version has no Windows launcher or session-specific extra origin. The packaging options `--personal` and `--policy` are mutually exclusive. Managed deployments retain their own restrictions.

## Prepare and inspect a shared site

Use the repository's Node.js build environment with locked dependencies already available. The packaging commands perform no downloads. Run from the repository root.

```sh
npm run build:disconnected
npm run verify:disconnected
npm run preview:disconnected
```

Preview listens only on `127.0.0.1:4183`. The default output is `.orbital-cache/disconnected`. Use `-- --out .orbital-cache/lan-v2` on build and `-- --from .orbital-cache/lan-v2` on verify or preview for subsequent versions. Output directories must be new. A failed build may leave an incomplete directory. Serve only a version that passes verification. Never point the public deployment at the disconnected tree.

The default build uses the checked-in catalog, sites, fonts, libraries, WASM, relief, base maps, spacecraft, cloud reference and mission examples. Neither private observer preferences nor the machine's tile cache are scanned. Direct images, remote catalogs, polar scans, lightning, push updates and browser geolocation are disabled. The clock advances using the installed elements. **Offline** alerts and catalog dates help distinguish estimates from current observations.

Open the globe's weather and imagery panel to inspect catalog dates, environment coverage, cloud observations, tile count, build time and allowed AI origins. Choose **Save snapshot details** to retain these dates with a study. In the sky view use the **Offline** link next to SGP4. In the advanced propagator use **Use offline pack** for EOP and solar weather or import a mission-specific CSV.

### What the default data can support

* The bundled catalog snapshot tested here contained 33,018 full and 16,961 active rows before deduplication, with 54 launch sites. Publication dates were December 1 and December 13, 2026 respectively. Inspect the actual element epochs for your scenario.
* Historical EOP spans December 2, 2023 through April 5, 2024. Solar weather supports March 2 through April 3, 2024. These observations reproduce the repository's Orekit validation inputs. Daily flux uses the previous day's value. The centered mean includes future measurements and is appropriate for historical replay. These historical dates are independent of the orbit catalog. An out-of-range epoch raises an error when loading the table.
* The default globe has a global day map, city lights, reference clouds and local terrain. It includes no streamed detail tiles. Add regional detail where needed. An optional timestamped cloud image replaces the reference. Cloud motion and current lightning require live inputs and remain unavailable here.

## Enable approved internal AI services

Shared builds without a policy enable no additional network origins. The site maintainer can supply a JSON file outside the served directory. Use exact canonical origins without paths, trailing slashes, queries or credentials. The following example enables an internal model and a separate MCP relay.

```json
{
  "allowedOrigins": ["https://models.internal:8443", "https://relay.internal"],
  "providers": ["ollama", "openai", "relay"],
  "serviceUrls": {"ollama":"https://models.internal:8443", "openai":"https://models.internal:8443/v1"},
  "role": "operator",
  "maxGrants": ["read", "run", "write"],
  "allowSharing": true,
  "requireToken": true,
  "auditLimit": 100
}
```

```sh
npm run build:disconnected -- --policy ./lan-settings.json --out .orbital-cache/lan-v2
npm run verify:disconnected -- --from .orbital-cache/lan-v2
```

* The immutable offline flag is set by the build. Allowed roles are `observer`, `operator` and `analyst`. Role, approved grants and the human's session permissions all apply. For a site with no AI collaboration set `allowSharing` to false. Policy is public and applies to the whole installation. Enforce identity and access at the internal service or reverse proxy.
* Providers include `webmcp`, `ollama`, `lmstudio`, `vllm`, `openai`, `a2a`, `relay` and `bridge`. Requiring a token excludes unauthenticated site tools and the legacy bridge. WebMCP requires a compatible client that can operate on your disconnected network. A hosted agent on the internet cannot reach this site.
* For Ollama enter `https://models.internal:8443` in **Connect AI** and test the connection. For an OpenAI-compatible Chat Completions API include its base path, typically `/v1`. LM Studio and vLLM use the same protocol. For A2A enter the Agent Card URL. Discovery and follow-up requests must stay on the approved origin. The verified model must support tools to drive Studio.
* For a LAN MCP relay allow its HTTPS origin, configure `relay`, and enter the room URL ending in `/mcp/ROOM`. The site enables matching WebSocket origins for relay use. Keep tab and agent credentials separate. A loopback-only stdio bridge is an optional compatibility path for the HTTP IPv4 loopback preview when `http://127.0.0.1:4174` and `bridge` are both approved.
* Prefer internal DNS names ending in `.internal`, `.lan`, `.local` or `.home.arpa`. Private IPv4 and single-label hostnames are accepted over HTTPS. Browser CSP handling of bare IPs can vary. Use internal DNS for IPv6 services. HTTP works only for `localhost` or `127.0.0.1`. Configure CORS on each service for the exact Studio origin, including preflight and required authorization headers. Do not enable wildcard CORS or disable certificate checks.
* Keep DNS internal and restrict outbound traffic on workstations, hosts, attached agents and model services. Application policy controls browser requests initiated by the site. It cannot constrain an operator's browser extensions, a separate agent process, OS features, service-side routing or DNS configuration. Use private model weights and disable any provider cloud fallback separately.

## Install on an internal web host

Copy the whole verified version directory. Only its `www` subdirectory is a document root. The supplied Caddyfile serves static files, maps `/inspect`, and uses a private CA. It disables automatic trust installation. Run the following on an existing Caddy host from the version directory after configuring internal DNS for `nebula.internal` or setting `NSS_HOST` to the intended internal hostname.

```sh
caddy validate --config Caddyfile
caddy run --config Caddyfile
```

Use managed certificate trust. Distribute the internal CA's public root through your organization's approved method. Protect CA keys and server credentials outside the document root. If a reverse proxy already terminates trusted TLS, serve `www` there with the exact response policies in `headers.json`.

| Requests | Policy in headers.json |
| --- | --- |
| Documents including `/` | `document` |
| JavaScript modules including every worker script | `worker` |
| `/extension-worker.mjs` and `/inspection-worker.mjs` | `sandbox` |

Set one matching Content-Security-Policy per response. Use the Caddyfile for the other headers and MIME types. Serve `.mjs` as JavaScript. Preserve the import map text, avoid HTML transformations, support HEAD and revalidate on every load. `_headers` is supplementary and does not configure a generic web server. Startup refuses insecure origins and missing or changed policies before creating the app's workers. A local file URL will not work.

See [worker security policy](https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API/Using_web_workers#content_security_policy), [WebAssembly and script policy](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/script-src), [CSP host matching](https://www.w3.org/TR/CSP3/#framework-directive-source-list) and [Caddy internal TLS](https://caddyserver.com/docs/caddyfile/directives/tls#internal).

## Transfer a data update

A pack is a plain directory with schema version 1, an exact file inventory and SHA-256 hashes. Pack changes never include code or AI settings. Use a trusted source and check redistribution permissions for each dataset.

```sh
npm run pack:disconnected -- --from .orbital-cache/disconnected --out .orbital-cache/data-v2 --source ./updates
npm run verify:disconnected -- --from .orbital-cache/data-v2
```

Omit `--source` to export the existing datasets unchanged. Otherwise place only replacements or additions in the updates directory. Use the same directory layout as the exported pack.

| Relative path | Format |
| --- | --- |
| `feeds/catalog.json` and `feeds/aboveus-manifest.json` | Replace together from a trusted static export. Full and active element arrays, labels, numeric version, publication times and a matching full catalog provenance version are required. |
| `orbit-assets/spaceports/sites.geojson` | Launch-site feature collection using the existing app schema. |
| `feeds/space.csv`, `feeds/eop.csv` | Ordered consecutive UTC dates and complete numeric columns in the CelesTrak format. Match exported headers. Preserve observed and predicted flags. Include a prior day for solar flux. |
| `feeds/cloud.jpg` and `feeds/cloud.json` | Global 2:1 equirectangular cloud mask, north up, black clear and white overcast. Metadata example `{"observedAt":"2024-03-18T03:00:00Z"}`. |
| `orbit-assets/earth-*` | Use only the existing exported raster, coastline and boundary filenames. Keep original projections, meaning, formats, source credits and 2:1 aspect ratio. |
| `tiles/day/Z/Y/X.jpg`, `tiles/night/Z/Y/X.png` | Optional 512 px square WGS84 GIBS tiles, levels 4–7. Row before column. |
| `tiles/surface/Z/Y/X.jpg` | Optional 256 px square EOx WGS84 land tiles, levels 8–13. Row before column. |

Use authorized offline datasets. Packaging does not scrape remote providers. Imagery files are validated for image format and dimensions, with the viewer's 2 MiB per detail tile limit and a 32 MiB, 8192 × 4096 global raster ceiling. The generated sparse index prevents requests for missing detail. On-screen imagery falls back to the local overview. Start from a clean base pack to omit previously installed optional tiles or masks.

Transmit the printed pack fingerprint over a separately authenticated channel. The inventory detects corruption, while a trusted fingerprint protects against substitution. On the receiving build machine replace the uppercase value below with that fingerprint. A new build must receive the desired policy explicitly.

```sh
npm run build:disconnected -- --pack ./data-v2 --digest TRUSTED_SHA256 --policy ./lan-settings.json --out .orbital-cache/lan-v3
npm run verify:disconnected -- --from .orbital-cache/lan-v3
```

Alternatively transfer a complete rebuilt site and check its own fingerprint with `npm run verify:disconnected -- --from ./lan-v3 --digest TRUSTED_SITE_SHA256`. Switch the static root as a single version, retain the previous directory for rollback, and have users reload. Keep the same HTTPS origin for their browser storage. Existing projects retain already pinned inputs. Explicitly apply new measurements when changing them.

## Verification

After preparing a Windows bundle, run `npm run test:portable` and `node tests/portable.browser.mjs`. Set `NSS_PORTABLE` to the extracted directory when testing another build. These check the executable, origins, CSP, rejection of a mismatched bundle, streaming and approved Studio edits using a loopback Ollama protocol fixture.

Run `npm run test:disconnected` for permissions, archival numerical parity, corruption, tile loading and response policies. After a build, run `node tests/disconnected.browser.mjs` for a memory-guarded browser check. Set `NSS_BUNDLE` to the version directory if you changed the output path. The test checks sky and Studio startup, worker isolation, zero external app destinations, missing-header rejection, and an isolated loopback Ollama-compatible fixture. It does not establish compatibility with a particular installed model, browser-agent extension, physical disconnected network or certificate installation.
