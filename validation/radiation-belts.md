# Trapped-particle implementation check

The [browser sampler](../public/radiation-belts.mjs) implements the historical NASA AE8 and AP8 empirical radiation belt models. The native reference is the [IRBEM trajectory API](https://prbem.github.io/IRBEM/api/radiation_models.html) bundled with SpacePy 0.8.0, IRBEM revision b334492. This comparison checks how closely the browser reproduces the same underlying model. It establishes neither flight accuracy nor modern AE9/AP9 percentiles.

## Method

- [NASA NSSDC PT-11B coefficient data](https://github.com/jacobwilliams/radbelt/tree/master/data/aep8) supply all four integral flux maps. The [generator](radiation-belts.py) pins each input by SHA-256. The BSD notice for the Radbelt distribution accompanies the JavaScript module.
- The generator computes magnetic coordinates using IRBEM, with no external field. Both electron cases and AP8 MIN use Jensen and Cain 1960. AP8 MAX uses GSFC 12/66 extended to 1970. These are the historical fields prescribed for those data sets by [IRBEM](https://prbem.github.io/IRBEM/api/radiation_models.html). A calendar date does not turn a historical belt climatology into a measured contemporary radiation map.
- The [2.85 MB binary](../public/radiation-maps.bin) stores the maps plus two grids of scaled inverse McIlwain L and local magnetic field. Each grid has 73 × 144 latitude and longitude points, 2.5° apart, with 31 uniformly spaced reciprocal-radius layers. The sampler performs periodic cubic interpolation in longitude and cubic interpolation in latitude and reciprocal radius. It derives B/B₀ using B₀ = 31,165.3 nT / L³.
- Studio computes log integral flux by interpolating radial intersections with adjacent L curves, then interpolating in energy. It uses the NASA positive model codes. IRBEM's alternate ESA interpolation is outside this check. A central 2 keV difference produces omnidirectional differential flux in particles cm⁻² s⁻¹ MeV⁻¹. Each species has 64 logarithmically spaced energies. The native routine's supported limits are 0.05–7 MeV for electrons and 0.1–300 MeV for protons. Both paths omit invalid bins and negative differential values.
- The [test tracks](radiation-belts.mjs) use 1,440 geodetic samples at 60 s midpoint cadence over one day each. They span near-circular and eccentric two-body orbits with different inclinations and phases. The identical geodetic input goes to the browser sampler and native `fly_in_nasa_aeap1` calls for all four populations. The native calls compute magnetic coordinates at each position independently of the stored grids. The [committed references](radiation-belts-reference.json) contain the native daily mean spectra. Orbit propagation, shielding and dose conversion are outside this comparison.

## Findings

The table gives the largest absolute difference in percent across AE8 MIN, AE8 MAX, AP8 MIN and AP8 MAX for each trajectory. The bias column compares the time-averaged, energy-integrated flux. The spectral column integrates the absolute difference between the two mean spectra and divides by integrated reference flux. The last column is the largest absolute pointwise error in energy-integrated flux divided by that population's daily reference peak. Each energy integral uses the same trapezoidal weights. Percentages are rounded.

| Orbit, approximate altitudes | Mean bias | Mean spectral difference | Worst point relative to peak |
| --- | ---: | ---: | ---: |
| Crew-like, 417–423 km | 0.251% | 0.263% | 1.50% |
| Equatorial, 560 km at 5.1° | 0.245% | 1.05% | 4.64% |
| Sun-synchronous inclination, 798–811 km | 0.103% | 0.106% | 1.11% |
| Inner belt, 3,000–3,100 km | 0.00634% | 0.00634% | 0.223% |
| Navigation, 20,100–20,300 km | 0.00313% | 0.00313% | 0.112% |
| Transfer, 250–35,786 km | 0.00269% | 0.00269% | 0.305% |
| Geosynchronous, 35,780–35,792 km | 0.237% | 0.237% | 0.509% |

Both AE8 runs on the equatorial LEO track had zero modeled flux throughout the sampled day. Both browser runs also returned zero. No percentage is assigned to these zero denominators. The maxima in that row describe the low but nonzero proton populations. In total 26 of the 28 comparisons had a nonzero mean. These values characterize the sampled cases only. Relative errors in small individual energy bins, around model cutoffs or on other tracks can be much larger.

## Design use and limits

Use solar minimum and maximum as separate modeled conditions. The combined AE8 MAX and AP8 MIN option samples one selected population from each and need not bound every quantity at every orbit. It has no probability or confidence level. AE8 covers L = 1.2–12, AP8 covers L = 1–11, and Studio accepts geodetic heights of 100–70,000 km for these calculations. Unsupported populations contribute zero. Zero contribution does not establish absence of radiation. Neither galactic cosmic rays nor solar particle events are part of these trapped maps.

The source populations reflect historical measurements. Secular change in the South Atlantic Anomaly, storms, particle pitch angles and uncertainty in the real environment are outside this calculation. Consult the [ESA model description and limitations](https://www.spenvis.oma.be/ecss/e_st_10_04c/ecss_20_01_03.htm). For design work, check the mission's specified environment and probability level, cadence convergence, time coverage and any separately selected particle inputs before interpreting a dose or lifetime.

## Reproduce

The first two commands only need project dependencies and the checked-in data. The Python runs require NumPy and SpacePy 0.8.0 with IRBEM. The full run writes pointwise native results in `.orbital-cache/radiation`. The optional final command rebuilds both field grids and the binary. It retrieves coefficient files if they are absent from the local cache and checks the resulting digest before replacing the packaged version.

```powershell
node --test tests/radiation-belts.test.mjs
node validation/radiation-belts.mjs
$env:PYTHONPATH = (Resolve-Path .orbital-cache/radiation/py).Path
python validation/radiation-belts.py --check --reference
node validation/radiation-belts.mjs --full
python validation/radiation-belts.py --fields --pack
```

The Python path shown is the validation environment on this machine. Omit the assignment when SpacePy and NumPy are already installed in the active Python environment.
