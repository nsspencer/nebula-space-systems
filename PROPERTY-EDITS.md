# Editing properties without rebuilding objects

Use the version 1 command document with `of_commands`. In inspect mode request `{"action":"inspect","id":"point:gs"}`. The response’s `editor.sections` names writable groups and keys. Inspect also returns graph dependencies, inputs, units, template sources, upstream limits, and references to owning objects. Use the public command catalog to discover the patch schema.

Copy `editor.revision` into the optional `expectedRevision` to reject changes based on an old sheet. A paired session also requires its current project revision and a write grant. Preview the document, inspect the returned changes and commit it against the same project revision. A later command failure rejects the entire document.

```json
{
  "version": 1,
  "commands": [{
    "action": "editProperties",
    "id": "point:gs",
    "patch": {
      "native": {"heightKm": 0.05},
      "limits": {"mask": 18},
      "graphics": [{"scope":"object","projection":"map","style":{"size":14}}]
    }
  }]
}
```

## Selecting fields

| Patch group | Behavior |
|---|---|
| `native` | Edit writable native numbers in the listed units. Recorded states and moving route anchors stay protected. Use a separate command in the same batch for settings. |
| `limits` | Merge station or vehicle limits. A mask edit retains the horizon and range. Clear a horizon with null. Managed access relationships rebuild, and linked paths apply the effective endpoint limits. |
| `graphics` | Inspect inherited, local and effective values for each projection. Use scenario scope on @scenario, object scope on a platform or window scope with a view ID. A style patch takes the current appearance as its starting point. Null removes only that scope’s override for the chosen map or globe. |
| `params`, `refs`, `drivers` | Change fixed values and menu choices, reconnect existing input slots, or drive a numeric parameter with a matching independent scalar. Clear a driver with null before supplying a fixed value. |
| `settings` | Patch owner controls selected by object kind. Supported examples include access windows, sensors, orbit settings, route vertices, receiver hardware, coverage definitions, reports, groups, providers, clocks and saved PNT, systems, radiation, engineering and RF studies. |
| `hops` | On an adaptive chain, specify zero-based path and leg plus a partial profile or gate. For example `{"path":0,"leg":0,"profile":{"txPowerW":11}}`. Use the referenced device for linked fields. |

Lists replace whole lists. Treat nested settings as complete values unless the domain documents a merge. Orbit definitions and force inputs merge by key, coverage settings merge one level, and `configureStudy` governs specialist definitions. Ordinary edits to shared template members can create sticky overrides. Use `template` reset to restore inheritance. Use the owner’s dedicated editor or full replacement to change structural types and path topology, `of_rf` to change the primary RF source, and `of_schedule` for resource schedules. Generated children and published evidence remain protected from direct patches.

## Verification

Run `node --test tests/property-edits.test.mjs` and `node tests/property-edits.browser.mjs`. The [paired browser verification](output/Automation/property-edits/properties.json) checks read-only denial, stale rollback, a saved RF spectrum, and an 18° station mask. Studio reads the same mask and 14 px marker, resets the marker to its inherited 8 px, changes the mask to 15° and preserves the 2,000 km range.
