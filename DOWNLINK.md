# Adaptive downlink and pass budget

For uplinks, crosslinks, passive measurements and reusable antennas, see the [RF laboratory](RF-LAB.md). The steps below describe the data downlink.

1. Choose **Insert → RF link**. Select a spacecraft as **From** and a ground station as **To**. Choose **Edit downlink & analyze passes** and **Decode communications**.
2. Set both carrier and receiver center. Select an adaptive or fixed modulation and coding scheme. Check the receiver bandwidth, symbol rate, roll-off and loss assumptions.
3. Choose **Analyze passes**. Select a geometric pass and inspect the [rate profile](output/Adaptive-downlink.jpg). Orange intervals mark unavailable service. Expand a segment to see the link budget at its midpoint. **Save segments CSV** exports UTC milliseconds and the selected rates. Volume in decimal MB is the sum of each usable Mbit/s rate times seconds divided by eight.
4. Choose **Apply profile → Save & inspect**. The chain exposes rate, delay, margin, power, gains, individual losses, tuning headroom and noise metrics for reports and calculations. The service interval also applies the chain’s endpoint, gate, mask, range and minimum duration rules. Use **Analysis → Parameter study** to vary inputs such as transmitter power, bandwidth, symbol rate or interference.

The pass inspector computes point-to-point capacity before any scheduling conflict or storage constraint. Under coverage delivery, assign the profile to the appropriate spacecraft and station pair. Each rate interval then bounds how many bytes can actually be sent. Inspect the delivery ledger for the resulting arrival time.

## Inputs and physical assumptions

- **Time.** Transmission and reception modes iteratively resolve the other endpoint at one-way light time using the spacecraft trajectory and rotating station. Moving receivers use route velocity. Simultaneous mode samples both at the same epoch and applies zero scheduling delay. Pass search begins with geometric visibility. Delivery operates on transmission time and uses the midpoint delay of each mode segment. Profile availability starts inclusively and ends exclusively.
- **Frequency.** The first-order Doppler shift is minus carrier frequency times line-of-sight recession speed divided by light speed. The entire signal width, symbol rate times one plus roll-off, must fit inside the receiver band. Correcting Doppler through a tracking loop would require an additional model.
- **Antenna data.** A blank table means constant peak gain. Supply CSV rows of azimuth in degrees, off-axis angle in degrees and relative gain in dB, without headers. Every azimuth needs the same off-axis samples from 0 to 180 degrees. One cut is symmetric. Multiple cuts interpolate linearly in dB in both coordinates and wrap around azimuth. A nadir antenna uses the local along-track direction toward negative orbit normal for increasing azimuth. A station antenna uses north through east. Tracking uses the boresight gain at the entered pointing error. Offset adds to off-axis angle and pattern rotation changes the azimuth reference.
- **Polarization.** Linear tilt angles share a common basis. Ideal power coupling equals squared cosine of the tilt difference. Linear and ideal circular give half power. Cross-polar discrimination controls the leakage floor. The default blocks orthogonal polarizations. Faraday rotation and automatic feed rotation are outside the model.
- **Weather.** Optional CSV rows use UTC ISO timestamp, rain in mm/h, clear-sky zenith loss in dB and total in-band interference in dBW. Rows update by a step at their timestamp. Earlier times use the entered constants. The profile uses supplied conditions. No live forecast is inferred from cloud imagery. Rain specific attenuation uses [ITU-R P.838-3](https://www.itu.int/dms_pubrec/itu-r/rec/p/R-REC-P.838-3-200503-I!!PDF-E.pdf), equations 1–5 for 1–1,000 GHz, times a uniform rain path through a spherical layer. Clear-sky loss uses inverse sine elevation, capped at ten times zenith. The model omits spatial rain variability, scintillation and changing sky temperature.
- **Modem.** The calculation combines thermal noise density with uniformly spread in-band interference in linear power units. The highest supported mode with sufficient symbol energy after implementation margin sets the usable data rate. The six profiles use normal-frame ideal AWGN efficiency and Es/N₀ thresholds from [ETSI EN 302 307-1, Table 13](https://www.etsi.org/deliver/etsi_en/302300_302399/30230701/01.04.01_60/en_30230701v010401p.pdf#page=36). This is a threshold model without acquisition overhead, retransmissions or coding hysteresis.
- **Resolution.** The inspector samples at half the selected step and bisects observed mode changes to integer milliseconds. It inserts the supplied UTC boundaries. Reduce the step and compare results for brief fades. Two transitions between samples can be missed. Workbench interval searches have their own search step.

## Validation

The [independent calculation](tests/downlink.test.mjs) uses a circular 600 km equatorial orbit, fixed equatorial station, 5° mask and a simultaneous 12 GHz link. It calculates the peak received power by the linear Friis equation. For each mode it solves the limiting range and converts that range into a duration through the law of cosines and relative Earth spin. Multiplying each incremental rate by this duration gives an integrated reference without calling the production interval finder.

| Check | Independent value | Production value | Acceptance |
| --- | ---: | ---: | ---: |
| Usable service | 671.071749 s | 671.071 s | 0.002 s |
| Integrated volume | 1,823.933891 MB | 1,823.932672 MB | 0.005 MB |
| Peak power | Linear Friis | Agrees within tolerance | 1e−11 relative |

Run `node --test tests/downlink.test.mjs` for these checks and the published 12 and 20 GHz rain coefficients, cyclic antenna gains, orthogonal polarizations, tuning, an 80 ms outage, moving receivers and promoted parameter studies. Run `node tests/downlink.browser.mjs` for the local GUI check. The example pass produced 1,337.578 MB under clear conditions and zero service with −70 dBW interference.

This analytical test covers a controlled pass. It does not measure the performance of an installed radio or independently validate a complete atmospheric forecast.
