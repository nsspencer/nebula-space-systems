# Ground service and station engineering

[Annual weather and terrain archive](output/Meridian-Year/weather/README.md) · [Terminal test cases](tests/engineering-terminals.test.mjs) · [Service checks](tests/engineering-ground.test.mjs)

## Set up a case

1. Select the spacecraft and open **Mission engineering → Operations → Conditions**. Import [ground-data-terrain.json](output/Meridian-Year/weather/ground-data-terrain.json) to load the 22 candidates. Importing replaces the station list. For your own stations, create or edit the entries under **Operations → Stations**. Use **Configure outages** to create a conditions block without importing an archive.
2. Keep conditions enabled. Turn hourly weather on when using an archive with the matching station IDs and positions. Choose **Select stations** to restrict the active set. Listed IDs take precedence over the numeric count. An empty ID list with count zero includes all entries.
3. Enter terrain, RF, competition, maintenance and pricing assumptions. A loadable station archive may include the per-site values below. Review the actual terminal agreements and frequency allocations before treating a host as feasible.
4. Under **Network**, specify nominal spacecraft downlink rate, protocol efficiency, setup time and processing latency. With hourly weather, set fixed weather loss to zero unless another independent loss is intended. With slant-range adaptation, turn off the optional sinusoidal elevation multiplier unless it represents an additional documented effect.
5. Use **Run mission** and inspect **Station usage**, **Station outages**, **Ground summary**, **Products** and **Daily delivery**. Use **Compare designs** for station subsets, pricing and policy changes.

## Station inputs

| Entry | Meaning |
|---|---|
| Mask deg | Constant minimum geometric elevation |
| Horizon | Optional azimuth and minimum elevation pairs in degrees, for example `0:6,90:8,180:6,270:9`. Azimuth increases clockwise from north. The last sector connects back to the first. |
| Terrain antenna M | Assumed antenna phase center above the local DEM, default 8 m. This is separate from the station's geodetic height. |
| Min GHz, Max GHz | Inclusive lower and upper receiver limits. Zero disables that bound. The spacecraft carrier must fit. |
| Slew deg per S | Maximum acquisition speed from zenith at the start of each uninterrupted eligible interval. Zero permits immediate pointing. |
| Track deg per S | Maximum line-of-sight angular speed. Zero removes the limit. |
| Peak Mbps | Local rate cap before efficiency and adaptation. Zero uses the spacecraft value. |
| Reference margin Db, Reference range Km | Calibrated full-rate margin at the specified range. The default 6 dB at 1,000 km is an example. |
| Wind protected | Allows wind stow exemption for a protected terminal. Rain attenuation still applies. |
| Bookings | Intervals occupied by other customers in seconds after mission start, e.g. `120-260,1800-2050`. Intervals include the start and exclude the end. |
| Region | Shared risk group. Any sites with the same nonempty text experience the same regional failures. It can represent a shared network provider. |
| Extra lease USD per day, Extra usage USD per min | Site-specific increments above the network-wide rates. |

## How contacts are screened

The static mask, entered horizon and optional terrain profile apply together. The highest of the three limits governs. Terrain sampling is coarse and does not include a surveyed obstruction map or Fresnel clearance. Use the entered horizon for measured exclusions. See the [sampling details](output/Meridian-Year/weather/README.md).

Angular speed is the transverse Earth-fixed relative velocity divided by slant range. Slew starts when the site becomes available. After each interruption the acquisition model starts at zenith. It reevaluates the moving target's zenith distance while slewing and hands off to the tracking constraint once acquired. Network setup time applies after a link is selected. The model assumes independent terminals can prepare for an upcoming pass. It does not resolve servo accelerations, cable wrap, prior pointing history, keyholes, or a second spacecraft physically moving the same mount during acquisition.

Enable **Adaptive link** to select full, half or quarter rate. Clear margin at range R equals the reference margin plus 20 log10(reference range / R). Subtract modeled rain loss, then allow the highest relative rate f for which margin is at least 10 log10(f) dB. Below the quarter-rate threshold the link closes. The configured fade and wind limits still apply. An available station with greater effective rate wins and ties go to the higher elevation. With adaptation disabled, the highest usable station wins and continuous rain attenuation scales throughput. These are illustrative modem rules. The operational reference margin must come from an independent RF budget or measurements. No coding performance, antenna pattern or polarization mismatch is inferred from the station name.

The rain model uses circular polarization, hourly liquid rain and [ITU-R P.838-3](https://www.itu.int/rec/R-REC-P.838) specific attenuation through a uniform layer. The path is limited by range and the slant depth with a minimum elevation of 1° in the layer approximation. The fixed atmospheric layer and hourly series leave substantial uncertainty for short heavy showers.

## Availability, weather and cost

- A fixed **Outage seed** makes failures reproducible per station and risk group. Three distinct streams drive scheduled maintenance, independent failures and regional failures. Repairs and operating durations are independent exponential draws. A regional event applies to every active member at the same time. A zero mean uptime or repair value disables the associated failure process. Turning outages off leaves explicit bookings and competing demand active.
- **Competing pct** is the probability that a terminal's service slot belongs to another customer, independent across stations. **Slot minutes** sets the block length. Slot assignment uses the station ID, outage seed and slot index. The same station sees the same assignments when other alternatives are added. Enter negotiated conflicts as bookings or contact faults instead. Shared mission fleet arbitration is a separate policy.
- **Repeat hours** defaults to zero, requiring the archive to cover the entire run. A positive integer cycles the first chosen number of hours. The offset selects the initial phase of that cycle. For example, 8,760 hours repeats a non-leap year and excludes the extra hour for final delivery deadlines. Replaying weather does not provide independent seasons.
- **Ground cost USD** sums the prorated lease on every active site for the full elapsed interval, including the final deadline tail, plus the usage tariff for each minute with an active downlink transmitter. Transmitter time can include idle capacity. This differs from per-byte or per-pass billing. Lease and usage values default to zero until priced. In a fleet analysis these are per-run service costs. Do not sum duplicate site leases across spacecraft.
- The network summary partitions geometric access into available, outage-blocked, competing-customer-blocked, terminal-blocked and weather-blocked seconds. It classifies each interval once by the last gate any visible terminal reached. Per-site overlaps may coincide and should not be added together to estimate network loss. **Regional outages** counts group events. **Station outages** counts affected-site intervals. Weather capacity loss in MB describes derating during active transmission, excluding closed passes.
- Ground work, including mask construction, outage generation, selection and rate/cost calculations, runs on the client. An offline station archive suffices. Archived scenarios using the original conditions schema retain their old result columns until the new controls are used.

## Screen a smaller ground network

For one spacecraft with direct downlinks, enable **Operations → Conditions → Screen network** before running the mission. Leave relay throughput at zero and disable fleet service. Each transmitter-on interval stores concurrent station offers observed at the full solver cadence. Plot thinning has no effect. The extra memory scales with the number of transmitting intervals and simultaneously eligible hosts.

1. Look at **Station influence**. The loss for a single removal counts timely products whose original transmissions could no longer be supported. A product split between two stations can rely on both. Adding these station losses double counts shared products.
2. Inspect **Host alternatives** to see which other stations could have served a given episode. The test keeps original transfer times. It groups radio intervals with less than one setup interval between them. A substitute needs continuous availability from the start of setup through the full episode. It must handle the sum of the recorded bytes in each interval. The replacement's propagation delay plus processing must also preserve each timely receipt deadline.
3. Read **Network subsets** from the full network down to one host. At each step the browser removes one station to preserve the most timely products, breaking ties by worst day, worst calendar month, lower tariff, then fewer uncovered episodes. The retained fraction uses every original request. The screen counts lost products once, including when several fragments fail. The original host is preferred if retained. Otherwise the cheapest eligible substitute serves the episode. Ground cost includes leases through the final deadline tail and usage for covered radio episodes. Lost episodes incur no usage fees.
4. Copy a row's **Include IDs** into **Operations → Conditions** or a trade alternative for `operations.conditions.includeIds`. Rerun the complete design and examine the resulting checks, delivery ledger and costs.

The screen deliberately fixes observation times, processing, radio intervals, power, timing and orbital state. It cannot move a transmission to an unused contact, create new observations or predict new scheduling conflicts. Replanning may improve or worsen a candidate's actual service. The nested sequence is a greedy shortlist. It does not prove that the lowest-cost feasible design was found. A schedule with drops can look inexpensive because its lost transmissions have no usage cost.

The [30-day terrain-enabled replay](output/Meridian-Year/screen/scenario.json) uses the saved reserved-service design and the [archived weather and terrain](output/Meridian-Year/weather/README.md). Its [station influence](output/Meridian-Year/screen/stationInfluence.json), [candidate subsets](output/Meridian-Year/screen/subsets.json) and [episode alternatives](output/Meridian-Year/screen/hostAlternatives.json) can be regenerated with `node validation/meridian-year-screen.browser.mjs`. The launcher disconnects the browser before propagation and subset evaluation. The [regression suite](tests/engineering-network-screen.test.mjs) checks acquisition continuity, aggregate throughput, receipt deadlines, split products, sparse checkpoint recovery and equality with screening disabled.
