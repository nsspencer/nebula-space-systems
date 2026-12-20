# Spectra and receiver electronics

Open [Sable](http://127.0.0.1:4173/?studio=sable) in Studio and edit a simulated RF link. The same controls appear on reusable signal and receiver definitions. A linked definition supplies the corresponding controls to every path using it. Analyze passes to preview changes. Apply and save the profile to update the path, then open **Analysis → Spectrum analyzer**. Everything runs in the browser, including file imports and the waterfall worker.

## Try a neighboring channel

1. In **Transmit spectrum and clock**, select **Raised cosine** at 0.25 roll-off. In **Receiver filter**, choose **Butterworth**, order 4. Check the equivalent noise bandwidth below the control.
2. Add a synthetic local signal under **Additional signals** with a center one receiver bandwidth from the tuned center. Compare filtered interference as you change filter order. Shared channels can also include other simulated paths as interferers. Each one contributes its own received frequency, power and shape.
3. In **Front end, gain control and ADC**, switch the overload test to **Wideband front end**. Increase the neighboring signal's power while watching headroom. A strong adjacent carrier can overload the input even if most of its energy is rejected by the tuned channel.
4. Switch the filter to **Measured response · CSV** and choose **Load example**. This replaces the shape with an editable relative power table. Use a corresponding measured transmit mask to include adjacent-channel emission. Use **Clear rows** to remove a table.
5. Compare the wideband and filtered spectrum. The filter tint represents transmission, so an asymmetric response and the soft edges of a shaped filter are visible. The integrated readout covers only the displayed span. Fit all signals and include the filter's full support before comparing to total input power.

## Tables and units

Import a numeric comma-separated file without headers, or paste the rows. Tables accept up to 2,048 rows and files up to 512 KiB. Except for a cascade, enter at least two rows in increasing order of the first column. Every table includes an editable example.

| Control | Columns | Meaning |
| --- | --- | --- |
| Transmit mask | Offset (kHz), relative power (dB) | Integrated power is normalized to the modeled received signal. |
| Filter response | Offset (kHz), relative power (dB) | Peak normalized to 0 dB. Account for insertion loss separately in the feeder. |
| Cascade | Gain (dB), noise figure (dB) | Up to 24 stages, from the feeder output toward the ADC. A matched 1 dB passive loss at 290 K has gain −1 dB and noise figure 1 dB. |
| Frequency calibration | Frequency (MHz), total gain (dB), noise figure (dB) | Replaces the cascade. Evaluated at the tuned frequency. |
| Measured compression | Input (dBW), gain reduction (dB) | Nondecreasing loss. Leave P1dB blank when using a curve. |
| Bit error probability | C/(N+I) (dB), bit error probability | Nonincreasing probability. Use the curve appropriate to the data service. |

Spectral tables interpolate in linear power and drop to zero beyond the measured domain. Include the skirts in the import. Calibration and compression interpolate in the displayed units and hold their endpoint values beyond the sweep. Positive bit probabilities interpolate logarithmically. A segment touching zero uses linear probability.

## Model and reference planes

**Spectra.** Rectangular and raised-cosine widths refer to full support. Gaussian and Butterworth widths are full width at half power. Gaussian support is truncated at ±3 widths. Butterworth order is 2–16 and the modeled power response is `1 / (1 + (2f / B)^(2n))` with a finite tabulated tail. Measured offsets set the actual support. The nominal receiver bandwidth still defines the full-fit tuning check for decoded data. The signal center moves with geometric Doppler plus an optional linear clock offset and drift referenced to a UTC epoch. The frequency error is reported separately from Doppler.

**Integration.** For signal power spectrum S and receiver power response H, the admitted fraction is `∫ S(f) H(f) df / ∫ S(f) df`. The solver merges breakpoints and integrates each piecewise quadratic product exactly for the tabulated shapes. Analytic profiles are sampled into linear segments once. Thermal noise uses `k T ∫ H(f) df`. The same integrals supply the pass report, spectrum bins and uncertainty runs. Changing display span, bin count or comparison overlays leaves the link budget unchanged. The selected primary's shared-channel interferers are already included. Choosing one again as a comparison does not add its power twice.

**Input powers.** The front-end value sums the active unfiltered signal and neighboring carriers after feeder loss, plus the configured in-band noise and background. It uses the channel noise bandwidth because a separate broadband noise measurement is unavailable. Filtered power combines admitted carriers and in-band disturbances before conversion. Total input adds input-referred ADC noise. The default overload test uses filtered power. Selecting the wideband test changes both compression and analog overload. The ADC headroom test always uses the filtered analog output.

**Receiver.** The cascade uses Friis noise factors `F = 1 + Σ (Fi − 1) / Gi,prior` where the denominator is the product of preceding power gains. A cascade or calibration sweep activates the antenna-temperature and feeder-temperature model. The optional input P1dB curve reduces gain smoothly by 1 dB at the specified power. The AGC limits output to its target without adding gain. Effective ADC bits from 2 to 32 enable a uniform-quantization approximation with full-scale signal-to-noise ratio of approximately `6.02 N + 1.76` dB. Only the equivalent noise bandwidth divided by the complex sample rate contributes to the in-band quantization noise. The rate must cover that bandwidth.

**Packet delivery and relays.** A data service can apply a measured bit-error curve and a packet-error limit in addition to the waveform threshold. With independent bit errors the packet error probability is `1 − (1 − BER)^bits`. Useful throughput is qualified gross rate times packet survival. Passive measurements always carry zero bytes. An analog relay adds upstream noise equal to the admitted carrier power divided by the previous hop's linear C/(N+I). A regenerative relay requires a qualifying upstream hop, limits gross rate to the slower hop and multiplies packet survival probabilities. A linked previous RF hop supplies these inputs when present. Otherwise the GUI's reference values apply.

These are steady-state power estimates for simulated civil signals. The model omits coherent waveform samples, phase noise, intermodulation products, alias folding, feedback transients, burst-error correlations and retransmissions. Independent numerical checks establish software behavior. Hardware accuracy depends on representative calibration and measured error curves.

## Checks and further reading

Run `node --test tests/rf-electronics.test.mjs tests/rf-spectrum.test.mjs` for energy conservation, analytic checks, calibration, packet survival and relay behavior. Run `node tests/rf-electronics.browser.mjs` for the editable controls and local import workflow.

For context see [STK filter models](https://help.agi.com/stk/content/comm/spectralFilter.htm), [Analog Devices on noise figure](https://www.analog.com/en/resources/technical-articles/system-noisefigure-analysis-for-modern-radio-receivers.html) and [the ideal converter quantization model](https://www.analog.com/media/en/training-seminars/tutorials/MT-001.pdf#page=4).
