# Earth, Moon and clock cross-checks

Open the [Validation dashboard](http://127.0.0.1:4173/?studio=aurora&tool=validation) in Studio and choose **GMAT checks → Run checks**. Inspect the scored rows, then **Show diagnostics** to see the differences from incompatible models. Changing any tolerance clears the previous result. The exported JSON records the original policy and the applied budgets. The table includes every residual with its sign and unit. Position and velocity tests use the Euclidean norm of browser minus reference. For clocks the magnitude is the absolute offset error.

[Scored screen](output/GMAT/checks.png) · [Diagnostics](output/GMAT/diagnostic.png) · [276 values](output/GMAT/validation.csv) · [Full precision](output/GMAT/validation.json) · [Frozen budgets](validation/inputs/gmat-policy.json)

## What passed on 17 December 2026

The independent data came from [Stanford NavLab’s checked-in LuPNT GMAT R2022a vectors](https://github.com/Stanford-NavLab/LuPNT/blob/main/cpp/test/gmat/README.md). The archive contains outputs from GMAT, including the Cartesian state at epoch. No local GMAT executable was used. The original [data file](validation/inputs/gmat-stanford-reference.json) is byte-checked by SHA-256. The [LuPNT license](validation/inputs/LuPNT-LICENSE.txt) accompanies it.

| Comparison | Tests | Worst absolute difference | Budget per value |
| --- | ---: | ---: | ---: |
| GMAT Earth position and velocity with matched GM | 40 | 7.735 mm and 8.330 µm/s | 20 mm and 20 µm/s |
| GMAT Moon position and velocity with matched GM | 20 | 17.756 mm and 0.682 µm/s | 20 mm and 20 µm/s |
| GMAT TAI minus UTC and TT minus TAI | 12 | 0.558 and 0.209 µs | 2 µs |
| Orekit GCRF to EME2000 | 24 | 8.40 × 10⁻⁸ mas and 0.0052 µm/s | 0.1 mas and 100 µm/s |
| Orekit GCRF to ITRF | 24 | 0.01336 mas and 51.44 µm/s | 0.1 mas and 100 µm/s |

All 120 checks met the initial limits. Six two-body cases contribute one epoch and four later states each. The clock cases bracket historical leap seconds. The 48 Orekit checks use the very same 12 input states as GMAT at three epochs and four radii. The position metric divides error by radius and converts radians to milliarcseconds. It is an angular equivalent, including radial error. Maximum ITRF discrepancy with matched IERS 2010 Earth orientation was 0.02172 m, including the translunar-distance states.

## Why the other 156 numbers are visible

The [generator notes](https://github.com/Stanford-NavLab/LuPNT/blob/main/cpp/test/gmat/README.md) document different frame conventions, gravity constants and lunar data. The following differences matter in interoperability. No pass threshold was assigned to them.

- Using the application’s default Earth gravitational parameter moves one endpoint by 3.134 m relative to GMAT. Lightweight J2 with the initial pole held fixed differs by up to 7.915 m. Both gravity and orientation choices affect this comparison.
- Against GMAT the GCRF to EME2000 difference reaches 53.97 m. The largest terrestrial differences at the four sampled radii are 0.621 m in June 2010, 501.47 m in March 2024 and 2,774.28 m in September 2025. The matched Orekit result supports this implementation under its specified convention. It cannot establish which part of the GMAT discrepancy comes from the ICRF rotation, pole and UT1 data, time handling or another convention. Do not substitute these terrestrial frames silently.
- The lunar origin comparison differs by up to 80.35 m and the fixed orientation by 3,142.23 m. Different ephemerides and analytical versus principal-axis orientations limit this comparison. Explicitly match the ephemeris, rotation kernel and axes for lunar surface work.
- Absolute Orekit position residuals are reported as diagnostics alongside the scored angular equivalent. TDB, lunar body-frame velocities and a full-force GMAT propagation are outside this check.

## Reproduction

The browser worker reads bundled static references, with no remote solver call. For scripting import `compareGmat` from `analysis.mjs` or `/gmat-reference.mjs`. Supply the raw UTF-8 GMAT text, parsed [EOP and Orekit data](validation/inputs/gmat-eop.json), policy and optional numeric overrides. The last two arguments default to the policy.

```js
const get = name => fetch('/gmat-' + name + '.json')
const result = compareGmat(
  await (await get('stanford-reference')).text(),
  await (await get('eop')).json(),
  await (await get('policy')).json(),
  {positionM: 0.02}, {rotationMas: 0.1}
)
```

Run `node --test tests/gmat.test.mjs` and `node tests/gmat-checks.browser.mjs`. The GUI regression deliberately sets the position limit to zero and checks that failures are reported. The [reference generator](validation/gmat-eop.py) uses Orekit 13.1.9 via orekit-jpype 13.1.9.1, simple EOP, four midnight samples around each epoch, and checksummed finals.all and finals2000A.all files in the local cache. A changed reference requires a deliberate review of the frozen digest. Keep historical results with the inputs used to compute them.
