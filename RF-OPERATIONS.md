# Receiver operations, simulated observations and paired studies

Open [Sable in Studio](http://127.0.0.1:4173/?studio=sable) with the local app running. Close the spectrum analyzer, then choose **Analysis → Receiver operations & uncertainty**. The same tool opens from an RF link or its equipment. Calculations run in a dedicated browser worker. **Stop** terminates it. No observations are uploaded.

## Try the example

1. In **Channels**, leave the three Sable paths checked. Set **Simultaneous channels** to 1 and choose **Run operations**. Click a colored interval to seek in Studio. Use **Schedule CSV** to inspect every segment and exclusion reason.
2. Choose **Settings ↑**, increase channel count to 3, then run again. With the original example and no additional limits the union remains 128.458 seconds, while the sum rises from 128.458 to 139.022 channel-seconds. The extra 10.564 seconds overlap another reservation.
3. Under **Observations**, enter 80% duty cycle and a known timing bias. Run operations, open **Calibration** and compare the residuals with the injected bias. **Add observed series** creates a Workbench series at exact sample epochs.
4. In **Uncertainty**, compare the current three channels with alternatives `1, 2` and a 40 second requirement on each path. Choose **Run paired study**. Inspect individual paths, then export the case summary, raw draws or JSON.
5. **Save settings** retains the path order and configuration in the scenario workspace. After an equipment change, reload the paths and run again. Published measurements and locked timeline windows are fixed snapshots. Rerun to replace them after editing inputs.

Original Sable reference with the default RF search step and zero setup costs

| Path in priority order | RF-qualified seconds | One channel, locked seconds | Three channels, locked seconds |
| --- | ---: | ---: | ---: |
| 1 | 45.954 | 45.954 | 45.954 |
| 2 | 51.542 | 40.978 | 51.542 |
| 3 | 41.526 | 41.526 | 41.526 |

## Reading the timeline

- The default resource pool is the assigned receiver. Paths without shared equipment fall back to their receiving platform, separately from assigned receivers. Switch to **Receiving platform** to share resources across its devices or **Independent paths** to separate them. The same limits apply to each pool. **All at receiver** selects every matching path. Even when hardware offers many channels the allocator only creates as many active slots as there are paths.
- Only checked paths request bookings. Linked emitters in a shared RF environment still affect input power and interference. A sufficiently strong out-of-band signal can saturate a front end even if the desired source is quiet. Recovery can block one path or the whole pool.
- Each channel's full filter width must fit the tuning limits. The shared span covers the lowest and highest filter edges across all occupied channels. Zero span disables this extra limit.
- Allocation is nonpreemptive. Existing bookings continue, then priority order resolves simultaneous requests. A blocked request retries as resources become available. A channel retunes when changing frequency after settling. Acquisition repeats after loss of lock.
- Setup and lock use the specified power per channel. A data link stores delivered goodput, including modeled packet losses. Passive logging uses its configured storage rate and delivers no decoded data. Zero energy or storage capacity means unrestricted. The model assumes no recharging or offloading.
- RF qualification comes from each hop’s link budget. Select an **Availability** event to apply additional schedule or route constraints. Time is UTC at reception, with simultaneous geometry retained when selected in the link. Intervals include their start and exclude their end. The search samples each half-step, adds authored signal, environment and weather breakpoints, and bisects observed status transitions to 1 ms. Shorter events between samples can escape detection. Verify convergence with a smaller step. Throughput uses the rate at the start of each bin.

## Synthetic calibration

Observations sample locked intervals on a common cadence. The calibration burst phase begins at the analysis start. Missing data is drawn first. Detection and false-alarm probabilities are conditional on active and quiet samples respectively. These outcomes do not change reservations.

Timing truth includes propagation and modeled group delay. Frequency includes Doppler and transmitter offset. Bearing is the local receive azimuth, undefined on the antenna axis. Clock bias and linear drift apply to timing and frequency. Gaussian jitter includes a configurable shared fraction of timing and frequency variance at matching epochs. Bearing errors wrap across ±180°.

Each local linear fit uses only valid observations in the same lock and requires at least three points. The approximate 95% band uses 1.96 times the fitted standard error with the greater of configured and residual scatter. Bias, rapid motion and angle ambiguity can degrade coverage. The residual plot and tables compare with withheld simulation truth. **Differences CSV** is available for simultaneous observations from separate platforms of the same simulated source. Local bearings use different axes.

**Tone I/Q CSV** generates a normalized baseband test tone plus complex white Gaussian noise at the modeled signal-to-noise-plus-interference ratio of the middle valid sample. Interference is approximated as noise. These are synthetic calibration data only. The tool does not capture radio traffic, decode waveforms, or infer emitter locations.

## Interpreting a paired study

The baseline and all distinct alternative values use identical seeded draws. Each draw includes a common Gaussian signal-loss offset, independent path offsets, receiver-pool thermal noise offsets, and an optional half-normal pointing-loss proxy in dB. Time-varying fades are independent per path. Their correlation between samples separated by Δt is exp(−Δt / correlation time), with linear interpolation between samples. These are assumed distributions. Calibrate them against applicable hardware and environmental data before relying on the probabilities.

**Tuning, attitude and weather** adds Gaussian tuning offsets and linear drift per pool, starting at the analysis epoch. The filter response is recomputed at the shifted center frequency. Independent rotations about the receiver's local x and y axes change the apparent arrival direction at the desired antenna. Tracking can compensate for rotations within its travel. The separate pointing-loss setting represents an additional residual penalty. Avoid counting the same error twice.

A mean-one lognormal multiplier per ground endpoint varies the modeled rain and cloud attenuation in dB, preserving its time history. Enter its coefficient of variation as a percentage. This term requires nonzero atmospheric loss. It leaves atmospheric emission, polarization and interference paths at their nominal environmental and pointing conditions. These inputs describe uncertainty in an assumed atmosphere and alignment. They cannot establish actual weather or attitude.

Every case scores the shortest allocated time among the selected paths in each draw. A draw passes when all paths reach the requirement in that draw. The study reports linear-interpolated percentiles, a 95% Wilson interval for success probability, and the fraction of draws with the highest score, splitting ties equally. Input correlations are Pearson coefficients between the sampled factor averages and the shortest lock. They are descriptive, and a small number of draws can be misleading. The synthetic detection and clock model is separate from this lock-time criterion.

## Large studies

The GUI estimates RF evaluations, schedule count, maximum calibration and difference rows and approximate memory for each launch button. Confirm a large request to continue. **Stop** cancels the current worker. For an estimate from a script, call `rfOperationsCost(paths, settings, trades)` from `rf-operations-model.mjs`. The final argument requests paired estimates. The estimated number of RF evaluations excludes additional event cuts and transition refinement. Link details, replay state and browser overhead can change memory use substantially.

**Observations → Observation products** controls retained products. All three options use the same occupancy, lock and uncertainty calculations.

| Option | `observationMode` | Retained calibration products |
| --- | --- | --- |
| Observations and simultaneous differences | `all` or omitted | All samples, fits and matched pairs |
| Path observations only | `single` | Samples and fits per path |
| Scheduling only | `none` | None. The result contains `observations: null` |

The solver generates the regular time lattice on demand and merges timed changes. It retains a full timing array for correlated fades. The replay cache has a fixed working budget across all paths. Larger paired runs recompute uncached samples. The solver retains schedule segments, requested calibration products and individual paired outcomes, so browser memory still matters. Only matched instants contribute to pair differences. A sorted scan avoids a duplicate timestamp lookup table per pair.

Large calibration, tone and paired-draw CSV shortcuts open the standard export dialog so you can preview, select rows and cancel. The dialog requests rows on demand, including individual I/Q samples. Quick CSV filenames include a revision. The full study JSON carries the exact captured settings and input records. It still requires memory for a complete serialized copy.

**Study JSON** contains the operations model version, resolved RF paths, trajectory and site data, availability intervals, settings, seed, observations, allocation, and paired results. Keep the export private if the scenario includes sensitive locations. Archive the project and app revision with it to preserve the underlying propagation and electronics implementations.

## Reproduce the checks

The separate synthetic calibration test uses a linear trajectory over 24,000 sample epochs with seed 7191. It observed 84.67% detections on active samples and 3.06% false alarms on quiet samples, compared with configured probabilities of 85% and 3%. A further 916 samples were missing. Of 10,756 detections, four lacked sufficient local data for a fit. The conservative scatter floor yielded the following empirical coverage.

| Quantity | Bias | Raw RMS | Fitted RMS | Inside nominal 95% band |
| --- | ---: | ---: | ---: | ---: |
| Delay, µs | 0.00019 | 0.399 | 0.159 | 96.11% |
| Frequency, Hz | 0.01294 | 3.020 | 1.174 | 96.30% |
| Bearing, ° | −0.00066 | 0.201 | 0.081 | 96.36% |

Run `node --test tests/rf-operations.test.mjs` for receiver allocation, reassignment, short blocker recovery, simulated errors, package round trips and deterministic Sable trades. Run `node tests/rf-operations.browser.mjs` with Chrome or Edge installed for a fresh offline Studio session, including exports, phone layout and Workbench publication. The browser test blocks study API requests and non-read network calls. It writes screenshots under `.orbital-cache/rf-operations/`.

The implementation is in [the model](public/rf-operations-model.mjs), [the worker](public/rf-operations-worker.mjs), and [the dialog](public/rf-operations.mjs). These checks are simulation regressions. Independent receiver hardware calibration and external mission-tool parity remain unverified.
