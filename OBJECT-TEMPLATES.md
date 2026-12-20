# Object templates · v1

Use **Edit → Object templates** to share selected numeric settings. A site can follow one template for height, another for its minimum elevation and still keep a local maximum range. Spacecraft, sensors, attached radio devices, RF antennas and scalar parameters on compatible editable calculations use the same matrix.

## Workflow

1. Choose **New template**, a source object, a name and a stable ID. Check the properties to copy. Leave **Link the source** checked to make the source a member too.
2. **Preview changes** validates the entire document in a browser worker. Expand the review to see affected inputs, potential dependents, frozen evidence and the exact commands. **Apply changes** commits the preview as one undo step.
3. Switch **Rows** to **Available objects**. Filter by name or ID, then choose individual objects or **Select matching** across pages. **Link selected** stages the defaults for all chosen members. Preview and apply.
4. Edit the Defaults row to propagate changes. Enter a local value in a member cell to override that property. Clear its Override box to resume following the template. **Reset selected overrides** restores all shared values for selected members. **Detach selected** retains effective values.
5. Undo or redo from Edit. If a different editor or another command changed the project, choose **Refresh** to reload the matrix before editing. Refresh, changing template or closing this pane discards unapplied matrix drafts.

Direct property changes outside this panel also become overrides for linked fields. A deliberate override is sticky, even if its value later equals the default. Use **Override** to pin an equal value explicitly. Removing a template requires detaching its members first. Detach before deleting a linked object or changing the type, frame, unit or availability of a linked property.

## Command document

Run this v1 example in an empty scenario. The second station inherits the new height and keeps its own mask. The scenario's data and the membership metadata move together during rollback and replay.

```json
{
  "version": 1,
  "commands": [
    {"action":"insert","kind":"point","id":"point:west","spec":{"label":"West","latitude":35,"longitude":-82,"heightKm":0.7}},
    {"action":"insert","kind":"point","id":"point:east","spec":{"label":"East","latitude":39,"longitude":-78,"heightKm":0.1}},
    {"action":"templates","id":"point:west"},
    {"action":"template","mode":"create","templateId":"tracking","name":"Tracking sites","id":"point:west","keys":["mask","heightKm"],"ids":["point:west"]},
    {"action":"template","mode":"assign","templateId":"tracking","ids":["point:east"]},
    {"action":"template","mode":"override","templateId":"tracking","ids":["point:east"],"values":{"mask":15}},
    {"action":"template","mode":"update","templateId":"tracking","values":{"mask":8,"heightKm":0.8}},
    {"action":"inspect","id":"point:east"},
    {"action":"impact","id":"@template:tracking"},
    {"action":"templates"}
  ]
}
```

| Action or mode | Additional inputs | Result |
|---|---|---|
| templates | Optional id | All templates and bindings, plus editable fields and native units for the requested object |
| template create | templateId, id, name, keys, optional ids | Copies defaults from source id, links only the listed member ids |
| template assign | templateId, ids | Takes the shared values for all listed properties |
| template update | templateId, values and/or name | Changes shared settings on inheriting members |
| template override | templateId, ids, values | Pins fields for each selected member |
| template reset | templateId, ids, optional keys | Resumes inheritance of selected properties or all properties |
| template detach | templateId, ids | Retains the present effective values and removes their links |
| template remove | templateId | Deletes an unused template |

Template IDs start with a letter and use letters, digits, underscores and hyphens. Each property can inherit from only one template. All values use the exact units and input frame reported by **templates**. The system checks native limits, graph references and orbit validity before the document can commit. The result changes array identifies the actual edited object IDs and keys. **impact** lists possible dependencies of the entire template, including all members that still inherit any field. A narrower edit may leave some of those revisions unchanged.

## Storage and limits

Version 1 scenarios may carry workspace.objectTemplates with templates and bindings. The registry lists these as @template:ID. Solvers read ordinary materialized values, so existing graph signatures respond to physical changes. Frozen evidence remains historical. The full private project preserves links. A public redacted scenario intentionally excludes private workspace data. Recorded GUI transactions include membership settings and changed records.

Supported fields are editable numeric native parameters, station elevation and range constraints, the available numeric instrument settings, active RF antenna fields and writable numeric component parameters. Driven fields, structural edits, private metadata, formula bodies, nonnumeric values and a template inheriting another template are outside this version. Large tables show 30 rows per page and retain cross-page selection. A preview validates in the browser worker, with one command document per commit. Very large changes can require rebuilding many vehicle records or access relationships.

## Verification

- `node --test tests/object-templates.test.mjs` checks inheritance, detached and pinned values, units, imports, revisions, physical sensor and antenna parameters, masks, scenario changes, cache reuse, preserved PNT evidence and atomic rejection.
- `node tests/object-templates.browser.mjs` uses two offline browser sessions for a station network, including handling a direct site edit, previewing invalid latitude, undo, redo, recording and clean replay. Evidence in `output/Object-templates/Station-network-GZIm2f` and `output/Object-templates/Independent-replay-mi4guf`.
