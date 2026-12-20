# Reproduce a live selection

Choose a catalog spacecraft in Live, switch to Analysis and select **Review live selection** on the new scenario form. Set the times and check the proposed orbit before **Create & pin**. The separate project dialog has **Pin selected**. Opening that dialog alone does not add a live object. You can also use **Insert → Catalog snapshot**. For an existing object use **Review catalog refresh**. Cancel keeps the pinned input.

The review compares the element sets at the scenario start, cursor and end, omitting duplicate times. The distances and speeds measure disagreement between propagations. Neither propagation is a truth observation. An older set or a correction at the same epoch deserves review. A missing state means no comparison. The display time can be ahead of the capture clock during accelerated playback.

A pin includes the orbit, catalog version, source dates, element epoch, capture and display time, Earth rotation convention and the available weather observation dates. A cloud motion estimate has a separate epoch. Cached, absent and partial sectors can differ. This records the context without archiving global imagery or every lightning event. Reopening a project offline reproduces the orbit. It cannot recreate weather from the timestamps alone.

Use a private project or OFP bundle to preserve the receipts. A redacted share omits them. Older projects can have a trajectory without a receipt. A refresh requires a new proposal if the prior pinned elements or scenario changed.

## Scripting

The public analysis module exposes `liveContext`, `catalogProposal`, `describeCapture` and `pinProposal`.

```js
const context = liveContext({weather, lightning, observed, displayTime, rate})
const proposal = catalogProposal(project, {record, metadata, context}, satellite)
console.table(proposal.comparisons)
console.log(describeCapture(proposal.evidence))
const next = pinProposal(project, proposal)
```

Provide the same satellite.js library as the onboard SGP4 propagator to compute the optional differences. Times are UTC Unix milliseconds. Only the last call creates an updated copy. A review uses the exact source row captured with its catalog version.

## Regression evidence

Run `node --test tests/catalog-freeze.test.mjs` and `node tests/catalog-freeze.browser.mjs`. The archived input consists of two ISS element sets collected from the local feed cache. Check [the replay](output/Catalog-capture/replay.json), [review screen](output/Catalog-capture/refresh.jpg) and [offline calculation](output/Catalog-capture/recomputed.jpg). The offline replay matched all 1,441 sample vectors. This tests reproducibility separately from forecast accuracy.
