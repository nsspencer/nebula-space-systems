# Resource schedule

Open Studio, create an access relationship, condition or interval list, then choose **Analysis → Resource schedule**. Each availability window offers one task. Use the task's spacecraft, ground station and device selectors to declare which resources must be free. The editor suggests resource assignments from the availability calculation. Check those choices when a calculation includes multiple spacecraft or locations. The selection controls conflicts only. The availability calculation itself should already include geometry, device constraints and any required pointing.

1. Start with **Aurora**. Use **Access above 5°**, choose a duration of zero, then **Duplicate task** and give the copy a higher priority. Click **Build schedule**. The higher priority request occupies each entire pass, and the other request shows the conflicting booking.
2. Change the durations to 30 seconds and 60 seconds. Give the first task a positive storage rate to collect data. Use a negative rate for a later transmission. Set the initial storage and capacity under **Resource budgets and timing**.
3. Set battery capacity, initial energy, reserve, maximum load and idle charging power. Optionally select a sunlight condition as the charge gate. Charging is credited only while idle within confirmed charging windows. Unknown time receives no credit.
4. Select a time in the schedule to seek the scenario. Inspect rejected requests and the remaining charge and data after each accepted task. **Export all CSV** includes every decision and requested window. **Save recipe** keeps the event IDs, resource assignments, limits and task settings in JSON for reloading in a matching scenario.
5. Choose **All tasks** or an individual task and click **Add scheduled intervals**. Studio creates a fixed union of accepted time windows and pins it to the timeline. Use the interval in another calculation, as a report's time selection or to control graphics. Source edits require rebuilding the schedule and publishing a fresh snapshot. The saved offsets follow the scenario start if you change it.

## Named schedules and study outputs

Give the plan a name and choose **Save as new** to keep it in the scenario. The editor assigns stable task IDs. Give similar tasks distinct IDs and retain those IDs when renaming or reordering tasks. Choose **Load saved** to edit an existing plan, then **Update schedule** to apply changes or **Save as new** for a separate design. The displayed `@schedule:` identifier identifies a particular plan. Save the project to retain it across sessions. **Save recipe** still downloads standalone JSON.

Open **Analysis → Study outputs**, choose the saved resource schedule, and click **Run study**. Bind a task or pool output as a live channel or a frozen copy, then use its ID in a calculation, report or graph. Changes to saved tasks, source intervals, charging events or scenario bounds make affected live channels stale. **Refresh stale** computes new values in the browser. A frozen copy retains its original values. Use independent inputs for scheduling gates to avoid circular dependencies. Remove live bindings before deleting their schedule, task or pool.

### Agent workflow

1. Supply a recipe to `of_schedule` with `mode: "previewSave"`, a stable source, name and the current revision. Review the resolved settings and task IDs. Repeat with `mode: "save"`. A save at an existing source replaces that recipe. Supply its complete settings and task list. Use the following example after creating a condition or interval named `pass` and replacing the revision.

```json
{
  "mode": "previewSave",
  "source": "@schedule:ops",
  "name": "Imaging",
  "revision": "current revision from of_status",
  "recipe": {
    "budget": {"stepS": 1, "guardS": 2, "chargeW": 0},
    "tasks": [{
      "id": "image", "name": "Image", "event": "pass",
      "priority": 5, "durationS": 30, "powerW": 60, "rateMBs": 4
    }]
  }
}
```

2. Use `list` with an optional source to retrieve stored plans. Send `estimate` or `run` with either the named source or an inline recipe. Poll `of_job` and page `of_results` for each decision. To stop an active job use `action: "cancel"` on `of_job`.
3. For bindable fields send `of_analysis` with `{"request":{"id":"resource-schedule","source":"@schedule:ops"}}`. Read quantities using `of_results`, page individual histories with `of_quantity`, and use the same request with `of_bind`. Preview and commit changes separately. Use `of_refresh` after edits. `previewRemove` and `remove` require the current revision and source.

| Example quantity | Meaning |
|---|---|
| `task/image/offered` | Sum of complete opportunity lengths in seconds, including rejected opportunities |
| `task/image/duration` | Accepted task seconds, excluding waits and guards |
| `task/image/unavailable` | Seconds with unknown event availability |
| `task/image/active` | 1 during accepted work and 0 otherwise |
| `pool/pool/reserved` | Shared pool occupancy including post-task guard time |
| `pool/pool/storageMB` | Ending stored data in decimal MB |
| `pool/pool/minimumWh` | Lowest modeled battery charge including initial charge |

Replace the second `pool` with the spacecraft ID for a spacecraft-specific pool. Opportunity totals sum task requests, so coincident opportunities can exceed elapsed scenario time. Histories use held states on a UTC millisecond clock from scenario start through the last millisecond before scenario end. A booking ending at a timestamp releases its active state at that timestamp. Outside the schedule, values are missing. Zero activity during unknown availability means no booking was made. Inspect unavailable time separately.

The [paired browser exercise](output/Automation/named-schedules/named-schedules.json) rejected a competing request while preserving its full 40 s opportunity. Updating the accepted task from 30 to 15 s reduced ending storage from 120 to 60 MB. The original frozen channel survived a subsequent event change and saved-project round trip. Reproduce with `node --test tests/named-schedules.test.mjs` and `node tests/named-schedules.browser.mjs`.

## Interpretation

Dispatch is chronological. Choose **Priority** for higher numeric priority at equal starts, then earlier closing time and task order. **Earliest deadline** reverses the first two tests. Existing bookings are never interrupted. Each spacecraft and the shared pool have separate energy and storage balances with the same initial limits. A spacecraft can perform one task at a time. A station or device can also serve only one booking at a time. The guard extends all three locks beyond completion.

A duration of zero requests the whole window. A shorter fixed-duration job may wait for a lock to clear or for enough energy to accumulate. It must finish entirely inside its own window. No partial transmission, automatic data deletion or speculative wait for new data is attempted. Positive and negative rates are decimal MB/s. Task power is the net battery draw during the job in watts. It cannot exceed the configured maximum. Idle charging is capped at the battery capacity. Guard time counts as idle for charging. The model does not simulate a separate standby load, slew dynamics or battery degradation.

The result is a feasible allocation under these assumptions. It can leave opportunities unused and has no global optimality guarantee. Check narrow windows with a smaller search step. **Stop scheduling** cancels event extraction and dispatch in the local worker. Tasks and retries share a priority queue. Computation no longer imposes counts on definitions, windows or retries. Browser memory, runtime and the Workbench graph still constrain large schedules. Publishing a union of N disjoint windows needs 2N−1 ordinary interval components.

For an imaging schedule with partial downlinks, choose **Compare policies** in a coverage result. See [delivery alternatives](DELIVERY.md#compare-delivery-policies) and the [enumerated reference](output/Dispatch/README.md). The Workbench, product dispatcher and Engineering queue share the priority comparison. Engineering retains its safety interlocks, product processing and independent power dynamics.

For offline scripting, import `planSchedule`, `scheduledFields` and `scheduleCSV` from `public/studio-schedule.mjs`. Supply a map from each event ID to the Workbench's `{yes,known}` interval sets. UTC times are milliseconds. See `tests/resource-schedule.test.mjs` for examples and `tests/schedule.browser.mjs` for the complete browser workflow.
