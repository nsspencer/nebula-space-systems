# Orbit comparison and estimation

Open **Analysis → Orbit comparison & estimation** in Studio. Select a prediction and another spacecraft or choose a local reference file. Comparison uses common epochs only. The sign is prediction minus reference, resolved in the reference radial, along-track and orbit-normal axes. The 3D curve shows the position difference in metres. Move the slider to inspect values or choose **Go to time** to seek inside the current scenario.

To reproduce the earlier comparison, open the [G03 forecast scenario](output/Orbit-forecast/Scenarios/G03-2024-03-10.json). Load [the archived GNSS reference](output/Orbit-forecast/References/truth-gnss.json) in the comparison window. The matching G03 segment and scenario dates are selected automatically. Leave every estimate unchecked, click **Compare orbits** and inspect the Day 1, Day 3 and Day 7 buttons. Day 7 should show about 23.37 m. The window can also read the experiment’s science, SLR, Sentinel and June truth extracts. Red bands mark retained maneuver flags. Scored forecast JSON is not a reference ephemeris.

## Frames and time

For interoperable Earth-fixed exports, select **ITRF**. Supply a covering daily EOP file in **Earth orientation override for export** (JSON or CelesTrak CSV) if the trajectory lacks one. Select **Use orbit settings** to clear it. The override applies to the export transform only. It cannot repair an orbit originally initialized with a different Earth orientation. The generic ECEF label is for internal use. Orekit rejects it.

**Export CZML** always converts to ITRF regardless of the OEM dropdown. The script equivalent is `orbitCzml(project,id,{objectId,stepSeconds,forces})`. Cesium receives absolute UTC samples, Earth-fixed metres and m/s, and a compact JSON string in `properties.orbitalField`. Check the EOP coverage warning before exporting. In a [leap-boundary comparison](output/Exchange-followup/Validation.md), the maximum position difference from Orekit fell from 300.23 m to 4.04 mm after matching daily EOP.

In **Frames & time** choose a spacecraft, output axes, UTC limits, object ID and maximum sampling step. **Export orbit OEM** converts both position and velocity, including the rate of the moving basis. **Export frame report** captures the original import and output chain separately with EOP and space weather hashes, coverage, time scale and warnings. A fixed ITRF station can be exported to JSON or previewed and inserted. This is a static WGS84 interpretation at the scenario epoch. No plate drift, geoid correction, loading displacement or realization offset is applied.

Use **Single orbit** for segmented imports and inspect file assumptions before inserting. Explicit ITRF uses IAU 2006/2000A. The generic ECEF option follows the selected trajectory convention. Missing EOP produces an explicit constant approximation. Epochs outside a pinned EOP table fail conversion. UTC milliseconds cannot represent 23:59:60. Such input is rejected. The TAI offset changes at midnight and conversions after the last table entry assume no further leaps. Keep the original file. A normalized OEM always writes UTC.

The version 1 command `{"action":"frames","id":"sat:3000000311","frame":"GCRF"}` reads provenance, or supply a point ID to read station JSON. Insert a point with `spec.station` set to that document. Insert an ephemeris with `spec.text`, optional zero-based `index` and optional force settings. The `analysis.mjs` API exports `orbitOem(project,id,{objectId,frame,stepSeconds})`. A request exceeding the default 50,000 steps requires an explicit `maxSamples` budget or `null`. The Frames UI reports the predicted text size and lets the worker proceed with the requested interval.

The independent round trip check in `tests/frame-metadata.browser.mjs` created a blank ten-minute scenario spanning the December 2016 leap and exchanged 11 GCRF states and one Svalbard station via downloads and uploads. [Evidence](output/Tracking-validation/Frame-interchange-oYhMbb/) includes the missing-EOP preview and both returned files. Maximum GCRF position round-trip difference was 3.90 × 10⁻⁹ m, station difference 9.45 × 10⁻¹⁰ m. These measure numerical reversibility. For independent accuracy see [the benchmark](MODEL-ACCURACY.md). Run `node --test tests/frame-metadata.test.mjs` for timescale, pole, pinned table, serialization and velocity tests.

## Replay a batch of forecasts

Open **Forecast replay** in the same window. Select one or more exported Studio scenarios in the first file picker and matching truth JSON, plain SP3 or plain OEM files in the second. Matching uses the spacecraft name exactly, including case. Enter any alternate names as `spacecraft name=reference name`, separated by commas. Click **Replay forecasts**. The worker uses local files and leaves the current scenario untouched. **Stop** cancels the batch.

To replay the [archived experiment](output/Orbit-forecast/Readme.md), select all 113 files under [Scenarios](output/Orbit-forecast/Scenarios/) and the six [References](output/Orbit-forecast/References/) files named `truth-gnss.json`, `truth-science.json`, `truth-slr.json`, `truth-sentinel.json`, `truth-sentinel-2019.json` and `truth-june.json`. Enter `S1A19=S1A` for the 2019 Sentinel name. The table includes 66 baseline forecasts and 47 prior-fit variants. A replay uses the saved force settings without estimating new parameters. The 339 checkpoint distances reproduce the archived [Checkpoints.csv](output/Orbit-forecast/Checkpoints.csv) current and prior-fit norms to within 0.00005 m, the rounding precision of that table. This checks reproducibility of the earlier study.

Each cell shows 3D position error in metres at exactly 24, 72 or 168 hours after the spacecraft epoch. Earth-fixed reference positions use the forecast’s Earth orientation settings. Missing or ambiguous reference epochs, samples outside the scenario or trajectory and unsupported inputs have explicit skip reasons. An asterisk marks a reference maneuver flag between the start and the checkpoint. **Export replay CSV** includes filenames, source epochs, providers, distances, flag counts where supplied, and skip reasons. The worker keeps reference arcs in memory and processes scenarios one at a time. Sampled trajectories cannot serve as forecasts.

## Estimate and test a design

1. Start with a nearby designed orbit. To start from a file, choose **Seed Advanced orbit**. A product with velocities uses its first selected epoch. A position-only product uses the ninth selected position and a backward derivative through those nine samples. The seed inherits the prediction's advanced force settings when available. Otherwise configure them in Properties, especially mass, area, drag, weather and Earth orientation. **Insert reference orbit** instead saves a sampled Hermite trajectory.
2. Choose any combination of epoch state, effective drag area and effective solar area, subject to the enabled force models. Seven empirical solar pressure terms can replace solar area as fit parameters. Compare-only sources include catalog orbits, ephemerides, launches and mission sequences.
3. Set the fit cutoff and the assumed position standard deviation in metres per Cartesian axis. Use a cutoff at or after the seed epoch. The least-squares objective uses positions at or before that cutoff. All later positions are reserved for comparison. Review RMS error in each interval. A better fit can worsen prediction.
4. Inspect the parameters and formal position uncertainty. **Insert estimated orbit** creates a separate editable design. **Add residual fields** makes four frozen scalar datasets at the exact observation times. Use dataset times in Reports & Graphs. CSV exports signed residuals and formal standard deviations. JSON includes input settings, the estimated record and covariance. Retain the source file separately.

The position estimator runs in a cancellable browser worker. It uses central finite differences with a one-sided stencil near area and coefficient bounds, a scaled QR solve with reorthogonalization, step reduction and up to five accepted steps. The seven ECOM residual coefficients have Gaussian priors around the supplied settings with scales 20, 3, 5, 5, 5, 5, 5 nm/s². The other parameters have no prior. The formal covariance assumes uncorrelated isotropic position errors and a local linear model. It excludes force uncertainty, observation correlations and future disturbances. Closely spaced precise orbit samples commonly have correlated errors. The original validation campaign's backward fit used different tracking intervals.

## Civil station tracking

1. Insert a seed spacecraft and at least one fixed point. Select **Analysis → Orbit comparison & estimation → Station tracking**. The full state prior applies at the first measurement.
2. Load an unquoted CSV with the header below or JSON containing an array of the same named records. JSON also accepts a wrapper with a measurements array and daily eop rows in the advanced force format. File EOP overrides station rotation only. A missing table produces an explicit constant approximation. Choose the station mapping for each identifier.
3. Enter a UTC fit cutoff and reserve later data. Configure model, uncertainties, mask, gates and observable calibration. A nonzero bias prior estimates a constant additive correction for each station and channel pair represented during training. To disable a robust gate, set its threshold to zero. The calibration column adds a known term to the prediction. Positive range rate means receding. Azimuth increases clockwise from north. The filter wraps angle residuals across north.
4. Select **Estimate from stations**. Inspect the state, bias estimates and per-channel statistics, then filter by station, channel or status. The vertical line marks the cutoff. Triangles mark clipped innovations. Choose Full range to inspect their size. Click or scrub the plot for exact values. Export the filtered CSV or the full JSON with covariance and observation digest. Choose one station and one channel with unique epochs to publish normalized innovations. **Insert predicted arc** creates a sampled TEME ephemeris from cutoff through the held-out epochs. Retain the input measurements and seed separately for reruns.

~~~csv
utc,station,kind,unit,value,sigma,bias,biasSigma
2024-04-14T00:00:00Z,point:site,range,m,20500678.1,4,0,16
2024-04-14T00:00:00Z,point:site,rangeRate,m/s,238.56,0.025,0.04,0
2024-04-14T00:00:00Z,point:site,azimuth,deg,0.008,0.002,0,0
2024-04-14T00:00:00Z,point:site,elevation,deg,56.3,0.0015,0,0
~~~

The four rows illustrate syntax only. Use multiple epochs. Measurements must be chronological and ties run in file order. Optional trailing bias columns default to zero. The version 1 tracking command takes a spacecraft ID, product, cutoff, options and optional station mapping. The module API and script example share the same estimator as the graphical workflow.

~~~js
import {estimateTracking,trackingDefaults,trackingCsv} from './analysis.mjs'
const userOptions = {...trackingDefaults, noise: 1e-6, channels: {range:{biasSigma:16}}}
const result = estimateTracking({trial: project.records[0], stations: project.targets,
  product: observationText, cutoff: '2024-04-14T03:00:00Z', options: userOptions})
const csv = trackingCsv(result)
const recipe = {version:1, commands:[{action:'tracking',id:'sat:'+project.records[0][0],
  product:observationText,cutoff:result.source.cutoff,options:userOptions}]}
~~~

The extended Kalman filter processes scalar geometric measurements in a local east-north-up frame. Cartesian propagation uses GCRF, SI, RK4 and a central-gravity state transition matrix. Nominal mode re-centers each integration step on the selected trajectory with the local two-body perturbation accumulated over the step. It does not linearize higher harmonics, drag, radiation pressure or maneuver execution errors. Process noise is independent white acceleration with integrated constant-velocity covariance per step. The reported z score divides the measurement-minus-prediction innovation by the square root of the prior projected covariance plus measurement variance. Huber weights inflate measurement variance. Hard rejection applies during fitting only. Visibility and geometry exclusions are separate. Held-out bounds include measurement noise. For azimuth, compare equivalent angles on the same 360-degree branch.

Supported inputs are calibrated simultaneous observables. Correct real link data for transmit/receive light time, station motion, clock, troposphere, ionosphere and relativistic terms before comparing. Correlated station errors, raw GNSS or laser formats, smoothing, tracking schedules, sparse covariance and maneuver estimation require further work. The filter keeps a dense covariance and complete residual table in the browser. These are orbit determination capabilities distinct from the core STK comparison. No ODTK run or operational tracking validation was performed.

### Independent checks

The [LAGEOS-2 station holdout](TRACKING-LAGEOS.md) applies the browser estimator to archived laser normal points from three civil stations. Two Hawaii passes were withheld. The corrected forecast gave 1.198 m range RMS against 1.175 m for the original prediction. The very conservative bounds included all eleven measurements. In nominal mode the report compares both errors and the CSV retains the seed predictions and signed residuals. This historical comparison and the following synthetic calibration experiment answer different questions.

The [Orekit generator](validation/tracking-orekit.py) uses an analytical GCRF MEO orbit, IERS 2010, four static topocentric stations, a fixed random seed and injected calibration faults. This is a synthetic measurement test. A noise-free replay of 1,772 independent observables passed 1 mm range, 2 µm/s rate and 10⁻⁸ degree angle tolerances. Observed maxima were 0.071 mm, 0.41 µm/s, 1.94 × 10⁻⁹ degree azimuth and 7.66 × 10⁻¹⁰ degree elevation.

The [GUI run](output/Tracking-validation/Civil-tracking-ipwKrS/score.json) started in a blank scenario and created the seed and four stations through the script console. The window loaded the data, configured thresholds, published a residual channel and inserted a prediction arc. The filter rejected all eight injected outliers with no other rejections, downweighted ten measurements and accepted 1,448 updates. Of 316 held-out observations, 298 fell inside ±1.96σ. The normalized RMS was 1.021. Position error was 23.21 m at the three-hour cutoff and 29.55 m one hour later. The [GUI screenshot](output/Tracking-validation/Civil-tracking-ipwKrS/innovations.jpg) and [rejected rows](output/Tracking-validation/Civil-tracking-ipwKrS/rejected.csv) record the diagnostics.

The [64-trial calibration](output/Tracking-validation/Tracking-calibration-oSAK5w/calibration.json) used the same geometry with new Gaussian initial errors, station biases and measurement noise, zero process acceleration and no injected outliers. Mean six-state normalized estimation error squared was 6.024. Across 20,224 held-out scalar predictions, 94.94% fell within ±1.96σ. Normalized RMS was 0.998. The final position error median and 95th percentile were 18.31 m and 48.59 m. Median and 95th percentile round-trip worker times on this host were 64.7 ms and 84.6 ms. Noise draws are independent across runs. Observations sharing one state are correlated, so the pooled percentage is descriptive.

~~~powershell
python validation/tracking-orekit.py output/Tracking-validation/rebuilt.json
node --test tests/tracking-estimation.test.mjs
node tests/tracking-estimation.browser.mjs
node validation/tracking-calibration.browser.mjs
~~~

## Exchange formats

- [SP3-c/d](https://files.igs.org/pub/data/format/sp3d.pdf) positions and optional decimetres-per-second velocities, Earth-fixed coordinates, UTC, GPS or TAI, plain or gzip. Each spacecraft and contiguous segment can be selected separately. Missing positions and orbit-prediction or maneuver flags are excluded. Missing velocities use a local polynomial derivative for the display and RTN basis. Only actual positions enter the fit.
- [CCSDS OEM](https://ccsds.org/Pubs/502x0b3e1.pdf) keyword-value text for Earth-centered Cartesian states in km and km/s. TEME, GCRF, EME2000 and common Earth-fixed labels are supported. Optional acceleration and covariance blocks are ignored. The file clock can be UTC, GPS, TAI or TT. Times round to milliseconds and unsupported leap-second stamps are rejected. Explicit ITRF, IGS and ITR frame labels select [IAU 2006/2000A](validation/IAU-FRAMES.md). ECEF follows the prediction’s settings. Individual terrestrial frame realizations are treated as equivalent.
- [CCSDS AEM](https://ccsds.org/Pubs/504x0b2.pdf) keyword-value quaternion-only segments with the external frame in A and SC_BODY in B. Preview a selected body direction at source epochs or resample using shortest-arc quaternion interpolation. Export the normalized external-to-body quaternion with scalar last and the TEME direction, or add three exact-time boresight fields to Studio. This does not override the rendered spacecraft pose.
- Each upload accepts one text product. SP3 uses its nominal cadence. OEM and AEM use the lower median interval in each segment. Gaps over 1.5 times the cadence split the data. Parsed samples, covariance derivatives and complete file exports must fit the browser heap. Choose the worker-backed comparison window for large files. The direct vehicle editor parses smaller one-arc products synchronously.

Run `node --test tests/orbit-estimation.test.mjs` and `node tests/estimation.browser.mjs` for numerical regression, held-out data isolation, import, scenario insertion and Chrome checks.
