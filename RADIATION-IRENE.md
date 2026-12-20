# Import an IRENE environment

To prepare the exact Studio arc and both model inputs, follow [the trajectory export instructions](RADIATION-EPHEMERIS.md). For matched native files, select **Load AE9 + AP9 pair…** under Particle sources. The importer checks version, product and statistic, compares sample counts and endpoints, and computes a streaming fingerprint of every timestamp and Cartesian position with coordinate metadata. A mismatch leaves the previous inputs untouched. Individual file fields are still available for intentional single-species studies or manually assembled spectra. They cannot verify that two independently supplied data sets describe one mission.

In the radiation tool choose **External mission fluence** and load the native AE9 electron or AP9 proton file in the matching input. The [reader](public/radiation-irene.mjs) converts this file locally into an editable, two-column mission spectrum. Studio uses its own shielding and device-response calculations downstream. IRENE itself is a separate [AFRL application](https://www.vdl.afrl.af.mil/programs/ae9ap9/downloads.php).

## Choose the right output

1. In IRENE, request **1PtDiff** omnidirectional data at three or more strictly increasing energies. Use **comma** output with Cartesian X, Y, Z positions in Earth radii or km. Select MJD, year with fractional day of year, or UTC year, month, day, hour, minute and seconds.
2. Prefer cumulative **Full** mission fluence, or use unaveraged differential flux for a mean or single realization. Keep the native text header, including the original model output filename and version, attached to the numeric data. Uncompress a gzip file before loading it.
3. Match the electron and proton mission period, trajectory, scenario identities and assumptions. Record the IRENE statistic and the modeled duration in the study. The imported spectrum already includes the time integral. Changing the Studio orbit or design-life control cannot regenerate or rescale it.
4. Compare energy coverage and the sampled time span with the source run before interpreting dose. Supply a solar proton fluence separately only if it was excluded from the proton file.

| Input | Conversion |
| --- | --- |
| Cumulative differential fluence | Use the final channel vector once. Reject any decrease or reset within a channel. |
| Instantaneous differential flux | Integrate every channel over elapsed seconds between consecutive timestamps by the trapezoidal rule with compensated summation. The first and last timestamps bound the integral. |
| keV and per-keV fields | Divide energy by 1,000 and multiply spectral density by 1,000. The result uses MeV and particles cm⁻² MeV⁻¹. |
| MeV and per-MeV fields | Retain energy and density units. Flux inputs must also include per second. |

The time integration follows the weighting options in [Aerospace's third-party developer guide, equation 1](https://www.vdl.afrl.af.mil/programs/ae9ap9/files/package/AE9AP9_Guidance_Third-Party_Developers.pdf). Inspect missing epochs carefully. A gap between valid rows is integrated with a linear bridge. Calendar days have 86,400 s in this converter. Leap-second timestamps are unsupported.

## Supported subset and statistical limits

- The reader recognizes native `Irene` or `Ae9Ap9` headers with model type AE9 or AP9. It accepts the channel and timestamp layout in the SpacePy fixtures below. Energy labels and the last data column must agree on MeV or keV. The Studio transport ranges are 0.01–10 MeV for electrons and 0.1–1,000 MeV for protons. For AP9 runs extending to 2 GeV, the reader rejects the out-of-range channels. Re-export within the supported band and evaluate the omitted high-energy tail separately.
- The output filename embedded in the header identifies the statistic. Supported suffixes include `_mean_flux.txt`, `_mc_flux_001.txt`, `_pert_flux_001.txt`, `_mean_fluenceFull.txt` and `_mc_fluenceFull_agg_pctile_95.txt`. Legacy Ae9Ap9 1.20 cumulative `_fluence` files are accepted. For other versions a fluence product must identify the Full or cumulative mode. Use original exports with matching metadata.
- Pointwise percentile fluxes are rejected. Their time integral does not in general equal a mission fluence percentile. A channel-by-channel percentile **fluence** can support an envelope study, but folding that envelope does not establish a dose or event-count percentile. To obtain those statistics, evaluate each paired electron/proton mission realization first and take percentiles of the resulting effects. The [AFRL overview](https://www.vdl.afrl.af.mil/programs/ae9ap9/factsheet.php) describes mean, perturbed and Monte Carlo modes.
- Directional, integral, two-point differential, interval, averaged, unsupported time or coordinate layouts, malformed units, negative spectral values, nonfinite fields, duplicate time rows and concatenated runs are rejected. A different format requires a separate, independently verified conversion to two columns.

## Verify the environment separately

In **Particle sources → Compare independent incident spectra**, provide a source description and one or both incoming spectra. Use the same mission dates, trajectory, statistic, species and differential fluence units. Select **Run study → Compare spectra**. The table lists calculated and reference fluence, absolute signed residual, percent residual and comparison method for each reference energy. Matching nodes are compared directly. Intermediate points use log–log interpolation or linear fluence on log energy beside a zero. No extrapolation is permitted. Percent residual is undefined when the reference is zero. These comparison samples never enter the dose fold.

Expand **Environment & shielding** on any result for the source, exposure dates and validity, channel ranges, statistic, trajectory checks, shielding geometry, dose convention and missing data. The export metadata stores the selected study inputs and per-run pedigree including a fluence digest. Dates are the sampled interval. They do not imply model validity beyond an external producer's documentation. Enter a separate dose curve under **Shielding** to isolate shielding differences once the incident spectra agree.

In a module script, import `incidentEnvironment` and `runRadiation` from `public/radiation-model.mjs`. Both accept `(project,record,settings,satellite)`. Pass `electronReference`, `protonReference` and `spectrumReferenceSource` in settings. The former calculates fluences and comparison rows without constructing a dose kernel. The latter adds the shielding response, component and device results. Both include `pedigree` and `comparisons`. For paired import use `bindIrenePair([fileA,fileB],record,satellite,signal,toleranceKm)` from `public/radiation-irene.mjs` and spread its result into settings with `model:'import'` and `life:pair.seconds/31557600`.

### Common trajectory checks

The [regression](tests/radiation-pedigree.test.mjs) replays [native IRBEM fluences and SHIELDOSE-2 curves](validation/radiation-mission.json) from [identical sampled coordinates](validation/radiation-mission.py). Eleven orbit/phase cases use seven orbits, 60-second midpoint sampling for 24 hours, and 64 energies per species. Before shielding the worst integrated absolute residual divided by integrated reference fluence was 0.16885% for electrons and 0.30711% for protons, against a 0.5% threshold. After shielding the largest absolute relative dose error across 55 points at 0.5, 1, 2.54, 5 and 10 mm Al was 0.20403%, against a 0.3% threshold. These comparisons test numerical agreement with the historical models. Environmental uncertainty, modern belt forecasts, hardware qualification and individual channel errors require separate analysis.

The synthetic paired-file regressions validate the exchange format, changed trajectory rejection and saved-project recovery only. The [browser check](tests/radiation.browser.mjs) rejects a pair shifted by 1 km in both products while preserving previous settings, then checks matched import, comparison, recovery and detachment. Evidence is under `output/Radiation-pedigree`.

## Verification

The [tests](tests/radiation-irene.test.mjs) use synthetic AP9-shaped numeric checks and four external AE9 text fixtures from [SpacePy's test data](https://github.com/spacepy/spacepy/tree/main/tests/data). The constructed AP9 checks cover irregular elapsed times across leap day, fractional day-of-year rollover, cumulative terminal selection, energy-density conversion and malformed inputs.

| Public fixture | Result |
| --- | --- |
| [Run1 AE9 P75](https://github.com/spacepy/spacepy/blob/main/tests/data/Run1.AE9.CLoutput_mc_fluence_agg_pctile_75.txt) and [P95](https://github.com/spacepy/spacepy/blob/main/tests/data/Run1.AE9.CLoutput_mc_fluence_agg_pctile_95.txt) | Both legacy files have 121 rows and 21 energies. All 42 terminal energy/fluence pairs matched the [SpacePy file reader](https://github.com/spacepy/spacepy/blob/main/spacepy/ae9ap9.py) exactly in binary64 using the installed version 0.8.0. |
| [Run2](https://github.com/spacepy/spacepy/blob/main/tests/data/Run2.AE9.output_pctile_flux_75.txt) and [Run3](https://github.com/spacepy/spacepy/blob/main/tests/data/Run3.AE9.output_pctile_flux_75.txt) | Both IRENE 1.58.001 files contain pointwise percentile flux, which the importer declined to turn into a mission statistic. |

Run `node --test tests/radiation-irene.test.mjs` from the project root. The optional external-file test reads the four unmodified text files by their upstream names from `.orbital-cache/radiation/`. Its expected SHA-256 digests cover each energy vector followed by its terminal fluence vector as little-endian float64 arrays. The import check establishes file handling and unit conversions only. No IRENE execution, native AP9 output comparison, or agreement between AE8/AP8 and AE9/AP9 is claimed.
