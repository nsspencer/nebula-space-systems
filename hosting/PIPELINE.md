# Static hosting with independent data releases

The repository ships with publishing disabled. Local development, LAN launchers, the [standalone static build](STATIC.md) and the [Node installation](README.md) remain available. No Cloudflare account or token is required for local tests.

- [Production checks](../.github/workflows/production.yml) test both builds on main. When approved and enabled, a separate job builds the selected static mode (including live feed checks in scheduled mode) and audits and uploads only `.orbital-cache/pages-public/` to a pre-existing Cloudflare Pages project. The commit marker `[no deploy]` skips both app delivery paths on push.
- [Data refresh](../.github/workflows/feeds.yml) runs independently on a timer or manual dispatch on main. It reads public sources, validates records and stages snapshots in a private D1 database. It uploads only changed releases to a second static Pages project. Neither a visitor nor a cache miss can reach D1. Data changes never create Git commits or trigger app rebuilds. A timed job can run independently of a push marked `[no deploy]` once enabled.
- Browsers run propagation, weather processing, analysis and rendering. NASA/EOX imagery, cloud observations and NOAA lightning use their existing direct paths. No Worker service or always-on Node process is required. There is no incoming element POST, server push, shared proxy cache or remote control of local tools on Pages. Use the local installation for those integrations. Browser storage is origin-specific. Export projects before changing domains.

## Local verification

Use Node 24 and Chrome or Chromium. Run serially from the repository root. The tools lockfile isolates Wrangler and the local Cloudflare simulator from the local application.

```sh
npm ci --ignore-scripts --no-audit --no-fund
(cd hosting/tools && npm ci --ignore-scripts --no-audit --no-fund)
npm run build:production
npm run build:static
npm run test:static
npm run test:publisher
npm run test:d1
npm run build:pages
node tests/hosting.browser.mjs
```

In PowerShell, run the second command using `Push-Location hosting/tools`, then the npm command and `Pop-Location`. The publisher suite uses generated provider responses, SQLite-backed D1 REST fixtures and a local Miniflare test with real catalog seeds and a separate loopback origin serving files to Chromium. It builds a separate test site under `.orbital-cache/pages-preview`. No credentials, live feed requests or deployments are needed. It tests failure recovery, competing writers, retention, the approval gates, CORS and browser integrity checks. It cannot verify the eventual account permissions, provider behavior, actual D1 network or custom domain configuration.

## Pick the billing model before launch

- **Standalone** serves the entire app from one Pages project, with no private database or scheduled job. Set `ORBIT_DATA_MODE=standalone` and `ORBIT_PUBLISH=disabled`. Active elements and launch sites come from the packaged snapshots. The browser can update the broad catalog and environment tables directly where providers allow it. See [static behavior](STATIC.md) for refresh intervals and fallbacks.
- **Scheduled** uses two Pages projects and one private Cloudflare D1 database on Workers Free. Only the publisher needs storage access. Visitors can view both static sites without an account. The feed site contains a manifest and verified gzip files, with a no-store pointer, immutable blob URLs and a CORS header for the intended site. CORS does not restrict who can download public files. Do not add a Worker, Pages Function, storage proxy or database-backed public endpoint.

[Static Pages requests](https://developers.cloudflare.com/pages/functions/pricing/) are free. Check [Pages limits](https://developers.cloudflare.com/pages/platform/limits/) and allow room for app releases and manual retries. At most 372 scheduled runs in a 31-day month produce at most 372 data uploads, and unchanged releases skip the upload.

[D1 Free](https://developers.cloudflare.com/d1/platform/pricing/) stops accepting requests at quota. Verify the account is on Workers Free before setting the confirmation variable. Remove the confirmation and stop updates before upgrading or transferring the account. Limits and prices may change. The publisher uses the [D1 REST API](https://developers.cloudflare.com/api/d1/methods/query/) directly from Actions, with no deployed Worker. It caps a run at 450 SQL requests and conservatively reserves at most 240 MB of encoded snapshot payloads, below the [500 MB free database limit](https://developers.cloudflare.com/d1/platform/limits/). Table overhead and other account activity are separate. Each compressed chunk is at most 384 KiB before encoding. Neither R2 nor its credentials are used.

Private repository Actions minutes are separate. Before enabling jobs, check the account allowance and [configure a blocking Actions budget](https://docs.github.com/en/billing/how-tos/set-up-budgets) for the repository. Allow for checks, retries, other repositories and runner rounding. The four-minute refresh timeout limits runaway jobs. If a refresh fails, the last complete static release stays online.

## Release setup for later

1. Complete the [public data and asset review](PUBLIC-RELEASE.md) before exposing any files. Both modes ship fallback data. Protect main and restrict workflow, variable and secret changes.
2. Create a [Direct Upload Pages project](https://developers.cloudflare.com/pages/how-to/use-direct-upload-with-continuous-integration/) with production branch main for the app. Keep native Git auto-deploy disconnected. Use an account-scoped Pages Edit token. Connect the app domain only when ready to go public.
3. **Scheduled only**. Create a second Direct Upload Pages project for data. Keep its pages.dev endpoint accessible for release checks. In a verified Workers Free account create one dedicated, private D1 database. Use a separate D1 Edit token limited to the account. Do not reuse the Pages token. D1 Edit can affect other databases on that account. There is no public database binding. The publisher creates its own two tables. Do not seed D1 with private projects, credentials or observer data.
4. Set repository Actions variables and secrets. Never put a credential in public build variables or the static folder. Skip the D1, provider and data project settings for standalone.

| Kind | Names | Purpose |
| --- | --- | --- |
| Variable | `CLOUDFLARE_ACCOUNT_ID` | Cloudflare account ID shared by both jobs |
| Variable | `ORBIT_D1_ID` | Dedicated database UUID |
| Secret | `ORBIT_D1_TOKEN` | D1 Edit for the publisher only |
| Review | `ORBIT_D1_FREE_CONFIRMED=yes` | Set only after verifying Workers Free in Billing. Required for any provider poll. |
| Optional reviews | `ORBIT_GRAB_CLEARED`, `ORBIT_METEOSAT_CLEARED`, `ORBIT_CLOUD_ASSETS_CLEARED` | GRAB and archived reference images need an explicit `yes`. The rendered Meteosat WMS layers are included by default. Set ORBIT_METEOSAT_CLEARED=no to disable them. |
| Optional secret pair | `SPACE_TRACK_IDENTITY`, `SPACE_TRACK_PASSWORD` | Authorized direct Space-Track GP download in place of the Above Us broad feed. Both or neither. Direct mode uses non-decayed objects with epochs in the past ten days. It can omit older records. A refusal never initiates an automatic source switch. |
| Variable | `ORBIT_SITE_ORIGIN`, `ORBIT_FEED_ORIGIN` | Bare HTTPS origins without paths or trailing slashes, for example `https://www.example.com` and `https://data.example.com` |
| Variable | `ORBIT_PAGES_PROJECT`, `ORBIT_FEED_PROJECT` | Distinct app and data Pages projects, respectively |
| Variable | `ORBIT_DATA_MODE` | Explicitly choose `standalone` or `scheduled` |
| Secret | `CLOUDFLARE_API_TOKEN` | Pages project checks and uploads only |
| Review | `ORBIT_DATA_REVIEWED=yes` | Shared approval for data, Pages and the legacy Node path. Check other switches before enabling. |
| Switches | `ORBIT_PUBLISH=enabled`, `ORBIT_PAGES=enabled` | Independent data and website switches. Keep `ORBIT_DEPLOY` unset for Pages. |

5. After approval, set the review gate. For scheduled mode only, enable data publishing first. Run **Nebula Space Systems data refresh** manually with resume set to none. Inspect the first complete revision, source dates, counts and credits. Connect the data domain to the data Pages project. Check the public domain with `node hosting/preflight.mjs` and both origin variables.

6. For either mode, enable Pages and manually run **Nebula Space Systems production checks** on main. Later unmarked pushes to main repeat the verified delivery. Verify the real domain with a cold browser and another device. Monitor failed workflows and quota usage. Disable each switch separately to stop future updates. Disabling a switch leaves previously published content online.

## Freshness and recovery

The cron trigger is at minute 17 every two hours UTC. [GitHub can delay scheduled jobs](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule). These intervals are minimum spacings, not delivery guarantees. Browser tabs check the pointer after startup, on return to visibility and roughly every five minutes while visible.

| Input | Publisher policy |
| --- | --- |
| CelesTrak Active | Check the directory for a newer publication. Reserve at least two hours between CSV attempts. |
| Broad GP | Every two hours from Above Us, supplemented when stale, or optional direct Space-Track login |
| Space weather and Earth orientation | Every three hours and daily respectively, conditional when supported |
| SATCAT and owner codes | Daily |
| GCAT mission classifications and launch sites | Every seven and thirty days respectively. New unrecognized sites need a reviewed model and mapping in the app. |

The app build and audit use a separate output directory. A change that removes public assets requires a fresh build directory. Only the upload folder is public. Keep the file hashes in `.orbital-cache/pages-review.json` with the release record. Rebuild with the same approved flags and origins when collecting this evidence locally.

Only one job may publish at a time. D1 conditional writes protect the private `publisher/state.json` lease, reservations and staged pointer. The job timeout is four minutes and the lease expires after 30 minutes. Never clear the ledger to force a retry. A GitHub-hosted runner can share provider limits with unrelated users. Do not rotate addresses to evade a refusal.

- When the Above Us snapshot is over 24 hours old, the publisher checks the [Caelo Works CelesTrak mirror](https://github.com/caelo-works/tle-mirror). It verifies the catalog and timestamp against the release hashes, checks TLE pairs, requires at least 90% overlap with the stored catalog and 85% of incoming epochs within 3.5 days, and keeps the newer epoch per ID. IDs absent from the TLE source retain their original epochs, including six-digit IDs. The provenance file records both inputs. A newer primary publication restores normal operation. Direct authenticated Space-Track mode never uses this fallback.
- A missing or failed source prevents the initial complete release. Subsequent good updates can reuse the last validated input for a failed source. Inspect failed runs and stale-data warnings. GP retrieval time and individual orbital epochs are different. The direct login uses retrieval time for the source date. Above Us uses the upstream time.
- The scheduled publisher retries a connection once after one second only for known pre-HTTP failures during CelesTrak GP, environment or SATCAT retrieval. It keeps the original deadline, conditional headers and reservation. An ambiguous disconnect, an HTTP response or a body failure never triggers another download in the same run. After two failed connections, other due requests to that host wait for the next run without spending their reservations. Independent providers continue.
- The Actions summary distinguishes an **Action required** incident from a **Degraded** refresh using verified data. It shows the last successful check for each source, including conditional HTTP 304 responses. Check time and upstream publication time can differ. Older ledgers can show unknown check times until the first successful poll.
- A single temporary transport failure can use a complete prior release with a warning. The freshness budgets are eight hours for Active and space weather, 24 hours for the broad catalog and 52 hours for daily Earth orientation and owner data. The daily allowance covers one missed daily poll plus scheduling drift. Catalog budgets use publication time. Tables use the last successful check or, conservatively, the last saved change. A missed request on cooldown stays visible without incrementing the miss counter. Do not use resume for connection failures.
- A second failed poll, expired fallback, invalid data or refused access raises a failure. The private ledger remembers the source and error after a complete revision is verified. The same incident remains visible as an ongoing warning on later runs. Changed errors, transport failures crossing freshness budgets, both catalogs exceeding 24 hours together, and a refusal after explicit resume raise new failures. Successful recovery rearms alerts. An existing provider pause from an older publisher carries forward. Incomplete initial releases, storage errors, integrity failures on export and failed deployments always fail.
- A CelesTrak HTTP refusal pauses that provider across jobs. Review the cause and resolve overlapping downloads, account access or usage restrictions. Only then dispatch the data workflow with resume set to celestrak or spacetrack. Reservations still apply.
- Every new file is verified by readback before the pointer changes. The public `feeds/revision.json` contains a sequence, dates and SHA-256 references for catalog, provenance, launch sites, weather and EOP. D1 keeps the current private inputs and the newest two staged public releases. The next run reclaims older and interrupted uploads under the publisher lease. The Pages export also includes the last public revision’s blobs when still available. A failed upload is retried on the next run. Interrupted uploads can leave unreferenced objects. If D1 state is lost, recover it before retrying. The updater stops when a live Pages revision has no corresponding state or has a newer sequence.
- The browser validates the hash and expanded size, stores verified files in Cache Storage and rejects regressing revisions. On outage, it reuses verified files where available. A fresh browser can still use bundled catalog and site data. Import CSVs for missing environment tables. Never clear all site data to repair a feed cache.
- For application rollback use a previously verified Pages release. For a data incident stop the workflow, preserve request history, restore any damaged objects from backup and publish corrected inputs at a **higher** sequence. Do not point clients back to a lower sequence or replace live files with differently hashed data.
