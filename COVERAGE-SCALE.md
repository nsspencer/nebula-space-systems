# Planning a coverage study

In **Analysis → Coverage**, insert a definition, choose the spacecraft or instruments, and select **Global grid** or **Polygon grid**. New grids start at **1°** with a 60-second sample step. Existing definitions keep their settings. The presets change only the cell size. Enter any supported value from 0.05° through 90° directly.

| Spacing | Global cells | Approximate width at the equator |
| ---: | ---: | ---: |
| 5° | 2,592 | 556 km |
| 1° | 64,800 | 111 km |
| 0.5° | 259,200 | 56 km |
| 0.25° | 1,036,800 | 28 km |
| 0.1° | 6,480,000 | 11 km |

Longitude cells narrow toward the poles. Area-weighted statistics use spherical strip areas. Polygons include whole cells whose centers fall inside. A smaller time step or refined events help resolve short contacts. A finer spatial grid alone cannot recover a pass missed between samples.

## Understanding the estimate

The editor counts centers before allocating them. Nominal checks count assets × centers × time bins, including the optional resolution runs. Refined timing uses 10-second search brackets and can require many additional evaluations. Geometry screening, reuse and the chosen accelerator change actual work.

Estimated working memory is a planning range. It assumes two to ten contacts per spacecraft per day at a location, plus space for the retained cells, state histories and temporary work. High contact density, complicated sensor histories, delivery, very long refined timelines, extra plots and exports can exceed that range. The estimate excludes the rest of the app and the browser. It is not a measurement of available RAM.

Studio asks before launching a native grid with at least a billion nominal checks, an upper estimate of at least 384 MiB or a refined workload of at least 6,000 asset–cell days. **Run anyway** uses your requested resolution. **Cancel** starts no worker. The normal grid solver has no fixed center, pair-day, check-count or stored-interval cutoff. The scenario schema supports up to 256 expanded spacecraft or assets and 512 named targets. The sampled time step spans 5–600 seconds. Choose any valid UTC window of at least a minute inside the scenario. Imported ephemeris dates, pinned environmental data and any explicit propagation limits still apply.

The solver works in local browser workers. During a large run, the remaining time shown for the current grid extrapolates from completed tiles. It can change as the calculation reaches more active latitudes. Use **Stop** to cancel. Committed tiles can be reused after cancellation or a reload in the same browser profile and origin. **Clear saved grid work** removes checkpoints without changing saved reports.

Large native grids transfer exact contact timings and contributor IDs in numeric blocks and expand intervals for inspection and export. Instrument histories remain available. Delivery jobs require the complete set of contacts to schedule shared resources. The browser still needs memory for the results. A very large run can exhaust available memory or close the tab. JSON downloads are assembled in batches. JSON imports require a single readable document.

## Long scenarios

Studio splits each grid tile into time blocks aligned with the original sample times. Each block covers up to seven days or 65,536 time steps, shortened for large fleets to keep the working state buffers near a 128 MiB budget per worker. The last midpoint uses the remaining fraction of the step. Adjoining intervals are stitched for each spacecraft before evaluating simultaneous access. A pass spanning a block boundary stays one continuous pass. Duration, overlap and revisit calculations use the entire requested period.

Intermediate geometry is stored by time block, asset and tile. Extending the scenario can reuse complete blocks with matching inputs. The last partial block is recomputed when it changes. A new tile size, a change to a time-dependent command, an expired checkpoint or a different study start can cause a miss. Time series are grouped by hour for sorting. Dense grid maps transfer numeric curve data and expand it when a report needs the full series. The app still retains final contact histories. Working memory and runtime therefore increase with the number of contacts. Long scenarios can use shorter custom coverage windows.

[Browser verification](tests/coverage-stream.browser.mjs) ran 42 days for a J2 spacecraft on 72 grid centers. Extending to 50 days after a reload reused all 432 complete asset–cell blocks. The [long-grid checks](tests/coverage-long.test.mjs) cover a non-day-dividing cadence, interrupted work, an extension past 50 days and frozen report replay.

## Reproduce the constellation check

The [browser test](tests/coverage-constellation.browser.mjs) imports 12 synthetic J2 spacecraft in three planes at 600 km and 53° inclination. It creates a global definition through the GUI, checks the warning and cancellation, opens a time-covered map, inspects a high-coverage cell and downloads its contacts. Changing the simultaneous requirement from one to two reuses all 777,600 spacecraft–cell pairs when the checkpoints fit.

The 24-hour run starts 1 November 2026 at 00:00 UTC with a 10° minimum elevation and 60-second midpoint sampling. On the development computer the Chrome run on the local site took about 2.0 s to display the first 1° map and 1.3 s to display the two-spacecraft case. These are single observations. The two CSV files include time covered and longest gap at all 64,800 centers.

| Required simultaneously | Area-weighted mean time covered | Scenario | Results |
| ---: | ---: | --- | --- |
| ≥1 | 21.361% | [One or more](output/Meridian/one-or-more.json) | [CSV](output/Meridian/one-or-more.csv) |
| ≥2 | 1.726% | [Two or more](output/Meridian/two-or-more.json) | [CSV](output/Meridian/two-or-more.csv) |

The [Orekit validation](validation/MERIDIAN.md) compares these sampled results to refined access at all 64,800 cells. Use **Refined events** for gap and overlap studies. Adding a gap figure or increasing the simultaneous requirement selects event timing unless you have chosen a cadence in this edit. Opening a saved definition preserves its timing.

## What can be reused

The cache stores individual contact stages before voting or downlink scheduling. A camera change recomputes its tiles. An orbit change also invalidates instruments and chains that depend on that orbit. Changing a required count, display metric or delivery deadline only changes downstream work. Recomputed trajectories reuse common position samples on each bus. Named points, lighting summaries, voting, delivery and the final figures are evaluated for the current inputs.

Each checkpoint compares the full geometry signature and normalized asset inputs, including dependencies, commands, trajectory and timing. A short index key speeds lookup. A collision fails the full comparison. A new algorithm version invalidates old signatures. Grid tabs with unavailable or full IndexedDB storage still compute locally. Storage includes inputs such as orbit records and referenced target positions. The local cache prunes entries after seven days on subsequent opens and targets a 96 MiB budget. Browser quota eviction, a large input signature or a changed tile boundary can turn a potential hit into a recomputation.

## Linked Workbench figures

Choose a Coverage Definition as a Workbench figure's parent. **Replace** evaluates your field on the parent centers. **Inherit** also uses the parent's contact windows. **Extend** applies an additional condition per contributing spacecraft before the simultaneous-count and required-asset rules. Each mode supports instantaneous timeline maps, accumulated statistics, spatial reductions and history at a selected center.

The Workbench automatically tiles multi-center figures. Its editor shows nominal field samples. Event gates, inherited parent contact windows and history-dependent operations can add work. The browser still needs enough memory for the chosen outputs.

The Workbench evaluator divides the map into batches of at most 512 centers, targeting two million field samples and 16,384 spacecraft–center pairs per batch. It reuses the trajectory readers and role bindings across batches. A selected point only needs its own parent contacts. Timeline windows have a bounded in-memory cache. Workbench figures do not write the native worker's IndexedDB checkpoints. Running a figure again after a reload recomputes the field locally.

The [Workbench tests](tests/spatial-scale.test.mjs) compare a 5.6-million-sample duration map against two independently evaluated hemispheres. They also check direct parent and field intersections on a 16,200-center map, and compare ordinary and tiled evaluation for all three policies using scalars, conditions, timeline frames, linked outputs and point histories.

## Earlier reference measurements

Run `node validation/coverage-scale.mjs` to reproduce the [benchmark](validation/coverage-scale.mjs). Each case used its own Windows x64 process with Node 22.18.0 on an Intel i5-12600K. The 600 km, 53° circular two-body constellation starts April 1, 2026 at 00:00 UTC. The elevation floor is 5°. Sampled grids use a 60-second midpoint step. Timings below are a single run, excluding browser rendering and persistent storage. CPU is total user and system time across the process. Peak resident memory includes Node and loaded modules, with 63–67 MiB already resident at startup.

| Spacecraft | Locations | Minutes | Timing | Wall ms | CPU ms | Peak MiB | Mean coverage |
| ---: | ---: | ---: | --- | ---: | ---: | ---: | ---: |
| 1 | 648 | 120 | Sampled | 24 | 62 | 76.1 | 2.8935% |
| 8 | 648 | 120 | Sampled | 53 | 109 | 78.9 | 21.9995% |
| 64 | 648 | 120 | Sampled | 154 | 296 | 101.9 | 89.7212% |
| 256 | 648 | 120 | Sampled | 451 | 749 | 129.0 | 93.9693% |
| 8 | 16,200 | 60 | Sampled | 189 | 312 | 117.2 | 21.9548% |
| 1 | 64,800 | 20 | Sampled | 200 | 468 | 151.0 | 2.8785% |
| 1 | 512 | 120 | Named points | 376 | 437 | 91.8 | 2.9180% |
| 8 | 648 | 120 | Refined | 557 | 688 | 95.4 | 22.0025% |

Every row passed an exact deep comparison of the streamed and synchronous outputs, including every event boundary and contributor. This checks the streaming implementation. It does not measure the accuracy of the orbital model against flight data.

On the 8-vehicle, 648-cell case, the 60, 30 and 10-second grids had mean absolute contact-duration errors per cell of 23.90, 11.42 and 3.84 seconds against the refined solution. The respective maxima were 148.199, 84.268 and 31.944 seconds. The errors in global mean coverage were only 0.0029, 0.0061 and 0.0014 percentage points. A close global average can hide significant per-location timing errors.

The [Chrome test](tests/coverage-stream.browser.mjs) created a 16,200-center definition in Studio and displayed all 16,200 values on an instantaneous Workbench elevation map. It then aborted native coverage after three complete tiles, reloaded, and recovered 6,144 of 64,800 pairs. A second run and a changed voting rule reused all 64,800 pairs. The four-vehicle, three-hour refined case took 1,416 ms cold and 113 ms restored for 10,368 pairs. Storage overhead can dominate cheaper sampled calculations. In this run the resumed sampled case took 320 ms and the fully cached repeat took 357 ms.

The [regressions](tests/coverage-stream.test.mjs) also check delivery and route/area inputs, a changed camera, sensitivity runs, cache corruption detection, storage failure and replay. [Analytic camera checks](tests/coverage-assets.test.mjs) cover the distinct vote and simultaneous access rules.
