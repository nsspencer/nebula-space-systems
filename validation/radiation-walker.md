# Walker belt exposure check

[Download the example scenario](../examples/walker-dose.json) and import it in [Studio](https://www.nebulaspacesystems.com/?mode=analysis). Select **A1** and open **Radiation environment → Run study**. Choose the ground track under **Result**, then switch **Dose rate** between total trapped dose, electrons, protons and bremsstrahlung. Compare **LEO** with **A1**. Each map scales to its own maximum. Use the numerical legend for comparisons.

## What this case represents

This is a reproducible comparison using the reported inclination and semimajor axis. It assumes circular, two-body Walker Delta 4/2/1 orbits at 50° and a = 24,000 km. The planes have right ascensions of 0° and 180°, with initial anomalies [0°, 180°] and [90°, 270°]. The control is circular at 550 km equatorial altitude and 50°. The integration spans 16 December 2026 UTC with 1,440 midpoint samples per orbit, 60 seconds apart. The calculation uses historical AE8 MAX electrons, AP8 MIN protons, isotropic 4π shielding, 2.54 mm of aluminum and a silicon target. It excludes solar events, galactic cosmic rays and any extrapolation to design life.

The map places the modeled **rate at the spacecraft** at its subpoint. The total dose integrates the incident spectrum over the arc before transport. Grouped histories retain independent positions and timestamps for each component's peak. Map colors are logarithmic over four decades. Gray slashes indicate unavailable samples for the selected component. A zero from a table boundary says nothing about the actual exposure beyond that boundary.

## Native comparison

The independent reference uses SpacePy 0.8.0 to run native IRBEM field evaluation, direct NASA AE8/AP8 flux evaluation and SHIELDOSE-2 transport. It uses the same geodetic positions and times as the browser. This checks the radiation implementation, not the orbit solution or the accuracy of historical belt climatology for a particular day.

| Case | Studio rad(Si) | Native rad(Si) | Samples outside both tables |
| --- | ---: | ---: | ---: |
| A1 | 1511.8825 | 1512.3151 | 103 |
| A2 | 1471.8309 | 1472.2052 | 114 |
| B1 | 1631.1272 | 1631.5407 | 97 |
| B2 | 1588.0199 | 1588.4165 | 94 |
| LEO | 2.40129 | 2.40170 | 0 |

- Both implementations found finite shells at every sample. The same 94–114 samples per high orbit were beyond both supported L ranges. That represents 6.53–7.92% of each arc. AE8 and AP8 contributions are omitted separately outside their respective tables. Exposure during those gaps is unknown. The calculated totals cover only the modeled particles.
- In these high orbits, direct electrons accounted for over 99% of modeled TID. About 90–92% of their dose came from L below 5. The remaining appreciable dose was bremsstrahlung. The largest absolute difference in the very small proton component was below 3 × 10⁻⁹ rad(Si), about 13% relative. Those tiny proton values should not drive a design.
- In the 550 km control, native proton dose folded over a broad South Atlantic box (50°S to 0°, 100°W to 40°E) was 0.690 of 0.699 rad(Si). The browser's summed local rates in that box gave 0.699 rad(Si). The two integration orders can differ because spectral interpolation is nonlinear. The box is a diagnostic region. It does not define the boundary of the anomaly.
- All spherical totals agreed within 0.03%. Halving the time step changed high-orbit totals by less than 0.001% and the control by 0.28%. A1 and LEO finite and semi-infinite slab totals agreed within 0.05%. The hemisphere option is one half the isotropic sphere by convention. The check does not validate detailed spacecraft geometry, directional shielding or sector approximations.
- The legacy maps are static. Compare representative longer arcs, shielding geometries and mission-specific AE9/AP9 fluence before using these estimates for design. See [ESA SPENVIS on trapped populations](https://spenvis.oma.be/help/background/traprad/traprad.html), [NASA on the low-orbit anomaly](https://ntrs.nasa.gov/citations/20240016374) and [transport conventions](radiation-transport.md).

## Reproduction

Run `node validation/radiation-walker.mjs` to create the scenario and midpoint tracks, then `python validation/radiation-walker.py` with the SpacePy environment used by [the belt validation](radiation-belts.md). Only the independent reference needs Python. Run `node --test tests/radiation-walker.test.mjs` against the [stored native values](radiation-walker.json) and `node tests/radiation-walker.browser.mjs` for the Studio study, case selection, maps and CSV export. The total-dose regression tolerance is 0.1%. The absolute proton tolerance is 3 × 10⁻⁹ rad(Si) for negligible values.
