# Geographic objects and frames

In an analysis scenario choose **Insert → Insert object**. Choose **Moving route**, **Area target**, **Line target** or **Time-varying volume**. The initial coordinates are editable examples over the scenario window. Use **Properties → Position** to replace them. All four share the location interface for selection, duplication, dependencies, marker graphics, saved scenarios and undo.

| Object | Coordinates | Analysis use |
| --- | --- | --- |
| Moving route | One UTC timestamp, longitude, latitude and ellipsoid height in km per line | Time-dependent observer, camera target, receiving terminal, access endpoint or spatial condition input |
| Area target | At least three longitude, latitude pairs | Boundary for coverage grids, inclusion test or a center for point access |
| Line target | Ordered longitude, latitude pairs | Corridor test with an adjustable buffer |
| Time-varying volume | Area boundary and ordered UTC, lower km, upper km rows | Conditions on both horizontal position and ellipsoid height |

## Use a route and region together

1. Insert the route and area. On a spacecraft insert a sensor, choose the route as target and use target tracking. Include the route as a named target for coverage. Use **Access** to compare the independent geometry.
2. In a coverage definition select **Polygon grid** and choose the area under **Boundary source**. The coordinates follow that object. Select **Manual coordinates** to make them independent. For area-only statistics, exclude unrelated named targets from the collection task list.
3. Use the **Inside area, line corridor or volume** condition with the area and route. Combine it with access and camera availability. Use the result for report sampling or an interval. The **Region margin** provider is positive inside, with km relative to the boundary. For a line the value is minus the distance, so a positive buffer gives a corridor.
4. Report **Location latitude**, **Location longitude**, **Location height**, range rate or elevation. The reference coordinates in the property list are fixed. The location channels follow motion. Profiles do not extrapolate past waypoints. The main map and 3D scene draw the path, and camera following uses the same interpolated positions.

Waypoints use the short great-circle arc between geodetic directions, linear ellipsoid height and a segment derivative for velocity. Coordinates use WGS84. Motion can turn abruptly at a waypoint. This is prescribed motion, without aerodynamic, road or maritime dynamics. Area and line access and pointing use the normalized average vertex direction. For exact membership of the modeled footprint use a region condition or a grid. Edges are straight in unwrapped geographic coordinates. Distance to the edge uses a local tangent-plane approximation. Split large, polar and self-intersecting shapes before using a buffer. Volume heights interpolate linearly, with missing data outside the supplied knots.

## A moving civil relay

Select **Insert → Insert object → Moving route**. Enter UTC, longitude, latitude and ellipsoid height in km at each waypoint. Open **Platform attitude, antenna mount & data gaps** to supply the optional history and unavailable intervals. Edit the same information under **Properties → Position**. The platform is unavailable over every half-open gap [start, end). Neither a stationary endpoint nor a line through the gap substitutes for a missing position.

The heading is clockwise from true north, pitch is positive nose up and roll is positive right side down. Inputs in degrees follow intrinsic yaw, pitch, roll. Heading and roll interpolate along the shorter angle, pitch linearly. One row specifies an orientation held over the route. With multiple rows the body frame is missing outside their span. No rows gives a level north-facing platform. Workbench offers **Platform · forward / right / down** for vector calculations. Attitude and mounted devices follow prescribed motion. No prediction of sea state, aerodynamics or steering is implied.

1. Mount a local RF antenna on the route. Zero tilt points up from the deck, and azimuth runs from forward to right. The shared terminal phase centre is in metres forward, right and up. All antennas on that platform use that offset. **RF link** accounts for its position and velocity and uses body angles for the antenna pattern. Obstructions and elevation use the local geographic frame. A transmit-time downlink shifts the time of a receive-side gap by the signal flight time.
2. In mission engineering assign the route as a station or beacon. The radio geometry follows its moving phase centre and includes its contribution to relative velocity. Static archived terrain and weather cannot be attached to a moving station. Engineering retains its own simplified service model. A separate RF link is required for directional gain and waveform studies.
3. Geometric access and named coverage refer to the route origin. Supply this point to Workbench **Geometric access** and run a parameter study on minimum elevation. Missing intervals count against the study's minimum valid data. In the 1,800 s example below the 1.75 s gap leaves 99.9028% available. A 99.9% threshold permits comparison, while the default 100% rejects partial data. The 5° mask yields 1,798.25 s of access and 80° yields zero.
4. In PNT, Studio attitude uses right, forward and deck-up axes for a route with supplied attitude. The PNT receiver retains its separate offset and mounting configuration. Use a continuous valid interval for solvers requiring a complete receiver history.

Scripts use `normalizeGeometry({kind:'route',vertices,attitude,gaps,mountM})` from `public/geography.mjs`. Waypoints are [longitude, latitude, km, UTC ms]. Attitudes are [UTC ms, heading, pitch, roll] and gaps are [start ms, end ms]. `movingStation(point,utcMs,library,true)` supplies mounted Earth-fixed position in km, velocity in km/s, local geodetic site and forward/right/down axes. Omit the final argument for the route origin.

The [browser exercise](tests/moving-platform.browser.mjs) builds a GEO relay, a dateline-crossing research ship with a deck horn, a 2.2 GHz link and an engineering study from scratch. [Regression tests](tests/moving-platform.test.mjs) exercise the same route including a sub-step gap and the mask trade. Against [Orekit WGS84 and SciPy rotations](validation/mobile-platform-orekit.py) eight independent sample epochs agreed within 2.71 × 10⁻⁹ m per position component, 2.62 × 10⁻⁸ m/s per velocity component and 9.08 × 10⁻¹⁶ per axis component. The numerical thresholds were 10⁻⁵ m, 10⁻⁵ m/s and 10⁻¹⁰ respectively. These are implementation residuals for prescribed positions and orientations. Real vehicle accuracy depends on the input trajectory, mounting survey, sample rate and attitude history. See `output/Moving-platform/evidence.json` and `regression.txt`.

## Environmental validity

Under **Properties → Environment**, enter a source, UTC interval, and either terrain height over the ellipsoid or cloud fraction. The corresponding providers return a value on the half-open interval only. Use them in expressions and conditions. Terrain height, observer height and the local horizon mask serve separate purposes. The supplied height alone does not block a radio link. Missing environmental data remains missing even if a live weather texture is visible. For time histories use imported observations with time validity or the radio editor's weather table.

## Reference frames and other bodies

In the calculation builder under **Vectors**, create a **Named coordinate system** from a primary +Z vector, an +X reference direction and a roll offset. An invalid or parallel pair gives no frame. Use **Named axis** to extract X, Y or Z and **Resolve in named system** for scalar components. A change to the original system propagates through the graph.

**Central body position** gives Earth-relative geometric positions for the Sun, Moon and planets in TEME. **Two-body orbit about another body** takes elliptical J2000 equatorial elements and an epoch offset from the scenario epoch. The gravitational parameters come from the bundled Astronomy Engine. Choose central-body or Earth origin. Retain the origin when comparing position vectors. The resulting Workbench vectors feed geometry, reports and plots. The main physical globe and native spacecraft coverage still use Earth. The calculation does not simulate a planetary surface, frame rotation, local terrain, perturbations or a transfer between spheres of influence.

[Model tests](tests/geography.test.mjs) cover the dateline, a changing volume, missing weather, range rate, a moving camera target, area edits, access edges, a lunar orbit closure check and a reusable frame. [Browser checks](tests/geography.browser.mjs) create all four geographic objects and verify that a linked boundary, environmental inputs and adaptive link budget persist in the editor.
