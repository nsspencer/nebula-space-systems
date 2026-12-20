# Studio reference frame validation

## Choosing a model

New Advanced designs start with **Earth orientation & accuracy → IAU 2006 / 2000A Earth orientation** enabled. Fetch or import [CelesTrak EOP](https://celestrak.org/spacedata/EOP-format.php) covering the study. Check the dates and observed or predicted flags in the editor. Without a table, UT1−UTC and pole coordinates are constants. Their initial values are zero. The application cannot infer measured Earth orientation from an epoch alone.

Explicit ITRF coordinates always request the modern rotation. ECEF uses the orbit’s own settings. The Live catalog and basic orbit models retain their fast sidereal rotation. The legacy path preserves earlier saved numerical studies, including the forecast archive. To upgrade an older design, save a copy, enable both IAU and fixed inertial axes in Advanced properties, supply the matching EOP, then compare results. Scripts can use `{...PRECISE_FORCES, ...overrides}`. Explicit older settings objects that omit `iau` retain their convention unless given the new nine-entry EOP format.

## Rotation and rate

- [Studio’s browser code](../public/iau.mjs) uses the Orekit TEME convention. From EME2000 it applies IAU 1976 precession, all 106 IAU 1980 nutation terms and the equation of the equinoxes. The IAU 1994 complementary terms apply from 27 February 1997. GCRF adds the full three-axis J2000 frame bias.
- GCRF to ITRF follows the [ERFA celestial-to-terrestrial procedure](https://github.com/liberfa/erfa/blob/v2.0.1/src/c2t06a.c). It uses all 678 luni-solar and 687 planetary terms, IAU 2006 adjustments, the celestial intermediate origin, Earth rotation angle from UT1, the terrestrial origin locator and polar motion. Daily dX and dY adjust the pole. With equinox corrections only, Studio recovers the pole from corrected IAU 1976/1980 coordinates. Without corrections it uses the theoretical pole.
- The converter differentiates the rotation for velocities. Pure vector projections only change the basis. The browser caches slow terms at quarter-hour knots with six-point interpolation and evaluates daily spin at the requested time. Four EOP rows permit a local cubic between the middle pair. Edges use two rows and the last day holds the last row. UT1 interpolation excludes whole leap steps. UTC frame conversion starts in 1960 and assumes no further leap seconds after the last bundled transition in January 2017. The inserted second itself is unrepresentable.
- Every numerical calculation runs in JavaScript on the client. The ERFA-derived [coefficient tables and license](../public/iau-series.mjs) ship with the site. Rebuild with [build-iau-series.py](build-iau-series.py) and the pinned [source archive](https://codeload.github.com/liberfa/erfa/zip/refs/tags/v2.0.1). Python and Java are only needed to regenerate independent checks.

## Measurements

[Compiled ERFA 2.0.1](iau-reference.py) supplied the expected states at six epochs from 1990 to 2026. The 30 comparisons include GCRF, EME2000, nominal ITRF, corrected ITRF and a combined GCRF to ITRF path. The reference differentiates the complete rotation using a five-point stencil. Maximum differences were **2.97 µm in position and 0.19 µm/s in velocity**, rounded upward. These check implementation consistency under matching inputs.

[Orekit 13.1.9](eop-check.py) supplied a separate comparison at 49 hourly epochs beginning 20 March 2024, with three 7,000 km vectors and one 42,164 km vector per epoch. The reference used its own frame transformations and EOP interpolation on IERS data. Peak Euclidean position differences across those 196 samples were as follows.

| Orekit reference | 7,000 km | 42,164 km |
| --- | ---: | ---: |
| IERS 2010 simple EOP | 0.530 mm | 3.147 mm |
| IERS 2010 with subdaily tides | 21.898 mm | 115.226 mm |

Subdaily Earth orientation tides and changes between terrestrial frame realizations are omitted. Differences in EOP interpolation, time coverage and the input products matter in real use. These checks do not establish forecast accuracy. See [measured orbit errors](FORECAST.md) for the historical forecast campaign.

## Reproduce

Run `node --test tests/iau.test.mjs` for the included static reference states and round trips. With NumPy and PyERFA 2.0.1.5 installed, run `python validation/iau-reference.py` to refresh those fixtures. Run `python validation/eop-check.py` with the [Orekit setup](README.md) to regenerate the comparison above. Earlier force comparisons in [ADVANCED.md](ADVANCED.md) describe the historical replay convention.
