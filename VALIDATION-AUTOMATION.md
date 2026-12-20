# Validation plans in an automation session

Use `of_controls` with a **run** grant to replay the [Validation dashboard](VALIDATION-DASHBOARD.md) reference cases. These checks measure agreement with fixed inputs. Use [Orbit comparison](ESTIMATION-AUTOMATION.md) or Accuracy & convergence for a particular mission.

**The plan lasts only for the open session.** Each plan starts with an explicit request and holds its own settings, timer and results. The client cannot read the operator's dashboard history or change automatic checks for this browser. Closing the session cancels its worker and pending timer. Reconnecting starts with no plans or retained runs.

## Run a check and try another limit

Use a connected `client` from the [local bridge](BRIDGE.md) or the synthetic lab in the [automation guide](AUTOMATION.md). This example runs the reference frame group, then scores the same measurements again with an intentionally strict zero-metre limit.

```js
async function call(name, args) {
  const reply = await client.call(name, args);
  if (!reply.ok) throw Object.assign(Error(reply.error.message), reply.error);
  return reply.data;
}
const controls = (mode, args = {}) => call('of_controls', {mode, ...args});
async function results(job) {
  for (;;) {
    const state = await call('of_job', {job});
    if (state.state === 'complete') return call('of_results', {job, count:200});
    if (state.state !== 'running') throw Error(state.error?.message ?? state.state);
    await new Promise(resolve => setTimeout(resolve, 500));
  }
}
const base = await controls('validation', {options:{selected:['frames']}});
const original = await results(base.id);
const runId = original.summary.summary.id;
const revised = await controls('record', {
  job:base.id, runId, options:{limits:{'frames.position':0}}
});
const rescored = await results(revised.id);
console.log(rescored.summary.summary.recordedStatus, rescored.summary.summary.status);
console.log(rescored.rows.find(row => row.id === 'frames.position'));
```

The original record keeps its verdict and threshold. The new metrics job reports the active rule alongside `row.original`. Use `limits:{}` to restore the published tolerances. A supplied limits map replaces the entire prior map. Identity and count checks always require exact agreement.

## Reuse settings and repeat checks

In **Analysis → Validation dashboard**, select the test groups, adjust absolute limits in **Results** and choose **Settings → Export settings**. Pass the parsed settings object as `profile`. The client checks the release fingerprint and applies Studio's validators. `mode:'profile'` returns the portable settings object in the response's `data` field. Save this object as JSON to import in Studio. Settings files always return to manual execution.

The example below creates settings in the client and requests three runs. The first starts immediately. With five minutes between checks, the last starts at least ten minutes later. A closed session cannot finish the remaining checks.

```js
const profile = await controls('profile', {options:{
  selected:['frames'], keep:2, label:'Frame regression',
  regress:true, allowancePct:5, minutes:5
}});
const plan = await controls('plan', {
  profile, options:{auto:'repeat'}, runs:3, baseline:base.id
});
console.log(plan.id);
const progress = await call('of_job', {job:plan.id});
const history = await controls('history', {job:plan.id, count:10});
console.log(progress.stage, history.completed, history.nextUTC, history.rows);
```

- Discover groups, presets, default settings, the reference digest and scheduling bounds through `mode:'catalog'`. Use a prior complete validation job, a finished plan or a retained record job for `baseline`. The pinned comparison uses matching metric IDs, units, sample counts, metric kinds and reference versions. Missing or cancelled checks cannot serve as a baseline.
- Set `options.auto` explicitly to `repeat` with a total `runs` of at least two. `off` and `open` each run once on invocation. A repeat interval is 5 to 10,080 whole minutes after the preceding worker finishes. A hidden tab or hidden Studio skips the interval and waits again. The `skipped` count records these deferrals. No overlapping runs or catch-up batches are created by a plan.
- `of_job` shows the running stage and fraction complete. `history` reports plan counts, the next UTC Unix timestamp in milliseconds and the newest retained runs first. Read history even while waiting. `keep` retains 1 to 30 runs per job. Use `offset` and `count` to page rows. `of_results` on the finished plan returns the final run's metrics. A finished job can have a failing verdict.
- Use `record` with the plan's job ID and a retained `runId` to obtain a separate metrics job. You may change `limits`, `regress`, `allowancePct` or the baseline. The original record remains available with its saved policy. A summary without individual samples can have an unknown count above a revised limit.
- Use `samples` with the same job ID, `runId`, `metric` and optional `offset` and `count`. Only the latest complete retained run holds samples. Each row includes the sample label, measured and reference values and absolute error. The threshold and unit accompany each page. Export any samples needed for later analysis before the next run.
- Cancel an active worker or pending timer with `of_job({job:plan.id,action:'cancel'})`. A cancelled active check is incomplete. Earlier retained checks stay available through `history` until the job is forgotten or the session ends.

## Evidence

The [browser replay](output/Automation/validation/verified.json) compared the Studio dashboard and a client with only the run grant. Both passed 61 frame checks at the original limits. All 30 position samples agreed. A zero-metre limit rejected 28 samples. The test advanced the browser clock between three actual worker runs, kept the last two and verified cancellation, disconnect and clean reconnection. The elapsed waits were simulated.

Run `node tests/automation-validation.browser.mjs` for the GUI comparison. Run `node --test tests/automation-validation.test.mjs tests/validation-dashboard.test.mjs` for configuration checks, hidden-tab scheduling, cancellation, numerical controls and reference integrity. The [existing control tests](tests/automation-controls.browser.mjs) cover geometry, GMAT, annual replay and precision studies.
