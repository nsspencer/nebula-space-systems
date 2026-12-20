# Share a spacecraft receiver

1. Select a spacecraft. Choose **Insert → RF antenna**, then choose the pattern, frequency and polarization. **Mount and pointing** sets the rigid orientation. Choose **Local axis** with no time-dependent mount history.
2. Under **Shared installation & oscillator**, choose **Shared LVLH installation**. Set the mechanical mount in metres relative to the vehicle origin. X is forward, Y is opposite orbit normal, Z points to nadir. The phase-centre offset uses antenna axes after tilt and roll. To face a receiver toward zenith, set 180° tilt and place it on the negative Z side of the spacecraft.
3. Set reference UTC, nominal oscillator frequency in MHz, bias in ns, offset in ppb, aging, oscillator noise and seed. Clock bias and frequency drift are evaluated at each analysis start. Stochastic uncertainty initializes at the first simulated sample. The oscillator frequency is the common reference. The antenna design frequency and each signal's actual carrier remain separate.
4. Enter delay rows as elapsed seconds from reference UTC, measured instrument delay in ns and applied correction in ns. One row means constant values. A series interpolates linearly within its sampled domain. Before or after coverage the nearest raw delay is held and no correction is applied. Document the source and validity dates for characterized data. With both dates blank, the entered corrections apply as assumptions. The date endpoints count as valid. The software checks bounds and metadata, without certifying calibration quality.
5. Select this RF antenna on a link endpoint. For navigation choose **Study → Receiver installation**. For engineering choose **PNT & signals → Navigation** or **Clock → Receiver installation**. Each saved choice references the RF antenna ID. Switch back to **Local equipment** to restore independent settings. Edits propagate on the next run. A missing reference blocks evaluation.

## Which settings apply

| Analysis | Inputs from the installation | Local settings and limits |
|---|---|---|
| RF | Phase centre, gain, polarization, mean frequency error, mean clock bias and delay correction | Signal and receiver frequencies, electronics, link environment and scheduling remain independent. Ordinary source offsets are additive. Clock noise realizations are excluded. |
| Navigation | Single installed antenna, fixed LVLH pose, shared oscillator and GNSS measurement delay residual including its slope | GNSS carrier, obstruction boxes, sensitivity, acquisition, calibration mode and time-transfer delays remain local. Geometry-only and alternative layouts are replaced while linked. |
| Mission engineering | Shared GNSS mount and pattern on the simulated body, oscillator, calibrated GNSS residual | Dynamic attitude, structural masks, thermal response, clock discipline and payload settings remain local. One installation belongs to one spacecraft. Fleet studies require separate local equipment. |

Navigation and engineering use deck coordinates with Y and Z reversed from RF. The conversion rotates all three antenna axes, including roll. RF accounts for lever-arm velocity using the instantaneous orbital angular rate. It neglects the small rate of change of the plane normal. Mount offsets do not modify the orbit of the spacecraft centre. The engineering body can depart from ideal LVLH. A tracking or time-varying RF mount remains usable independently.

**Clock comparison** and **All channels** expose timing and validity. The RF time-tag bias is receiver clock minus transmitter clock plus both residual instrument delays. It excludes geometric flight time and atmospheric delay, which retain their own channels. Shared oscillator coefficients produce the same mean model across tools. Monte Carlo realizations, path noise and update schedules remain specific to each simulation.

## Browser module example

```js
import { makeAntenna } from '/rf-equipment.mjs'
import { installedTiming } from '/rf-installation.mjs'
const node = makeAntenna('deck-feed', {
  parent: study.receiver, name: 'Deck feed',
  antenna: {
    model: 'isotropic', polarization: 'rhcp', frequencyMHz: 1575.42, mountOffDeg: 180,
    installation: {epochMs: project.start, referenceMHz: 10, mountM: [0, 0, -0.22],
      pcoM: [0, 0, 0.008], oscillator: {offsetPpb: 0.25},
      delay: [[0, 10, 9], [60, 16, 11]]}
  }
})
project.lab.nodes.push(node)
study.installationId = node.id
engineering.installationId = node.id
console.log(installedTiming(node.antenna.installation, project.start + 30000))
```

Use a unique node ID. The project passed to the solver must include this node in its lab. The browser workers receive only the selected installation nodes. The example is an assumed timing calibration and an ideal gain pattern.

## Checks

Run `node --test tests/installed-equipment.test.mjs` and `node tests/installed-equipment.browser.mjs`. Evidence is in `output/Installed-equipment`. The analytical overhead-link check places an antenna 2.5 m below the centre of a 550 km circular spacecraft, then rotates it and moves its mount to put it 1.5 m above. Expected slant ranges are 549.9975 and 550.0015 km, with a 1 mm absolute tolerance. Free-space loss is checked against the direct spherical spreading formula within 0.000001 dB. An independently specified 0.25 ppb reference produces a 0.393855 Hz offset at 1575.42 MHz. At 0, 30, 60 and 90 seconds the expected timing residuals are 1, 3, 5 and 16 ns. The last sample is expired. These are synthetic reference calculations.

Registry assertions verify that the linked RF path, navigation study and engineering mission change revision while an unlinked navigation study, spacecraft trajectory, station and independent clock remain unchanged. The browser exercise creates a spacecraft and antenna, reuses it in navigation and engineering, verifies 3 of 11 epochs are calibrated, exports the effective configuration and reopens the saved selection. It blocks solver submissions throughout.
