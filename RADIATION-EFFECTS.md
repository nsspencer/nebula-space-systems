# Proton displacement damage and device event estimates

Use **full spherical aluminum** geometry to compare proton damage at different depths. Choose **Si** or **GaAs** for the displacement calculation. The total ionizing dose target stays silicon. Compare the same trajectory, mission duration, fluence model and target material when ranking shields.

## Read the outputs

| Quantity | Interpretation |
| --- | --- |
| Proton displacement damage dose (DDD) | Energy per mass in MeV/g from the trapped or imported protons plus any separately supplied solar protons. A component's degradation curve must use compatible NIEL and material conventions. |
| 1 MeV neutron equivalent fluence | The 1 MeV neutron fluence that would impart the calculated DDD in the selected material, in cm⁻². This is an equivalence, independent of any actual neutron exposure. |
| Expected events | Estimated occurrences for the specified number of identical devices and the supplied responses over this mission. Separate event types need separate analyses. |
| Probability | The Poisson probability of at least one modeled event. A single modeled upset can have a different consequence from permanent mission failure. |

Use DDD and the part's tested degradation curve to check an end-of-life requirement. Avoid inferring surviving output power or mission failure directly from DDD. Electron displacement damage, annealing, dose-rate dependence, secondary transport and material-specific degradation kinetics require separate modeling.

## Enter device data

Use two columns with strictly increasing first coordinates and finite nonnegative values. Separators can be commas, tabs, spaces or semicolons. An optional header and lines beginning with `#` are supported. Use a measured or otherwise validated effective response for the particular event type, angular distribution, part revision, bias, operating mode and temperature.

| Input | First column | Second column |
| --- | --- | --- |
| Proton cross section | Residual energy at the device, MeV | Effective response in cm² per device |
| Ion cross section | LET at the device, MeV cm²/mg | Effective response in cm² per device |
| Ion spectrum | LET at the device, MeV cm²/mg | Mission differential omnidirectional fluence in cm⁻² per unit LET |

Supply the ion inputs together. Verify that their LET axes use the same material and convention. The LET spectrum must already account for shielding. Replace it for each new environment and depth. Sweeping the Al thickness automatically changes the proton contribution only. Supply one identical-device count. A per-bit cross section needs a consistent sensitive-bit count or conversion to a per-device response before use.

A direction-averaged response is required for an omnidirectional field. A normal-incidence heavy-ion beam curve can require chord-length and geometry corrections. See the [SR-NIEL isotropic response discussion](https://www.sr-niel.org/index.php/sr-niel-web-calculators/probability-of-events-occurrence-due-to-a-large-energy-deposition-in-devices-isotropic) and [NASA's SEE criticality guide](https://nepp.nasa.gov/docuploads/6D728AF0-2817-4530-97555B6DCB26D083/seecai.pdf).

The solver only integrates where fluence and response overlap. It flags partial coverage with the percentage of at-device fluence omitted. Even a small omitted fraction can dominate if the response is large in that region. A supplied response with no overlap and positive fluence gives an unavailable count. Without device cross sections, the event count and probability stay unavailable.

## Calculation method

The [browser module](public/radiation-effects.mjs) uses 121 [NIST PSTAR](https://physics.nist.gov/PhysRefData/Star/Text/PSTAR-t.html) aluminum CSDA range knots from 1 keV to 1 GeV, material 013. The technical basis is described in the [NIST documentation](https://physics.nist.gov/PhysRefData/Star/Text/programs.html). At a depth of *t* mm Al, the traversed areal density is 0.27*t* g/cm². The solver subtracts this mass thickness from the proton range and inverts the remaining range for the energy at the device. It omits stopped protons and residual energies below 1 keV. Protons follow straight paths. Straggling, angular scattering and nuclear interactions in the shielding are outside this model. A high-energy source cutoff can make a thick-shield result misleadingly small.

The method follows the spherical Al continuous slowing down approximation in [O’Brien, ATR-2016-03268, sections 2–4](https://www.vdl.afrl.af.mil/programs/ae9ap9/files/techreports/20161012_Aerospace_OBrien_ATR-2016-03268_displacement_damage_kernel.pdf). The implementation directly interpolates the PSTAR table and integrates in incident energy. This conserves fluence without explicitly differentiating the range relationship. The proton NIEL functions use the SCREAM 5.16 fits in equations 12 and 13. Equation 11 sets the neutron normalization to 0.00202 MeV cm²/g in Si and 0.000583 MeV cm²/g in GaAs. Other conventions can produce different neutron equivalents.

- Positive incident spectra and range curves use log-log interpolation. Segments touching zero and all effective cross sections use linear interpolation.
- Eight-point Gauss–Legendre quadrature splits intervals at spectrum, response and range knots, with extra subdivisions across steep tails. Each input spectrum keeps its own energy range. No modeled high-energy tail is appended.
- DDD integrates differential incident proton fluence times NIEL at the residual energy. Each SEE mean integrates the corresponding differential fluence times the effective device cross section. No additional solid-angle multiplier is applied.
- For independent exposures with an unchanged response, the device count multiplies the sum of the supplied event means. The [Poisson distribution](https://www.itl.nist.gov/div898/handbook/eda/section3/eda366j.htm) gives the probability of at least one modeled event as 1 − exp(−mean). The estimate excludes common-mode failures, shared responses, downtime and recovery behavior. It is conditional on the input fluences.

## Benchmarks and verification

**Published checks.** At 10 MeV the Si fit gives 0.0095913 MeV cm²/g, 1.71% above the 0.00943 value reported for the source SCREAM table in section 5 of the Aerospace report. At eight energies spanning 1 keV to 1 GeV, absolute differences from [Jun et al., Table I, silicon](https://www.researchgate.net/profile/Scott-Messenger-2/publication/3138568_Proton_Nonionizing_Energy_Loss_NIEL_for_Device_Applications/links/5728a03d08ae9f92e4b1c79f/Proton-Nonionizing-Energy-Loss-NIEL-for-Device-Applications.pdf#page=4) ranged from 0.49% to 13.25%. The largest difference occurred at 10 keV. The [NASA paper record](https://ntrs.nasa.gov/citations/20040033374) describes the physics and material dependence. These differences illustrate the importance of the NIEL convention in component qualification.

**Independent numerical check.** The [Python validation](validation/radiation-effects.py) integrates over residual range using a differential Jacobian, 48-point quadrature, SciPy integration for the LET curve and a separate Poisson survival function. It checks two analytic power-law inputs on different grids, two target materials and nine depths from 0 to 50 mm Al. The test curves are numerical fixtures and carry no part qualification.

| Maximum relative differences across 18 cases | Browser vs residual-range reference | Change with cubic log-range interpolation |
| --- | ---: | ---: |
| DDD and neutron equivalent | 6.8 × 10⁻¹³ | 0.109% |
| Transmitted proton fluence | 2.2 × 10⁻¹⁵ | 0.024% |
| Proton event count | 1.5 × 10⁻¹⁵ | 0.011% |
| Ion event count | 8.4 × 10⁻¹⁵ | 0% |
| Probability of at least one event | 7.6 × 10⁻¹⁵ | 0.0013% |

These are numerical checks under shared response assumptions. No full-physics Monte Carlo or flight measurement was used to certify an actual device. Do not apply these small numerical differences as a mission uncertainty bound.

Run the checks from the project root. The Node tests include frozen reference values. The Python script requires NumPy and SciPy and downloads the public NIST range table once if absent from the project cache.

```powershell
node --test tests/radiation-effects.test.mjs
python validation/radiation-effects.py
```
