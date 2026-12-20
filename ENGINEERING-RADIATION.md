# Radiation dose in mission engineering

[Open Meridian](http://127.0.0.1:4173/?studio=integrated) · [Saved AE9/AP9 fluence](RADIATION-IRENE.md) · [Device effects](RADIATION-EFFECTS.md) · [Transfer tests](tests/engineering-radiation.test.mjs)

1. Choose one spacecraft. Under **Mission → Exposure**, select a model, aluminum depth and geometry. The default `worst` pairs historical AE8 MAX electrons with AP8 MIN protons. It provides a screening case without a statistical confidence level. The full sphere represents isotropic shielding around silicon.
2. Set an offset from the Studio scenario start and an exposure duration in seconds. Zero duration uses the remaining scenario. Select **Calculate dose**. The browser worker samples the selected Studio trajectory, separately from the engineering rehearsal. Publish any additional achieved maneuvers into a trajectory first if they need to affect exposure.
3. Inspect **Exposure evidence**. The total in `arcKrad` includes modeled electrons, electron bremsstrahlung and protons behind the selected shielding. The check at half the sample step compares integrated doses. Reduce the sample step if the difference exceeds the configured tolerance. A failed enabled check, missing magnetic coordinates or zero modeled dose withholds the transferable rate. Passing these numerical checks does not establish environmental or hardware validity.
4. **Annualize** explicitly assumes the selected arc repeats, with the same orbit and static radiation environment. Recalculate after changing it. The annual rate uses 365.25 days. Short exposures can miss important passes and storm conditions. Compare longer, representative arcs and both solar phases before considering design decisions.
5. Choose **Apply shielded rate** to use the rate for the vehicle life and installation checks. The bulk shielding and dose factors are set to one to avoid counting attenuation twice. A rate applies to one trajectory. Changes to the spacecraft, reference orbit, settings, source spectra or transferred rate require review. **Detach dose** restores the preceding rate and factors.

For measured or independently computed **mission fluence**, save both electron and proton spectra with a source and declared exposure life in **Radiation environment**. Choose `saved fluence` in Exposure. Set both window fields to zero and disable any separate solar source in the saved study. The browser transports the supplied spectra through the selected shield and divides total dose by the declared exposure life. The design life must match. No orbit integration, projection or half-step test is performed for these spectra. Confirm that the supplied spectrum really represents the selected spacecraft and life. The input and result hashes detect stale or changed records but cannot authenticate an external data provider.

This transfer concerns **silicon total ionizing dose** only. It adds no solar proton events, cosmic rays, displacement damage or single-event predictions. Separate analyses are required for these effects. The built-in environment uses historical AE8/AP8 maps. Imported AE9/AP9 spectra are externally generated data.

## Reproduce the Meridian check

The default four-hour Studio trajectory at 2.54 mm Al and a 60 s step gives 240 samples and approximately **0.08362 rad(Si)**. At a 30 s step the result changes by −0.742%. Repeating that short sample would imply about 0.1833 krad(Si)/year. The default run leaves that projection disabled.

Run `node --test tests/engineering-radiation.test.mjs tests/radiation-mission.test.mjs` to exercise local transfer, cancellation, stale evidence, life-model integration and the underlying solver's independent reference cases.
