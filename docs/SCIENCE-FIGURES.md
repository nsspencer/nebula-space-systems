# Linked scientific figures

Open **Custom Analysis → Results**, choose a retained run or saved dataset, then select **Scientific plots**. The **Figures** tab also opens directly. It reads frozen values from the project. Plotting, changing a palette and moving between slices leave calculations and approvals alone.

## Inspect a result

1. Select a source and output. Choose the plot type, fields and palette. Use **Scale and publication size** to set fixed color limits across slices and choose export dimensions.
2. For multidimensional arrays select a slice dimension and use **Previous slice**, **Next slice** or **Play slices**. The displayed time comes from the data. Playback steps through available coordinates every 750 ms while the page is visible. It makes no estimate between observations.
3. Choose **Add linked plot** for another view of the same data. Click a mark, or enter the zero-based **Selected row**. Each plot highlights that original row wherever available. A histogram click picks the first original row in the closest occupied bin. **Clear selection** removes the highlights.
4. Use **Save style** on each plot you want to keep. A style belongs to a dataset ID or analysis/output pair, so later runs can use the same layout. The primary plot controls the shared slice and row at reopen. Row numbers are indices within the source, not stable object identifiers. Reset a selection after changing ordering. **Forget saved style** removes it from the project.
5. Download **Save SVG** for vector publication or **Save PNG** for a raster image. Titles, units, colors and selection match the preview. Both exports run locally. No plotting server, extra fonts, online service or Python package is needed.

The existing dashboard, chart designer, 2D map and 3D Earth views remain available from Results. The new surface is an analytical projection in data coordinates. Use the Earth views for geospatial context.

## Plot definitions

| Plot | Inputs | Interpretation |
| --- | --- | --- |
| Filled contours | Numeric X, Y and Z | Rectilinear grid. Sorted X and Y coordinates may be nonuniform. Each complete cell splits into four triangles at the mean center value. Band edges are linearly interpolated within triangles. Missing corners leave gaps. |
| Projected surface | Numeric X, Y and Z | Drag to rotate or set azimuth and elevation. Orthographic projection normalizes the three axes independently. Faces are depth sorted by center, with mean Z color. Steep faces can overlap under this approximate projection. |
| Vector field | X, Y, U, V | Components need matching units and frames. Arrow direction is in screen X/Y components, with positive V upward. Length scales to the largest magnitude in the slice. Dots indicate valid zero vectors. Magnitude drives color unless another column is chosen. |
| Covariance ellipse | Paired X and Y, optional color | Unbiased sample covariance with denominator n − 1. The mean and ellipse at the specified number of standard deviations are shown with Pearson correlation when defined. This is a descriptive ellipse. A confidence region requires separate distributional assumptions. |
| Histogram | X, optional bin count | Equal width over the observed range. Intervals include the left edge and the last interval also includes the right edge. The automatic count uses the square root of sample count subject to available plot width. |

Coordinates may be numeric columns or row-major dimension axes. X and Y also accept UTC time. The last two spatial dimensions default to Y then X. For arrays with at least three dimensions, the leading dimension defaults to the slice selector. Additional varying dimensions must be filtered or transformed if a cell would otherwise have several values. A missing or excluded required field omits that row from a calculation. A valid zero remains valid. The renderer never infers a longitude, latitude, clock or physical unit from an array shape. Without coordinate values the corresponding axis uses index positions.

## MCP and SDK

The same renderer runs through `of_custom`. For an array dataset named `thermal` with a `temperature` column and `time`, `north` and `east` axes, a request for the second time sample could be

```json
{
  "mode": "figure",
  "id": "thermal",
  "includeAxes": true,
  "figure": {
    "kind": "surface",
    "sliceBy": "time",
    "slice": 1,
    "x": "east",
    "y": "north",
    "z": "temperature",
    "title": "Panel temperature",
    "palette": "thermal",
    "min": 265,
    "max": 320,
    "azimuth": 40,
    "elevation": 28,
    "width": 1440,
    "height": 900
  }
}
```

- For retained output use `runId` and `output` in place of `id`. Provide `includeAxes: true` to read actual coordinate vectors. Use `columns` to restrict measurement columns.
- Default response contains inline SVG. Use `dataOnly: true` for the masked plotting values or `format: "svg"` or `"png"` for an export descriptor via `of_transfer` with export permission.
- Valid kinds are `contour`, `surface`, `vector`, `covariance`, `distribution`. Extra settings include `u`, `v`, `color`, `levels`, `sigma`, `bins`, `selection`. Palettes are `viridis`, `thermal`, `diverging`, `ocean`. Slice and selection indices are zero based. Use `sliceBy: null` to combine all slices when appropriate.
- For persistence, preview `mode: "style"` with a figure and an ID such as `figure/dataset/thermal` or `figure/ANALYSIS/OUTPUT`. Append `/2`, `/3` and so on for linked styles. Commit with the reviewed revision and write permission. Send `figure: null` on the same style ID to forget it.
- In a live Follow session, `{"mode":"show","tab":"Figures","datasetId":"thermal"}` navigates Studio to that exact dataset. For an analysis result use `runId` and optional `output`. Operator drafts are preserved.

The renderer accounts for rows, cells and generated SVG. Studio divides a 32 MiB geometry allowance across visible linked plots. The minimum layout is 480 × 340 pixels. The publication frame allows up to 16,777,216 pixels, or 64 MiB of raw RGBA. Smaller device limits may further constrain file export. When a plot exceeds the geometry allowance, close extra plots, filter the input, reduce levels or prepare a smaller view. The renderer refuses oversized geometry rather than silently dropping observations.
