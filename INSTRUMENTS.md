# Instruments and relay chains

## Create a station link

1. In Studio, pick a spacecraft, then choose **Insert → Insert child**. Select **Transmitter**, choose the station in **Look toward** and specify the carrier, gain pattern and transmit power.
2. Insert a **Receiver** on the station. Point it at the same spacecraft, match the nominal carrier and set receiver gain and noise temperature. Under **Station horizon**, enter your own obstruction angles or choose **Build from local terrain**.
3. Choose **Insert → Relay chain**. Select the spacecraft as **From**, the station as **To** and choose **Radio**. Select the transmitter and receiver, set the bit rate and required Eb/N₀, then **Save & inspect**.
4. Click an interval start to seek. Choose **Weakest margin** to plot the limiting hop margin, **Delay** for the sum of simultaneous geometric light times or **Pin route** to compare a route with the overall service lane. Limit the report to that route’s intervals if only qualified values are wanted.
5. Use **Add relay** for intermediate spacecraft or stations, with one transmitter and receiver for each hop. Use **Add alternative route** to model parallel paths between the same endpoints. Higher routes have priority. Open **Routes & links** in the object browser to inspect individual hop gates and scalars. Editing the station mask, device or orbit updates live dependencies.

For geometry alone, choose **Geometric access**. Each hop can intersect an additional condition, such as a sensor’s visibility or a named access relationship. A radio hop automatically requires each device’s geometric, pointing, horizon and availability conditions.

## Orientation and measurements

A boresight law sets the primary direction. A Workbench vector may replace it. The projected reference direction defines +X, defaulting to local east at a station or LVLH along-track on a satellite. For velocity pointing, the default uses the local down axis. A parallel reference uses a deterministic perpendicular fallback. Mount tilt is measured away from +Z, with azimuth from +X toward +Y. Gimbal steering rotates toward the target by up to the requested angular limit. A zero limit locks the mount. Roll is about the resulting direction. The optional tracking rate uses the existing discrete inertial rate limiter. Reduce the integration step to assess sensitivity.

The selected device's 3D outline uses these same calculated axes, independent of the artistic spacecraft model. Inside the field appears cyan. Outside appears amber. The beam ends at the nearest of the target distance, range cap or ellipsoid. It represents the angular envelope and does not establish access. Use the device interval for all constraints. A rectangle or ellipse is defined on a tangent plane by horizontal and vertical half-angles. A custom field interpolates angular radii at successive azimuths with wraparound. This supports star-shaped profiles. Gaussian gain subtracts 12 times the squared ratio of off-axis angle to full 3 dB beamwidth, capped by the loss floor. Alternatively import relative dB values against angle, starting at 0°. Beyond the table's last sample the final value is held.

Terrain masks use the site's [local ETOPO tiles](build-relief.mjs), sampled at 1° bearings and 1 km intervals from 2 to 180 km on a 6,371.0088 km sphere. Source resolution is one arcminute, with 32 m height steps, and elevations below sea level clipped. The mask uses the higher of station height and interpolated surface and clamps obstruction below 0° to zero. Buildings, local obstructions, geoid conversion and refraction are excluded. Use measured horizon profiles when short-range visibility matters. Clear a generated profile before moving a station, then rebuild it. Manual profiles are fixed user inputs.

## Image a region with the actual instrument

Choose a spacecraft and use **Insert → Insert child → Sensor**. For a downward-looking survey, choose **Nadir surface point** without creating a fixed target. Select **Create coverage** on that sensor. You can also choose the sensor by name in a coverage definition. Studio selects its parent spacecraft and locks the required count to one. Choosing **Independent cone and pointing** restores the separate pointing controls for a generic coverage study. Try the [Tidewatch walkthrough](TIDEWATCH.md).

For example, set **Nadir** and **Rectangular**, with 3° half width, 16° vertical half-angle, automatic reference and no mount rotation or steering. X is along track and Y is cross track. The full field spans 6° along track and 32° across track. Use **Polygon grid** and **Refined events** for short imaging passes. Choose **Day** under **Target light** if the instrument requires surface sunlight. These settings do not imply useful imagery through clouds.

Coverage evaluates the same commanded axes and angular boundary used for the displayed beam. Each grid center supplies a viewing ray. The steering target stays fixed, so a tracking sensor does not continuously recenter on each grid point. The solver applies the device’s range, mask and availability plus the study's elevation, lighting and optional named station limits. A station-specific terrain profile applies only at its configured coordinates. A named availability condition or command must have independent Workbench inputs. Freeze a live result or Moon-dependent command before using it here.

Under **Analysis → Parameter study**, vary the camera’s own field angles or mounting parameters and select measures from the coverage definition. An old sweep that would replace the sensor, fleet or pointing cone is cleared when linking an instrument. Review the study summary before saving. Frozen reports include the relevant device inputs and steering target coordinates. Reopening the inputs restores the sensor and its original time reference.

The [sensor checks](tests/sensor-consistency.test.mjs) compare refined event boundaries against analytic equatorial crossings, exercise sampled and refined rectangular imagery and verify sensor edits, a three-angle study, timed availability, range limits, a separate coverage window and case promotion. The [browser check](tests/station-coverage.browser.mjs) creates the sensor in Studio, applies station limits and reopens the report after a replay.

## Model boundaries

The **Radio** setting assumes regenerative relays, matching nominal carrier and successful Doppler tracking, a constant bit rate and Eb/N₀ requirement per chain, and no interference. Ground hops may add zenith loss divided by the larger of 0.1 and sine of elevation. This is an approximate constant air-mass law. Choose [RF link · data or passive reception](RF-LAB.md) for a direct uplink, downlink or crosslink with reusable antennas, receiver hardware, interference and signal flight time. Use the [data downlink](DOWNLINK.md) and coverage delivery settings for scheduling.

All hop intervals must overlap. The minimum continuous service time applies to the union of routes, so uninterrupted handovers can qualify. The preferred *known available* route wins. Inspect the unknown-duration readout separately. The 3D chain display uses that prioritized path with the scenario event search step. Change the inspector search step to assess short contacts. A route can have up to six hops, with six routes per chain within the scenario calculation limit.

## Validation

Run `node --test tests/sensor-consistency.test.mjs`. A camera with 16° × 8° elliptical half-angles passes over the equator in a circular 600 km two-body orbit. A 24° forward tilt changes dwell at 0° longitude from 53.621 s to 67.911 s. At the midpoint the map switches visibility from 0° to 2° east. The visibility report and mapped dwell agree with an independent equatorial geometry calculation within 2 ms. On Node 22.15 or later the test reads the Three.js line buffer, comparing its boresight with the reported axis and checking both half-angles to 0.0002°. A separate check removes the direct route and verifies that only relay service remains.

Run `node --test tests/instrument-chain.test.mjs` and `node tests/instrument-chain.browser.mjs`. The first checks projection geometry, synthetic terrain, radio timing and gain, rebinding, connectivity and handovers. The browser test builds an elliptical gimbaled link in Aurora, generates a local terrain profile, checks service and opens the mobile route editor.
