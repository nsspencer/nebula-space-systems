# Silicon dose behind aluminum

The browser calculation follows the depth-dose method described by [Seltzer, NISTIR 5477](https://nvlpubs.nist.gov/nistpubs/Legacy/IR/nistir5477.pdf). It evaluates a numerical response table derived from native IRBEM SHIELDOSE-2. The [browser solver](../public/radiation-transport.mjs) and [response generator](radiation-transport.py) are available for review.

**Use these comparisons to assess numerical agreement with SHIELDOSE-2.** They do not quantify environment uncertainty, shielding fidelity or device qualification confidence. A close match is expected because both implementations share the same physical model.

## Native comparison

The [input spectra and native outputs](radiation-transport.json) and [row-by-row comparison](radiation-transport.csv) cover seven source spectra, three geometries and sixteen shield thicknesses from 0.05 through 50 mm. Each reference point comes from running the full spectrum in the native Fortran library distributed with SpacePy 0.8.0, IRBEM revision b334492. Each comparison holds the incident spectrum fixed.

| Geometry | Cases | Median absolute difference | 95th percentile | Maximum |
| --- | ---: | ---: | ---: | ---: |
| Semi-infinite medium | 112 | 0.0163% | 0.1691% | 0.7457% |
| Finite slab at exit | 112 | 0.0165% | 0.1691% | 0.7457% |
| Center of full sphere | 112 | 0.1004% | 0.7088% | 1.1318% |
| All | 336 | 0.0319% | 0.4136% | 1.1318% |

The percentages use the magnitude of the difference in total dose divided by the corresponding native total. The largest discrepancy occurred at 3 mm for a soft, exponentially decreasing proton spectrum in the sphere geometry. The CSV also preserves direct electron, bremsstrahlung, trapped proton and solar proton contributions separately. Very small components near particle range cutoffs can have much larger relative errors.

The suite includes an exponential electron spectrum, a two-temperature electron mixture, power-law and soft proton spectra, a solar spectrum with a high-energy rollover, a [King August 1972](https://ntrs.nasa.gov/citations/19740002645) stress case and a mixed environment. Most are analytic test functions. None specifies the expected environment of a particular mission.

**Check more than one shield depth.** The 30–200 MeV King test band illustrates a rise in dose as protons slow in the absorber before their contribution falls off at greater thickness. Omitting the lower-energy spectrum strongly affects this pattern. The following values are for that band alone, in a full sphere, for one prescribed event with no geomagnetic filtering.

| Al thickness | Native rad(Si) | Browser rad(Si) |
| --- | ---: | ---: |
| 0.05 mm | 1,318 | 1,318 |
| 2.54 mm | 1,545 | 1,545 |
| 5 mm | 2,009 | 1,999 |
| 10 mm | 979 | 980 |
| 50 mm | 47 | 47 |

## Calculation conventions

- Inputs are omnidirectional differential number fluences per cm² per MeV. Energies are in MeV, increasing strictly. Electron energies run from 0.01 to 10 and proton energies from 0.1 to 1,000. Integrals stop at each supplied spectral boundary. A directional intensity per steradian must be converted to an omnidirectional quantity under an appropriate angular model before use.
- Aluminum surrounds a small silicon detector. IRBEM detector 3 and nuclear setting 3 include proton attenuation, charged secondary deposition and approximate neutron deposition. Solar and trapped protons use the same response with separate fluence budgets. Direct electron and electron-generated bremsstrahlung doses are added once.
- The [IRBEM output conventions](https://prbem.github.io/IRBEM/api/radiation_models.html) specify a half-dose in the third geometry column. The full sphere uses twice that value. A one-hemisphere comparison uses the original third column. The two plane configurations are one-sided.
- Native references use 1,001 internal integration energies. Each requested depth sits at the center of 13 uniformly spaced log-depth nodes with step 0.1. Native sphere calculations differentiate the log dose profile. Nearly coincident shield depths can magnify its numerical noise. Centering a stencil on each requested depth makes this benchmark independent of other requested depths.
- A separate generation run probes unit-integral narrow spectra on 213 depths. The numerical table averages 32 logarithmically spaced substeps in each of 365 electron and 486 proton energy cells. Small negative neutron spline undershoots beyond particle range are clipped to zero. Table values are logarithmically quantized to 16 bits.
- The browser uses a natural cubic spline in log energy and log fluence for positive spectra with a local slope limiter to suppress artificial peaks. When spectra contain zeros, it uses local monotone Hermite slopes and interpolates zero transitions in linear fluence. Integration splits at supplied energy knots. Sphere dose is evaluated as twice the semi-infinite dose minus twice its derivative with respect to log depth. A smooth cubic B-spline stabilizes that derivative across abrupt proton range cutoffs. No monotone dose constraint is applied.
- Warm fixed-depth evaluations of 10,000 paired 64-channel spectra took about 92 ms in a local Node run, median over five batches. This excludes orbit propagation, belt evaluation, network loading and presentation. The browser computes dose locally and requires no Python service.

## Limits

Nonuniform shielding, anisotropic particle distributions, different shield materials, detailed secondaries and finite detector geometry can change actual dose. Sharp or sparsely measured spectra need a separate convergence study. These tests do not establish accuracy for arbitrary spectra, below-range radiation, mixed-material enclosures or individual part responses. See the NASA Engineering and Safety Center's [assessment of SHIELDOSE-2](https://ntrs.nasa.gov/citations/20230010640) and [multi-code comparison](https://ntrs.nasa.gov/citations/20240012725), particularly for thin shielding and low energies.

## Reproduction

Run from the project root. The first two commands use committed data. The last two require [SpacePy](https://spacepy.github.io/autosummary/spacepy.irbempy.Shieldose2.html) with IRBEM support and NumPy. The generator calls the native library directly so the input spectrum length and internal integration resolution can be set independently.

```powershell
node --test tests/radiation-transport.test.mjs
node validation/radiation-transport.mjs
python validation/radiation-transport.py --build --benchmark
node validation/radiation-transport.mjs
```

The build step replaces the generated [response table](../public/radiation-response.mjs) and native JSON. The comparison step writes the CSV. The browser does not load the native validation fixtures.
