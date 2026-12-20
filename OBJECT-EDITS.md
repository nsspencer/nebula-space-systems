# Rename and duplicate objects

In Studio, select an object and use **Edit → Rename** or **F2**. The name changes without moving existing references. **Edit → Duplicate** shows the objects that will be created and the consumers that will keep using the original. For platforms you can include attached equipment and receiver studies. For coverage definitions you can include saved output windows. The copy opens in Properties. **Edit → Undo** and **Redo** act on the copy as a single transaction. A subsequent property edit has its own history entry.

## Console and paired automation

Use `list` or `inspect` to find stable IDs. Replace the source IDs below with your own. Choose an unused destination ID of the same kind. A spacecraft ID begins with `sat:3` followed by nine digits. Choose `point:harbor2` for a location or `coverage:region2` for a coverage definition. A copied figure stays under the same coverage definition.

```json
{
  "version": 1,
  "commands": [
    {"action": "rename", "id": "point:harbor", "name": "Cook Inlet"},
    {"action": "duplicate", "id": "sat:3000000816", "newId": "sat:3000000817", "name": "Northwind 2", "attached": true},
    {"action": "set", "id": "sat:3000000817", "values": {"perigeeKm": 675}}
  ]
}
```

In the Console, run the document as a batch. A failed command leaves the original scenario intact. In a paired workspace use the following transaction.

1. Discover both actions with `of_catalog` using section `commands` and detail `full`. Get the revision from `of_status`. Editing requires the write grant.
2. Call `of_commands` with `mode` set to `preview`, the current revision and the document above. Review `data.changes`, `data.affected` and `data.responses[1].copies`. Each mapping gives the original ID under `from` and a deterministic new ID under `to`.
3. Commit the same document at the same revision with `mode` set to `commit`. A stale revision requires another inspection and preview. Use the new response revision with `of_history` and direction `undo` or `redo`.
4. If extending the document with edits to a copied child, preview the revised batch. Use the child's mapped ID. The IDs remain stable for the same inputs. A collision fails the batch. Choose a different root ID and preview again.

## Ownership rules

- A copied access, chain or instrument carries its generated fields. Copy the owner to keep those fields editable together. Copied equipment references its new platform and copied siblings. External targets, shared clocks and independent inputs keep their existing IDs.
- `attached` defaults to true. Set it to false to skip attached objects or saved coverage outputs. Embedded figures, endpoint constraints, spacecraft systems preferences and radiation settings stay with their owners. Existing reports, groups, coverage memberships and mission-wide engineering settings continue to reference their original objects. The copy retains template membership and per-member overrides. A duplicate template starts without members.
- Use `@scenario` to rename the scenario. Central bodies and generated specialist labels are read-only. To duplicate an entire scenario, use a project export and import. Verify the trajectory definition before editing individual orbital parameters. A copied element set retains its propagation type.

## Verification

Run `node --test tests/object-edits.test.mjs` and `node tests/object-edits.browser.mjs`. The first suite covers every public insert example, PNT receiver studies, RF mounts, coverage outputs, generated fields, template inheritance and collision rollback. The browser test uses a paired client, the Console and native Edit controls. Its synthetic survey copied eleven objects in one transaction, left the existing report on its original imager and rejected an unauthorized edit and a stale undo.

[Preview](output/Automation/object-edits/preview.png) · [Renamed spacecraft](output/Automation/object-edits/renamed.png) · [Test evidence](output/Automation/object-edits/evidence.json)
