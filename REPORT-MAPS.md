# Spatial layers in Report Designer

Select a spatial grid or a sampled report containing two angular coordinates. Run the design and open **Map**. The map reads every page from the frozen job. Table pagination does not restrict the displayed area. The *Color by* menu includes numeric output columns, including derived fields and group aggregates. Keep latitude and longitude in the projected output or group keys.

Open **Location fields, markers and legend** to set the geodetic fields, altitude, optional labels, title, significant digits, geometry and five low-to-high colors. **Apply map** commits these changes to the template. The top controls change the field, display unit, range, **2D / 3D layer** overlay and **Follow UTC**. Edit fixed limits in display units and apply. Select a point, inspect its coordinates and quality, then choose **Show row** to open the correct sorted table page and highlight the exact sample. A valid linked UTC time also seeks the scenario timeline. Use **Save template** for local reuse or **Export script** to replay the design. **Columns, units and graph style → Clear map style** removes obsolete mappings after changing columns.

## Showing coverage on Earth

1. Open a coverage map, coverage table or time curve in Analysis. Select **2D / 3D layer** to draw it on the current Earth view. For tables choose the metric to display. For a time curve move the scenario clock to explore access. In a stage comparison choose **Show on Earth** for each stage you want to compare.
2. Select **Style…** or click a color key to open **Earth layers**. Use **Fit layer** to frame a region or **Expand** to fold the results pane. Keep the source tabs open. You can switch tabs and change Earth views without losing the overlays. Closing a result removes its layers. Refresh stale results before using them again.
3. Adjust each layer separately. Use the checkboxes for visibility and the up arrow to bring a layer to the front. For comparisons choose the same palette, minimum and maximum for each result. **Reset limits** follows the source range again. **Hide outside** masks out-of-range values.
4. **Exact cells** shows the sampled grid. **Bilinear** smooths continuous values for display only and leaves missing cells transparent. Classified samples stay discrete. Irregular sites use markers. Styling never changes the underlying analysis.
5. Frame the 2D map or 3D globe, then choose **Export PNG**. The image uses the Earth renderer's current resolution. The optional footer includes the scenario, UTC and a key per visible layer. App controls and HTML labels are excluded. For a standalone plot or the numerical results, use the source result's export controls.

## Agent interface

Use `of_catalog` with `{"section":"map"}` for the style schema. Put the settings under `of_design.view.map`. The browser worker resolves them against the final projected columns. The original request travels with the frozen result and `of_results.summary.map` exposes the normalized settings. The agent can inspect and export the design without opening a window.

This example assumes a grid named `visibility` whose sampled value is elevation. The [tested command](output/Automation/report-map/design.json) uses the same field IDs.

```json
{
  "name": "of_design",
  "arguments": {
    "sources": [{"id":"source","request":{"id":"visibility"}}],
    "spec": {
      "version": 1,
      "select": [
        {"column":"latitude","as":"y","unit":"rad"},
        {"column":"longitude","as":"x","unit":"rad"},
        {"column":"heightKm","as":"z","unit":"m"},
        {"column":"visibility","as":"angle"}
      ],
      "sort": [{"column":"visibility","direction":"desc"}]
    },
    "view": {
      "name": "Global elevation",
      "map": {
        "latitude":"y", "longitude":"x", "height":"z", "value":"angle",
        "title":"Elevation", "unit":"deg", "digits":5,
        "range":"fixed", "minimum":-90, "maximum":90,
        "colors":["#ff9064","#ab6259","#263653","#239c9c","#90f5d4"],
        "shape":"auto", "globe":true
      }
    }
  }
}
```

## Interpretation and limits

- The spatial layer consumes [report transform](REPORT-TRANSFORMS.md) output IDs. Each site retains the absolute row offset after sorting and filtering. Missing or excluded values remain unavailable. The planar map hatches those sites and the 3D layer omits their markers. Missing coordinates, out-of-range coordinates, missing selected altitudes and missing clock times in Follow UTC mode are counted and omitted.
- Latitude and east longitude must have angular units. Longitudes accept −180° through 360° and wrap to the usual −180° to 180° interval. Use a geodetic altitude with compatible length units or select Ground. The globe uses WGS84 site locations and clips negative heights to its surface. Select `levelKm` to separate repeated coordinates at distinct heights.
- `auto` geometry reconstructs cell bounds only for complete centered world grids, regardless of row order. Other data uses point markers. Explicit `cells` applies the user-supplied `widthDeg` and `heightDeg` at every site. These spans control display only. They do not infer the sensor footprint, compute coverage or interpolate unsampled values. Overlapping observations may obscure one another. Filter or aggregate them as needed.
- `auto` range fits samples, `symmetric` centers the range on zero and `fixed` clamps at the requested limits. The scale is common across epochs. `clock:true` selects the nearest sampled epoch, with ties going to the earlier one. It does not propagate the result between samples.
- Data loads in pages of 1,024. Unlike a paged table, drawing all points costs memory proportional to the number of shown sites and GPU buffers. Changing colors or limits reuses loaded coordinates. Closing the map removes its 3D layer, preserving other Studio layers.

Run `node --test tests/report-map.test.mjs` and `node tests/report-map.browser.mjs`. The [Chrome evidence](output/Automation/report-map/verified.json) and [map screenshot](output/Automation/report-map/map.png) cover 2,592 sorted cells, coordinate and unit conversions, table selection, globe geometry and colors, style replay, invalid latitude rejection and reset.
