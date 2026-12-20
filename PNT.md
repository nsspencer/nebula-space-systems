# Positioning, navigation and timing in Studio

[Open the Meridian antenna trade](http://127.0.0.1:4173/?studio=meridian) · [Comparison and validation](MERIDIAN.md) · [Antenna editor](PNT-HARDWARE.md) · [Platform attitude](PNT-POSE.md)

[Open the Meridian studies](http://127.0.0.1:4173/?studio=pnt) · [Oscillators and calibration](PNT-CLOCK.md) · [GNSS measurement model](PNT-GNSS.md) · [Time transfer](PNT-TRANSFER.md)

Select a site, route or spacecraft and choose **Navigation & timing** in its inspector. The **Analysis → Positioning, navigation & timing** command opens the same editor. The Meridian example includes a GNSS interruption at a survey buoy and a spacecraft comparing its clock with the buoy.

## Choose an architecture

1. Use **Study** to select the receiver, start offset from the scenario start, sample spacing, Monte Carlo trial count and the clock used to check requirements. Duplicate a study to keep the original assumptions. Clock initialization and interruption offsets are relative to the first sample.
2. In **Clocks**, choose a receiver and a reference profile. Duplicate a profile before changing a design if the other studies must keep their calibration. Independent devices can share specifications. Their physical noise is distinct. The profile library belongs to the scenario.
3. In **Antennas**, choose a receiver mode and body attitude. New spacecraft studies use a zenith patch with a 0.16 m mounting offset. New ground studies and saved studies from before the hardware model retain geometry only. In **GNSS**, choose idealized GPS geometry or select simulated transmitters among the scenario spacecraft. Use ephemerides with pre-start history so signal flight times are covered. Set elevation mask and residual error levels appropriate to the antenna and orbit. Choose zero measurement noise to check a geometry case. The signal clock and receiver clock are still represented.
4. In **Time transfer**, choose the bench or another platform and configure one-way or two-way exchanges. Set the sample interval at least as fine as the desired exchange interval. Interrupted links coast after first contact. The software clock corrections leave the simulated hardware clock and navigation truth unchanged.
5. **Requirements** doubles as an interactive oscillator sizing calculator. Inspect the timing and frequency bounds at your holdover duration. The maximum hold time ends at the first enabled design limit. Each parameter ceiling assumes the others remain fixed. Combining all the individual maxima can violate the budget. When reducing a single term can resolve a failure, **Copy at 95% of max** assigns a new receiver profile with that term set to 95% of its unrounded ceiling. This gives the parameter 5% headroom. The combined timing margin may be smaller.
6. **Run study** computes in a browser worker. Study time is continuous elapsed seconds anchored to Studio UTC timestamps. Split open trajectories at leap seconds if the distinction matters. Results use the first realization for time graphs. The Monte Carlo view also summarizes every draw. Increase trials for better sampling of tails. The solver reuses geometry assumptions across draws and varies the oscillator, navigation and timestamp noise seeds.
7. **Apply to scenario** keeps the studies and clock library. Use a private scenario export to move the definitions between browsers. Public exports omit this workspace. The draft recovery system also tracks unsaved settings.

## Exercises performed in Chrome

These numbers are reproducible outputs of the included simulation. They describe the chosen inputs and the random seeds. They are neither flight measurements nor hardware specifications.

| Meridian exercise | Observed result | Engineering implication |
| --- | --- | --- |
| Buoy, 4 h, 30 s steps, GNSS disabled from 3,600 to 5,400 s | 421 fixes in 481 samples, 8.09 m absolute p95 position error, 1,800 s sampled gap | The 99% fix requirement fails even if the clock stays within limits. |
| Oven profile, 1,800 s, 100 ns and 0.3 ppb, 3σ | 117.72 ns bound. Changing initial frequency σ from 0.020 to 0.015 ppb reduces the bound to 93.51 ns. | Improve calibration or change oscillator design. The 100 ns ceiling allows at most 0.01637 ppb initial σ under the other unchanged assumptions. |
| Buoy, 48 draws, **GNSS → Rate fit window** at 0 s | 10/48 peak timing errors at or below 100 ns. Across-trial p95 of peaks is 590.10 ns. | Extrapolating a single Doppler rate through a long outage can accumulate substantial phase error. |
| Identical 48 seeds with a 600 s window | 48/48 peaks within 100 ns, p95 of peaks 53.44 ns | In this example the fit helps timing. All 48 runs still miss the fix requirement. The result does not establish an outage guarantee. |
| Orbiter study, 10 s steps, 20 s two-way cadence | 1,441/1,441 fixes, 3.46 m position p95 with the zenith receiver, 51 successful exchanges. Final exchange at +6,380 s. Relative timing p95 reaches 229.50 ns. | Good GNSS geometry does not imply continuous visibility of the timing reference. Compare transfer and GNSS timing in the same plot. |
| Buoy with mask raised to 89° | No fixes | Check the available sample count. An empty result is not a zero error. |

**Reproduce the estimator comparison** by starting with the unmodified buoy example. Enter 48 trials on Study, run, then open **View 48 trials**. Change the GNSS rate fit window to 600 s and repeat. The estimator fits a line to consecutive clock offsets over the trailing window using only past and current observations. It uses the last bias and estimated slope during loss of GNSS. It falls back to the current Doppler rate until at least three fixes are available. A long window may follow changes in frequency too slowly. The filter does not invent position fixes during outages.

## Read, export and reuse results

- **System performance** reports absolute p95 of valid samples. Availability uses all sampled epochs, including the endpoint. Gaps are sampled at the chosen step. The last step can be shorter. Repeat at a finer cadence when interruptions are short. Joint compliance requires each active instantaneous limit and requires a GNSS fix when GNSS is enabled. Pointing is checked when the reference is visible. Monte Carlo mission checks use the configured p95 and availability thresholds. The free oscillator design bound remains separate.
- **Clock comparison** shows free phase, GNSS-corrected phase and the residual relative to the transfer reference. Uncheck free phase to magnify residuals. A calibrated reference with its own drift can have a small relative residual and still differ from scenario time. A correction can coast indefinitely in this study. Review the last-sync age, estimate uncertainty and peak errors.
- **Observation inspector** shows measured pseudorange, Doppler, signal flight time, residuals, estimated state and simulated truth. **Export epoch** captures one measurement set. **Export run** reconstructs the whole first trial in batches in the worker and opens Studio's format and column controls. Transmitter states are expressed in the reception ECEF axes. Unobserved epochs have no signal rows. Use **All channels** for fix status at every epoch and **Timestamp exchanges** for completed time comparisons.
- **Pointing & track guidance** uses a known reference position and velocity. For relative position r and velocity v, the command is u = r / |r| and its ECEF derivative is (v − u (u · v)) / |r|. The along-path error projects the position error onto the receiver's ECEF velocity direction. The transverse error is the norm of the remaining vector. Track angle is undefined at rest. Horizontal and vertical errors use the local WGS84 tangent frame following [ESA's positioning error convention](https://gssc.esa.int/navipedia/index.php/Positioning_Error). This is a geometric guidance analysis. It does not actuate a vehicle, model a control loop or propagate thrust.
- **Publish** adds any selected measured histories and editable analytical clock calculations to a Workbench report. Published analytical inputs are independent copies. Time histories keep missing samples across gaps. Workbench has its own measurement size and report budgets. Use full exports for longer runs.
- **Receiver operations → Observations** can capture a PNT profile applied to the scenario. Each receiver resource pool has a free-running clock shared across its channels. Its phase adds to measured time. Positive fractional rate lowers apparent frequency by the tuned carrier times the rate to first order. Additional manual errors remain additive. Tuning and scheduling are unchanged. A copied specification in an RF study produces a separate realization from a PNT study.

## Design and limits

PNT uses scenario trajectories and synthetic observations. The nominal constellation is a repeatable baseline. The solution assumes known transmit tags and a coarse position initialization. Acquisition and tracking use sampled power thresholds and configurable dwell. The model omits detailed receiver loops, spoofing, multipath time correlation, precise GNSS products or navigation integrity monitoring. Oscillators model white and random walk FM plus aging. Use measured parameters to represent real hardware. Trial counts and full raw exports cost browser CPU and memory. Only the first trial keeps complete output histories. There is no server-side analysis fallback.

The clock, trajectory, measurement and estimation interfaces keep ground truth separate from estimated quantities. Future multi-receiver estimation needs synchronized measurement epochs, explicit cross-receiver covariance, shared clock identities and a separate estimator. This release does not locate unknown emitters.

## Verification checklist

- [x] Mounted GNSS, attitude playback, calibrated measurements, blockage and independent Meridian comparisons.
- [x] Named clock library, editable Workbench clock component and scenario persistence.
- [x] Closed-form moments, Allan deviation benchmark, seeded ensembles, holdover and parameter ceilings.
- [x] Nominal navigation geometry, imported states, route receivers, cold starts, rank failures and Earth rotation.
- [x] Moving one-way and two-way links, asymmetry, masks, initialization, outage and reacquisition.
- [x] Guidance vector and rate checks, raw signals, timestamp exports, local RF oscillator sharing and Workbench publication.
- [x] Browser desktop and narrow layout, example selections, 48 paired trials, clock sizing and operation on the home LAN.
    
Run `node --test tests/pnt*.test.mjs` for the model checks and `node tests/pnt.browser.mjs` for the Studio exercises.
