# Static hosting with independent data releases

The repository ships with publishing disabled. Local development, LAN launchers, the [standalone static build](STATIC.md) and the [Node installation](README.md) remain available. No Cloudflare account or token is required for local tests.

- [Production checks](../.github/workflows/production.yml) test both builds on main. When approved and enabled, a separate job builds the selected static mode (including live feed checks in scheduled mode) and uploads only `.orbital-static/` to a pre-existing Cloudflare Pages project. The commit marker `[no deploy]` skips both app delivery paths on push.
- [Data refresh](../.github/workflows/feeds.yml) runs independently on a timer or manual dispatch on main. It reads public sources, validates records and stages snapshots in private R2 storage. It uploads only changed releases to a second static Pages project. Neither a visitor nor a cache miss can reach R2. Data changes never create Git commits or trigger app rebuilds. A timed job can run independently of a push marked `[no deploy]` once enabled.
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

## Pick the billing model before launch

- **Standalone** serves the entire app from one Pages project, with no R2 subscription or scheduled job. Set `ORBIT_DATA_MODE=standalone` and `ORBIT_PUBLISH=disabled`. Active elements and launch sites come from the packaged snapshots. The browser can update the broad catalog and environment tables directly where providers allow it. See [static behavior](STATIC.md) for refresh intervals and fallbacks.
- **Scheduled** uses two Pages projects and two private R2 Standard buckets. Only the publisher needs storage access. Visitors can view both static sites without an account. The feed site contains a manifest and verified gzip files, with a no-store pointer, immutable blob URLs and a CORS header for the intended site. CORS does not restrict who can download public files. Do not add a Worker, Pages Function, storage proxy or R2 public hostname.

[Static Pages requests](https://developers.cloudflare.com/pages/functions/pricing/) are free. Check [Pages limits](https://developers.cloudflare.com/pages/platform/limits/) and allow room for app releases and manual retries. At most 372 scheduled runs in a 31-day month produce at most 372 data uploads, and unchanged releases skip the upload.

The scheduled job checks both buckets before writing. It pauses on incomplete inventory, more than 800 listed objects per bucket or insufficient room in a combined 2 GB budget including checkpoint reserves. A run can dispatch at most 128 storage requests, or 47,616 for 372 scheduled runs. Cleanup drains at most 24 old objects per run. Use a single writer. Manual jobs and unrelated account usage are extra. [R2 overages](https://developers.cloudflare.com/r2/pricing/) are billable. These application checks and [billing alerts](https://developers.cloudflare.com/billing/manage/budget-alerts/) cannot guarantee a zero invoice. Keep R2 off to remove this exposure.

Private repository Actions minutes are separate. Before enabling jobs, check the account allowance and [configure a blocking Actions budget](https://docs.github.com/en/billing/how-tos/set-up-budgets) for the repository. Allow for checks, retries, other repositories and runner rounding. The four-minute refresh timeout limits runaway jobs. If a refresh fails, the last complete static release stays online.

## Release setup for later

1. Complete the [public data and asset review](PUBLIC-RELEASE.md) before exposing any files. Both modes ship fallback data. Protect main and restrict workflow, variable and secret changes.
2. Create a [Direct Upload Pages project](https://developers.cloudflare.com/pages/how-to/use-direct-upload-with-continuous-integration/) with production branch main for the app. Keep native Git auto-deploy disconnected. Use an account-scoped Pages Edit token. Connect the app domain only when ready to go public.
3. **Scheduled only**. Set up another Direct Upload Pages project for data. Connect the data hostname to that Pages project. Keep both R2 Standard buckets private, without a custom domain or r2.dev URL. The historically named `R2_PUBLIC_BUCKET` holds release candidates. The other holds the polling ledger and inputs. Scope one S3 key to object read and write on these buckets only. Back up matching revisions and state together. Avoid blanket expiration policies.
4. Set repository Actions variables and secrets. Never put a credential in public build variables or the static folder. Skip the R2, provider and data project settings for standalone.

| Kind | Names | Purpose |
| --- | --- | --- |
| Variable | `CLOUDFLARE_ACCOUNT_ID` | Cloudflare account ID shared by both jobs |
| Variable | `R2_PUBLIC_BUCKET`, `R2_PRIVATE_BUCKET` | Two distinct private bucket names |
| Secret | `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | R2 S3 credentials scoped to those buckets |
| Optional secret pair | `SPACE_TRACK_IDENTITY`, `SPACE_TRACK_PASSWORD` | Authorized direct Space-Track GP download in place of the Above Us broad feed. Both or neither. Direct mode uses non-decayed objects with epochs in the past ten days. It can omit older records. A refusal never initiates an automatic source switch. |
| Variable | `ORBIT_SITE_ORIGIN`, `ORBIT_FEED_ORIGIN` | Bare HTTPS origins without paths or trailing slashes, for example `https://www.example.com` and `https://data.example.com` |
| Variable | `ORBIT_PAGES_PROJECT`, `ORBIT_FEED_PROJECT` | Distinct app and data Pages projects, respectively |
| Variable | `ORBIT_DATA_MODE` | Explicitly choose `standalone` or `scheduled` |
| Secret | `CLOUDFLARE_API_TOKEN` | Pages upload steps only |
| Review | `ORBIT_DATA_REVIEWED=yes` | Shared approval for data, Pages and the legacy Node path. Check other switches before enabling. |
| Switches | `ORBIT_PUBLISH=enabled`, `ORBIT_PAGES=enabled` | Independent data and website switches. Keep `ORBIT_DEPLOY` unset for Pages. |

5. After approval, set the review gate. For scheduled mode only, enable data publishing first. Run **Orbital Field data refresh** manually with resume set to none. Inspect the first complete revision, source dates, counts and credits. Check the public domain with `node hosting/preflight.mjs` and both origin variables.

6. For either mode, enable Pages and manually run **Orbital Field production checks** on main. Later unmarked pushes to main repeat the verified delivery. Verify the real domain with a cold browser and another device. Monitor failed workflows and quota usage. Disable each switch separately to stop future updates. Disabling a switch leaves previously published content online.

## Freshness and recovery

The cron trigger is at minute 17 every two hours UTC. [GitHub can delay scheduled jobs](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule). These intervals are minimum spacings, not delivery guarantees. Browser tabs check the pointer after startup, on return to visibility and roughly every five minutes while visible.

| Input | Publisher policy |
| --- | --- |
| CelesTrak Active | Check the directory for a newer publication. Reserve at least two hours between CSV attempts. |
| Broad GP | Every two hours, using Above Us with checksum verification by default or optional Space-Track login |
| Space weather and Earth orientation | Every three hours and daily respectively, conditional when supported |
| SATCAT and owner codes | Daily |
| GCAT mission classifications and launch sites | Every seven and thirty days respectively. New unrecognized sites need a reviewed model and mapping in the app. |

Only one job may publish at a time. R2 conditional writes protect the private `publisher/state.json` lease, reservations and staged pointer. The job timeout is four minutes and the lease expires after 30 minutes. Never clear the ledger to force a retry. A GitHub-hosted runner can share provider limits with unrelated users. Do not rotate addresses to evade a refusal.

- A missing or failed source prevents the initial complete release. Subsequent good updates can reuse the last validated input for a failed source. Inspect failed runs and stale-data warnings. GP retrieval time and individual orbital epochs are different. The direct login uses retrieval time for the source date. Above Us uses the upstream time.
- A CelesTrak HTTP refusal pauses that provider across jobs. Review the cause and resolve overlapping downloads, account access or usage restrictions. Only then dispatch the data workflow with resume set to celestrak or spacetrack. Reservations still apply.
- Every new file is verified by readback before the pointer changes. The public `feeds/revision.json` contains a sequence, dates and SHA-256 references for catalog, provenance, launch sites, weather and EOP. R2 retains replaced snapshots for at least seven days. The Pages export also includes the last public revision’s blobs when still available. A failed upload is retried on the next run. Interrupted uploads can leave unreferenced objects. Check both the current and retained releases before any manual cleanup.
- The browser validates the hash and expanded size, stores verified files in Cache Storage and rejects regressing revisions. On outage, it reuses verified files where available. A fresh browser can still use bundled catalog and site data. Import CSVs for missing environment tables. Never clear all site data to repair a feed cache.
- For application rollback use a previously verified Pages release. For a data incident stop the workflow, preserve request history, restore any damaged objects from backup and publish corrected inputs at a **higher** sequence. Do not point clients back to a lower sequence or replace live files with differently hashed data.
