# Static hosting with independent data releases

The repository ships with publishing disabled. Local development, LAN launchers, the [standalone static build](STATIC.md) and the [Node installation](README.md) remain available. No Cloudflare account or token is required for local tests.

- [Production checks](../.github/workflows/production.yml) test both builds on main. When approved and enabled, a separate job checks the live public feeds, builds the app with the reviewed data domain and uploads only `.orbital-static/` to a pre-existing Cloudflare Pages project. The commit marker `[no deploy]` skips both app delivery paths on push.
- [Data refresh](../.github/workflows/feeds.yml) runs independently on a timer or manual dispatch on main. It reads public sources, validates records and publishes static gzip files to R2. Data changes never create Git commits or trigger app rebuilds. A timed job can run independently of a push marked `[no deploy]` once enabled.
- Browsers run propagation, weather processing, analysis and rendering. NASA/EOX imagery, cloud observations and NOAA lightning use their existing direct paths. No Worker service or always-on Node process is required. There is no incoming element POST, server push, shared proxy cache or remote control of local tools on Pages. Use the local installation for those integrations. Browser storage is origin-specific. Export projects before changing domains.

## Local verification

Use Node 24 and Chrome or Chromium. Run serially from the repository root. The tools lockfile isolates Wrangler and the S3 signer from the local application.

```sh
npm ci --ignore-scripts --no-audit --no-fund
(cd hosting/tools && npm ci --ignore-scripts --no-audit --no-fund)
npm run build:production
npm run build:static
npm run test:static
npm run test:publisher
node tests/hosting.browser.mjs
```

In PowerShell, run the second command using `Push-Location hosting/tools`, then the npm command and `Pop-Location`. The publisher suite uses generated provider responses, signed requests to an in-memory conditional object store and a separate loopback origin serving files to Chromium. It builds a separate test site under `.orbital-cache/publisher-preview`. No credentials, live feed requests or deployments are needed. It tests failure recovery, competing writers, retention, the approval gates, CORS and browser integrity checks. It cannot verify the eventual account permissions, provider behavior, actual R2 network or custom domain configuration.

## Release setup for later

1. Complete the [public data and asset review](PUBLIC-RELEASE.md) before exposing either bucket data or the site. Check the applicable source terms, caching and export rights. Even with direct GP credentials the website ships its Above Us and CelesTrak fallback seeds. Protect main, review changes to workflows and restrict who can change Actions variables and secrets.
2. Create two **dedicated** R2 buckets. Keep the private bucket entirely private with no public domain or development URL. It holds the durable polling ledger and validated inputs. Do not apply a blanket expiry policy to either bucket. Back up the private state with the corresponding public revision. Give a dedicated S3 key object read/write access to only these two buckets.
3. Connect the public bucket to a [custom domain](https://developers.cloudflare.com/r2/buckets/public-buckets/) such as `https://data.nebulaspacesystems.com`. Only the publisher should write here. Disable the development URL. Bypass edge caching for `/feeds/revision.json`. Cache `/feeds/blobs/*.gz` by hash. Serve gzip files as `application/gzip` with no Content-Encoding transformation. Set [bucket CORS](https://developers.cloudflare.com/r2/buckets/cors/) for the actual app origin. CORS is a browser rule. Anyone with a public URL can still read the data.

```json
[
  {
    "AllowedOrigins": ["https://app.nebulaspacesystems.com"],
    "AllowedMethods": ["GET", "HEAD"],
    "MaxAgeSeconds": 3600
  }
]
```

4. Create a [Direct Upload Pages project](https://developers.cloudflare.com/pages/how-to/use-direct-upload-with-continuous-integration/) with main as its production branch. Configure the app custom domain. Leave native Git auto-deploy disconnected to prevent a second unreviewed deployment path. Use a separate account-scoped Pages Edit API token. If readers will use another hostname, add it to CORS too.
5. Set the repository Actions variables and secrets below. Store secrets only in GitHub Actions. Never put a credential in a public build variable or the static folder.

| Kind | Names | Purpose |
| --- | --- | --- |
| Variable | `CLOUDFLARE_ACCOUNT_ID` | Cloudflare account ID shared by both jobs |
| Variable | `R2_PUBLIC_BUCKET`, `R2_PRIVATE_BUCKET` | Two distinct bucket names |
| Secret | `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | R2 S3 credentials scoped to those buckets |
| Optional secret pair | `SPACE_TRACK_IDENTITY`, `SPACE_TRACK_PASSWORD` | Authorized direct Space-Track GP download in place of the Above Us broad feed. Both or neither. Direct mode uses non-decayed objects with epochs in the past ten days. It can omit older records. A refusal never initiates an automatic source switch. |
| Variable | `ORBIT_SITE_ORIGIN`, `ORBIT_FEED_ORIGIN` | Bare HTTPS origins without paths or trailing slashes, for example `https://app.nebulaspacesystems.com` and `https://data.nebulaspacesystems.com` |
| Variable | `ORBIT_PAGES_PROJECT` | Existing Pages project name |
| Secret | `CLOUDFLARE_API_TOKEN` | Pages job only |
| Review | `ORBIT_DATA_REVIEWED=yes` | Shared approval for data, Pages and the legacy Node path. Check other switches before enabling. |
| Switches | `ORBIT_PUBLISH=enabled`, `ORBIT_PAGES=enabled` | Independent data and website switches. Keep `ORBIT_DEPLOY` unset for Pages. |

6. After approval, enable data publishing first. Run **Orbital Field data refresh** manually with resume set to none. Inspect the first complete revision, source dates, counts and credits. Check the public domain with `node hosting/preflight.mjs` and both origin variables. Only then enable Pages and manually run **Orbital Field production checks** on main. Later unmarked pushes to main repeat the verified delivery. Verify the real domain with a cold browser and another device. Monitor failed workflows and quota usage. Disable each switch separately to stop future updates. Disabling a switch leaves previously published content online.

## Freshness and recovery

The cron trigger is at minute 17 each hour. [GitHub can delay scheduled jobs](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule). These intervals are minimum spacings, not delivery guarantees. Browser tabs check the pointer after startup, on return to visibility and roughly every five minutes while visible.

| Input | Publisher policy |
| --- | --- |
| CelesTrak Active | Check the directory for a newer publication. Reserve at least two hours between CSV attempts. |
| Broad GP | Every two hours, using Above Us with checksum verification by default or optional Space-Track login |
| Space weather and Earth orientation | Every three hours and daily respectively, conditional when supported |
| SATCAT and owner codes | Daily |
| GCAT mission classifications and launch sites | Every seven and thirty days respectively. New unrecognized sites need a reviewed model and mapping in the app. |

Only one job may publish at a time. R2 conditional writes protect the private `publisher/state.json` lease, reservations and public pointer. The job timeout is 20 minutes and the lease expires after 30 minutes. Never clear the ledger to force a retry. A GitHub-hosted runner can share provider limits with unrelated users. Do not rotate addresses to evade a refusal.

- A missing or failed source prevents the initial complete release. Subsequent good updates can reuse the last validated input for a failed source. Inspect failed runs and stale-data warnings. GP retrieval time and individual orbital epochs are different. The direct login uses retrieval time for the source date. Above Us uses the upstream time.
- A CelesTrak HTTP refusal pauses that provider across jobs. Review the cause and resolve overlapping downloads, account access or usage restrictions. Only then dispatch the data workflow with resume set to celestrak or spacetrack. Reservations still apply.
- Every new file is verified by readback before the pointer changes. The public `feeds/revision.json` contains a sequence, dates and SHA-256 references for catalog, provenance, launch sites, weather and EOP. Replaced snapshots are retained for seven days. Interrupted uploads can leave unreferenced objects. Check both the current and retained releases before any manual cleanup.
- The browser validates the hash and expanded size, stores verified files in Cache Storage and rejects regressing revisions. On outage, it reuses verified files where available. A fresh browser can still use bundled catalog and site data. Import CSVs for missing environment tables. Never clear all site data to repair a feed cache.
- For application rollback use a previously verified Pages release. For a data incident stop the workflow, preserve request history, restore any damaged objects from backup and publish corrected inputs at a **higher** sequence. Do not point clients back to a lower sequence or replace live files with differently hashed data.
