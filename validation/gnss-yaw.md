# GNSS yaw comparison

[Open the interactive comparison](../output/Attitude-program/yaw-comparison.html) · [Preview](../output/Attitude-program/turn.jpg) · [GUI charts and exports](#studio-replay)

## Scope and recommendations

Use these profiles for mission design and sensitivity studies. A satellite identifier alone cannot determine its actual pointing. Select the correct bus variant and document the assumed rate, bias, shadow and recovery model. For subdegree antenna phase or eclipse studies, use a verified external attitude history when available. The GPS turns below do not meet a 1° peak goal. The software has not been compared with a running STK installation here.

The browser computes the law from trajectory and solar geometry. It brackets turns to 1 ms, caches complete events per trajectory, Sun source, side, profile and parameter set, and samples the result independently of playback order. Missing event history produces a diagnostic. No orbit products or remote services are required for these laws. See the [settings](../ATTITUDE-GUIDE.md#navigation-yaw-and-eclipse-turns) and [client solver](../public/gnss-yaw.mjs).

The reference conventions come from [STK attitude profiles](https://help.agi.com/stk/Content/stk/referenceframesvehicle.htm) and [Galileo spacecraft metadata](https://www.gsc-europa.eu/support-to-developers/galileo-satellite-metadata). Different GPS eclipse and bias definitions lead to different commands, particularly for IIA. See also the [GPS IIF yaw study](https://files.igs.org/pub/resource/pubs/workshop/2016/W2016%20-%20PS0204%20-%20Kuang.pdf).

## Comparison with independent products

[CODE MGEX](https://download.aiub.unibe.ch/CODE_MGEX/CODE/2024/) provides modeled attitudes. See the [CODE technical report](https://www.bernese.unibe.ch/publist/2025/reports/2024_techreport.pdf#page=73) and [ORBEX conventions](https://geodesy.noaa.gov/pub/ORBEX/ORBEX009.pdf#page=40). For each of 20 and 23 March 2024, compare 51 matched spacecraft and 146,931 satellite epochs, including both daily endpoints. March 23 was reserved as a second check of the revised geometry. These two near-equinox days are a limited sample. No GPS IIA was in this comparison.

[The offline harness](code-yaw.mjs) identifies buses and PRN assignments with [IGS metadata](https://files.igs.org/pub/station/general/igs_satellite_metadata.snx). It subtracts 18 seconds from GPS time, uses Orekit EOP inputs to transform five-minute SP3 positions, interpolates nine points in GCRF with an analytical derivative, and converts to TEME for the application. Invert the Earth-fixed to body ORBEX quaternion, transform axes at the sample time, and reverse X and Y for GPS IIR and Galileo to match the application convention. The maximum Z discrepancy was below 0.00000025° on each day. The table shows the angle in degrees between the two X directions for turns identified by the client with complete event history.

| Family | March 20 count | Median | P95 | Max | March 23 count | Median | P95 | Max |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Galileo IOV | 0 | — | — | — | 847 | .00104 | .00165 | .00198 |
| Galileo FOC | 1,598 | .06973 | .22162 | .67340 | 1,785 | .07588 | .22941 | .26420 |
| GPS IIR | 102 | .44641 | 1.57837 | 2.03124 | 163 | 1.28035 | 3.08974 | 3.75204 |
| GPS IIF shadow | 803 | .73464 | 2.00541 | 2.70145 | 794 | .77351 | 1.73982 | 2.05030 |
| GPS IIF linear alternative | 779 | .59204 | 1.26507 | 1.82072 | 768 | .59088 | 1.47679 | 1.95532 |

Each law classifies its own events. The linear IIF row reuses the same products. The alternate half-angle changes which samples are classified as turns. FOC previously used the spatial angle to the Sun for the boundary. Measuring alignment in the orbit plane reduced the March 20 median from 3.76105° across 1,524 [previous turn samples](../output/Attitude-program/code-yaw-first.json). The corrected boundary also changes the sample count.

Nominal P95 remained below .001° across all primary families on both days. Individual nominal points reached 2.22145° for GPS IIR on March 23 near a boundary. Edge groups include incomplete brackets and extrapolation, with maxima of 2.25173° and 1.98579° across the two respective days. All groups, maxima, input hashes, per-vehicle statistics and events above 1° are included in the [March 20](../output/Attitude-program/code-yaw.json), [March 23](../output/Attitude-program/code-yaw-holdout.json), [linear March 20](../output/Attitude-program/code-yaw-linear.json) and [linear March 23](../output/Attitude-program/code-yaw-holdout-linear.json) results. This check measures agreement with another analysis center's model. It cannot establish flight accuracy.

### GPS IIR rate discrepancy

Select G31 in the interactive comparison. In the turn ending near 07:45 UTC on March 23, successive 30-second product yaw differences show rates near 0.2046–0.2048°/s while the configured model holds 0.2000°/s. Across the 24 intervals from the second to the 26th retained turn epoch, CODE's yaw rose from 20.488905° to 167.873872°, while the commanded angle rose from 20.266104° to 164.266104°. That accounts for 3.385° of growth in the difference over 720 seconds. It is evidence for a rate difference between models. It does not identify which rate the spacecraft flew. The application keeps the user-specified rate. Do not tune the default from one satellite.

## Orekit and analytic checks

The [independent generator](navigation-yaw.py) uses [Orekit 13.1.9](https://repo.maven.apache.org/maven2/org/orekit/orekit/13.1.9/) in GCRF. Four providers, four beta angles (±1° and ±8°), noon and midnight give 32 arcs. Each arc covers ±3,000 seconds around alignment in 30-second steps. Compare 201 body X samples per arc, including two IIA and two IIF options for 48 comparisons. The application uses the prescribed circular orbits and interpolated reference Sun. The IIF comparison sets the bias to −0.5° for both versions. [Pointwise output](../output/Attitude-program/orekit-yaw.json)

- Regression envelopes are 0.06° for Galileo IOV, 0.09° for IIF linear midnight and IIA linear midnight at ±1°, and 0.000001° for unbiased ±8° noon cases. All passed. These are regression budgets from these fixtures, independent of the 1° product target.
- The IIA linear law can cross nominal yaw twice. At −1° beta it previously stopped near the center, with 179.82° peak discrepancy. Selecting the correctly directed crossing nearest predicted exit reduces the peak to 0.0852°. IIA linear midnight at ±8° still reaches 5.78°.
- At +1° GPS IIR, the discrepancy reaches 15.59°. The Orekit X axis changes 13.44° in the 30 seconds ending 510 seconds after alignment. At −1° GPS IIF noon it changes 14.10° in the interval ending at 1,140 seconds, with a 14.26° discrepancy. IIA linear noon peaks at 13.88°. These reference jumps exceed the commanded rates even allowing for orbital motion. The application keeps the rate-limited turn to interception. Further study is needed to isolate the reference provider's turn timing.
- The powered IIA law has a permanent 0.5° bias, acceleration and opposite signed eclipse rotation. It differs from the positive linear Orekit midnight law by up to 179.94°. Treat these as different hypotheses. IIF geometric shadow can differ from the fixed-angle provider by 7.01°. Neither comparison validates the physical spacecraft's behavior.
- [Analytic tests](../tests/gnss-yaw.test.mjs) cover both signs, exact collinearity, start and exit, speed, acceleration, recovery, incomplete history, replay order, settings, script import, restore and Workbench values. The linear speed model waits for nominal motion to slow before intercepting at noon. This prevents a 180° step at exact alignment. A separate 460-row CODE nominal subset checks +Z within 0.000001° and X within 0.003°.

The [offline replay](inputs/code-turns.json) preserves full-day SP3 positions for G06, G31, E11 and E36 and 2,163 reference samples, including identified turns and five-minute control points. Check identical navigation outputs in forward and reverse time with separate caches. Guard against regressions with per-spacecraft peak ceilings of 2.06°, 3.76°, 0.002° and 0.265° respectively. These ceilings capture known differences and do not replace accuracy targets. [Focused run](../output/Attitude-program/yaw.tap)

## Studio replay

The [Chrome campaign](../tests/attitude-profiles.browser.mjs) inserts five spacecraft into a new six-hour scenario. For the 20,200 km circular MEO spacecraft at 55° inclination, set RAAN to 299.73° and initial anomaly to 166° at 2026-01-01 00:00 UTC. Switch profiles hourly to check editing and signal selection. The steps in yaw at hours two and five come from deliberate changes of native body convention. Use one flight law for a physical mission.

The Quantity explorer exported 721 values per series at 30-second sampling. The first sample in IIR mode 5 was 05:28 UTC. The first nominal sample after that turn was 05:41 UTC. The 26 turn samples show the negative 0.19°/s command plateau. This estimates the duration at the plotted cadence. [Run log](../output/Attitude-program/attitude-profiles/charts.log)

| GUI plot | Export | Observed range |
| --- | --- | --- |
| [Yaw](../output/Attitude-program/attitude-profiles/navigationYaw.jpg) | [JSON](../output/Attitude-program/attitude-profiles/navigationYaw.json) | −1.9605° to 179.3756° |
| [Solar beta](../output/Attitude-program/attitude-profiles/navigationYaw-beta.jpg) | [JSON](../output/Attitude-program/attitude-profiles/navigationYaw-beta.json) | 0.4792° to 0.6641° |
| [Yaw correction](../output/Attitude-program/attitude-profiles/navigationYaw-correction.jpg) | [JSON](../output/Attitude-program/attitude-profiles/navigationYaw-correction.json) | 0° to 81.6946° |
| [Turn code](../output/Attitude-program/attitude-profiles/navigationTurn.jpg) | [JSON](../output/Attitude-program/attitude-profiles/navigationTurn.json) | 0 and 5 |
| [Signed body Z rate](../output/Attitude-program/attitude-profiles/busAngularVelocity-z.jpg) | [JSON](../output/Attitude-program/attitude-profiles/busAngularVelocity-z.json) | −0.1900°/s to 0.00142°/s |

## Reproduction

Run the following from the project root. The Node tests read saved fixtures. Python and Java are used only to regenerate independent references with the cached Orekit environment. For the full product campaign, place the IGS metadata in `.orbital-cache/yaw/metadata.snx` and the files with prefixes `COD0MGXFIN_20240800000_01D_` and `COD0MGXFIN_20240830000_01D_` and suffixes `05M_ORB.SP3.gz` and `30S_ATT.OBX.gz` in that directory. Keep the existing EOP inputs from the attitude profile campaign. Published metadata can change, so compare SHA-256 digests before treating a rerun as identical.

```text
python validation/navigation-yaw.py
node validation/navigation-yaw.mjs
node validation/code-yaw.mjs --write
node validation/code-yaw.mjs --holdout --write
node validation/code-yaw.mjs --linear
node validation/code-yaw.mjs --linear --holdout
node validation/yaw-report.mjs
node --test tests/gnss-yaw.test.mjs
node tests/attitude-profiles.browser.mjs
```
