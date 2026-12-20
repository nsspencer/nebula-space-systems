# Start a constellation from an empty scenario

1. Open [Analysis](http://127.0.0.1:4173/?mode=analysis) and create a scenario. Define the scenario start, stop and epoch. The start controls playback. The epoch initializes the orbit editor independently.
2. Use **Insert → Constellation**. Set a prefix, element epoch, planes, spacecraft per plane, circular altitude, inclination, initial RAAN, initial mean anomaly, RAAN span and phase shift. The summary shows the resulting count and angular spacing. Select propagation, display attitude, model and color. The script preview records the inputs. Click **Insert group**.
3. Inspect the group in the object tree. Each member has a separate trajectory and can be edited. For an elliptical member or another input frame use its vehicle properties. Adding another shell creates another group.
4. Create a coverage definition, select the assets, choose the area or named targets, and add a figure of merit. For a simultaneous satellite requirement, count distinct members separately. A group that contributes only one vote cannot supply two votes on its own. Verify your [coverage assets](COVERAGE-ASSETS.md) and [coverage stage](DELIVERY.md) before interpreting results. A geometric opportunity says nothing on its own about delivery.
5. Check the estimate and start the run. Review the time step, grid convergence, missing positions, weighting, boundary controls and the number of assets actually counted. Save your results and [portable project](PORTABLE-PROJECTS.md). The [scale guide](COVERAGE-SCALE.md) describes checkpointing and browser storage.

## Geometry and scripting

For zero-based plane j and slot k, the longitude of the ascending node is `raan + j * span / planes`. The mean anomaly is `anomaly + j * phase + k * 360 / perPlane`. Both wrap at 360°. The final span endpoint is excluded to avoid duplicating the first plane of a full circle. Phase is an angle per plane in degrees. A Walker phase factor F corresponds to `phase = F * 360 / (planes * perPlane)` for this convention.

```js
const edit = applyActions(project, {
  version: 1,
  commands: [{
    action: 'insert', kind: 'constellation', id: 'crosswind',
    spec: {
      name: 'Crosswind', epoch: project.epoch ?? project.start,
      planes: 3, perPlane: 4, span: 360, raan: 0, anomaly: 0, phase: 10,
      altitudeKm: 600, inclination: 53, propagator: 'j2',
      attitude: 'lvlh', model: 'cubesat-6u-wings', color: '#54d9ff'
    }
  }]
}, satellite, fraction => console.log(fraction))
```

Use the exported `applyActions` from the browser analysis API with the satellite.js module. Keep `edit.project` as the next revision. The command creates circular TEME elements. The builder checks physical ranges, representable numeric identifiers and available browser resources. The former 512-site and 65,536-vehicle cutoffs are gone. Browser memory still limits how many individual objects can be materialized.

## Worked example

[Builder](output/Constellation/shell.jpg) · [Tree](output/Constellation/tree.jpg) · [One spacecraft](output/Constellation/one-or-more.json) · [Two spacecraft](output/Constellation/two-or-more.json)

On the 24-hour Crosswind case starting 1 November 2026 UTC, 12 spacecraft at 600 km and 53° inclination produced 777,600 asset-cell pairs on a one-degree grid. The mean temporal coverage dropped from about 21.36% to 1.73% when switching from one to two simultaneous votes. The respective browser runs took about 3.01 and 2.44 seconds on this desktop. These are single measurements for the saved settings. A different grid, constraint, hardware or event resolution changes the cost. Inspect the [one-vote CSV](output/Constellation/one-or-more.csv) and [two-vote CSV](output/Constellation/two-or-more.csv).

Run `node tests/coverage-constellation.browser.mjs` to build the group through the GUI. The test compares the authored records with scripting and runs both definitions. Use `node --test tests/constellation.test.mjs` for epoch, wrapping, group votes, progress, a 1,536-vehicle shell and 640 named sites.
