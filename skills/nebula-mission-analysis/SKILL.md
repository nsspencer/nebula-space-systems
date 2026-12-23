---
name: nebula-mission-analysis
description: Build, simulate, validate and review spacecraft missions with the Nebula Space Systems MCP tools in a paired Studio tab. Use for Nebula mission engineering, coverage, trade studies and reproducible reports. Generic astronomy questions do not require a Studio session.
---

# Nebula mission analysis

Use the browser's analytical engine. Keep mission assumptions, revisions and reported evidence together.

## Establish scope

1. Look for of_status through the current tab's site tools or the operator's approved MCP connection. If the optional local bridge exposes orbital_pairing, show its one-time code, port and exact origin only to the operator. Direct them to Studio → Connect AI. Never put credentials in an artifact. The shared relay uses separate tab and agent credentials. A hosted Studio tab uses https://www.nebulaspacesystems.com/?mode=analysis&tool=agent.
2. Read of_status. Check grants, objective, branch, scenario, UTC time span, revision and outstanding jobs. Preserve existing work. Use of_new only for an intended new project. Ask for missing grants only when needed. Operator pause and revocation take precedence.
3. Start with of_catalog detail summary. Ask for specific kinds, commands, operations, inputs, outputs, units and sources by ID. Read full schemas before supplying arguments. The nebula://reference/ resources provide static examples, constraints and unit definitions. The paired tab owns current object IDs and available data.

## Run an investigation

- Inspect of_live to learn the mode, current selection, clock and recent operator edits. Observe is read only. Collaborate Live writes directly into the human's mission. Independent Study is an isolated branch. When the operator requests it and follow is enabled, use of_view to focus a window or display a result by jobId. Never silently reapply edits after a conflict or change the camera against the operator's wishes.
- Each of_view result creates a tab. Save tabId or read of_live.windows. Use of_windows action activate to focus a view, editor or tab. Compare existing tabs with action compare, id and otherId. For a new comparison use of_view placement compare and a tabId. Replace only a session tab the user wants replaced. Export any session results the operator needs to retain before disconnecting.
- For layout changes, use the full ID and a supported action from of_live.windows, including hidden panels. Call of_windows with minimize, restore, hide, show, expand, reduce, dock with side, or float or move with rect [x,y,width,height] in viewport fractions. For a result tab use move with index to reorder it or rect to move the entire result group. Use reset with an ID for one target. Omit the ID only if the operator requests a reset of all panels.

- Record assumptions via of_session when write is granted. Preview a version 1 command document, inspect affected objects and commit the identical batch at the same revision. Re-read state on STALE. Use the optional tools/call metadata com.nebulaspacesystems/requestKey when supported. After a timeout inspect jobs and revision before retrying.
- For multi-step work, validate an of_workflow document, start it, then inspect status and results. [Tracking example](references/tracking.json) runs on a branch containing the Look angle report example from of_catalog. Adjust IDs and units for other missions.
- Estimate expensive coverage and studies first. Prefer of_wait to tight polling. A wait timeout leaves the job running. Inspect failures and data quality before trusting partial results. Use of_job to stop a job and of_workflow to pause a workflow.
- Read a small of_results page to discover columns. Use of_transform and of_design for aligned joins, grouping and derived quantities. Use of_query for exact percentiles and extrema. Keep raw arrays local. If budgets are exceeded, use streaming or split independent work. Never bypass the host memory guard.
- Check units, frame, epochs, interpolation, gaps, missing observations, extrapolation, uncertainty and model validity. Use of_orbit_check for model bounds and physical consistency, of_validate for sampled limits, of_precision for convergence and of_controls or of_compare for references. Identify reference independence and applicability. Report unchecked conditions explicitly.
- For charts, inspect of_catalog section charts. Send any example's source to of_design, wait for the typed result and substitute its job ID in the example. Reuse the same chart object in of_view, of_render plot panels and of_stream figure for SVG. Specify a duplicate-category aggregation only when it matches the question. Check units, mask counts and whether the chart covers the whole table.
- With export and run permission, request of_render on the approved scenario, wait for the job, then inspect the PNG preview. Use of_stream for plots and downloads. Verify file hashes and return only authorized files.

## Hand off

Present the chosen design, alternatives, supporting metrics, requirement margins and unresolved risks. Identify the exact run and revision. Let the operator inspect the branch and proposed changes in Studio. Preserve requested private results with operator-approved local checkpoints or a verified portable package before disconnecting. Never assume job handles survive tab closure.
