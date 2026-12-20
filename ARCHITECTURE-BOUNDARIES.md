# Inspecting a project without starting a simulation

Open **Project library → Inspect file read-only** or navigate directly to `/inspect`. The local worker lists identities, source names, units and time metadata from JSON. It verifies a revision hash when present. For portable projects it checks the OFP1 header, manifest checksum and section lengths, leaving chunk verification to full import. The inspector never evaluates expressions, reconstructs an orbit, contacts a data provider or writes to the scenario library. It can show unknown provider metadata when an extension is unavailable. A preview does not establish that the physics inputs are valid.

The [browser capture](output/Import-audit/inspector-zSILT0/requests.json) covers a JSON project, search, paging, export and portable preview. No renderer, propagation engine, analysis solver, server API or third-party asset was requested. The standalone page loads four modules totaling 16,260 bytes. The JSON worker loads six modules totaling 18,624 bytes. A portable preview adds a 2,785-byte manifest reader. Counts include the shared protocol once in each worker or page context. File bytes are local and do not count as network traffic.

For scripts import `inspectScenario` or `inspectFile` directly from `public/scenario-inspect.mjs`. The first accepts a scenario JSON string or parsed envelope. The second accepts a Blob or File and optional progress callback. The output is a detached `orbital-field.inspection.v1` inventory. The source digest covers decoded JSON text without an optional leading BOM. Inventories can include private object names.

## Dependency and compatibility checks

The [before](output/Import-audit/2026-12-17T05-30-28.344Z.json) and [after](output/Import-audit/2026-12-17T05-37-07.596Z.json) snapshots count literal top-level public module imports and re-exports including the named entry. Lazy counts show additional modules reachable through literal dynamic imports. Computed URLs, worker boundaries, external packages and generated assets are separate. File sizes are uncompressed. Concurrent feature development can affect large application totals.

| Entry | Before eager + lazy | After eager + lazy | Eager bytes before → after |
|---|---:|---:|---:|
| Portable project | 70 + 1 | 3 + 74 | 2,216,448 → 11,915 |
| Analysis providers | 27 + 42 | 5 + 0 | 1,672,413 → 27,617 |
| Trajectory | 25 + 44 | 12 + 0 | 1,658,313 → 1,428,878 |
| Scenario validator | 68 + 1 | 75 + 0 | 2,204,794 → 2,202,928 |
| Live app | 83 + 136 | 89 + 139 | 2,419,493 → 2,415,618 |
| Studio | 142 + 63 | 149 + 65 | 3,609,146 → 3,620,993 |

The six-module static and 23-module mixed strongly connected groups both disappeared. Splitting the mission stop definitions from the targeting solver broke a back edge through vehicle construction. Separating spacecraft system fields from simulation removed a second edge. Pure modules now own scenario data and identity, workspace views, measurements, unit metadata, and system schemas. Existing entry points re-export the original functions. Full import and editing still load numerical and domain validation. Studio startup still has substantial eager dependencies.

The [original hash list](output/Import-audit/replay-2026-12-17T05-31-26.435Z.json) and [replay](output/Import-audit/replay-2026-12-17T05-35-10.044Z.json) matched on all ten source files and all twenty public and full serialization digests. The replay restores each source identity before hashing because editable import intentionally allocates a fresh ID. The focused test pins these digests, checks the lightweight module allowlist, and rejects new import cycles.

The shared `orbital.task.v1` protocol has a request ID, an allowlisted action, structured input, progress, response and failure messages. The caller owns cancellation and optional elapsed-time enforcement by worker termination. New adapters use the existing CPU and memory admission queue. Existing warm analysis and rendering workers keep their own compatible protocols. A memory reservation estimates usage. Browsers do not expose a hard per-worker heap quota.

~~~powershell
node validation/import-audit.mjs
node validation/contract-replay.mjs
node --test tests/architecture.test.mjs tests/portable-project.test.mjs tests/mission-targeting.test.mjs
node tests/inspection.browser.mjs
~~~
