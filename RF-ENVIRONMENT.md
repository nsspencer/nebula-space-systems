# Installed antennas and the RF path

All calculations run in the browser. These controls are optional. Leave them disabled to retain the original link model. A satellite image supplies no RF measurements. Weather, antenna calibration and horizon data come from the scenario.

## Try a path in Studio

1. Insert a spacecraft and a ground location. Select an endpoint, choose **Insert → RF antenna** and attach the antenna to it. Use **Pattern model** to select a measured pattern or phased array.
2. Open **Mount and pointing** to set the installed rotation and tracking limit. Use **Installed pattern and source** for shadow sectors and a provenance note. Inspect the gain cut before saving the antenna.
3. Insert an RF link. Open a hop profile and assign each feed in **Antennas and polarization**. Open **Path environment**, or edit its linked environment object when shared.
4. For a synthetic test, set both frequencies to 8200 MHz, set instantaneous rain and zenith loss to zero, enable **Gases**, **Cloud** and **Local horizon**, then paste the horizon example below. Record the inputs as scenario assumptions and run the profile. Compare the gas, cloud and minimum elevation outputs with each model disabled in turn.
5. Keep the receiver antenna temperature and clear-sky table limited to residual terms when enabling physical models. User-supplied tables remain additive. The link rejects simultaneous nonzero instantaneous rain and statistical rain.

## Antenna data conventions

**Measured gain · CSV** accepts 2–32,768 rows. The first three columns are frequency in MHz, azimuth in degrees from +X toward +Y in [0,360), and off-axis angle in degrees from +Z in [0,180]. Give every frequency the same complete angular grid, including 0° and 180° off axis. Use a single azimuth cut for rotational symmetry. Keep pole values consistent across cuts. A fourth column alone represents absolute gain in dBi. The following synthetic seven-column example supplies complex components.

```csv
MHz,az,off,reX,imX,reY,imY
8200,0,0,3,0,0,-1
8200,0,90,0.3,0,0,-0.1
8200,0,180,0.03,0,0,-0.01
```

The complex field components are in square root of linear gain in a common transverse link basis. Align the source co- and cross-polarized fields with X and Y before import. Calibrate their phase reference consistently across angles and frequencies. The example has 10 dBi total gain at boresight. Interpolation is linear in each real and imaginary component, then power is the sum of squared magnitudes. Scalar tables interpolate directly in dBi. Azimuth wraps. Frequencies outside the grid hold the closest plane and trigger a calibration flag.

The link normalizes the transverse vectors and uses the squared magnitude of their Hermitian inner product for polarization efficiency. The convention for RHCP is (1, −i)/√2 and for LHCP is (1, +i)/√2 in the common basis. Tilt and mount roll rotate imported fields. Linear polarization with a pointing history includes the history roll. Original scalar mounts retain their fixed reference-tilt convention. Faraday rotation applies to the transmitted vector. The link then applies the configured cross-polarization discrimination floor. A singular null uses a −300 dBi numerical floor. File import requires conversion to this basis and format. The solver does not infer a chamber reference plane, solve for embedded element patterns or transform raw HFSS coordinates.

**Phased array → Element weights and coupling** accepts rows of zero-based column, row, voltage amplitude and phase offset in degrees. Give each edited element one row. Other elements use unit amplitude and zero offset. A zero amplitude disables that drive. Steering uses design wavelengths, so the beam can shift with frequency. The optional adjacent coupling coefficient adds one complex voltage contribution from each of up to four orthogonal neighbors after steering. The model normalizes total excitation power after mixing. Custom excitation supports up to 1,024 elements. This first-order array approximation omits full-wave scattering and impedance-network feedback.

**Mount and pointing** uses local +Z toward nadir at a spacecraft and toward zenith on the ground. Spacecraft azimuth runs from along-track toward negative orbit normal. Ground azimuth runs from north toward east. A tracking mount turns toward the link direction up to its angular limit. An additional tilt and roll can represent a pointing bias. The optional UTC history replaces the static rotation. Supply the net installation or body and gimbal rotation in this local frame, after any tracking rotation. The 3D layer and the link use the same rotation convention. Up to 8,192 samples interpolate linearly, with shortest-path interpolation of azimuth and roll and endpoint hold. This is a prescribed attitude history with no actuator dynamics.

```csv
2026-10-20T02:00:00Z,350,2,-5
2026-10-20T02:15:00Z,10,4,5
```

**Installed pattern and source** accepts up to 128 loss sectors in the mounted antenna frame. Columns are azimuth start, azimuth end, minimum off-axis angle, maximum off-axis angle and loss in dB. The row `350,10,20,60,8` applies 8 dB across north in antenna coordinates from 20° to 60° off-axis. Azimuth includes the start and excludes the end. Off-axis bounds are inclusive. Overlapping losses add. Use the provenance field to record the source, reference plane and uncertainty. These assumptions are independent of geometry in the rendered spacecraft mesh.

## Ground path models

| Control | Required input and model | Scope |
| --- | --- | --- |
| Gases | Dry surface pressure in hPa, surface temperature in K and water-vapour density in g/m³. [P.676-12](https://www.itu.int/rec/R-REC-P.676-12-201908-S/en) oxygen and water-vapour line absorption plus dry continuum. | 1–1,000 GHz. Straight ray through an approximate 80 km column. |
| Cloud | Vertical liquid water path in kg/m². [P.840-9 Annex 1](https://www.itu.int/dms_pubrec/itu-r/rec/p/R-REC-P.840-9-202308-I%21%21PDF-E.pdf#page=6) double-Debye coefficient at 273.75 K with equation 12 correction, scaled by slant column. | 1–200 GHz, elevation ≥5°. No ice or optical cloud inference. |
| Rain percentile | Local rain rate exceeded 0.01% of the year in mm/h, rain top in km, annual percentage exceeded and ground latitude. [P.618-14](https://www.itu.int/dms_pubrec/itu-r/rec/p/R-REC-P.618-14-202308-I%21%21PDF-E.pdf) with [P.838-3](https://www.itu.int/rec/R-REC-P.838-3-200503-I/en) specific attenuation. | 1–55 GHz, 0.001–5%. Above the rain top loss is zero. |
| Scintillation percentile | Local median wet refractivity in N-units, ground aperture diameter in m and efficiency fraction, and percentage exceeded. [P.618-14](https://www.itu.int/dms_pubrec/itu-r/rec/p/R-REC-P.618-14-202308-I%21%21PDF-E.pdf#page=21) tropospheric fade with aperture averaging. | 4–55 GHz, elevation ≥5°, percentage >0.01 to 50%. |
| Ionosphere | Vertical electron content in TECU, shell height in km and signed magnetic field along propagation in µT. First-order [P.531](https://www.itu.int/dms_pubrec/itu-r/rec/p/R-REC-P.531-14-201908-S%21%21PDF-E.pdf#page=6) delay and Faraday rotation with spherical obliquity factor. | 0.1–12 GHz. Paths ending below the shell contribute zero. |
| Sky and Earth noise | Effective atmospheric and terrestrial brightness in K and Earth fraction from 0 to 1. | Emission from enabled gas, cloud and percentile rain plus Earth spillover. |
| Local horizon | Ground azimuth and minimum elevation in degrees. | Reception stops below the interpolated horizon. |

The gas solver precomputes midpoint specific attenuation for each profile. Shell spacing is 0.25 km below 10 km, 0.5 km to 20 km and 2 km to 80 km. Dry pressure decays hydrostatically under a piecewise lapse-rate temperature profile. Water-vapour density has a 2 km scale height. Path lengths follow concentric spherical shells and stop at the other endpoint. This approximation neglects refraction, horizontal gradients and measured vertical soundings. Near the horizon those assumptions matter.

The thin shell maps one TECU to 10¹⁶ electrons/m² at zenith. For slant electron count S in electrons/m², frequency f in Hz and signed field B in tesla, excess path in metres is 40.3 S/f² and rotation in radians is 2.36 × 10⁴ B S/f². The group-delay output in ns is an additional term to vacuum delay. The shell approximation omits distributed electron profiles and ionospheric scintillation.

Environmental noise in K is `(1 − F) Tair (1 − 10^(−A/10)) + F Tearth`, where F is the supplied Earth beam fraction and A is the modeled absorptive loss in dB. This is a bulk brightness approximation. Instantaneous legacy rain and clear-sky tables require their own emission assumptions. Specify the residual antenna temperature separately.

The selected percentiles impose individual fade margins. Their sum does not specify joint availability or a weather sequence. The original **Weather and interference** rain series represents supplied instantaneous conditions with a uniform rain layer. Both rain models use the transmit feed's normalized Stokes Q as the horizontal versus vertical power difference, treating the transverse X axis as horizontal before any ionospheric rotation. Ground models are bypassed for space-to-space hops. A selected model outside its supported frequency raises an error. Below the minimum supported elevation the link reports the limitation and excludes reception. Do not interpret loss values clamped to the minimum elevation as valid observations.

### Local horizon and path history

Enter up to 4,096 horizon rows in ascending azimuth [0,360) with minimum elevation 0–90°. Interpolation wraps through north. A coverage grid repeats this profile at each cell. Supply a suitable horizon for the study. No terrain model is downloaded.

```csv
0,6
90,18
180,5
270,9
```

When cloud or ionosphere is active, **Optional path time series** accepts up to 20,000 increasing UTC samples of column water and vertical TEC. Supply all three columns, even with only one effect enabled. The enabled input replaces the corresponding constant. Linear interpolation holds the first and last values outside the sampled interval.

```csv
2026-10-20T02:00:00Z,0.1,12
2026-10-20T02:20:00Z,0.3,18
```

The path provenance field records the source or assumptions for the enabled terms. All inputs are local scenario values. A coverage study spanning several climate zones needs separate assumptions or external preprocessing for each region.

## Verification

Run `node --test tests/rf-environment.test.mjs` and `node tests/rf-environment.browser.mjs` from the repository root. The numeric suite includes an exported and reimported shared-equipment scenario. Nine coverage quantities are checked against direct link calculations at three sites, including an obstructed path. A second scenario checks the rendered transmitter and receiver transforms against the link gain within 0.00001 dB through a moving mount and a tracking stop, using simultaneous geometry. The browser test uses the offline Studio fixture. It exercises CSV import, installed properties, a worker-backed path profile, mobile width and reopening both shared and local settings.

The numeric fixtures in [the tests](tests/rf-environment.test.mjs) compare 11 specific gas attenuations, five liquid-water coefficients and three elevations each for rain and scintillation with [ITU-Rpy 0.4.0](https://github.com/inigodelportillo/ITU-Rpy). The cloud fixtures multiply its base double-Debye result at 0.6 °C by the P.840-9 correction. Rain height and wet refractivity in the tests match the reference grid values. Further tests cover Jones vectors, element weights, coupling, angular masks, mounting, delay, brightness and time interpolation. The numerical checks cover these components. Full atmospheric integration, on-orbit calibration, measured hardware uncertainty and agreement with STK remain separate validation work.
