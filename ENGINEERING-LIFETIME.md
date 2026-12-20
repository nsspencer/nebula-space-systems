# Mission lifetime, uncertainty and design choices

[Open Studio](http://127.0.0.1:4173/?mode=analysis) · [Projection model](public/engineering-lifetime.mjs) · [Tests](tests/engineering-lifetime.test.mjs) · [One-day verification](output/Meridian-Year/short/independent.json)

## Run a projection

1. In Mission engineering, select a spacecraft and choose **Run mission**. Enable **Operations → Conditions** for daily ground-service records. A long source mission with a complete year of weather and operations is preferable for a seasonal study. Confirm **Verification**, **Gates**, **Daily delivery** and the final disposition of every request before projecting.
2. Open **Program & life → Lifetime**. Use the current flight or **Load flight evidence…** to reuse a previously saved flight in a fresh window. Check the flight digest, duration and on-time percentage. Changing projection settings preserves the completed flight.
3. Enter the time horizon, sampling method, draw count, confidence, pass target, daily and monthly service targets and assumptions. **Project lifetime** runs the calculations in a local browser worker. The baseline retains one row per calendar month and each trial retains one summary. The projection avoids keeping a five-year telemetry trace in memory.
4. In **Results**, inspect the **Life** tables. Choose **Save projection** to preserve the settings, source manifest and all result tables. Use the normal table exporter for a subset. Keep the [flight evidence](output/Meridian-Year/short/flight.json) together with the scenario for reproducibility.
5. After selecting an option, apply its physical changes to the spacecraft, rerun the detailed mission and test it with a new independent seed. Verify power rails, clearances, deployed geometry, thermal limits, antenna visibility, impulse, mass, timing, contact windows, acquisition and operator capacity again. Projection variants leave the source scenario unchanged.

### What each table answers

| Report | Interpretation |
|---|---|
| Summary | Reference design's pass count, uncertainty interval, source and assumptions |
| Baseline | Monthly service and resource history with the original daily sequence repeated in time order, mean factors and no additional random failures. Ground events already present in the source remain. |
| Trials | Reference design draws including input factors, service statistics, minimum battery, dose, reserve, recoveries, permanent loss and failure reasons |
| Failures | Number of draws failing each check per design. A draw may fail several checks. |
| Designs | All enumerated options with the same random inputs, estimated lower-tail margins and added costs |
| Pareto | Options for which no other evaluated option improves a selected objective without degrading another |
| Sensitivity | Sobol first and total effects for the reference design and selected output. These are additional paired evaluations. |

## Interpreting service and reliability

The projection covers the requested years times 365.25, rounded to whole days. The day clock starts at the mission epoch. Each day belongs to the UTC calendar month of its start. For an exact calendar-day interpretation choose a midnight UTC epoch. A partial first or last month is included. The projection tests the monthly goal on **every populated month**, and the daily goal on **every populated day**. At each scale, all requests in the interval contribute to the denominator. Empty days add no requests. Zero requests over the full draw fail the service check.

Service uses a circular moving-block bootstrap. The worker draws starting days uniformly and copies consecutive days for **Block days** at a time, wrapping at the end. This preserves the observed service pattern inside a block, including unmet requests and local clusters of bad weather or station outages. Resampling can move a seasonal event to another month. Vary the block length to check sensitivity to this choice. With only the mission aggregate available, the report flags the missing daily history and repeats the aggregate. Such a run cannot establish daily reliability. When a source run includes a half-day, it retains its actual count and weight.

Additional hardware outages reduce the timely count in proportion to the fraction of each day lost. These are fractional expected counts under an assumption of uniform request placement within the day. Hardware availability counts the union of outage intervals once. The detailed mission remains necessary to resolve individual requests during a particular interruption. The projection leaves power, radiation and disposal as separate pass checks. It does not estimate a new packet sequence from depleted batteries.

A draw passes when there are requests, both service goals hold, battery stays above or at its configured reserve with positive health and no energy deficit, dose remains within the entered limit, disposal margin is nonnegative and there is no permanent equipment loss. These checks supplement the source mission's own engineering decision. A source gate failure still needs resolution. A dose rate of zero in both settings and source is marked **No dose input**. Any resulting pass is conditional on omitting that exposure.

### Sampling and sensitivity

- **Independent** uses keyed pseudorandom streams derived from SHA-256. Each draw receives separate input, service and hardware streams. Named part streams ensure common trials across designs. The first N draws are stable as the draw count increases. Use a separate seed for confirmation after selecting an architecture.
- **Latin hypercube** stratifies the six physical factors one draw per marginal stratum. These estimates are exploratory. The application leaves independent-binomial confidence bounds empty.
- Positive multipliers for load, solar generation, battery and array aging, annual dose, stationkeeping demand and component lifetime are lognormal with mean one and the specified coefficient of variation. Enter percent values for each sigma. **Load solar rho** is the signed correlation of the underlying Gaussian variables. Latin hypercube sampling reorders ranks with a Gaussian copula. Realized Pearson correlation of transformed multipliers differs from the latent correlation.
- The [two-sided Wilson interval](https://www.itl.nist.gov/div898/handbook/prc/section2/prc241.htm) uses all independent draws. The confidence goal compares its lower bound with **Required pass pct**. It measures Monte Carlo precision under the supplied model. Search across many candidates can bias the selected estimate. A held-out confirmation and independent evidence for the input distributions are necessary.
- **Run sensitivity** uses two independent input matrices and hybrid draws. The [Jansen estimators](https://rdrr.io/cran/sensobol/src/R/sobol_indices.R) use squared output differences over twice the pooled sample variance. Correlated power inputs form one group. Request resampling and equipment event histories are separate random inputs. First-order effects measure variance explained by an input alone. Total effects include interactions. With G groups and N pairs, the extra cost is N × (G + 2) projections. Increase N and repeat with another seed to check stability. Negative first-order values or values above one can occur through sampling noise. Constant output has undefined indices, shown as empty cells.

### Physical assumptions

| Subsystem | Calculation and boundaries |
|---|---|
| Lighting | A mean circular orbit at the reported initial altitude, J2 node regression, and the daily Sun direction give a cylindrical eclipse fraction. Disabling **Seasonal** retains the observed mean duty cycle. Apply this approximation to nearly circular Earth orbits. The detailed run uses a higher-resolution shadow model. |
| Solar array | Mean generated power per illuminated hour is recovered from the source. The projection removes the source's applied bulk degradation before applying linear exposure loss, surface loss and additional annual array loss through time. Area is proportional to power at unchanged efficiency and pose. |
| Battery | Served load is the source mean, including rail conversion loss. Charge and discharge efficiencies, initial state and health, calendar fade, equivalent full cycles and cycle fade come from the battery settings. The daily estimate accounts for eclipse discharge, daylight recovery and accumulating deficits. Peak currents, thermal-dependent aging, orbital load transients and switching between safe and nominal modes require the detailed plant. |
| Radiation | A positive **Annual dose krad** is an explicit shielded rate. Zero uses the mission's integrated shielded dose divided by its design years, or its configured shielded rate. Dose accumulates linearly and is screened against the environmental part limit. Detailed environment, particle transport, local shielding and device qualification remain separate. |
| Maneuvers | Rocket-equation capacity uses the source final wet mass, remaining propellant and specific impulse, including the effect of changed mass. Program life supplies the annual stationkeeping allocation, reserve and disposal maneuver. An already executed automatic stationkeeping arc is excluded from future annual charges. The **Continuation** choice uses the higher of the observed annualized control cost and the configured program allowance by default. Select either explicitly for sensitivity testing. Short runs can make annualized control cost unrepresentative. The program funding and disposal checks keep the configured design-life allocation separate from this forecast. Additional propellant must fit with positive ullage. Capacity is a screening result without a new thrust or trajectory solve. |
| Equipment | Exponential and Weibull models use each part's MTBF as the mean time to failure. For Weibull shape k the scale is MTBF divided by Γ(1 + 1/k). The recovery probability selects a fixed-duration recoverable interruption. Remaining failures use a cold spare if available, incurring switch delay. Exhaustion produces permanent loss. Each recovery or switch starts a new lifetime. Enter comma-separated component IDs for **Spare parts**. The count applies to each chosen ID. All installed components are treated as required. |
| Common failures | Independent Poisson events for common outages, radiation upsets and impacts use the configured rates. Common outages and upsets have separate recovery durations. Impacts are taken as permanent losses. **Disabled** suppresses new stochastic failures. The input daily service still includes its original outages. |

### Design options and cost

Enter additional battery capacity in Wh, array area in m² and propellant in kg. Comma-separated numbers form the Cartesian product with the reference design and the spare counts. **Spare options** are absolute counts, so entering `0,1` compares zero and one per named component. Existing battery and panel mass and purchase cost scale with their sizes. The model adds spare and fuel costs and the program's incremental launch cost per kg. The cost and mass columns are additions to the installed configuration. A reference with spares includes their cost. New development, integration, mounting, operations and ground-network prices require separate assessment. The source mission's **Ground summary** supplies its own lease and usage costs.

Edit **Pareto objectives** to select the numeric design columns and directions. For example, `+passPct,+p05DeliveryPct,-addedCostUsd,-addedMassKg` maximizes pass rate and fifth-percentile delivery while minimizing cost and added mass. Use `+lowerPct` for confidence-sensitive ranking of independent draws. Options lacking an objective value are unranked. A nondominated option can still miss a hard limit. Examine confidence and engineering feasibility before selecting it.

## Independent numerical checks

Run `node --test tests/engineering-lifetime.test.mjs` for the deterministic test suite. The tests exercise a source Meridian run, exact linear dose, eclipse energy balance, the rocket equation, weighted service counts, repeatability and correlated Latin strata. A 4,096-trial standby model is compared against analytic exponential reliability with zero and one spare. A single-driver experiment checks that the expected input dominates Sobol sensitivity.

Run `node validation/meridian-independent.browser.mjs` against the saved one-day GUI exports in [short](output/Meridian-Year/short/). The launcher loads local modules and files, then disconnects browser networking. Chromium replays the source mission with every integration step retained. The [independent checks](validation/meridian-independent.browser.mjs) run inside that browser.

- Independent look angles from satellite.js test each ground location against the full set of ECEF samples. Selected contacts must satisfy the masks and avoid outages. The study also reports per-station visibility duration using linearly interpolated crossings. This checks geometry conditional on the supplied trajectory. Orbital propagation needs its own reference.
- Rays from an independently sampled finite solar disk using DE440 intersect an oblate WGS84 ellipsoid directly. The check compares the blocked fraction with the production shadow implementation. A second integration refines transitions inside samples with cubic Hermite interpolation, revealing timing discretization.
- Device powers are divided by individual rail efficiencies and summed. Battery voltage, current and resistance reconstruct chemical energy flow, including conversion losses and capacity clipping. Independent thrust integration checks total impulse and propellant use.
- The GUI product and transfer ledgers reconstruct each recorder state, compression, expiration, travel delay, ground processing and receipt. Every issued request remains in the denominator.

The [saved one-day report](output/Meridian-Year/short/independent.json) includes all comparisons, tolerances and the flight manifest. Its checks apply to that fixture. The report does not establish independent verification of all orbital, hardware, failure-distribution or environmental assumptions.

### One-day replay results

The 15 December 2026 UTC case includes 24 hours of request generation and 40 minutes for final deadlines. All 9,120 integration intervals were retained. The references checked 3,686 selected terminal samples, 16 eclipse entries, 127 issued requests and 147 transfer records. Independent receipt accounting found 107 timely products.

| Quantity | Result |
|---|---:|
| Maximum difference in selected station elevation | 4.94 × 10⁻⁹° |
| Geometric contact with any site | 43,452.196 s |
| Duration with a selected available terminal | 35,554.674 s |
| Production equivalent eclipse duration | 33,396.537 s |
| Ray integration at the same sample epochs | 33,396.567 s |
| Refined transition integration | 33,387.915 s |
| Electrical energy balance residual, absolute | 6.40 × 10⁻¹³ Wh |
| Largest absolute recorder discrepancy | 9.77 × 10⁻¹⁵ MB |

The equivalent eclipse duration integrates the fraction of the solar disk blocked. The production model and ray method differed by about 0.030 s at the same sample epochs. Refining within the steps at shadow transitions changed the production total by 8.623 s, about 0.026%. The refined estimate uses interpolation through the same spacecraft states. It exposes the effect of time resolution.

Use `node validation/meridian-independent.browser.mjs short edge` after the Chrome check to write an independent [Edge report](output/Meridian-Year/short/independent-edge.json) and a [paired browser comparison](output/Meridian-Year/short/browser-comparison.json). Each browser first has to meet the absolute tolerance for the test. The paired difference must also meet that same tolerance. The local runs with Chrome 159.0.8154.107 and Edge 159.0.4402.55 passed all 55 checks and agreed exactly on all 55 compared values. Both are Chromium-based and ran on one Windows host. This check leaves other browser engines and hardware untested.
