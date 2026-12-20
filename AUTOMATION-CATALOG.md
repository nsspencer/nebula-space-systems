# Pin an exact live satellite revision

`of_satellites` searches the same catalog and uses the same element capture logic as Studio. The first search reads the local `/api/catalog` endpoint into a private browser worker. Later searches and previews use that snapshot until a refresh, close or disconnect. A refresh changes only the lookup snapshot. Pinned scenario records remain fixed. Only an explicit commit can change the current paired session's private mission branch.

A **read** grant permits search and preview. A **run** grant additionally enables SGP4 differences with a prior pin. A **write** grant is required to commit. Export requires **export**. No observer, project overlays, weather inputs, server error details or external addresses are requested by the lookup. Catalog provenance includes feed names, publication dates, cache flags, capture time, version and a SHA-256 digest of the locally served payload.

## Paired client example

Use a connected client from [agent-client.mjs](agent-client.mjs). The mission must be open in the paired session. This example deliberately requires an online feed and elements within 24 hours of capture.

```js
let revision
async function call(name, args = {}) {
  const reply = await client.call(name, args)
  if (!reply.ok) throw Error(JSON.stringify(reply.error))
  revision = reply.revision
  return reply.data
}
const satellites = args => call('of_satellites', args)
const policy = {requireOnline:true, maxAgeHours:24, maxSnapshotHours:1}
const found = await satellites({mode:'search', query:'25544', policy})
const {snapshot} = found
const target = found.items.find(s => s.norad === '25544')
if (!target) throw Error('No eligible ISS record in this capture')
const preview = await satellites({mode:'preview', id:target.id, snapshot,
  policy:found.policy, revision})
console.log(preview.change, preview.evidence, preview.comparisons)
// Permit a new pin only. A replacement needs a separate explicit review.
if (preview.change === 'new' && preview.proposal) {
  const pin = await satellites({mode:'commit', snapshot,
    proposal:preview.proposal, revision})
  console.log(pin.id, pin.evidence.revision)
}
```

## Discovery and policy

`search` accepts Studio `query`, `type` and `orbit` plus an owner code and purpose. Find current choices in `catalog.facets`. Follow `next` as the next zero-based `page` with the same filters and snapshot. Studio returns up to 24 items per page. Exact NORAD or name hits precede prefix and substring matches. Each match includes an ID such as `sat:25544`, raw NORAD ID, TLE or OMM format, element epoch, signed age in hours, element revision and catalog classifications.

Use the same `policy` object for search and preview. A commit automatically rechecks the preview's snapshot age. All date fields are UTC Unix milliseconds.

| Setting | Effect |
|---|---|
| asOf | Reference time for signed age. Defaults to capture time. |
| epochFrom, epochTo | Inclusive date bounds for the selected orbital elements. |
| maxAgeHours | Maximum absolute time separation between the reference and element epoch. |
| allowFuture | Set false to disallow elements after the reference. Defaults to true. |
| maxSnapshotHours | Maximum elapsed time since capturing the local catalog. |
| requireOnline | Reject offline data or a feed marked as cached after an upstream failure. Defaults to false. |

Without explicit limits, old and future epochs remain visible. A recent capture can still contain old elements. `asOf` filters the records that are actually present. It cannot reconstruct a historical catalog. A fresh snapshot with no eligible result is a reason to inspect the dates and sources.

## Review, replace or roll back

`preview` returns the exact record, receipt, current change category and comparison epochs. With a prior pin and a run grant it also returns TEME position separation in km and velocity separation in m/s at distinct mission start, current and stop times. A null difference means no baseline, unavailable permission or failed propagation. These differences measure disagreement between element sets, not accuracy against truth.

- `new` can be committed with the one-use proposal from preview.
- `unchanged`, `newer` and same-epoch `revised` pins require `replace:true` on a new preview. An unchanged record normally needs no action.
- `older` requires both `replace:true` and `allowOlder:true`. Inspect the earlier epoch and changed state before committing.

Only the latest proposal in the session remains valid. A new preview, explicit `refresh`, `close`, disconnect, successful commit or mission revision change invalidates it. Use `of_history` with `direction:'undo'` or `'redo'` and the current revision for rollback. Save the result using `of_export` with `kind:'project'` and `private:true` only when authorized. Public orbital exports intentionally omit the private catalog capture receipt. Retain the search and commit replies for full source digest and policy evidence.

## Verification

Run `node --test tests/automation-catalog.test.mjs tests/catalog-freeze.test.mjs` and `node tests/automation-catalog.browser.mjs`. The [browser regression](output/Automation/catalog/verified.json) serves two fixed ISS publications to make the sequence reproducible. It checks permissions, freshness, snapshot identity, element replacement, rollback and a 1.114825865 km state difference at 2026-12-16T00:00:00Z. The regression does not measure the current live feed or its availability.
