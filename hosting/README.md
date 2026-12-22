# Orbital Field hosting

For a website served entirely as files, use [the static build](STATIC.md). This guide covers the separate Node service with shared feed ingestion, caching and server-sent updates.

## Preview without a public host

Use Node 24 (or Node 22.18+) from the repository root. Local development still uses `npm start`. The LAN command and optional tile proxy are unchanged. Nothing in this guide calls a hosting API.

```sh
npm ci
npm run build:production
npm run test:hosting
node tests/hosting.browser.mjs
npm run start:production -- --offline
```

Open [the loopback preview](http://127.0.0.1:4173/?view=sky). Use a free PORT if another instance is running. Drop `--offline` to allow upstream feed refreshes and direct browser imagery. The preview uses Greenwich, ignores observer.json and pushed elements, reads curated examples instead of local output, and defaults to a separate `.orbital-cache/production` directory. Use a dedicated empty CATALOG_CACHE if overriding it. Keep development and public deployments on separate origins. Browser projects and the last usable catalog are local to the origin and browser profile.

The build creates one prefix from the complete asset graph and the build recipe. This preserves relative imports, workers and circular dependencies. A change to one file can invalidate that whole prefix. Rebuild after changing source. The root HTML revalidates and the versioned files can be reused for a year. The previous release remains addressable for lazy imports by open tabs for one subsequent deployment. Studio, scenario editing and spacecraft meshes load on demand. No mission computation or project uploads are introduced.

## What to measure

* The 627-entry test build compressed 179.27 MB of eligible files to 31.23 MB with Brotli, including optional example data. These are total build sizes, not a page weight. The bundled 33,092-object catalog transferred as 1.71 MB gzip versus 5.79 MB JSON on loopback. These measurements do not predict concurrent capacity.
* Inspect `/healthz` for the release, catalog count and readiness. On the server, poll `http://127.0.0.1:4173/internal/metrics` for RSS, heap, connections, active requests, slow responses over two seconds, errors, rate limits, uptime and publication timestamps. Counters reset on restart. Check the service journal for ingestion errors. Alert on failed readiness, new errors, growing queues, stale sources or sustained memory pressure. Monitor free disk independently.
* Production admits 120 API requests in a burst and replenishes five per second per peer. It allows 16 event streams per peer and 2,048 in aggregate. A single heartbeat covers all connections. A blocked receiver disconnects and retries with jitter. See [http.mjs](http.mjs). Adjust for real NAT traffic after measuring it.
* The default live feed disk budget is 1,024 MiB. ORBIT_CACHE_MIB can change it, with a minimum of 512. Catalog tables reserve 128 MiB. Weather owns the balance. Only one process may ingest into a cache. Expired unreferenced cloud files and abandoned temporary writes are reclaimed. Writes that exceed the budget fail without overwriting the last published data. This budget excludes releases, npm, logs, existing files from other installations and the optional local tile proxy. Allow disk for three releases during updates.
* The catalog worker uses one origin-local Cache Storage entry where supported. It can show a cached catalog pending the initial event. A missed event is checked within 60–75 seconds while visible. One-revision patches carry changed rows, metadata, ordering and removals. Large changes, missed revisions and invalid patches fall back to a full snapshot. The scripting endpoint still returns the complete current feed. The browser remains responsible for SGP4, coordinates, analysis, sensor interpretation and drawing.

## Before any external access

The release gate starts closed. A private GitHub repository does not hide files sent to a viewer. Review each data source for the intended audience. These checks do not establish redistribution rights.

| Source | Review before opening access |
| --- | --- |
| [Above Us](https://aboveus.space/) and [Space-Track](https://www.space-track.org/documentation) | Verify downstream permission for raw OMM, labels, exports, snapshots, and the bundled seeds. Permission for this public service remains unconfirmed. |
| [CelesTrak usage policy](https://celestrak.org/usage-policy.php) | Keep a single ingestion host. Directory checks are hourly. Active CSV downloads are spaced at least two hours apart. Space weather and EOP refresh after three and 24 hours respectively. Preserve credits and confirm republication terms. |
| [EOX 2016](https://cloudless.eox.at/documentation/faq) | Preserve attribution, CC BY 4.0 and Copernicus notices. Direct access is subject to fair use. Do not publish a standalone tile service. |
| [EUMETSAT](https://user.eumetsat.int/resources/user-guides/data-registration-and-licensing), [NASA](https://www.earthdata.nasa.gov/data/tools/gibs), [NOAA](https://registry.opendata.aws/noaa-goes/) | Check product-specific terms, particularly redistribution of original weather samples. Keep source and observation times visible. |
| Models, maps and example projects | Review bundled licenses, model ownership, example contents and publication rights before enabling a site. Avoid including personal data in tracked examples. |

Keep the site gated until these items are resolved. The viewer's direct imagery requests reveal its IP and requested map areas to imagery providers.

## Future Linux installation

These are templates. An operator must provision the host, SSH key, DNS, TLS ingress and optional CDN. No hosted service is included.

1. Use a Linux host with Node 24 at `/usr/bin/node`, npm, GNU tar, flock, sudo, systemd and Caddy 2.8+. Use separate unprivileged accounts `orbital` (service) and `orbit-deploy` (release receiver). Create `/srv/orbital/releases` with the parent and releases directory owned by orbit-deploy, readable and traversable by orbital. Keep deployments on one filesystem. The service must have no write access to releases.
2. Install [the service](orbital-field.service) in /etc/systemd/system. Reload systemd and enable it for boot. The receiver starts it after installing a release. Allow the deploy account passwordless sudo **only** for `/usr/bin/systemctl restart orbital-field.service` and `/usr/bin/systemctl stop orbital-field.service`. The unit starts privately on loopback. The systemd memory limits are starting values for a 4 GiB host. Inspect real peaks before adjusting.
3. Install [receive.sh](receive.sh) as a root-owned executable at /usr/local/libexec/orbital-receive. Use a dedicated SSH key with `restrict,command="/usr/local/libexec/orbital-receive"` in front of its public key in the deploy account's authorized_keys. Treat this key as permission to release executable code. Restrict SSH access, protect main and review workflow changes. Keep root access and machine management separate.
4. Put [Caddyfile](Caddyfile) behind the intended hostname. Set ORBIT_PASSWORD_HASH in Caddy's environment using [Caddy's password hash command](https://caddyserver.com/docs/caddyfile/directives/basic_auth). Validate before reload. Expose HTTPS and the required [certificate validation ports](https://caddyserver.com/docs/automatic-https), keep port 4173 private and protect management access. The private profile uses HTTP Basic authentication. Tools that intentionally omit credentials, including the isolated automation catalog reader, need a trusted private route. Do not loosen the reader's credential policy.
5. For eventual deployment, configure the [workflow](../.github/workflows/production.yml) with repository variable ORBIT_DEPLOY_HOST and secrets ORBIT_DEPLOY_KEY and ORBIT_KNOWN_HOSTS. Verify the server host key independently. Use the actual SSH host, not a proxied website hostname. Leave ORBIT_DEPLOY unset for checks only. After data review set ORBIT_DATA_REVIEWED to `yes` and ORBIT_DEPLOY to `enabled` to authorize automatic deployment on verified main pushes or a manual main run. These are software gates, not proof of legal clearance.
6. The receiver installs production dependencies before switching symlinks and restarting the service. A brief interruption is possible. The new release must match its manifest, serve its app module and have a nonempty catalog. Failed checks restore and verify the old release. A failed first launch stops the service. If a host loses power during a switch, inspect current and previous before restarting. A manual rollback can also use a reviewed Git revert and another verified push. No project database migration is required.

## Optional public CDN

Only after clearance, switch the intended site to public access, remove the private login and set `ORBIT_PUBLIC=1` in /etc/orbital-field.env before restarting. **This flag controls cache headers only.** Never enable shared caching for a protected site. Keep the internal routes blocked. Use a same-host reverse proxy with strict origin TLS. Restrict origin traffic to trusted edge addresses and configure Caddy trusted proxies and its verified client IP placeholder before using per-IP limits behind an edge. Never trust arbitrary visitor-supplied forwarding headers.

The [Cloudflare rule examples](cloudflare-rules.json) are ordered rule objects for a future [cache ruleset](https://developers.cloudflare.com/cache/how-to/cache-rules/create-api/). Validate them against the chosen plan and merge with existing rules. Retain the full query string, respect [origin cache directives](https://developers.cloudflare.com/cache/concepts/cache-control/), preserve Content-Encoding and Age, and avoid script rewriting. Use tiered caching if supported.

| Routes | Policy |
| --- | --- |
| /static/, /catalog/, /orbit-weather/, /orbit-relief/ | Shared immutable content with origin TTLs. Weather files stream on an edge miss. |
| /api/weather and /api/lightning | Shared for three seconds, including quality or revision in the key. The browser compensates for Age. |
| Root, /api/config, /api/catalog, /api/catalog/head, /api/updates and other routes | Bypass edge caching. Never buffer or cache the event stream. |

Confirm repeat edge hits, real IP attribution, SSE reconnection, fresh catalog transitions and a forced rollback on staging before public launch. Local tests cover a simulated rollback, browser cache reuse and both local and release assets. They do not certify live infrastructure or capacity.
