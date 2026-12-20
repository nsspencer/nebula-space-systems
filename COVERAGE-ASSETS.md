# Combining coverage assets

In Studio, select **Coverage → Insert coverage definition** or edit an existing definition. In **Coverage assets**, choose **Combine sensors, spacecraft, groups or chains…**. Switching from an individual camera brings it into the new list. Use **Add** to select more. The scope at the top still controls locations and time.

## Building a requirement

- Choose **Sensors** to count each mounted camera separately. An independent cone or a chain endpoint also counts as one asset.
- Choose **Spacecraft** for vehicle diversity. Two simultaneously active cameras on the same bus count once. The two cameras still retain their own field, orientation, commanded target, range, availability and lighting tests.
- Set **Required count** to 1 for any contact, 2 for two-of-N, or the full distinct count for simultaneous access. Check **Required** on a row to insist on that specific camera, cone or service. A sibling on the same bus cannot substitute for a required camera.
- A group normally contributes its individual members. **Count group as one** collapses it into a single contributor. A required group needs at least one of its members in contact. Choose each camera separately and mark each required if all must participate.
- Repeated references to the same instrument never add extra votes. A spacecraft in a collapsed group uses that group's vote across all its cameras in spacecraft mode. Two collapsed groups cannot claim the same vote.
- A saved relay chain uses its first spacecraft endpoint, or the last if the first is a station. The independent cone must see the location during a qualified service window. A camera or cone can instead require an endpoint-compatible chain via its own selector. Service includes simultaneous legs, route alternatives and any minimum duration. A chain with stations at both ends has no unambiguous viewing spacecraft.

Example: insert two cameras on the first vehicle and one on the second. Select all three, choose **Sensors**, set **Required count** to 2 and mark the second vehicle's camera **Required**. A pair from the first vehicle alone cannot qualify. Clearing **Required** admits that pair in sensor mode. Changing to **Spacecraft** excludes it again.

## Inspecting a result

Insert a map, select a cell and open **Contacts**. A table's location button opens the same inspector. Seek to an entry or exit or scrub the timeline to see the count, any missing required selection, and the first failed stage for each camera. Entry is inclusive and exit is exclusive. **Peak simultaneous** measures the largest number of distinct active votes, even if a required member is missing. The combined contact intervals, time coverage and gaps apply all requirements.

Point and grid studies run in the browser. Sampled grids test geometry at bin midpoints. Refined grids and named targets refine event boundaries inside 10-second brackets. Test shorter steps or compare resolutions for fast-moving fields. The [work estimate](COVERAGE-SCALE.md) counts expanded members. Up to 256 assets can participate after expansion. Spatial fields inherit these rules when **Inherit** or **Extend** is active. A spacecraft scalar is reduced once per eligible vehicle.

A frozen report stores the relevant camera nodes, group membership, relay dependencies, station limits, steering references, and the original command time domain. Reopening the saved inputs restores those dependencies. The live definition follows edits to instruments and groups. Use **Analysis → Parameter study** to vary an instrument's own controls.

## Validation

- [Numerical tests](tests/coverage-assets.test.mjs) evaluate three distinct fields on two equatorial vehicles. An analytic circular-orbit solution using the WGS84 equatorial radius predicts individual and combined entry and exit times within 2 ms for this fixture. Further checks cover group voting, mixed pointing, sampled versus refined grids, unavailable service, spatial inheritance, overrides and frozen report checks.
- [Browser test](tests/coverage-assets.browser.mjs) inserts three cameras in Studio, switches counting modes, checks invalid counts, seeks both ends of a contact in the table inspector, reruns a frozen report and reopens its settings.

These tests measure consistency and the simple analytic case. They do not establish general agreement with STK or observed instrument telemetry.
