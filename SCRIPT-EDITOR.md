# Studio script editor

Open **Utilities → Script console**, or use **Ctrl+K** and search for *Script console*. **Expand** opens a larger editing surface with output beside the commands on a wide desktop. **Shrink** returns to the inspector.

- **Commands & functions** searches the same version 1 action and object schemas as the automation worker. **Schema** shows the selected entry. **Add example** appends sample commands and their prerequisites, which may use IDs or epochs from a different scenario. Check these values before running.
- **Ctrl+Space** inside an action, object kind, function name or object ID string shows completions. Use the arrow keys, then Enter or Tab. Escape dismisses suggestions.
- **Check** validates the expanded JSON and previews all commands on an isolated scenario in a budgeted browser worker. Numeric probes and interval requests return their results. Full reports and maps are validated, then computed on **Run script**. A traditional text recipe can also be compiled with **Check**.
- **Step** starts with one expanded command. **Next** advances the detached scenario and shows the next command. The optional request runs as a separate final step. **Reset** forgets the preview. **Stop** cancels its worker. Changing the source or leaving the editor discards the preview.
- **Run script** or **Ctrl+Enter** runs the whole document against the active project as one undoable change. A preview never commits changes. **Save script** downloads the editable text. The console displays up to 100,000 characters of output. Use the result window or paged API for larger products.

## Named functions

Choose **Function example** or paste the following into a fresh workspace. **Step** creates a point only in a detached copy. **Next** returns the station's properties. **Expand calls** replaces the current text with ordinary commands, so save the original first.

```json
{
  "version": 1,
  "args": {"latitude": 34.5},
  "functions": {
    "station": {
      "params": ["key", "north"],
      "commands": [
        {
          "action": "insert",
          "kind": "point",
          "id": {"$param": "key"},
          "spec": {"label": "Ridge", "latitude": {"$param": "north"}, "longitude": -111}
        },
        {"action": "describe", "id": {"$param": "key"}}
      ]
    }
  },
  "commands": [
    {"call": "station", "with": {"key": "point:ridge", "north": {"$param": "latitude"}}}
  ]
}
```

Functions may call other functions. Arguments are JSON values, including numbers, booleans, arrays and nested objects. A reference must be a whole value such as `{"$param":"latitude"}`. The arguments for a call must match its parameter names exactly. A function can only read its own arguments. The optional final request uses the document's top-level `args`. There is no string evaluation, arbitrary JavaScript execution, dynamic function dispatch, implicit access to earlier responses or recursion.

The console and browser automation worker use [expandScript](public/script-program.mjs). A caller using the lower-level version 1 interpreter can first call `expandScript(document)` and submit the resulting ordinary document. The compiler estimates repeated substitutions before materializing them. Its default expansion allowance is one thirty-second of the reported device memory or 64 MiB if unavailable. A direct caller can use `expandScript(document, {maxBytes})` for a different allowance. Ordinary version 1 documents skip expansion entirely.

## Record existing workflows

1. Choose **Record**. Create or edit an analysis object using normal Studio controls. The dot beside Console identifies an active recording.
2. Return to Console, choose **End**, then **Use edits**. This opens the captured commands as a standalone script. **Previous script** switches drafts while the Console remains open. Use **Append edits** only to extend a JSON script which supplies the starting state.
3. Review or edit the values and save the script. It can include private site coordinates, measurements or study inputs. A recording stays in memory until discarded, a different scenario is activated or the page is reloaded. Once copied into the editor it follows the normal draft recovery rules.
4. Open a copy of the original baseline, load the saved script and choose **Check**, then **Run script**. Running against the already-modified original intentionally reports a conflict when an inserted ID already exists.

Each application of scenario data becomes one `replayEdit` command. Recording observes committed changes on Studio refresh, including changes made by scripts. It records analysis fields, spacecraft, targets, coverage definitions, graph nodes, groups, reports, grids, outputs, explorations, constraints, engineering and specialist study definitions, publications and catalog pins. It omits selection, playback, camera, panel placement, local permissions, stored outputs outside the graph and transient draft edits. Expensive result computations are not recorded as input changes. Add an explicit `request` to rerun an analysis.

A change names a collection `scope` and local `id`, the expected `before` SHA-256 digest and the complete editable `after` definition. `before: null` requires absence. `after: null` removes an existing entry. A zero-based `index` preserves insertion or reordering in a list. The digest uses UTF-8 JSON with recursively sorted object keys and original array order. [recordedDigest](public/script-program.mjs) computes a precondition from a value. [recordedEdit](public/script-program.mjs) compares two normalized scenarios. A digest checks for stale inputs, without authenticating the source of a script. Replay reruns the scenario validators. If you edit an earlier step, regenerate any later digest that depended on the original value.

## Verification

[Node cases](tests/script-program.test.mjs) cover function composition, missing inputs, recursion, expansion cost, conflicts, unsupported fields, independent display settings and the exact order of generated access nodes. [Browser test](tests/script-editor.browser.mjs) records a station from the GUI, edits its latitude, starts a fresh offline session, replays and tests a conflict, invokes completion and verifies a parameterized script. [Recorded edits](output/Script-editor/Recording-soaAlQ/recording.json) · [Replay evidence](output/Script-editor/Replay-VIteDU/result.json) · [Desktop](output/Script-editor/Replay-VIteDU/debug.png) · [Narrow layout](output/Script-editor/Replay-VIteDU/mobile.png)

```powershell
node --test tests/script-program.test.mjs
node tests/script-editor.browser.mjs
```
