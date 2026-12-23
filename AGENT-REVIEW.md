# Review, recover and combine agent work

This guide uses **Connect AI → Independent Study**. Choose the input, grants and storage for one session. A private branch exposes only its own scenario, jobs and history. [Collaborate Live and Observe](CONNECT-AI.md) share the current Studio mission, including operator edits.

## Start a reviewable session

1. Start with an empty mission or a copy of an open scenario. Give the branch a short name such as **Baseline**. Enable **Checkpoint this branch in this browser** only on a trusted device.
2. Connect with the port and one-time code from the client. Choose only the grants required. Write is needed for edits and Undo. Rendering and package downloads require Run and Export.
3. Open **AI connected** at any time. Set the objective and assumptions in **Edit objective**. The agent can read them through `of_status` and update them through `of_session` with the current revision. A conflicting operator draft stays visible for inspection.
4. **Pause requests** blocks new work and asks workflows to pause at a safe boundary. In-flight jobs may continue. Use individual job controls to stop a job or pause a resumable study. Resume requests before resuming a workflow. **Disconnect** revokes the session and stops outstanding work.

## Approve only selected changes

**Review into Studio copy** compares incoming changes against the mission shared at pairing and the current Studio scenario. Use **Inspect values** to see the old and new values. Select individual rows or select all nonconflicting changes. A conflict means that the destination also changed. Explicitly selecting a conflict replaces the destination value. Unselected changes stay on the originating branch.

The reviewed mission opens under a fresh Studio ID. The existing **Open copy in Studio** action opens the whole mission. After editing the linked copy in Studio, pause playback and choose **Share Studio edits…**. Inspect and select the fields to send back to the agent. These values can include private inputs. Changing the Studio mission or agent revision while reviewing requires a fresh comparison.

Objects with stable IDs are compared individually. Coupled values within an object, unkeyed lists, and explicitly reordered lists are kept together. Every candidate goes through scenario validation. A removal may require accepting a change to the selected spacecraft or target in the same operation. Undo and Redo act on the agent's current session history.

## Recover or fork a branch

Check the displayed save time and revision before closing a tab. **Save version** freezes a named restore point. In another tab on the same origin and browser profile, choose **Recover local work**, select the branch or version under Workspace, and enter a new name, code, port and grants. Enable checkpointing again to persist new edits. Each recovery creates a new branch. Pairing secrets are never saved by recovery.

The checkpoint contains the private mission, branch baseline, revision, objective and assumptions, retry receipts, recent activity, job summaries, the matching parameter-study checkpoint if available, and workflow state. Resume a saved study using `of_study` with `mode` set to `resume`. A fork inherits study data only with Run access and workflow data only with matching grants. Return to the original checkpoint to recover omitted data. Check `of_workflow` with `mode` set to `list`, inspect the run and explicitly resume a paused workflow. Interrupted edits require review. A new session does not automatically restart any computation.

Undo history, temporary worker preferences, open transfers, ordinary in-memory job handles and session-only `of_portable` versions expire with the session. The activity display keeps the latest 60 entries. Export the audit before disconnecting for a full record. The browser can evict local data or refuse writes if storage is full. Unsaved changes since the last successful checkpoint may be lost. Closing a tab does not guarantee a final write. Select **Delete selected version** to remove a saved branch from the browser. Deleting one entry leaves independent forks and versions in place.

## Compare two agents

1. Save a version in Baseline. In a second tab, fork that version as **Alternative** and pair with a separate client. Both agents can work independently. On browsers supporting SharedWorker, the existing device queue coordinates worker and memory reservations across tabs. On other browsers the queue is local to each tab.
2. In Baseline choose **Refresh list**, select Alternative and choose **Compare branches**. Inspect the changes, resolve conflicts and approve just the required edits. The other agent's branch remains unchanged. A changed checkpoint or revision invalidates the review.
3. Three-way comparison requires a direct parent and fork or branches with the same starting snapshot. A named version from the same branch family supports an explicit selective restore. For more distant branches, use the immediate parent as the integration point.

## Check and share results

For a completed `of_render` job, choose **Preview image** to display the PNG or animated PNG from the agent workspace. **Download verified file** also supports completed streamed tables and SVG charts. Browser-side verification checks the transfer digest. **Save mission package…** writes an OFP1 project. It defaults to orbit-only scope. Include private inputs and, optionally, the current study checkpoint for a reproducible full mission. Export result files separately. A package does not carry bridge access.

## Regression checks

- `node --test tests/automation-review.test.mjs` exercises stable object selection, target identity, conflicts, ordering, version restoration, stale revisions, history, retry receipts, grants and storage pressure.
- `node tests/automation-review.browser.mjs` pairs two real local MCP processes to separate tabs, resolves a stale review and a name conflict, applies one change, undoes it, previews and downloads a verified PNG, reopens an OFP1 package and restores a branch with read-only grants.
- `node tests/automation-recovery.browser.mjs` compares a recovered study with a fresh run after a tab reload and a new MCP process. Run the guarded browser checks one at a time.

### Observations on December 23, 2026

All six unit checks passed. The paired review check used two local stdio processes and two browser tabs on the same origin. It kept the operator's conflicting name, accepted only the elevation mask from the other branch, reverted that change, and verified an image and a full project round trip. The guarded job peaked at 1,499.5 MiB including the browser and automation processes.

The recovery check paused a perigee sweep after four of sixty cases. A fresh agent process reconnected with a new code following a page reload. It retrieved the original station list and resumed the study. Every recovered row equaled the corresponding fresh-run row, including metrics and quality flags. The guarded job peaked at 1,077.2 MiB. This tests replay consistency. It does not independently validate the orbital model or simulate a disk failure.
