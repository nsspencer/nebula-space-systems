# From a result to a repeatable analysis

## Trace a result

1. In Studio, open a report. Select a plotted channel by clicking its name or pressing Enter while focused. Switch to Table to locate the same column. **Sources…** also finds definitions and channels by name or ID. Refresh an out-of-date document before following its sources.
2. In the inspector, choose **Go to a property or tool → Inspect value…**. Use the timeline time or enter UTC. Select an upstream input to edit its properties. To inspect another calculation, use the quantity field. **Show script** captures the quantity currently in this window and its time, even if the tree selection is different.
3. Choose **Use quantity…** for a derived calculation, threshold, report, spatial analysis, appearance rule or study. A vector can become a magnitude or a component. Choose an appropriate reference for each axis. For a condition or interval the value is an active flag. When restricting a calculation to an interval, excluded samples are missing.
4. Choose **Add viewer readout…** to display a quantity in a specific 2D or 3D window. Set caption, units, precision and position. An interval can control visibility. A plotted sample is tied to its own epoch. The readout uses the window clock, including a time offset when applicable.
5. Use **Analysis → Overlay reports** for two compatible reports. Check the count and estimated memory. Each curve retains its own sampling instants and gaps. **Export…** selects units, columns, rows and precision where available. Use JSON for provenance and CSV for plain rows. If an input changes, **Export last run** keeps the previous values and their stale status. Refresh to compute the edited reports.

## Take a script back to Studio

Save the starting project. **Utilities → Console → Record** captures supported edits. Stop with **End**, then select **Use edits** to review them. Use **Show script** before committing an individual change to see just that operation. Check against a copy of the starting project. Review embedded measurements and site coordinates before sharing. On LAN HTTP a blocked clipboard operation selects the text for manual copying.

For a reproducible example, create an empty project from 2026-12-15 00:00 UTC to 2026-12-16 00:00 UTC with the start as epoch. Load the [Bluewater program](output/Cohesion/missions/ai-complete.json) in the console. Check and run once. Inspect the relay and its report. Compare the [recorded evidence](output/Cohesion/missions/ai-replay-metrics.json). For another run, reopen the baseline. Applying an insertion twice can cause an identity conflict.

## Where to find each operation

Examples are tied to their original project. Use **Ctrl+K → Scripts** to find a general command or insertion example. Replace example references and dates before running it. Browser programs use version 1 commands. Names beginning with `of_` refer to the separate [paired automation interface](AUTOMATION.md).

| GUI operation | Program, command or example | What travels |
| --- | --- | --- |
| Inspect a selection and follow dependencies | [Inspect and impact](output/Cohesion/missions/console-context.json) | Selected ID, editable properties, inputs and dependent objects |
| Create, copy, edit or remove | [Object edits](OBJECT-EDITS.md), [fleet recording](output/Cohesion/missions/fleet-commands.json) | Object identities, references and revision checks. Reuse the original baseline |
| Change properties, constraints and graphics | [Property edits](PROPERTY-EDITS.md), [workspace controls](WORKSPACE-CONTROLS.md) | Model and display changes can form one undo step and two ordered commands |
| Inspect a value or run a calculation | [Explain at UTC](output/Cohesion/current/value-request.json), [sample a calculation](output/Cohesion/current/run-request.json) | Exact ID and instant or sample step. Use **Run analysis in a script…** from the inspector to obtain the latter |
| Build quantities and reports | [Two vector references](output/Cohesion/missions/axes-commands.json), [annotation](output/Cohesion/current/elevation.json) | Generated components, units, definitions and window references |
| Compare, pin and seek | [Overlay](output/Cohesion/missions/overlay-comparison-script.json), [timeline](output/Cohesion/missions/layout-timeline.json) | Overlay key, source IDs, event lanes when present, instant and paused playback settings |
| Configure a viewer or workspace | [Two projections](output/Cohesion/missions/views-commands.json), [panel layout](output/Cohesion/missions/layout-commands.json) | Saved camera and display settings, or panel arrangement. Opening a named task requires that saved task |
| Configure equipment or studies | [RF](output/Cohesion/missions/link-commands.json), [navigation](output/Cohesion/missions/nav-commands.json), [systems](output/Cohesion/missions/systems-commands.json) | Definitions. Recompute results or explicitly publish sampled quantities |
| Analyze coverage, parameter sweeps and trades | [Coverage](COVERAGE-AUTOMATION.md), [study and sweep APIs](AUTOMATION-TRADES.md) | Inputs and job settings. A sweep is a separate request from opening the study tool |
| Format, transfer and archive results | [Table and image exports](STUDIO-EXPORT.md), [report design](REPORT-OUTPUTS.md), [project transfers](AUTOMATION-TRANSFER.md) | Select the desired result or artifact. Preserve metadata with the data |

**Check** validates the command program on a temporary copy. A long report or comparison still needs to run. A successful check cannot establish future data availability or numerical accuracy. The recorder omits pointer movements, opening tools, local preferences, window permissions and native save dialogs. Capture viewer settings and timeline state explicitly when they matter. See [acceptance evidence and limits](COHESION-ROADMAP.md).
