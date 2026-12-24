# Scientific analysis acceptance campaign

These are local measurements from the Windows checkout based on de8625a. A browser ran the mission calculations, user scripts, optimization and Studio validation. The independent test harness supplies fixtures, asserts differences and checks the GUI through Playwright. The bridge transports MCP requests and responses. No deployed services, paid computation or live user data were used.

The [implementation record](../SCIENCE-PLATFORM-ROADMAP.md) covers all ten phases. The [analyst guide](SCIENCE.md) links the controls to the individual references. See [automation](SCIENCE-AUTOMATION.md) for the agent handoff contract.

## Reopen a real investigation

Download [Thermal-clock-compensation.ofp](examples/Thermal-clock-compensation.ofp) and open it in [Studio](https://www.nebulaspacesystems.com/?mode=analysis) using **Open portable project** and **Verify & open copy**. The local test below generates another copy in `output/agent-platform`. This synthetic example contains a J2 orbit, a Workbench solar illumination component, the full thermal script, a seven-point trade, saved data and checks. It contains no station locations. The archive is unencrypted.

1. Open **Custom Analysis → Thermal drift → Results**. View the 111 epochs, solar fraction, temperature change and range contribution. In **Definition**, inspect the Python source and time constant. **Dependencies** shows where the input comes from. Opening the project does not execute the script.
2. Open **Oscillator trim selection → Results**. Four cases fit the 0.41 W allowance. The best setting is 3, with about 17.388 m of range bias at the end of the interval.
3. In **Definition → Trade & uncertainty studies → Design study** change **Constraint 1 upper bound** to 0.26 W and choose **Save & run study**. Three cases remain and the best setting moves to 2, with about 26.082 m of bias.
4. Reopen the original project and try 0.64 W. Six cases qualify. Setting 5 exactly cancels the modeled bias. No agent or Python request was required for that new search in a fresh, offline profile. The science graph reused the original thermal run.
5. Changing the orbit or time constant changes the upstream calculation. Review the source before granting a new execution. The example's fixed numerical checks describe the original experiment. Changing a scientific assumption can appropriately fail those checks and block the downstream design. Preserve that evidence before revising the expected values.

### Physical assumptions and independent checks

The synthetic scenario begins 2026-12-16 00:00 UTC. The observer satellite follows the archived Blue Ridge J2 elements. A native illumination report drives the sensor at 55 s intervals for 6050 s. The [Orekit 13.1.9 sunlight windows](../validation/orekit-reference.json) provide an external control. No sample lies in penumbra. On this grid the first illuminated epoch is 1320 s and the first subsequent dark epoch is 5060 s. These are sample times, not estimates of the physical eclipse boundaries.

The script holds illumination constant over each interval. An ideal sensor approaches 8 K above dark equilibrium under full Sun with a 600 s time constant. Its initial excess temperature is zero. The script integrates temperature and accumulated oscillator phase analytically per step. The test instead evaluates the difference of two step responses against the archived rectangular pulse. For positive elapsed time t, the response is 8(1 − exp(−t/600)) K and its integral is 8t minus 600 times the response. Both are zero for nonpositive time. Multiplying the integrated excess by 10⁻¹² per kelvin and 299792458 m/s yields 8.69397226294 m per trim increment at the end.

Each trim step costs 0.125 W in this example. The objective is the absolute difference between 5 and the selected trim multiplied by the range contribution. The test compared all seven case scores, including over-budget cases. Solar fractions and timestamps matched exactly. The maximum discrepancy over 111 samples was 1.78 × 10⁻¹⁵ K and 1.78 × 10⁻¹⁵ m against tolerances of 10⁻⁸ K and 10⁻⁸ m. All seven scores agreed to floating-point precision.

The thermal and clock coefficients are illustrative. This is a check of composition and deterministic integration under the stated sample model. It does not predict vehicle temperature, establish oscillator stability or calculate a navigation fix. Exact cancellation is a consequence of the idealized model. The archived Orekit comparison independently checks illumination. The closed-form thermal check uses the same assumptions as the script.

## Domain checks

Each row uses a real local stdio MCP client and a guarded browser. References, numerical tolerances and limitations for each family are in the linked reports.

| Case | Observed result | Peak private job memory |
| --- | --- | ---: |
| [Orbit](SCIENCE-ORBITAL-VALIDATION.md) | 194 two-body and J2 states, maximum 0.011 mm difference vs archived Orekit | 1357.9 MiB |
| [Rendezvous](SCIENCE-ORBITAL-VALIDATION.md) | Recovered from a deliberately short solve. Position residual 0.022 m, total impulse error 0.00000843 m/s. GUI reproduced the solution | 1413.7 MiB |
| [Earth observation](SCIENCE-ORBITAL-VALIDATION.md) | 56 cells, 321 refined geometric contacts, at most 1 ms boundary error. All cells rendered after disconnect | 1364.4 MiB |
| [GNSS geometry](SCIENCE-NAVIGATION-VALIDATION.md) | 48 epochs of archived final positions. Largest position dilution discrepancy 2.39 × 10⁻¹³ | 1523.2 MiB |
| [Shielding](SCIENCE-NAVIGATION-VALIDATION.md) | 32 comparisons against archived native SHIELDOSE-2. Peak differences 0.6744% and 1.1318% | 1332.0 MiB |
| [Power](../tests/science-power.browser.mjs) | A 0.8 derating of 20 W and 30 W gave 16 W at epoch and 24 W at 30 s through Workbench. The operator published a new channel after disconnect | 1313.5 MiB |
| [Thermal and custom clock trade](../tests/science-coupled.browser.mjs) | Independently checked sensor response and feasible optimum. GUI changed the constraint after disconnect | 1534.8 MiB |
| [Fresh offline profile](../tests/science-coupled-offline.browser.mjs) | Same MCP-created project reopened with only a local static origin and no agent. New optimum 5 and no Python requests | 1303.8 MiB |

### Timings

For one local coupled run including tool messages and renderer work, the initial 111-point orbit report took 248 ms, the approved Python calculation 1293 ms and seven-case grid 1206 ms. The corresponding renderer main-thread task times reported by Chromium using thread ticks were 65, 208 and 244 ms. The Python interval starts just before clicking the local approval and includes loading the interpreter. Main-thread time excludes worker CPU. Wall times include scheduling, handoff and reports. Neither is a hardware benchmark.

For five edits, three paired trials of the local automation test used ten calls separately versus two calls with a plan and batch. The first benchmark recorded 48 ms versus 11 ms median. A final rerun measured 67, 50 and 46 ms separately and 14, 12 and 12 ms in batches. Logical payloads fell from 5797 to 3101 bytes. This excludes agent inference, pairing, human review and numerical execution. The transaction was rolled back in a deliberate failure test.

### Recovery, data and legacy projects

- The [disconnected GUI campaign](SCIENCE-DISCONNECTED.md) opened full archives in new browser profiles, refused replay, changed observations, ran a new fit after separate local approval and compared HDF5 values and masks. An initial combined browser run was stopped at 1643.2 MiB. The four independent stages passed with the original guard intact. A single long session can still exceed that budget.
- [The map test](../tests/science-map.browser.mjs) verified both the MCP disclosure digest and the GUI's explicit opt-in. It re-read the GUI export, checked all coordinate arrays and confirmed that excluded measurements stayed blank. Both map views preserved masks through interpolation.
- [File exchange](SCIENCE-EXCHANGE.md) tests Arrow, Parquet, HDF5, NetCDF, NPY, NPZ, MAT, OEM, AEM and notebook variants. An independent PyArrow file exposed a dropped timestamp type. The renderer now keeps it. Portable uploads again identify the correct command for binary files.
- [Recovery](../tests/science-storage.test.mjs) covers old projects with unreferenced bytes, an explicit cleanup, undo and historical references. The [resume test](../tests/science-resume.browser.mjs) checks denied and approved continuation, including a partial final group. The [automation suite](../tests/science-workflow.test.mjs) exercises old workflows, approvals and branch review.
- Windows job memory includes the browser, local server, MCP test process and driver. It is not total system commit. No stress, endurance or large-fleet capacity claim follows from these tests.

## Reproduce the campaign

Use a checkout with npm dependencies, the browser Python bundle, reference fixtures and the configured Chromium executable. Build the disconnected bundle using the [offline instructions](SCIENCE-DISCONNECTED.md) and set `SCIENCE_BUNDLE` to its path. The following commands run one browser at a time. Each starts a synthetic scenario and the coupled case overwrites its own generated example in the output directory.

```powershell
$env:NEBULA_VERIFY_SCHEMA='yes'
foreach ($case in 'orbital','rendezvous','imaging','navigation','radiation','power','coupled','coupled-offline','map','exchange','figures','automation') {
  node "tests/science-$case.browser.mjs"
  if ($LASTEXITCODE) { throw "Stopped at $case" }
}
```

Run the disconnected stages separately in their documented order. Use `npm run test:science` for bounded unit tests and `node hosting/science-vendor.mjs --check` for reproducibility of the bundled codecs. The broader regression selection checks architecture, workflow, SDK, hosting, export, portable projects, permission handling and chart contracts. The full product-wide hardware and navigation stress suites remain deferred.
