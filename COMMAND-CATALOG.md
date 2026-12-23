# Nebula Space Systems v1 command catalog

Use [the catalog module](public/command-catalog.mjs) to discover object commands from the Console or an authorized session. This is the object editing and query language. Session creation, job control and exports are separate [automation tools](public/automation-tools.mjs). The [command guide](ANALYSIS-API.md) describes the numerical and data exchange contracts.

## Start with a known result

In a new scratch scenario set both the start and epoch to 2026-12-15 00:00 UTC and the end to 01:00 UTC. Paste this document into the script editor, preview it and apply it once. All timestamps here are UTC milliseconds since the Unix epoch.

```json
{
  "version": 1,
  "commands": [
    {"action":"insert","kind":"point","id":"point:gs","spec":{"label":"South","latitude":0,"longitude":-84,"heightKm":0}},
    {"action":"insert","kind":"vehicle","id":"sat:3000000701","spec":{"kind":"ideal","name":"Coast","epoch":1797292800000,"perigeeKm":475,"inclination":52}},
    {"action":"insert","kind":"component","id":"el","spec":{"op":"elevation","name":"Look angle","refs":{"from":"point:gs","to":"sat:3000000701"}}}
  ],
  "request":{"mode":"at","id":"el","time":1797292800000}
}
```

Expect 85.19339454° within 0.000001°. Repeating this insertion in the same project will fail with duplicate IDs. To measure another instant reuse `"commands":[]` with a new request time inside the scenario. A report is a named object. Insert it after creating its channels.

```json
{
  "version": 1,
  "commands": [
    {"action":"insert","kind":"report","id":"angles","spec":{"name":"Look angles","channels":["el"],"stepSeconds":10}}
  ],
  "request":{"mode":"run","id":"angles","block":{"offset":0,"count":5}}
}
```

Expect five rows ending at 00:00:40 UTC. The block uses a zero-based offset. For larger results start `of_run`, poll the job and read pages. A point or spacecraft position supports `at` and `explain`. Use `intervals` for a condition or an interval list. The engine reports known time separately, so a missing observation need not be interpreted as a false condition.

## Discover an unfamiliar command

An agent can send `of_catalog` a section and optional query such as `{"section":"kinds","query":"provider"}`. Try `commands`, `kinds`, `operations`, `units`, `request` and `examples`. Use `objects` to find IDs in the session, then use `describe` and `providers` on the chosen IDs. Page through the matches. Use the returned `example` with its `setup` in a fresh scenario. Each row in `examples` includes a complete document and scenario timing.

For local authoring on the Nebula Space Systems web origin, read a detached copy of the same catalog without running any solver.

```js
import {commandCatalog, validateCommands, unitCatalog, operationCatalog} from './command-catalog.mjs';
import {operations} from './component-catalog.mjs';
import {canBind} from './studio-data.mjs';
const catalog = commandCatalog();
const row = catalog.kinds.find(k => k.kind === 'device');
const document = {version: 1, commands: [...row.setup, row.example]};
const diagnostics = validateCommands(document);
const elevation = operationCatalog(operations, canBind).find(r => r.op === 'elevation');
const distanceUnits = unitCatalog().filter(r => r.quantity === 'distance');
```

- `catalog.documentSchema` is a standalone JSON Schema 2020-12 contract for an expanded v1 document. Each command’s `inputSchema` describes a complete command. Each kind’s `inputSchema` describes its `spec`, with an independent `idSchema`. For a component, look up the chosen operation’s `inputSchema` to see its own inputs, parameter defaults and supported scalar bindings.
- `validateCommands` returns an empty array on structural success. Each problem has a stable `code`, path such as `commands[0].spec.samples[1][0]`, message and recovery hint. Expand reusable script functions and arguments before validating the resulting document.
- Valid structure alone says nothing about the session’s current objects or permissions. Some nested models deliberately accept additional fields. Preview through `of_commands` to check references, compatibility, orbital validity, cycles, expression units and model settings on a temporary project. Supply the current revision and an explicit write grant. Commit at that same revision. Refresh the session status and preview again after a stale revision. Calculation requests and the two fitting commands also need a run grant.
- A `mutates` flag describes the object command’s effect. Read-only inspect mode has its own allowlist. Use preview for `tracking` and `fitPriorForces` even though their proposals leave objects untouched. Inspect commands such as `recipe` can contain private source data. Keep response bodies inside the authorized environment.

## Object commands

| Action | How to use it |
| --- | --- |
| `list`, `inspect`, `impact` | Find graph IDs, inspect registered objects and preview dependencies. |
| `describe`, `providers` | Discover native properties and available quantities. Give a partner for pair geometry. |
| `bindQuantity` | Materialize a provider key under a new ID. For an existing calculation, use its ID directly. |
| `requireInput`, `frames` | Check scalar unit and frame compatibility, or inspect station or orbit provenance. |
| `templates`, `template` | Inspect eligible numeric properties. Create a template from an object, assign members, update shared values, override or reset individual properties, detach members and remove an unused template. |
| `configureStudy` | Create or edit a saved navigation, spacecraft systems, radiation or engineering model. Discover input schemas via `of_catalog` section `studyConfig`. |
| `insert`, `replace` | Provide `id`, `kind` and full `spec` in dependency order. Replacement preserves the object kind. |
| `set`, `constraints` | Set numeric properties in native units or replace all endpoint limits. Inspect consumers first. |
| `remove` | Detach consumers first. Edit the parent of an owned quantity. |
| `recipe`, `assemble` | Extract a selection with dependencies and clock policy, then replay the returned document in another project. |
| `tracking`, `fitPriorForces` | Score held-out observations or propose an Advanced force correction. The sample data are synthetic. |
| `replayEdit` | Apply a recording with one edit per scope and local ID, checked against the previous canonical SHA-256 digest. Null means absent before or deleted after. |

## Insertion kinds

Use `sat:3000000701` for a new custom vehicle, `point:gs` for a location and `coverage:area` for coverage. Put `id` beside `spec`. Within coverage asset and target lists use bare record and location IDs. Within component references use graph IDs. Local Workbench IDs should be meaningful and unique, for example `look-angle`.

| Kinds | Purpose |
| --- | --- |
| `vehicle`, `ephemeris`, `constellation` | Define one orbit, import an exchange arc or generate a shell and group. Edit group members after generation. Only `constellation` is insert-only. |
| `point`, `access`, `device` | Define a site, moving route or region, a relationship and mounted devices. |
| `rfAntenna`, `rfEquipment`, `rfLink`, `chain` | Reuse mounted antennas and equipment, configure a direct link or specify multiple relay paths and alternatives. |
| `component`, `provider`, `reduction` | Compose operations, add measured series, checked formulas or threshold events, and reduce live results. |
| `group`, `report`, `grid`, `coverage` | Select objects, sample channels, vary a location and define coverage figures. |

Measured providers need a source, revision, unit and inclusive validity bounds `from` and `until`. Supply strictly increasing pairs of time and value. A null value marks a gap. For frame-independent data choose `Scalar`. Use `1` for a dimensionless quantity. To convert a catalog value to its listed base unit multiply by `scale`. For example 1 km is 1000 m, 1 rad(Si) is 0.01 Gy and 1 Wh is 3600 J. The checked expression engine also parses compound units.

For reusable models, constraints, charts and objective functions, see [extension packages and specialist studies](EXTENSION-WORKFLOWS.md). The [Studio inventory](output/Automation/inventory/README.md) lists supported interfaces, partially covered workflows and outstanding gaps.

## Regression checks

Run `node --test tests/command-catalog.test.mjs`. The tests compare dispatch with the catalog, execute every action and insertion example in a clean project, exercise every allowed replacement, and check malformed documents, existing tracking fixtures, recipe compatibility, operation bindings and unit conversions. The four request examples include the look angle and report above, a 30 W interpolated value and an event spanning seconds 30 to 60 with known observations only through second 60. These are API regression checks. They do not independently validate physical fidelity or guarantee that every GUI workflow is scriptable.
