# Shared RF systems in Studio

[Kestrel](output/Kestrel/README.md) exercises all seven phases from a blank project. [Explore the results](http://127.0.0.1:4173/kestrel/index.html) or open [the receiver study](http://127.0.0.1:4173/?studio=kestrel&result=channels). See the [Studio export controls](STUDIO-EXPORT.md) and [RF data sources](RF-EXPORT.md).

[Open the shared receiver on the home network](http://127.0.0.1:4173/?studio=sable-system) · [Open on this computer](http://127.0.0.1:4173/?studio=sable-system) · [Portable scenario](output/Sable-system.json)

The example uses three fictional beacons and one satellite. The saved file contains inputs. The browser calculates the signal levels, allocations, observations and trade results. The host serves the app, example and ordinary viewer assets. RF analysis does not require a compute service or a data upload.

## Try the study

1. Choose **Run paired study** in the window that opens. In **Trade results**, change **Inspect case** to see which paths benefit from a second or third channel. Each draw must give all three paths at least 40 seconds of lock.
2. Open **Channel timeline**. A visible path may have insufficient margin or lose time to another channel, acquisition or a resource constraint. Select an interval to move the scenario clock. **Schedule CSV** includes the reason for each interval.
3. Open **Calibration**. Compare simulated truth, noisy observations and the fitted series. **Add observed series** and **Pin locked intervals** publish fixed snapshots to the Workbench. Rerun and publish new snapshots after changing the scenario.
4. Return to **Settings ↑**. Edit the hardware, observation or uncertainty inputs. **Save settings** keeps the study in the scenario. Save the scenario itself to retain your changes after closing Studio. **Study JSON** also includes coordinates, trajectories and resolved hardware. Treat exports as private when using your own data.

![The three channel counts, confidence intervals and per-path performance in Studio](output/Sable-system-study.jpg)

### Example results

The example uses fourth-order Butterworth filters, a 0.55 MHz shared span, 0.25 s retuning, 0.5 s acquisition and seed 127. Each case uses the same 32 draws. Times in the table are nominal locked seconds. The interval is a 95% Wilson interval for the fraction of draws meeting the joint requirement.

| Channels | Ochre | Quartz | Salt | All three pass | Interval |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 44.766 | 40.299 | 40.551 | 10 / 32 | 18.0–48.6% |
| 2 | 45.016 | 50.395 | 40.551 | 17 / 32 | 36.4–69.1% |
| 3 | 45.016 | 50.645 | 40.551 | 17 / 32 | 36.4–69.1% |

The second channel mainly helps Quartz. The third recovers another quarter second for Quartz in the nominal pass. Salt still has 40.551 s, just 0.551 s above the requirement. Increase the draw count, inspect individual failures and vary passes before making a design decision. These are synthetic results under chosen uncertainty assumptions.

## Build or change a system

- **Existing links** — Start with the [original Sable survey](http://127.0.0.1:4173/?studio=sable). Close the analyzer. Choose **Insert → RF equipment → Share existing links**. Select the receiving platform, the reference link and the links to connect. Review settings that will change. Choose whether to include mutual interference, then select **Create shared system**. Existing scenarios keep their local profiles until this step.
- **New equipment** — Under **Insert component**, create an RF front end, then a receiver, then one or more channels. On each transmitting platform create a transmitter followed by an emitted signal. Assign antennas or provide inline patterns. Add an RF environment and choose its emissions. Double-click an object in the tree to change its properties and review dependent paths.
- **Links** — Use **Insert → RF link**. Select the transmitting and receiving platforms, then choose the signal, channel and environment for each hop. Disabled profile values belong to the linked equipment. **Local profile** detaches the assignment with its current values. **Add relay** inserts an intermediate platform. Select the relay behavior in the outgoing hop's profile. Check the upstream quality and route constraints separately.
- **Interference** — Include physical emitters in the RF environment. The desired emission is automatically excluded from its own interference total. Local additional signals are independent contributions. Remove a manual copy of a physical emitter before including it through the environment. Display overlays alone do not change the budget. Shared availability times use reception UTC. Local profile timing uses the selected event clock.
- **Studies** — Use **Analysis → RF coverage & trades → Uncertainty & trades** for a single path. Select **Multi-input study** to vary the owning component and recompute all dependent paths in the scenario. In the example, choose receiver noise figure and compare all three routes. **Find** lets you change the swept input or add an antenna dimension.

![A shared front-end noise figure sweep with three route durations](output/Sable-system-front-end.jpg)

## Implementation and acceptance checks

| Phase | Studio controls and results | Evidence and remaining limits |
| --- | --- | --- |
| 1. Reusable equipment | **Insert → RF equipment**, object properties, dependency viewer and per-hop assignments | [Graph tests](tests/rf-equipment.test.mjs) check independent paths, edits, remapped mounts, saved cases and reloads. [GUI replay](tests/rf-equipment.browser.mjs) checks undo, redo, creation and exports. |
| 2. Spectra and interference | **Analysis → Spectrum analyzer**, signal spectrum, receiver filter, power stages and source contributions | [Spectral checks](tests/rf-electronics.test.mjs) cover integrated power and out-of-band signals. [Electronics guide](RF-ELECTRONICS.md) gives conventions. The calculation uses power spectra and excludes phase-coherent interference. |
| 3. Installed hardware | **RF antenna**, complex fields, weighted arrays, pointing histories, shadow sectors, receiver calibration, compression, automatic gain control and converter noise | [Antenna and environment guide](RF-ENVIRONMENT.md) explains coordinate conventions, input formats and first-order approximations. A calibrated hardware data set is still required for a measured uncertainty claim. |
| 4. Path conditions | **RF environment**, gas, rain, cloud water, scintillation, noise, TEC and azimuth masks | [Tests](tests/rf-environment.test.mjs) compare component values with ITU-Rpy, coverage with point budgets and rendered orientation with evaluated gains. Supply local horizon and atmospheric data. The visible cloud layer is independent of RF liquid water. |
| 5. Receiver operations | **Analysis → Receiver operations & uncertainty → Channels**, shared capacity, tuning, lock, recovery, power and storage. **RF link** adds packet quality and relays. | [Operations tests](tests/rf-operations.test.mjs) and [relay tests](tests/rf-equipment.test.mjs) check resource contention, packet survival and timing. Allocation uses nonpreemptive priority with finite budgets. There is no recharge or offload simulation in this allocator. |
| 6. Synthetic observations | **Observations** and **Calibration**, burst cadence, clocks, missing samples, detection, false alarms, bearing and paired residuals | [Observation model](RF-OPERATIONS.md) fits only available measurements. I/Q export is a synthetic test tone. The tool does not decode traffic or solve for an unknown emitter position. |
| 7. Uncertainty and trade studies | **Uncertainty → Run paired study**, common draws, shared and site errors, correlated fades, pointing and tuning errors, confidence intervals and rankings | [Study model](RF-OPERATIONS.md) describes the seed, error assumptions and exports. Interferer pointing and weather stay nominal. The shared example is a small repeatable exercise. |

The [earlier Orekit comparison](output/Sable-validation/README.md) applies to the original nominal survey. The new receiver, uncertainty model and joint outcomes still need comparison with measured calibration passes and a matched commercial reference before claiming equivalent performance.

## Repeat the checks

From the project root, run `node examples/sable-system.mjs` to rebuild the portable example from the original synthetic survey. Run `node --test tests/rf*.test.mjs` for the RF tests. Run `node tests/rf-equipment.browser.mjs` for the shared system workflow. The browser test rejects calculation requests to the host and verifies the results through the GUI.
