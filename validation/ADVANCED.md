# Advanced numerical validation

[Open the interactive comparison](../output/Advanced-validation/Validation.html) or load the [six editable scenarios](../output/Advanced-validation/Scenarios/) in Studio. Each file has one spacecraft, its original epoch and the force inputs used for the comparison. The HTML chart works offline. The selector offers position and velocity differences, signed radial, along-track and cross-track components and, on EOP runs, the Earth-fixed comparison.

## What was measured

The 19 runs start at midnight UTC on 20 March 2024. They span 24, 48 or 72 hours. The 3,475 paired samples include both endpoints of each case. The reference and production propagators independently convert the same osculating mean-anomaly elements to Cartesian states. The checks use the Studio orbit builder, its ordinary default tolerance and step controls and the same state evaluator as the timeline.

| Quantity | Largest sampled difference |
| --- | ---: |
| TEME position norm | 11.27 mm |
| TEME velocity difference norm | 0.01435 mm/s |
| Earth-fixed position including orbit and frame | 92.66 mm |
| Frame alone on identical reference states | 91.81 mm |

These numbers quantify agreement between implementations under matched assumptions. They cannot establish orbit determination accuracy, actual storm-time density, future ephemeris error, errors between samples or agreement with arbitrary STK settings. Both propagators use TEME as pseudo-inertial over these short arcs. The tests omit maneuvers, drag winds, variable attitude and area, full precession and nutation dynamics, relativistic corrections, gravity tides and harmonics above degree 12. Neither TLE accuracy nor an operational tracking solution is under test.

## Conditions and findings

- **Gravity.** The independent input is a subset of [NASA GMAT's EGM96 distribution](https://raw.githubusercontent.com/nasa/GMAT/main/application/data/gravity/earth/EGM96.cof). All 88 normalized pairs through degree and order 12 match the Studio table. Orekit uses Holmes–Featherstone and Studio uses a Cartesian gradient. Both use a 6,378,136.3 m reference radius and μ = 398600441800000 m³/s². The latter intentionally matches Studio across all force terms. The GMAT file header uses 398600441500000. Point mass and 2, 4, 8 and 12 squared fields isolate gravity with nominal rotation.
- **Atmosphere.** The CSSI rows use prior-day observed F10.7, the centered 81-day mean and daily Ap. Orekit uses GTD7D, switch 9 set to 1, UTC and [mean local solar time](https://test.orekit.org/site-orekit-development/apidocs/org/orekit/models/earth/atmosphere/NRLMSISE00.html). In 182 point tests its maximum relative density difference was 3.22 × 10⁻¹⁴. Selecting apparent solar time instead changed some densities by up to 2.89%. Full effective density now applies through [1,000 km](https://ccmc.gsfc.nasa.gov/models/NRLMSIS~00/). The largest difference in the 975 km case fell from 35.56 m to 0.085 mm.
- **High eccentricity.** Three runs separate drag disabled, extrapolated drag and the bounded default. The extrapolated test uses native Orekit with Studio's explicit extrapolation option. The bounded test adds an atmosphere wrapper to Orekit that smoothly attenuates the 1,000 km boundary density over the next 50 km. The two matched cases differ from their references by less than 2 mm. Studio's bounded default compared directly with unbounded Orekit differs by up to 9.84 m over 48 hours. This is a sensitivity to an extrapolation outside the supported range. The option is disabled by default. The solver limits steps through the blend and near fast periapsis passages.
- **Solar pressure.** 4.56 μPa at 149597870700 m, inverse square distance, isotropic coefficient 1.35 and area 6 m² for a 200 kg spacecraft. Both models use a finite solar disc and a WGS84 ellipsoid. Studio now computes the tangent in the plane of centers and restricts penumbra steps to 0.5 seconds. The original spherical limb contributed to a 4.16 m discrepancy over two days.
- **Third bodies.** The [JPL ephemeris](https://ssd.jpl.nasa.gov/planets/eph_export.html) input is shared. Orekit evaluates the original DE440 kernel. Studio independently decodes a quantized subset and interpolates hourly TEME vectors. Across 2,006 GCRS epochs the compressed Sun and Moon positions differed from Orekit by at most 60 m and 3.62 m respectively. These are body-vector differences at astronomical distances. In the three-day GEO tests the spacecraft position differed by 3.81 mm for solar gravity alone and 7.34 mm for lunar gravity alone.
- **Earth orientation.** The reference uses IERS 2010 ITRF with simple EOP and the observed finals data, or GTOD without EOP for isolated nominal runs. Studio uses GMST82, daily UT1 and pole interpolation plus the [CelesTrak DPSI and DEPS](https://celestrak.org/spacedata/EOP-format.php) corrections when available. These add the approximate [frame bias](https://www.iers.org/SharedDocs/Publikationen/EN/IERS/Publications/tn/TechnNote36/tn36_021.pdf?__blob=publicationFile&v=2) and time-dependent celestial pole offset. The 196 independent stationarity checks use four fixed inertial vectors at 49 epochs. With simple EOP the peak GEO rotation difference fell from 6.28 m to 5.15 cm in those checks. Against tidal ITRF it reached 11.71 cm. The full propagation sweep uses different orbit locations over a longer time span. Basic EOP rows retain the original rotation. Refresh previously pinned three-value tables to obtain celestial pole corrections. At the time of this comparison quick access and shared map projections used nominal GMST. Current Studio ground calculations and projections use the paired spacecraft’s Earth orientation data when available.
- **Reference convergence.** The 8 s reference step ceiling was checked against 20 s. Any run differing by over 1 mm was repeated with a 4 s ceiling. The largest difference between the last two settings was 4.40 mm in the combined LEO case. This is a sensitivity check. Submillimetre residuals should be interpreted in that context. Both integrators use Dormand–Prince 8(5,3) through separate implementations. Orekit uses Cartesian tolerances derived from a 10⁻⁸ m position parameter. The local tolerance is not a global error guarantee.

## Repeat the checks

The ECEF input test starts from independent Orekit Earth-fixed states in LEO and GEO. Previously, entering the LEO vector with EOP enabled shifted the initial TEME position by 9.985 m because the editor used nominal GMST. Advanced Cartesian entry and frame changes now use the same rotation and rotation derivative as the EOP-aware state evaluator. The regression also converts both vectors back to ECEF and checks round-trip precision.

With the project's ordinary Node dependencies, the offline check uses the recorded Orekit reference. The tests guard the input hashes and enforce a 25 mm TEME position ceiling, 0.03 mm/s velocity ceiling and 13 cm Earth-fixed position ceiling for this matrix. The isolated gravity limit is 2 mm. These regression thresholds were chosen from the measured numerical and frame sensitivities.

```sh
node validation/advanced-studio.mjs
node validation/advanced-studio.mjs --fine
node --test tests/advanced-validation.test.mjs
node validation/advanced-report.mjs
node validation/check-advanced-browser.mjs
```

To reproduce the independent runs, use the Java 17, Python 3.13, Orekit JPype 13.1.9.1 and official data setup in [the validation guide](README.md). The reference scripts use the local `.orbital-cache/orekit-data.zip`. The data archive evolves. The JSON header records the SHA-256 of each relevant file. The production extract generator checks the DE440 source hash before rebuilding. Generating the comparison does not require rebuilding the extract.

```sh
python validation/advanced-orekit.py .orbital-cache/recomputed.json 8
python validation/advanced-convergence.py
python validation/drag-check.py --detail .orbital-cache/drag.csv
python validation/eop-check.py
python validation/build-ephemeris.py --verify
```

Running `advanced-orekit.py` without an output argument regenerates the checked-in reference. Running `advanced-convergence.py` updates the saved step-sensitivity metrics. The main reference contains elapsed seconds then three positions in metres and three velocities in m/s. Cases with EOP append six ITRF components in the same order. The report's signed residuals are Studio minus Orekit, resolved along the Orekit radial unit vector, transverse direction and orbit normal. The original run summaries in `inputs/advanced-before.json` capture the earlier implementation with the original three EOP fields. Editable legacy designs upgrade on opening, while historical coverage reports keep their original inputs, values and provider labels.
