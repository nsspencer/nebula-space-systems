# Scenario calculation defaults

Right-click the scenario name above the Object Browser, choose **Scenario properties… → Calculation defaults** and set the sample and event search steps in seconds. **Apply** updates the workspace. **Save** keeps the preferences with the local project. Full scenario exports include them.

- **Report sample** sets the regular spacing for new reports and quick plots. Interval reports also sample pass boundaries. Explicit times and observation timestamps still take precedence.
- **Event search** sets the spacing for detecting transitions in Access, timeline lanes, interval highlights, relay service and new event reports. New scheduling recipes also start with that spacing. Shorter events can fall between search points. Detected boundaries are refined to 1 ms. Use **Analysis → Accuracy & convergence…** to test finer spacing.
- **New Cartesian inputs** selects the initial coordinate frame when entering position and velocity for a new spacecraft. Use **Review Earth orientation by spacecraft** to check which inputs use nominal Earth rotation, fixed corrections or daily orientation data. The scenario clock remains UTC at millisecond resolution.
- **Environment for new Advanced designs** can use standard settings or copy a named Advanced spacecraft when you open a new design. It copies gravity, force switches, Earth orientation, weather, density scale, integration settings and the propagation horizon. Check pinned data dates for the new epoch. Enter the vehicle's mass, areas and coefficients separately. Editing the reference does not change existing designs. Removing it restores the standard default.

Both steps accept 0.1 to 86,400 seconds with millisecond resolution. Before saving a preference, ordinary scenarios start at 30 s for reports and 10 s for event searches. Longer periods can suggest larger steps. The automatic event search step stops increasing at 180 s. Set a smaller step explicitly for short events. Pass reports start at 5 s for sampling until you set a preference.

Reports keep the timing used when created. To adopt a new setting in one existing report, open **Reports & Graphs → Period, sampling and chart options → Use scenario timing** and update the report. You can also enter different values in **Sample** and **Event search** there. A cadence change leaves frozen outputs and explicitly configured coverage, trade and propagation steps untouched.

## Working with months or years

Under **New scenario**, select **90 d** or **365 d** for fixed day counts, or set the exact stop date. Click the project title to extend an existing scenario. The minimum period is one minute. Check the date ranges of imported state histories, numerical orbit settings and pinned environment data. Elapsed time alone says little about how accurately an old element set predicts a real spacecraft.

Click the UTC clock below the globe to enter a time down to the millisecond. **Previous event** and **Next event** jump to the exact stored boundaries. Dense timeline lanes show an overview. Right-click a pass to zoom in. **Export events** can include the full scenario or only the visible period.

Event searches process blocks of up to 32,768 regular steps with overlapping edges for short contacts. Integral, battery and rate-limited tracking components keep checkpoints to reproduce earlier states when seeking backward. The number of stored intervals and the processing time can still grow with the length of the scenario. Individual plots have separate sample budgets. Use a report subperiod for high-rate traces.

## Check event convergence

**Allowed event boundary shift** is the largest change in seconds you will accept when refining a Workbench event search. The default is 0.001 s. Set it in Calculation defaults or change it for a single run under **Analysis → Accuracy & convergence**. A run halves the search and sample steps and compares the start and stop of each matched window. A split, missed or absent window makes the comparison inconclusive. Review warnings for unknown time. The limit affects the comparison only. It cannot recover short events entirely missed on both passes or certify real-world timing accuracy.

## Enter times in another scale

Under **Scenario properties → Time**, select UTC, GPS, TAI or TT. Switching the selector converts the displayed epoch, start and stop together. Edit any date in that scale and review its UTC equivalent before applying. **Calculation defaults** also shows the draft epoch in both scales. The preference travels with full scenario files. Timeline, reports, spacecraft element epochs and the stored instants remain in UTC milliseconds.

GPS, TAI and TT use the orbit importer’s leap-second table from 6 January 1980. The table ends at the 1 January 2017 transition and assumes no further leaps. Use UTC for earlier dates. Studio cannot represent the inserted leap second itself. Conversion rejects those instants and preserves the prior field values when a scale switch fails.
