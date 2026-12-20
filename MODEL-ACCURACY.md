# Orbit accuracy by horizon

**The sampled solver agreements and the flight prediction errors answer different questions.** The largest day-seven difference in four matched synthetic runs was 0.11343 m. Historical low-orbit position differences reached 73.8 km in the same dashboard. Weather prediction, initial conditions, unknown spacecraft properties, orbit maintenance and observation quality all affect real forecasts.

[Independent GMAT checks](GMAT-CHECKS.md) · [MMS-1 flight holdout](output/HEO-check/README.md) · [Eight BeiDou GEO forecasts](output/GEO-check/README.md) · [LAGEOS-2 tracking](TRACKING-LAGEOS.md)

### Inspect and reuse the results

In Studio, open **Analysis → Validation dashboard**. Choose **Orbit accuracy by horizon** to run the matched synthetic controls. Use **Flight data** for historical positions or **Full replay** for all groups. Change the absolute limit for a metric to test your requirement. Save that policy with **Export settings**. The sample selector changes the plotted and exported records. The pass criterion always uses the largest magnitude across that metric’s complete sample set.

[Signed sample view](output/Accuracy/gui-f1d3462aefc54ae1986f71aef42159dd/holdout.jpg) · [210 endpoints](output/Accuracy/gui-f1d3462aefc54ae1986f71aef42159dd/horizons.csv) · [All model checks](output/Accuracy/gui-f1d3462aefc54ae1986f71aef42159dd/models.csv)

### Matched-model solver comparison

The [OF-ORBIT-1 policy](validation/inputs/accuracy-policy.json) fixed new April 14, 2024 initial conditions and thresholds before generating the comparison. These cases use one trajectory per regime with no fitted parameters. The [Orekit 13.1.9 reference](validation/inputs/accuracy-reference.json) contains raw epochs, independent states and hashes. It uses the same shared physical assumptions as Studio. EGM96 through degree and order 12, Sun, Moon, solar pressure, degree-two elastic tides, relativity, Earth orientation and atmospheric inputs are pinned. Only the low orbit uses drag. Epoch mean elements are expressed in TEME. Orekit integrates in GCRF after differentiating the moving TEME position transform. Studio uses its own force and frame implementations.

| Orbit | Day 1, m | Day 3, m | Day 7, m | Day 7 signed crossing delay, ms |
| --- | ---: | ---: | ---: | ---: |
| LEO | 0.001232 | 0.012010 | 0.113427 | −0.014557 |
| HEO | 0.001718 | 0.001865 | 0.001621 | +0.000419 |
| MEO | 0.001107 | 0.001412 | 0.002136 | +0.000363 |
| Equatorial GEO | 0.000310 | 0.000337 | 0.000469 | −0.000251 |
| GCRF position limit | 1 | 5 | 25 | ±20 |

Positive signed values mean Studio minus reference, with a positive time offset indicating a late crossing. Each timing check refines the most recent increasing GCRF X = 0 event within the independent 120-second bracket. The bracket test checks a specific root. It cannot detect all missing earlier events. Radial, transverse and normal directions follow the independent position and angular momentum. Signed components retain their direction in the chart and exported sample. Reported limits apply symmetrically.

The dashboard also tests velocity, ITRF position, seed closure, pure frame transformation and changes after refining solver settings. Studio compares 90 s maximum steps at relative tolerance 10⁻¹⁰ with 30 s at 10⁻¹². Orekit compares 25 and 60 s ceilings at a 10⁻⁸ m local position tolerance. On day seven the largest changes were 0.00338 m and 0.02794 m respectively. Orekit's 0.05301 m day-three step sensitivity exceeded either solver's disagreement with the other at that horizon. These tests do not justify a general millimetre accuracy claim.

### Flight measurements

The [archived experiment](output/Orbit-forecast/Readme.md) documents product versions, forecast cutoffs and assumptions. All 198 historical checkpoints were replayed in the browser. The common epoch, 3D residual and signed RTN components are in the endpoint table. The RTN basis uses product velocities or a past-only derivative of 25 GNSS samples with nominal Earth spin. Satellite-specific errors include known degraded maneuver windows and overlapping arcs. Missing C38 observations excluded that June run. The high-altitude historical examples include inclined geosynchronous vehicles. Two supplementary flight campaigns below use new withheld data. They are distinct from the dashboard’s original 198 epochs.

| Flight comparison | Day 1 position | Day 3 position | Day 7 position | Evidence and caveat |
|---|---:|---:|---:|---|
| MMS-1, eccentricity 0.817701 | 8.64 m | 30.07 m | 84.08 m | [Three checkpoint passes](output/HEO-check/README.md). The five-minute series peaks at 589.54 m. A 1 mm/s initial velocity perturbation changes day seven by 557.76 m. |
| Eight low-inclination BeiDou GEO vehicles, median | 97.75 m | 283.27 m | 622.53 m | [23 of 24 within budget](output/GEO-check/README.md). March 15 GPST has no C62 rows. C62's 20,268 m error remains included. |

Both campaigns preserved inputs, independent product identifiers, signed axes, timing checks, step refinement, data gaps and budget decisions. The HEO event is an ascending node. The GEO event is a local plane crossing through a reference position. These are different physical events. To replay the GEO cases, use the [Studio project and three SP3 files](output/GEO-check/README.md#reproduce-with-the-gui). The GUI and direct calculation agree within 0.49 mm on the position discrepancies. Real errors can be orders of magnitude larger. Full time-series observability, maneuver records and the correct physical spacecraft characteristics remain essential for operational use.

[Tracking gaps](output/GEO-followup/C62.html) · [Force calibration study](output/Flight-followup/README.md)

C62's error jumped from 44 m to 7,895 m across the missing day. A small trajectory change is plausible. The seven-day forecast remains over budget. A separate 34-hour prediction from the first two hours after tracking resumed had 52.05 m RMS and a 6.02 m endpoint discrepancy. Its start uses later information.

The Advanced force editor offers calibration from earlier tracking. In the archived sample it reduced median seven-day errors from 22.76 to 8.16 km for Swarm, 31.86 to 28.81 m for GPS, 244.31 to 31.54 m for Galileo and 309.75 to 48.30 m for inclined BeiDou. One of eight Swarm starts and five of twelve GPS starts worsened. Users review and apply estimates explicitly.

### Long-duration drift and maneuver boundaries

[Explore the annual residuals](output/Annual-resolution/Orbit-forecasts.html) by mission, integrator setting and horizon. [Methods and saved GUI exports](output/Annual-resolution/README.md) · [Original investigation](output/Annual-controls/Annual-orbit-report.html)

**Both synthetic trajectories met the unchanged 25 m and ±20 ms checks at all seven nonzero checkpoints.** At day 365 the 3D differences were **0.015 m** on the coast and **0.048 m** with two burns. The signed plane crossing delays were −0.00196 and −0.00635 ms. Changing the reference eclipse ceiling from 0.90 to 0.45 s moved the endpoints by 0.282 and 0.463 m. Tightening the browser solver moved them by 0.104 and 0.336 m. A further halving to 0.225 s gave 0.260 m and 0.169 m against the browser. Numerical sensitivities exceed the nominal residuals. The figures measure agreement on one synthetic trajectory under shared assumptions.

A step in the validation integration could cross a daily change in NRLMSISE-00. Even at constant weather, the day of year changes the modeled density. The [independent reconstruction](output/Annual-independent/README.md) explains 1.217 m of the 1.224 m along-track separation between the two original references by day 30. Repeating the old 0.25 s controller with just the calendar split changed the day-365 differences from 83.126 to 0.114 m on the coast and from 46.014 to 0.074 m for two burns. The corrected Studio controls additionally refine illumination. No force coefficients or budgets were changed.

The browser already split integration at midnight. It now also uses the appropriate acceleration on each side when interpolating positions and velocities. Modern Advanced mission sequences integrate to the instant of ignition. At day 365 the sequence and engineering tools differed by 0.095 m, down from 18.395 m. The [mission settings](MISSION-SEQUENCE.md) document the historical replay switch.

#### Earlier diagnostic experiments

**The original year-long synthetic comparison did not converge.** The [separate 0.25 s eclipse integration](output/Annual-controls/deep/convergence.csv) gave day-365 differences of **83.126 m** for the coast and **46.014 m** with two exact-start burns. Both exceed the illustrative 25 m screen. Their signed plane crossing delays of −10.928 ms and −6.049 ms are within ±20 ms. Changing only the Orekit eclipse step ceiling from 1 to 0.25 s moved the endpoints by 61.372 m and 17.393 m. Tightening the browser solver moved the corresponding endpoints by 0.104 m and 0.336 m. The finer reference cannot be treated as ground truth. Neither annual result establishes spacecraft prediction accuracy.

The [diagnostic file](output/Accuracy/diagnosis.csv) decomposes the archived year-long comparison against Orekit and five new 90-day controls. The [source record](output/Accuracy/diagnosis.json) identifies each input digest. On day 365 the two-burn experiment differed by +0.907 m radial, +1,063.875 m transverse and +4.926 m normal. The unburned plan also drifted by 1,267.575 m. This rules out a burn-only explanation. Refining Studio’s steps increased the two-burn difference to 1,082.133 m. The equivalent delay column projects the signed transverse error onto speed. It is not an independently detected event.

The new controls reproduce the plan inputs for 90 days, with constant nominal weather and no measured Earth orientation. The historical reference used Orekit GTOD while the browser used modern rotations. Holding the modern ITRF convention fixed on both sides reduced the day-90 normal residual from −4.288 m to +0.056 m. The total residual changed from 66.171 m to 87.298 m. With matched ITRF, disabling drag on both sides left 79.405 m, while disabling solar radiation pressure on both sides left 1.673 m. Solar pressure and its interactions warrant further investigation, especially the treatment of eclipses. Removing a force changes the trajectory and the numerical stepping. These comparisons do not identify a unique faulty implementation. No long-horizon accuracy gate has been passed on this basis.

The [annual follow-up](output/Annual-controls/README.md) separates eclipse integration from maneuver initialization. The browser reproduced all 32 archived positions and velocities in the coast, maneuver and tighter-step variants. Holding the Orekit forces fixed and shortening steps at eclipse boundaries changed the day-365 coast discrepancy from 1,424.024 m to 21.754 m. Before the ignition change, the analogous two-burn values were 1,175.423 m and 10.264 m. The [historical comparisons](output/Annual-controls/historical.csv) now also contain actual signed plane crossing times.

**Exact ignition** carries the integrated velocity into each finite burn. Against unmodified Orekit with a five-second global ceiling, this reduced the day-seven two-burn difference from 319.28 mm to 3.66 mm. In the year-long comparison the corresponding residual increased from 10.26 m to 28.62 m. Tightening the browser solver then changed the year-end endpoint by 0.34 m, down from 18.25 m. The larger residual after eliminating this sensitivity illustrates why a single endpoint should never be used to tune the solution. That early result exceeded the illustrative 25 m screen. Real forecasts also depend on uncertain inputs.

New engineering campaigns enable this option under **Mission → Campaign**. Existing projects that omit it preserve historical behavior. In **Analysis → Validation dashboard → Annual controls**, choose a two-burn reference, check **Integrate exactly to ignition** to compare with historical replay, and optionally solve again with tighter steps. The browser can also vary initial radius, time tag, Earth orientation, mass, density and solar pressure independently. [GUI example](output/Annual-controls/gui/trim-exact.png) · [Controls](output/Annual-controls/controls.csv) · [Sensitivity](output/Annual-controls/sensitivity.csv).

### Reproduction

Use the installed data on H: and the development Orekit environment. Ordinary users only need the browser. The independent reference builder has no application trajectory input. Supply a fresh path to avoid overwriting the frozen file. Compare its content before deliberately repackaging a new dashboard bundle.

```powershell
python validation/accuracy-orekit.py output/Accuracy/rebuilt.json
node validation/build-dashboard.mjs
node --test tests/validation-dashboard.test.mjs
$env:VALIDATE_FULL='1'
$env:ORBITAL_TEST_OUTPUT='output/Accuracy/my-run'
node tests/validation-dashboard.browser.mjs
node validation/accuracy-report.mjs output/Accuracy/my-run/full-record.json
python validation/accuracy-drift.py
node validation/accuracy-drift.browser.mjs
```

The API accepts the same bundle as the GUI. Use `readReferences` from `public/validation-worker.mjs` for checksum verification and `measureSuite('envelopes', bundle, satellite, astro)` from `public/validation-compute.mjs`. Call `checkInventory` and `score` from `public/validation-store.mjs` with the selected policy. The report packaging script only rearranges completed browser samples.
