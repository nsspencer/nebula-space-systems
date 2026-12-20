# Lunar mission analysis

Open **Analysis → Lunar mission** in a scenario. The wizard creates a Moon-centred orbiter, a surface station and an Earth relay. Choose an existing Earth vehicle or design a new elliptical relay at the scenario start. The main globe stays Earth-centred. Lunar tracks are available on a separate IAU Moon map.

## Workflow

1. Specify the Moon orbiter's mean elements on GCRF axes. Semimajor axis is a radius. At zero eccentricity, 1,837.4 km gives 100 km altitude. The epoch offset uses uniform TT seconds from the scenario epoch.
2. Enter the station latitude, east longitude, height above the reference sphere and elevation mask. Positive east longitude wraps to ±180° on the map. A positive height leaves the local reference horizon at 0°.
3. Set the preview time span, report spacing and contact search spacing. Preview uses an isolated local worker with a memory estimate, progress and Stop. Large runs can use successive preview spans. Preview JSON contains the inputs, frame, Earth relay record, samples, state at start and event edges. Select conditions to filter the intervals CSV. Samples CSV covers all scalar channels.
4. Scrub the map, pick a readout and use **Go to time**. Selecting an interval moves the scenario time to the refined start. The marker moves to the nearest available map sample.
5. Choose **Insert into Workbench**. The scenario gains two vectors, 13 scalar quantities, six conditions, one intersection and a 20-channel report. Use **Run & plot** on the selected report. It inherits both steps and follows the full scenario interval. Use report properties to change its schedule, columns and output. Independent spacecraft, station and relay properties remain editable in the object browser. Save the full project to preserve these private inputs.
6. Use **Start from** for a new design variant using the saved static elements. The original components remain unchanged. Use Workbench directly when a parameter is linked to another quantity. Orbiter-only geometry and station-only access work without a relay when built there.

## Scripting

**Commands JSON** exports ordinary v1 insert commands for the Script console, including a new relay when designed inline. For a selected relay, use a project containing that ID. The following example runs in a local JS client using the package entry point. A browser worker can import the same calculation from `/lunar-study.mjs` and pass the satellite library as its second argument.

```js
import {createScenario,applyActions,lunarRecipe,analyzeLunar,lunarEstimate} from './analysis.mjs'
const start = Date.parse('2024-04-14T00:00Z')
const end = start + 12*3600e3
const project = createScenario({start,end})
const input = {
  name:'Selene', id:'selene', start,end,epoch:start,stepSeconds:120,searchSeconds:15,mask:8,
  orbit:{axisKm:1857.4,eccentricity:.004,inclinationDeg:78,nodeDeg:45,periDeg:20,meanDeg:15,epochOffsetS:0},
  station:{latitudeDeg:53,longitudeDeg:-174,heightKm:0},
  relayCommand:{action:'insert',kind:'vehicle',id:'sat:3000000290',spec:{
    name:'Equatorial relay',kind:'ideal',epoch:start,propagator:'two-body',
    definition:{sourceType:'keplerian',semiMajorAxisKm:42164.17,eccentricity:.001,
      inclination:4,raan:120,argument:33,anomalyType:'mean',anomaly:90}}}
}
console.log(lunarEstimate(input))
const preview = analyzeLunar(input)
const {project:updated} = applyActions(project,lunarRecipe(input))
```

Pass `{retain:false,sample:(utc,row)=>…}` as the second argument to `analyzeLunar` to stream samples. Contact arrays are retained. Existing assets use `relay:project.records[i]` and `relayId:'sat:'+project.records[i][0]`. Preview requires a continuous Earth relay arc. The individual Workbench geometry and station fields have no relay dependencies.

## Model boundaries

- Gravity uses an elliptic point-mass solution about the Moon with μ = 4,902.800118457551 km³/s². Periapsis must clear a 1,737.4 km sphere. The solver omits lunar harmonics, mascons, terrain, third-body dynamics, transfer targeting and lunar manoeuvres. Long-arc physical prediction requires a different force model.
- The Earth-to-Moon vector comes from the local JPL DE440 extract. The lunar service refines its metre-scale coefficients with a small signed residual per term. Calls outside the packaged dates fail explicitly. Existing Earth force models, project formats and old generic `centralOrbit` calculations are unchanged. IAU lunar spin and pole use Astronomy Engine evaluated at TT. The surface axes include libration. Inertial outputs are geocentric TEME at the sample instant. Elapsed lunar motion uses TT, accounting for recorded leap steps. JavaScript does not encode a UTC :60 timestamp.
- Relay visibility uses segment clearance of spherical Earth and Moon limbs. Vacuum delay is same-instant distance divided by light speed. RF loss, retarded time, atmosphere and hardware delay are separate concerns. Signed outer and inner contact margins are geometric Sun and occultor angular separations. A finite solar disc provides partial illumination using a planar angular overlap approximation. If both bodies shade the Sun simultaneously, the smaller of the two visible fractions is used. Joint partial shadows can therefore overestimate illumination. The independent tests cover contact angles and timings, not radiometric accuracy.
- Search brackets are independent of sample spacing. A sign change is refined to a millisecond. Multiple crossings of the same threshold inside one bracket, grazing tangencies and very short contacts may be missed. Reduce search spacing and compare. The map connects sample endpoints and colors segments by the sample's solar fraction.

## Independent checks

`validation/inputs/lunar-policy.json` fixed the budgets before the first run. The first geocentric GCRF discrepancy was 1.070 m against 0.050 m allowed. The shared gravity extract quantized lunar coefficients to metres. `validation/build-lunar-precision.py` checks the upstream kernel digest, calculates all 13 residual coefficients per axis and verifies a conservative 0.033790 m 3D quantization bound across the full extract. No tolerances were relaxed.

Orekit 13.1.9 independently evaluated the relative Kepler orbit, DE440 body positions, body-oriented frame, topocentric station, Earth relay in TEME, transforms and occultation angles. The relay reference uses a cross-product segment-distance test. Both implementations share the JPL data and the assumed two-body force laws. The April and March runs each cover 12 hours with 361 output times. The primary test also compares the graph after a saved-project round trip and checks contact stability with half the search step and different sampling.

| April 14, 2024 maximum absolute discrepancy | Measured in Chrome | Allowed |
|---|---:|---:|
| Moon relative position | 0.000000286 m | 0.001 m |
| Geocentric GCRF position | 0.005917 m | 0.05 m |
| Geocentric TEME position | 0.017125 m | 0.1 m |
| Station GCRF position | 0.010147 m | 5 m |
| Relay GCRF position | 0.001690 m | 0.02 m |
| Relay range | 0.003970 m | 0.1 m |
| Selenographic latitude, longitude | 1.24e−10°, 2.61e−7° | 0.0002°, 0.001° |
| Station elevation | 1.79e−6° | 0.003° |
| Lunar shadow margins | 3.85e−9° | 1e−5° |
| All 48 station, relay and lunar shadow contacts | 0.000957 s | 0.5 s |

The independent March 14, 2025 Earth-occultation holdout matched all eight contacts. Maximum timing difference was 0.000911 s and maximum angular discrepancy 6.85e−9° under the original budgets. The test quantities describe agreement with the stated synthetic models. No flight-data validation or STK comparison is claimed.

- [Chrome primary evidence](output/Lunar-validation/Selene-lunar-relay-UMljls/comparison.json), [map](output/Lunar-validation/Selene-lunar-relay-UMljls/ground-track.png), [20-channel report](output/Lunar-validation/Selene-lunar-relay-UMljls/report.png)
- [Chrome Earth holdout](output/Lunar-validation/Selene-Earth-transit-lLt6CO/comparison.json), [Earth umbra CSV](output/Lunar-validation/Selene-Earth-transit-lLt6CO/earth-umbra.csv)
- Reproduce with `node --test tests/lunar.test.mjs tests/architecture.test.mjs`, `node tests/lunar.browser.mjs` and `node tests/lunar.browser.mjs --earth`. Each Chrome test creates a blank scenario, enters both orbits and station via the GUI, checks collision rejection, exports, inserts objects, opens the plot, reloads from the saved elements and checks the second preview. The runner rejects writes and solver API requests.
- Reference regeneration uses the local Orekit validation environment only. Run `python validation/lunar-orekit.py output/lunar-check.json` and `python validation/lunar-earth-orekit.py output/lunar-earth-check.json`. Compare to the immutable reference files under `validation/inputs`. No reference generator, JVM or server computation is needed by the application.
