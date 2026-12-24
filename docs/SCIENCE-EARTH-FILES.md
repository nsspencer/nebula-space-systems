# Earth-science files in Studio

Use HDF5 or NetCDF to move numerical results between Studio and other tools. The browser worker reads the supplied bytes locally. HDF5 loads the bundled [h5wasm browser build](https://github.com/usnistgov/h5wasm) on first use. The classic NetCDF implementation follows the [Unidata CDF-1 and CDF-2 specification](https://docs.unidata.ucar.edu/netcdf-c/current/file_format_specifications.html). The two formats have distinct file signatures.

## Import a measured field

1. Choose **NetCDF** for CDF-1 or CDF-2 files with fixed dimensions, or **HDF5** for a root dataset. Choose the variable by root ID, for example `wind`. A single eligible variable can be selected automatically. A file carrying Studio's own schema can restore all of its columns together.
2. Check the returned shape, unit and quality. Conventional numeric `_FillValue` and `missing_value` sentinels and NaNs become missing before unpacking with `scale_factor` and `add_offset`. Zero remains valid unless explicitly marked. HDF5 imports with unsafe 64-bit integers fail rather than round.
3. For NetCDF grids use matching one-dimensional coordinate variables such as `time(time)`, `lat(lat)` and `lon(lon)`. Coordinate units such as `degrees_north` and `degrees_east` map to degrees. Ordinary Gregorian UTC coordinate units such as `hours since 2025-11-15 00:00:00 UTC` become UTC milliseconds. Recognized linear durations are milliseconds, seconds, minutes, hours and days. Supply a UTC origin or an origin with zero offset. Convert non-Gregorian time scales separately.
4. Verify coordinate direction, time system and units before combining results. Numeric dimensions without coordinate values keep their dimension names. A third-party HDF5 dataset without the Studio schema supplies array shape and available units, with no inferred attached dimension scales. A standalone variable keeps its original units, even when its label resembles a clock.

## Explore time on the same 2D and 3D Earth

On a retained grid, open **Results → Charts, maps & exports → Run design → Map**. Choose the color field, check the geodetic and UTC columns and enable **2D / 3D layer**. The report map and globe use the same sampled values and color range.

- **Follow UTC** follows the scenario timeline. **Pin UTC** freezes inspection at a chosen instant. Previous sample and Next sample step through the observed times. With both modes off the map shows all rows.
- **Nearest sample** chooses the closer time, preferring the earlier one on ties. **Hold previous** only uses observations at or before the chosen time. A maximum gap limits the age of the selected observation.
- **Linear at fixed locations** interpolates each unique latitude, longitude and height between adjacent epochs. The maximum gap now limits the entire interval. Excluded or missing values, duplicate sites, absent locations and changing positions stay uncolored. Exact epochs use their own masks. Nothing is extrapolated past either endpoint. Select a blended sample for its earlier and later source rows.
- The scale fits all frames unless a fixed or symmetric range is chosen. The interactive globe reuses GPU geometry when locations match. Time sampling leaves stored analyses and exported rows unchanged.

For MCP, supply the settings in `of_design` under `view.map`, or use the same sampling fields in a geographic camera panel. A live report page can only interpolate from rows present on that page. For larger time series use Report Designer, which reads all pages. This example follows UTC with a one-hour bracket limit.

```json
{
  "latitude": "lat",
  "longitude": "lon",
  "value": "wind",
  "time": "time",
  "clock": true,
  "interpolation": "linear",
  "gapSeconds": 3600
}
```

To freeze the map, replace `"clock": true` with `"atMs": 1763166600000`. Values of `interpolation` are `nearest`, `previous` and `linear`. Test coverage includes reordered pages, date-line coordinates, ambiguity and changing masks in `tests/report-map.test.mjs`, plus guarded MCP, Studio and timeline interactions in `tests/science-map.browser.mjs`.

## Share a result

Choose the desired numeric, boolean and time columns. Include axes only when collaborators may see their coordinates. Review the export disclosure. The Studio worker replaces excluded and missing measurements with null before encoding, retaining the reason flags. Axis labels, selected times, units and frames may disclose locations or mission information.

Each column is a row-major float64 variable with the declared shape. UTC uses milliseconds since the Unix epoch. Boolean values use 0 and 1. A companion signed byte array named `nebula_q_0`, `nebula_q_1` and so on stores 0 for valid, 1 for missing and 2 for excluded. The data variable's `ancillary_variables` identifies its mask. Null writes as NaN. Numeric coordinate vectors are also exported as named variables. The `nebula_schema` variable in HDF5 or global attribute in NetCDF holds UTF-8 JSON for the typed table, axes, clocks and array layout. This metadata enables Studio round trips. Other readers can read the ordinary numeric variables directly.

## Boundaries and checks

- Use root IDs of 1–256 ASCII letters, digits, underscores, periods or hyphens. Start with a letter, digit or underscore. Paths, repeated periods, protected object keys and schema or mask name collisions are rejected. HDF5 rejects root links, virtual arrays and external file opens. Its temporary memory filesystem permits only the current file and is cleaned up after each operation.
- Select real numeric data. Text columns, nested compound values, complex numbers, packed unsigned reinterpretation and empty dimensions require preprocessing or another format. HDF5 supports ordinary integer and floating arrays with built-in filters. NetCDF writes CDF-1. CDF-5, NetCDF-4 conventions, unlimited record dimensions, curvilinear coordinates, default undeclared fill codes and arbitrary CF metadata are outside this profile. Supply explicit missing-value attributes for third-party files.
- Both paths check the requested working allowance against bytes and projected expanded data before constructing rows. HDF5 also budgets for typed copies and chunk expansion. Estimates cover data allocations, while the surrounding worker reservation and timeout cover runtime overhead. This is an in-memory operation with cancellation through worker termination. Choose fewer variables or subset an oversized source before import.
- Run `node --max-old-space-size=160 --test --test-concurrency=1 tests/science-earth-files.test.mjs`. Ten checks passed locally, including independent h5py and SciPy reads and writes, gzip input, CDF-2 offsets, UTC coordinate conversion, redaction, invalid masks, unsafe file references and oversized declared shapes. The independent Python checks skip when those optional validation tools are unavailable.
