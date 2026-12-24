# Navigation geometry and radiation transport validation

These small cases exercise two routes into Custom Analysis. The navigation case starts with measured orbit products and a new NumPy calculation. The radiation case uses the installed browser solver, then captures its comparison table. Both start a fresh local project through an actual stdio MCP client, retain the numerical evidence, disconnect the agent and verify the saved values again in Studio. Each GUI verification is exported and checked against the MCP assessment and run digest.

## Reproduce locally

Use the ordinary test checkout with the offline Python pack, the app dependencies, the configured Chromium executable and the existing Windows graphics guard. Run these one at a time from the repository root.

```powershell
node tests/science-navigation.browser.mjs
node tests/science-radiation.browser.mjs
```

The [MCP fixture](../tests/automation-fixture.mjs) starts a temporary loopback server in offline mode, pairs through Studio and rejects off-site requests. The test driver supplies inputs, computes independent checks and acts as the human reviewer. Production analysis stays in the browser. No remote products are downloaded during these tests. The reference generators below describe how the checked-in fixtures were made. They are unnecessary for a replay.

## GNSS geometry

The [navigation test](../tests/science-navigation.browser.mjs) reads [archived ESA final SP3 positions](../validation/inputs/truth-gnss.json) for G03, G08, G09, E02, E04, E05, C38, C39 and C40. The [extractor](../validation/truth-gnss.py) records product URLs and compressed-file SHA-256 digests, validates sample flags and cadence, converts kilometres to metres and subtracts 18 seconds from GPS time to obtain UTC for March 2024. The selected [ESA Navigation Support Office product](https://navigation-office.esa.int/products/gnss-products/2304/ESA0MGNFIN_20240690000_01D_05M_ORB.SP3.gz) covers the March 9 GPS day. This test checks its archived digest field, frame, time system offset and the actual epochs. It does not fetch or independently authenticate the original compressed product.

The receiver is fixed on the equator at 90° E and zero ellipsoid height, with ITRF coordinates [0, 6378137, 0] m. The test uses 48 consecutive five-minute epochs from 12:54:42 to 16:49:42 UTC. An elevation mask of 5° leaves five or six of the nine spacecraft at each epoch. The chosen interval avoids rank-deficient cases.

- Studio uses the singular value decomposition of the line-of-sight design matrix in ITRF with a single receiver clock column. The numerical Python source is visible in the consent dialog before approval.
- The independent test calculation rotates the observations into local east, north and up, selects satellites by elevation angle, and forms the normal matrix. It calculates each diagonal element of the inverse using the corresponding principal minor divided by the determinant. Position dilution of precision (PDOP) is the square root of the sum of the first three diagonal elements. Time dilution of precision (TDOP) is the square root of the fourth.
- The comparator is a separate, digest-locked **User reference**. ESA supplied the positions. The DOP values are calculated in the test harness. No external DOP certification is implied.

| Quantity | Acceptance threshold | Guarded browser result |
| --- | ---: | ---: |
| Epoch matching | 48 of 48 exact | 48 of 48 |
| Visible count | 0 disagreements | 0 |
| Maximum absolute PDOP error | 1 × 10⁻⁹ | 2.38 × 10⁻¹³ |
| Maximum absolute TDOP error | 1 × 10⁻⁹ | 1.11 × 10⁻¹³ |

PDOP ranged from 2.092 to 10.705. These are dimensionless geometry factors under equal independent range uncertainties and a shared time scale. The test omits inter-system biases, transmit-time iteration, Earth rotation during transit, atmospheric delay, antenna patterns, multipath and sensor noise. It does not establish a positioning accuracy, timing accuracy, constellation availability or the performance of the separate PNT receiver solver.

## Silicon total ionizing dose

The [radiation test](../tests/science-radiation.browser.mjs) uses the [archived spectra and native reference outputs](../validation/radiation-transport.json) from [SpacePy 0.8.0 and IRBEM SHIELDOSE-2](../validation/radiation-transport.md). The [fixture generator](../validation/radiation-transport.py) calls the native solver with detector 3, nuclear interaction option 3 and 1,001 integration points. It evaluates silicon dose at the centre of a full aluminium sphere. See the [IRBEM radiation models](https://prbem.github.io/IRBEM/api/radiation_models.html) and [NISTIR 5477](https://nvlpubs.nist.gov/nistpubs/Legacy/IR/nistir5477.pdf) for the method.

The two analytic spectra are **Three components** (electrons, trapped protons and solar protons) and **Soft trapped protons**. Each passes through the native radiation study as integrated differential fluence in particles per cm² per MeV. A spacecraft is the host for the study. The imported fluence already covers the exposure, so its orbit and the scenario duration do not rescale these data. Each case has 16 shielding thicknesses from 0.05 to 50 mm.

The harness compares every shielding row directly with the reference in rad(Si). It also checks the comparison table's conversion from rad(Si) to krad(Si), and recomputes each signed difference as 100 × (estimate − reference) / reference. Every total and individual component discrepancy must be within 1.25% of the corresponding reference **total**. This denominator avoids misleading relative errors near zero for individual particle components. For each spectrum the RMS of total-dose percentage errors must be at most 0.50%. Studio independently checks peak and RMS residuals with all 16 rows present. The GUI rechecks the retained soft-proton case and exports the same signed worst residual and row.

| Guarded browser spectrum | Worst thickness | Maximum absolute error | RMS error |
| --- | ---: | ---: | ---: |
| Three components | 20 mm | 0.674356% | 0.284030% |
| Soft trapped protons | 3 mm | 1.131762% | 0.478862% |

The soft-proton maximum occurs at 3 mm, where the browser response model yields 800.360 rad(Si) and the native control gives 809.521 rad(Si). This comparison measures numerical agreement with a separate native execution of the same transport physics used to generate the browser response table. It cannot establish absolute environmental or instrument accuracy. The test does not sample the radiation belts or validate magnetic coordinates, Monte Carlo transport, spacecraft material geometry, dose qualification or flight lifetime.

## Scope of the GUI evidence

After the MCP session ends, each test opens the matching Custom Analysis object, chooses **Results**, runs **Verify saved outputs** and downloads **Export verification**. Verification reads retained values. It does not require Python execution or an active agent. These two checks cover disconnection in the same browser session. Separate portable-project and offline tests cover reopening after a new browser start.

Both guarded browser runs passed, including the disconnected GUI comparison. The Windows process-tree guard measured peak private commitment of 1,523.2 MiB for navigation and 1,332.0 MiB for radiation. These readings include the test driver and browser processes, exclude some shared GPU and driver allocations and describe only these two small workloads.
