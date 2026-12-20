# Nadir water-level altimetry

## Instrument scope and acceptance contract

Estimate how timing calibration, orbit knowledge, pointing and prescribed corrections change the retrieved ellipsoidal height of a locally level water surface. Use a single monostatic antenna phase centre, an LVLH rigid installation, a narrow beam and instantaneous two-way range. The sign convention follows the [NASA SWOT Science Data Products User Handbook, sections 3.1.21–23, equation 3.2](https://earthdata.nasa.gov/s3fs-public/2024-06/D-109532_SWOT_UserHandbook_20240502.pdf#page=25). Signed dry troposphere, wet troposphere, ionosphere and sea-state terms add to measured range. An input path excess is positive when the apparent target is farther away.

Before accepting the instrument, require all of the following.

- Compare Earth-fixed ray intersections against an independent Orekit WGS84 solver, including high and low latitudes, different longitudes, several elevations above and below the ellipsoid and oblique rays. Absolute slant range and recovered height errors must be below 0.1 mm. This is a numerical agreement target for common test geometry.
- Check a paired 12 ns physical and 9 ns applied delay against 0.449688687 m of residual apparent range. Verify the correction signs, calibration expiry, independent uncertainty terms, missed returns and observed range replay.
- Build a scenario and an installed antenna through the GUI, attach a calculation, publish reportable channels, exercise parameter variation, then export and round-trip the project. Verify no remote calculation calls.

The model deliberately excludes waveform retracking, atmospheric prediction, antenna gain uncertainty, sea-state forecasting, ocean tides, geoid models, moving-surface light-time corrections and radar detection. It cannot infer whether a water body exists. Supply water-only intervals with the analysis workbench. Actual product accuracy and radar waveforms are outside this numerical check.

## Build an instrument

1. Select the spacecraft, insert an **RF antenna**, choose **Local** pointing, then enable **Shared installation & oscillator**. Use zero tilt for LVLH nadir. Set the body mount and antenna phase-centre offsets in m. Supply the hardware loopback delay and the applied correction in ns. They represent the total round-trip electronics offset. The model reads the same oscillator and calibration history as the installed antenna.
2. In **Calculation builder → Civil sensing**, add **Nadir altimeter · water height**. Select the mount and choose **Simulated echo** or **Measured range replay**. A reference surface height in m defines the comparison water level. Supply actual range observations referred to the phase centre on replay. Link scalar parameters to dated measurements in the Workbench when corrections or observations vary with time.
3. Enter the independent 1σ uncertainties. Default zeros omit those contributions. Enable **Require valid calibration** to make epochs outside measured validity unavailable. Allowing assumptions uses the installed timing model, including expiration of the applied correction. Use **Altimeter channel → Calibration valid** to monitor this distinction.
4. Create as many **Altimeter channel** components as needed, each linked to this same instrument. Choose **+ Output** for the desired channels and switch to Table or Plot. Use a parameter study to vary the readout, correction or pointing error budget. The full [GUI scenario and table](output/Civil-altimeter/) include the calibration and uncertainty channels.

Use `op:'waterAltimeter'` with `refs:{mount:antennaId}` in a scalar Workbench node and `op:'altimeterValue'` with `refs:{instrument:nodeId}` and `params:{quantity:'heightSigmaM'}` for an additional output. [The standalone module](public/civil-altimeter.mjs) defines parameter keys and units, channel metadata and the Earth-fixed numerical kernel. Signal geometry, sample times and derivatives use the existing spacecraft and installation references. No service or server calculation is required.

## Model and limits

The beam starts at the installed phase centre and intersects a surface of constant WGS84 geodetic height. The solver refines the first forward intersection along the ray. Simulated measured range equals geometric slant plus excess path and half the round-trip hardware delay times light speed, multiplied by the oscillator's frequency scale. Replay uses the input measured range. Both modes remove the applied frequency scale, subtract the applied hardware calibration, add the four signed range corrections and evaluate geodetic height at the resulting point. A common clock epoch bias cancels. A missed surface, invalid calibration in strict mode or invalid physical range gives missing data.

First-order range variance sums independent timing, frequency, path and readout terms. Height variance adds vertical orbit variance, range variance times squared incidence cosine and squared slant times squared incidence sine times pointing variance in radians. The angular term is the in-plane component. This approximation is local and can understate second-order errors exactly at nadir. Use separate cases for correlated biases and large angular dispersions.

## Results

The [reference generator](validation/civil-altimeter-orekit.py) and [tests](tests/civil-altimeter.test.mjs) compare 16 rays at latitudes from −78° to 89.7°, antenna altitudes 420–1,336 km and local off-nadir angles up to 6.5°. Against Orekit 13.1.9 WGS84 inversion and an independent SciPy scalar root solve, the largest slant error was 1.83 × 10⁻⁸ m and the largest height error was 1.89 × 10⁻⁸ m. The 3 ns uncompensated delay lowered the nadir reading by 0.449688687 m. Varying range readout σ at 4, 8 and 12 cm against 3 cm orbit σ yielded 5.00, 8.54 and 12.37 cm height σ at nadir. These checks cover geometry and calibration arithmetic. They do not validate an actual flight radar.

[Browser exercise](tests/civil-altimeter.browser.mjs) built the installed 13.6 GHz nadir horn and water survey through the GUI, produced an 11-epoch two-column report and exported project inputs. The local [test log](output/Civil-altimeter/regression.txt) records independent and integration checks. The design uses a synthetic level surface, so the reference height is illustrative.
