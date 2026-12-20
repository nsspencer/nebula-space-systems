# Lunar mission analysis in a paired browser

Use `of_lunar` with the **run** grant to estimate a lunar study, preview an orbit, inspect station and Earth relay visibility, export contact tables and produce a Workbench document. The native lunar worker calculates geometry and locates events in the browser. A preview leaves the mission unchanged. Only a separate `of_commands` commit with **write** can insert the generated components. File export requires **export**.

## Start an analysis

With a paired client, create or open a scenario first. UTC times are Unix milliseconds. This example uses a 12-hour scenario beginning at 2024-04-14T00:00:00Z. Create that period with `of_new` if replaying the validation case.

```js
let revision
async function call(tool, args = {}) {
  const reply = await client.call(tool, args)
  if (!reply.ok) throw Error(JSON.stringify(reply.error))
  revision = reply.revision
  return reply.data
}
async function finish({id:job}) {
  while (true) {
    const status = await call('of_job', {job})
    if (status.state === 'complete') return job
    if (status.state !== 'running') throw Error(JSON.stringify(status))
    await new Promise(resolve => setTimeout(resolve, 100))
  }
}
const lunar = args => call('of_lunar', args)
const catalog = await lunar({mode:'catalog'})
const settings = {
  id:'selene', name:'Selene',
  orbit:{axisKm:1857.4, eccentricity:0.004, inclinationDeg:78,
    nodeDeg:45, periDeg:20, meanDeg:15, epochOffsetS:0},
  station:{latitudeDeg:53, longitudeDeg:-174, heightKm:0}, mask:8,
  newRelay:{id:'sat:3000000290', name:'Equatorial relay', semiMajorAxisKm:42164.17,
    eccentricity:0.001, inclination:4, raan:120, argument:33, anomaly:90},
  stepSeconds:120, searchSeconds:15
}
console.log(await lunar({mode:'estimate', settings}))
const job = await finish(await lunar({mode:'run', settings}))
const samples = await call('of_results', {job, count:50})
console.table(samples.summary.run.durations)
const contacts = await finish(await lunar({mode:'table', job, table:'contacts'}))
const csv = await call('of_export', {kind:'csv', job:contacts, count:500})
```

`mode:'catalog'` returns the GUI schema, defaults, quantities, events, available tables, an example, saved design prefixes and selectable Earth spacecraft. Page the relays with `offset`, `count` and `next`. To use a spacecraft already in the scenario pass `relayId` instead of `newRelay`. The latter defines a new Earth-centred Keplerian relay in TEME at scenario start, with mean anomaly and two-body propagation. An existing relay uses its own stored Earth trajectory. A missing state fails the preview.

Use `settings.start` and `settings.end` for a preview subset inside the scenario. Mean anomaly refers to the scenario epoch plus `epochOffsetS` in TT seconds. Both sample cadence and event search step round to milliseconds. The estimate uses the retained-sample memory formula from the native designer. The paired path stores samples and vectors in 512-row browser-managed pages. Event change lists and contact intervals remain in memory. Use `of_job` with `action:'cancel'` to terminate the worker.

## Tables and export

`of_results` on the run ID returns the first samples page and the inventory in `summary.tables`. Open any table through `mode:'table'` using the original job. Follow the `next` offset for all result and export pages. Tables can feed `of_transform` for filtering, aggregation and unit conversion. Save the JSON header and scenario export alongside CSV pages. They preserve calculation controls, effective interval, source epoch, settings, input hash and revision. Existing relay trajectories belong to the scenario snapshot.

| Table | Rows |
|---|---|
| samples | UTC, 13 scalar quantities with units, six visibility or eclipse predicates and station plus relay availability |
| contacts | Same six classes of intervals as the GUI with UTC bounds, duration in seconds, run revision and frozen state |
| edges | Individual condition changes, offsets from preview start and entry flags |
| chain | Intersections of station and Earth relay access windows |
| vectors | Five XYZ position vectors in km, including Moon-relative GCRF, Earth GCRF and Earth TEME |

Contacts begin at the preview start if already active. Intervals continuing at the end are clipped. `initial` flags distinguish these clipped spans from measured entries. The chain measures simultaneous visibility. It does not model communications capacity, antenna pointing, turnaround timing or store-and-forward delivery. Use `durationS` for sums and convert seconds through the report designer as needed. The visible solar fraction is unitless. Vacuum delay is expressed in milliseconds.

## Publish and iterate

```js
const {document, reportId} = await lunar({mode:'recipe', job})
const changes = await call('of_commands', {mode:'preview', document, revision})
// Review changes before committing to the paired mission.
await call('of_commands', {mode:'commit', document, revision})
const report = await finish(await call('of_run', {request:{id:reportId}}))
const variant = await finish(await lunar({mode:'run', settings:{
  from:'selene', id:'selene-near', station:{latitudeDeg:-53, longitudeDeg:6}
}}))
```

Recipe mode also accepts settings directly. The version 1 document inserts an optional Earth relay, lunar orbiter, surface station, derived quantities, conditions and report. The Workbench report follows the full scenario period, even if the preview covered a subset. Native report cadence must be 0.1 through 86,400 seconds. The worker supports previews down to 1 ms. Choose an unused prefix for each inserted variant. A saved prefix loads the original fixed parameters as a starting point. Use `of_run` to evaluate dynamically linked designs. Changed relay or profile inputs make a dependent result stale. It remains available as frozen evidence.

## Accuracy and demonstrated limits

This model uses a Moon-centred GCRF two-body orbiter, a spherical IAU Moon station, local DE440 Earth–Moon and Sun positions within the supported 1990–2099 span, and a TEME Earth relay. The sample spacing and contact search cadence are independent. A condition that changes twice between searches can be missed. Halve `searchSeconds` and compare both event counts and times. The solver bisects detected transitions to the millisecond. This numerical resolution does not imply comparable physical accuracy. Perturbed lunar dynamics, terrain obstruction, atmospheric propagation and general cislunar trajectory design are outside this model.

Run `node --test tests/automation-lunar.test.mjs tests/lunar.test.mjs` and `node tests/automation-lunar.browser.mjs`. The paired browser test starts a fresh mission and compares its exported samples and events with the preserved [Orekit 13.1.9 data](validation/inputs/lunar-reference.json) and [declared tolerances](validation/inputs/lunar-policy.json). It checks source hashes, a complete 24-command replay, 20 matching report channels at all 361 epochs, cancellation, stale evidence, CSV and a second station placement. The Node suite also checks the separate Earth transit case.

The [recorded comparison](output/Automation/lunar/verified.json) found a maximum event error of 0.9562 ms over 48 boundaries and a maximum relay range error of 3.970 mm. The permitted limits were 0.5 s and 0.1 m. During this 12-hour test the station at 53° N, 174° W had six orbiter passes and zero simultaneous Earth relay intervals. Moving the station to 53° S, 6° E yielded six combined intervals totaling 3,446.722 s. Reducing search spacing from 15 to 7.5 s left those durations unchanged.

[Workbench document](output/Automation/lunar/commands.json) · [Contact intervals](output/Automation/lunar/contacts.csv) · [Sample data](output/Automation/lunar/samples.csv)
