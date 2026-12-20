# Coverage trades and delivery planning

Use the paired browser's `of_trades` tool to compare constellations, replay a delivery plan or reserve a receiver. A **run** grant is required. The controls are transient overrides on a private snapshot. They never write back to Studio. Use `of_commands` with an explicit preview and commit to edit the coverage definition itself.

The same coverage, ranking, sensitivity, scheduling and reference algorithms drive Studio and this tool. A browser module worker executes the study, including propagation. No analytical request goes to the HTTP server. The bridge only carries commands and replies.

## Discover and run

Start with `{"mode":"catalog"}`. Look at `definitions` for coverage IDs and which have delivery enabled. An optional `id` narrows the list. The catalog also supplies parameter IDs, objective metrics for each definition, dispatch policies, resource units, limits, tables and two runnable examples. The shell example requires a suitable point or grid definition without a pinned sensor or mixed asset collection. The dispatch example needs no mission objects.

With a paired client from [agent-client.mjs](agent-client.mjs), use the original index to identify each design even after ranking.

```js
async function call(tool, args = {}) {
  const reply = await client.call(tool, args)
  if (!reply.ok) throw Error(JSON.stringify(reply.error))
  return reply.data
}
async function wait(job) {
  while (true) {
    const status = await call('of_job', {job})
    if (['complete','paused'].includes(status.state)) return status
    if (status.state !== 'running') throw Error(JSON.stringify(status))
    await new Promise(resolve => setTimeout(resolve, 100))
  }
}
const trades = args => call('of_trades', args)
const info = await trades({mode:'catalog', id:'coverage:coverage-1'})
const [design, example] = info.examples
console.log(await trades({...design, mode:'estimate'}))
const paused = await trades({...design, pauseAfter:2})
await wait(paused.id)
const run = await trades({mode:'sweep', job:paused.id})
await wait(run.id)
const cases = await call('of_results', {job:run.id, offset:0, count:50})
console.table(cases.rows)
console.log(cases.summary.run.statistics)
```

Use `{mode:'sweep', id}` for an existing configured sweep. To override, provide `sweep` in the native format. A grid uses dimensions with distinct `values`. Latin hypercube and Monte Carlo use `method:'latin'` or `'monte-carlo'`, an integer `seed`, `samples` and ranges or discrete levels. For example,

```json
{
  "mode": "sweep",
  "id": "coverage:coverage-1",
  "sweep": {
    "method": "latin",
    "seed": 370,
    "samples": 64,
    "dimensions": [
      {"parameter": "perPlane", "values": [3, 6]},
      {"parameter": "mask", "min": 5, "max": 25}
    ],
    "constellation": {"planes": 2, "perPlane": 3, "phase": 30, "altitudeKm": 550, "inclination": 53, "propagator": "two-body"},
    "objectives": [{"metric": "meanCoveragePct", "direction": "max"}, {"metric": "spacecraft", "direction": "min"}],
    "constraints": [{"metric": "longestGapS", "relation": "lte", "threshold": 7200}]
  }
}
```

The estimate provides the design size and summary memory estimate. It excludes the active coverage grid, state vectors, result pages and JS object overhead. Propagation runs one case at a time. Ranking stores all summaries and can require quadratic time for three or more objectives. Sensitivity bins and summary percentiles use the first objective. Read `partial`, `reasons`, `feasible` and `basis` alongside ranks. Incomplete ephemerides make a case ineligible. `meanCoveragePct` is a geometric coverage measurement. Select a delivery figure when delivery by deadline is the objective.

## Pause and recover

Send `of_job` with `{job,action:'pause'}` during a sweep. The current case finishes before the checkpoint becomes available. A sweep finishing its last case completes normally. Cancellation stops the worker and discards incomplete output. A paused job survives within the paired session until forgotten. For recovery after disconnect, transfer the checkpoint to the authorized local client **before** disconnecting. This requires **run** and **export**.

```js
import {downloadArtifact, uploadArtifact} from './agent-client.mjs'

const backup = await trades({mode:'checkpoint', job:paused.id})
const parts = []
await downloadArtifact(client, backup, chunk => parts.push(chunk))
const bytes = Buffer.concat(parts)
// After a new pairing, reopen the same mission with its original selections.
const uploaded = await uploadArtifact(client, 'checkpoint', bytes)
const restored = await trades({mode:'sweep', transfer:uploaded.transfer})
await wait(restored.id)
```

For larger files write each chunk to a local stream and retain the descriptor's digest. Checkpoints contain controls, case summaries, the coverage input digest and a checksum. Export the matching project separately using `of_export` with `kind:'project'` and the original `job`. Include private fields only if authorized and required for replay. A checkpoint does not embed the mission. The session rejects changed effective inputs, a different sweep, malformed summaries or a corrupted digest. The checksum detects accidental corruption, it does not authenticate an untrusted author. Use checkpoints from a trusted source. JSON encoding and decoding still materialize the summary list in browser memory. Sessions have no access to other tabs’ stored checkpoints.

## Dispatch and station reservations

The following example uses a coverage definition with delivery configured. Use the raw station and spacecraft IDs from the selected scenario. All times are UTC Unix milliseconds. Receiver reservations block **arrival** time, including propagation delay. They add to the configured blackouts unless `replaceReservations:true` is set.

```js
const replay = await trades({mode:'dispatch', job:run.id, index:cases.rows[0].index})
await wait(replay.id)
const plan = await call('of_results', {job:replay.id})
console.log(plan.summary.run.reference)
const {start,end,delivery} = plan.summary.run
const outage = await trades({mode:'dispatch', job:run.id, index:cases.rows[0].index,
  reservations:[{station:delivery.stations[0],start,end}]})
await wait(outage.id)
const tasks = await trades({mode:'table', job:outage.id, table:'tasks'})
await wait(tasks.id)
console.table((await call('of_results', {job:tasks.id})).rows)
```

Alternatively dispatch on `id` alone, a completed `of_coverage` job, or the explicit `problem` from `info.examples[1]`. Coverage-backed dispatch reconstructs observation windows from the selected inputs. Explicit problems use supplied release and latest observation start times, precomputed contacts, optional link rates and delays, and optional location indexes and weights. A supplied image priority overrides the spacecraft priority. Units are decimal MB, Mbit/s, seconds, watts and watt-hours. Explicit replay consumes contact rates as supplied. Live link budgets are calculated only through coverage-backed input. To compare priorities or restrict policy selection use `priorities:[{satId:'3000000991',priority:9}]` and `policies:['deadline','priority']`.

Run first with `exact:false` to see `summary.run.reference.cases` and eligibility. Exact subset enumeration costs up to 2ᴺ trials. It optimizes delivered priority **for frozen exposures**, with a single receiver, one request per spacecraft, contiguous fixed-rate service, zero delay and sufficient energy. The reference returns a reason when assumptions fail. General scheduling remains heuristic. `priorityGap` compares delivered priority to the supported optimum. Alternatives with equal value can differ in task identity. `backlogBytes` counts collected data not received, excluding skipped images. `deliveredPct` measures weighted delivered area or named point coverage. It is null without weights.

## Results and evidence

Read `of_results` on the owner job for the primary table and `summary.tables`. Open each additional table with `{mode:'table',job,table}`. Use `offset`, `count` and the returned `next` for paging. Each table can feed `of_transform` or `of_export` with CSV or JSON. Save the owner JSON for its request, inputs digest, scenario revision, effective controls, solver metadata and bounds. Use JSON for provenance and CSV for flat values. A stale result stays readable as frozen evidence. Starting a dependent dispatch requires current inputs.

| Study | Primary | Additional |
|---|---|---|
| Sweep | cases | figures, sensitivity |
| Dispatch | policies | tasks, bookings, conflicts, terminals, fleet, contacts, reservations, reference |

Run `node --test tests/automation-trades.test.mjs` and `node tests/automation-trades.browser.mjs`. [Browser evidence](output/Automation/trades/verified.json) records a six versus twelve spacecraft sweep with one versus two contributors, private checkpoint recovery, exact replay and an outage. The two-vehicle receiver competition yielded priority 1 under earliest deadline and 9 under priority dispatch, matching the exhaustive optimum of 9. Reserving the receiver left 4,000,000 bytes undelivered. The native-solver comparison establishes API parity. These fixtures are regression checks, without an external orbit or scheduler benchmark.
