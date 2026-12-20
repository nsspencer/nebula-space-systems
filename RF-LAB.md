# Aster RF laboratory

For shared equipment, measured filters, path-dependent losses, relay quality and receiver scheduling, use the [shared receiver example](http://127.0.0.1:4173/?studio=sable-system) and [RF system guide](RF-SYSTEM.md).

For an example with three transmitters sharing a receive array, try [Sable](http://127.0.0.1:4173/?studio=sable). The [survey guide](output/Sable/README.md) covers comparing link budgets, pinning reception windows and rerunning the array study.

[Open on the home network](http://127.0.0.1:4173/?studio=aster-rf) · [Open on the host PC](http://127.0.0.1:4173/?studio=aster-rf) · [Portable scenario](output/Aster-RF.json)

Aster starts at 12:10 UTC on March 20, 2026, halfway through a synthetic equatorial pass. A tracking dish at a fictitious station sends two simulated carriers to a spacecraft at 600 km. A four-by-four receiving array faces nadir. The same hardware supports a separate telemetry return. Click a waterfall row to seek, then move the pointer across the upper trace to inspect the power in a frequency bin.

![Aster receiver showing two Doppler tracks, a continuous local tone and a time-limited rectangular signal](output/Aster-spectrum.jpg)

## Where the seven capabilities live

| Phase | Studio controls | What to try |
| --- | --- | --- |
| 1. Link budgets | **Insert → RF link** | Set **From** to the transmitter and **To** to the receiver. Use one path per direction. Choose an uplink, a downlink or a spacecraft pair. Select the profile editor and **Analyze passes** to inspect the gain, loss, power and timing terms of a segment. [Model and checks](RF-PHYSICS.md) |
| 2. Antennas | **Insert → RF antenna** or double-click an existing mount | Edit a dipole, isotropic source, horn, helix, reflector, array or measured pattern. Pick a pointing law, rotate the [3D preview](output/RF-antenna.jpg), export a cut and select a link for [globe contours](output/RF-antenna-globe.jpg). [Models and CSV format](RF-ANTENNAS.md) |
| 3. Hardware | Link properties → **Carrier and data rate** and **Receiver and hardware** | Choose transmitter output or drive with amplifier gain and saturation. Configure feeder loss, temperature or noise figure, bandwidth, tuning, gain, sensitivity, overload and the service criterion. Compare a passive measurement with a [data downlink](DOWNLINK.md). |
| 4. Propagation and environment | Profile → **Antennas and polarization**, **Weather and interference**, **Additional signals** | Adjust polarization, rain height, rain rate and other losses. Load optional UTC conditions and frequency-dependent attenuation and sky noise. Add synthetic signals with separate bandwidths, input powers and start/stop times. [Units and formats](RF-PHYSICS.md) |
| 5. Spectrum and waterfall | **Analysis → Spectrum analyzer** | Pick paths terminating at the same platform, span, resolution bandwidth, filter, time window and units. Click **Keep in scenario** to remember the view. [Display and CSV reference](RF-SPECTRUM.md) |
| 6. Coverage and design studies | **Analysis → RF coverage & trades** | Create a grid or report. Compare paired uncertainty draws. Transfer cases to **Multi-input study** and change the inputs, objectives or constraints. |
| 7. Numerical validation | **Analysis → RF coverage & trades → Validation** | Choose a Workbench search step and **Run comparison**. Inspect the limits and export the checks. The browser uses a separate fixed [Python reference pass](validation/RF.md). |

## Build a study from an empty scenario

1. Insert a satellite and a location. Set the scenario window to a pass with line of sight. For a crosslink insert two spacecraft.
2. Select each parent in the object browser and insert an **RF antenna**. A shared mount lets you edit an aperture once and update every linked path. The reference gain shown on the antenna object is evaluated on its axis at design frequency. The link computes directional gain from both endpoints at the selected time.
3. Insert an **RF link**. Choose the endpoints, then **Edit uplink**, **Edit downlink** or **Edit crosslink**. Assign each antenna to the matching endpoint under **Antennas and polarization**. Choose **Passive RF measurement** for received power and threshold time, or **Decode communications** for fixed or adaptive DVB-S2 rates. Select the transmit, receive or simultaneous clock.
4. Select **Analyze passes**. Compare line of sight with the intervals that meet the receiver criteria. Select **Apply profile → Save & inspect** to see the route with additional constraints. A route can have an independent Workbench gate. The whole chain also applies its minimum continuous duration.
5. Expand **Routes & links** in the browser. The component fields include signal, noise, interference, margin, gain, loss, tuning, Doppler and delay. Use them in Workbench calculations, report styles or parameter studies. An absent in-band signal has no finite power in dBW. Use a qualified interval for a time mask.
6. Save a local scenario. For transfer between browsers include the private analysis inputs in the export. Review the file before sharing it because it carries locations, measurements and trajectories. [Object commands and replay](ANALYSIS-API.md) are optional.

## Map a field or service interval

Close the analyzer, select **Calibration uplink** and open **RF coverage & trades → Coverage**. Choose **In-band C/(N+I)**, **Instantaneous** and spacing **0.125°**. The default −15 to 18 dB scale keeps the same colors at different epochs. The end colors also represent values outside the scale. Clear both limits to fit the current sample. Select **Create coverage map**, then **Follow time** to see the footprint change. The [map and globe layer](output/Aster-coverage.jpg) share the scale.

Each grid center substitutes for the ground endpoint. A tracking pattern follows its counterpart at that trial site. The hardware, orientation laws and loss inputs stay fixed. A point therefore represents a hypothetical installation at that location. Use **Route available → Service time** for cumulative seconds or **Percent of time** for availability. **Budget reports** accepts any combination of channels over the whole scenario or just available intervals, subject to the [report sample budget](STUDIO.md). Crosslinks support reports and studies without a ground grid.

## Compare designs

### Transmit power with uncertainty

Open **Uncertainty & trades** on **Calibration uplink** and select **Run RF study**. Its baseline is 0.5 W, with alternatives of 0.1, 0.25, 1 and 2 W. The [result](output/Aster-uncertainty.jpg) uses 64 draws, seed 404 and one-second time steps. Each draw applies independent Gaussian offsets of 1.5 dB standard deviation in signal and 0.6 dB in thermal noise. Those offsets are held for the pass and reused in every case. Set both to zero for deterministic sampling.

The baseline has 62 nominal seconds. Its 5th, 50th and 95th percentiles are 50, 62 and 71.7 s. **Any service** measures the fraction of draws with at least one usable sample under the chosen assumptions. It is sensitive to sampling and the uncertainty inputs. Passive links have no decoded data volume.

The worker samples bin midpoints, splitting at authored profile, signal and environment boundaries. It excludes scheduler constraints, chain masks and separate route gates. It reports available trajectory time independently of line of sight. Use a shorter step to resolve fast fades. **Save settings** keeps the recipe. **Export study CSV** records settings and results.

The study estimates evaluations and memory for the selected levels and draws. Large runs ask for confirmation. Geometry is reused across designs in chronological batches of up to 1,024 visible samples. Individual results and sums still consume memory in proportion to levels × draws. The estimate excludes extra event boundaries. You can stop the worker while it runs. Scripts can import `rfStudyCost(path, settings)` from `rf-study.mjs`. The coverage editor also asks before creating a high-cost map. The map engine evaluates sites in batches.

### Antenna size and service time

1. From the same tab select **Multi-input study**. It transfers the baseline, levels and step to an editable full-scenario grid. This study starts with route duration and, where available, peak in-band C/(N+I). It includes route gates and applies no random offsets.
2. Next to **Input 1**, choose **Find**, search for **array elements x** and select **Four by four array · Elements X**. Replace the levels with **2,4**. Keep **Output step** at **1 s**. Leave **Minimum valid time** at **0%** for this example because the spacecraft is below the horizon for part of the window. A numeric measure still requires at least one valid span.
3. Choose **Run study**. Select either case and choose **Open as scenario** to inspect its antenna and recomputed path. Use **+ Input** to vary a second parameter, or change measures, objectives and limits. [View the comparison](output/Aster-array-trade.jpg).

| Columns × rows | Peak in-band C/(N+I) | Qualified time |
| --- | ---: | ---: |
| 2 × 4 | 9.7901 dB | 86.195 s |
| 4 × 4 | 12.8004 dB | 61.095 s |

In this pass, fewer elements along the direction of motion broaden the useful beam and trade 3.01 dB of peak ratio for 25.1 s more service. The parameter study refines threshold times between samples. That explains its 61.095 s result versus the midpoint estimate of 62 s in the uncertainty run. These values apply to this simulated case.

## What the results represent

- The app computes orbits, RF budgets, spectra, maps, trades and validation locally in the browser. The host serves the application, example scenario and static reference values. Workers run the expensive analyses. The [end-to-end check](tests/rf-study.browser.mjs) blocks analysis uploads and exercises the interface and CSV downloads.
- The spectrum shows modeled power in ideal rectangular bands. Adding a path to the waterfall changes the display. Enter a coexisting signal explicitly under **Additional signals** for it to affect the receiver budget. Avoid counting the same signal twice. There is no live radio input, waveform capture, identification or measured probability of detection.
- The environment uses supplied data. Visible cloud imagery does not establish RF attenuation. The physics guide explains the assumed loss and temperature terms. Background references include [ITU-R P.525 on free-space loss](https://www.itu.int/rec/R-REC-P.525-5-202411-I/en) and [JPL on system noise temperature](https://descanso.jpl.nasa.gov/propagation/1108/1108Chapter7.pdf#page=1).
- The [validation table](output/Aster-validation.jpg) compares a separate inclined 550 km calibration case against [independently computed values](validation/rf-reference.json). A successful comparison verifies the implementation for those assumptions. Field accuracy still depends on the inputs, validated antenna patterns, receiver calibration and propagation conditions.

## Reproduce the checks

Open **Validation → Run comparison** for the in-browser test. To rebuild the example or rerun the development checks from the project root, use the following commands. The optional Python generator is described in [the reference notes](validation/RF.md).

```powershell
node examples/rf-lab.mjs --save
node --test tests/rf*.test.mjs tests/downlink.test.mjs
node tests/rf-physics.browser.mjs
node tests/rf-antenna.browser.mjs
node tests/rf-spectrum.browser.mjs
node tests/rf-study.browser.mjs
```
