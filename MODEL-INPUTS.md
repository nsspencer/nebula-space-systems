# Model inputs and reusable calculations

## A drag study in Studio

1. Choose an Advanced spacecraft, enable atmospheric drag in the designer and save. Open **Analysis → Analysis Workbench**. Select **Drag coefficient Cd** under **Force inputs**. The preview shows the configured value, units, reference frame, numeric bounds and downstream users. **Force inputs…** opens the spacecraft’s property page.
2. Choose **Custom formula** and add two more inputs. Set `a` to Cd, `b` to drag area, `c` to mass or initial mass, and the expression to `a*b/c`. Checked units infer m²/kg. A 100 kg spacecraft with 2 m² of area and Cd 2.1 gives 0.042 m²/kg.
3. Choose **+ Column**, add Cd and generate a table. The same inputs can drive a graph or a threshold. The normal report time selection, interval filters and sampling options still apply. **Save calculation** keeps a standalone result. The builder supports named variables and more involved edits.
4. Change Cd to 2.5. With **Auto** enabled the visible Workbench table updates to 0.05 m²/kg. Undo and redo the property edit with Ctrl+Z and Ctrl+Y. Background tabs wait for selection, frozen snapshots keep their original samples, and overlays and native coverage documents retain manual refresh.
5. Select the formula in Workbench and choose **Study…**. For Cd levels 1.6 and 2.4 the mean values should be 0.032 and 0.048 m²/kg. Export and reopen the scenario to keep the provider dependencies. Save a study package to retain the study recipe and its cases too.

Fields represent configured values. For mass during burns select **Spacecraft mass** under **Mission sequence**. Sequence initial mass and the force model share a single editable input. A disabled effect, pinned weather or Earth orientation table, or preview-only sigma explains why the saved constant is unavailable as an axis. The force editor controls switches, data sources and discrete integrator settings. Edits and promoted cases pass through the spacecraft constructor including the coupled area and mass constraints.

## Reuse a calculation across a group

Select a spacecraft and a station. Open **Signed planar angle** and choose a line of sight, the camera boresight and spacecraft velocity as the plane normal. Each input menu lists compatible output types. The formula or geometry is previewed before creating any new providers in the scenario.

Choose a group, **Reduce…**, and the input to replace. **Follow group changes** binds the same definition to every group member. It applies the original camera configuration on each spacecraft. It does not select a separate physical instrument by matching its name. A station role can also be varied. Incompatible members block the reduction and the editor reports why. Apply a second substitution to the original calculation before reducing a linked result.

Group results can drive other conditions, station grids, charts, graphics bindings and study measures. A map replaces the station for each cell and reuses the expanded group expressions and cached spacecraft states. Each member uses its own endpoint constraints. For a fixed source and changing group use the live reduction. Choose **Copy current members** to keep the membership fixed.

## Verification

- `node --test tests/model-inputs.test.mjs` checks the registry, shared mass, coupled limits, inactive settings, checked formulas, report filtering, promotion, export, inherited limits, grid values at independent station locations, graph values against per-spacecraft runs, linked conditions, graphics binding persistence and group trade results.
- `node tests/model-inputs.browser.mjs` uses two clean Chromium contexts on an offline localhost server. It edits a provider, tests invalid units, verifies the table after edit, undo and redo, creates grouped camera geometry, plots it, exports and reimports the scenario, then runs a two-level parameter study.
- `node tests/studio-shell.browser.mjs`, `node tests/architecture.browser.mjs` and `node tests/mission-studio.browser.mjs` cover the surrounding shell, report and mission workflows.

These are software regression checks. They do not establish physical equivalence to a separate trajectory solver.
