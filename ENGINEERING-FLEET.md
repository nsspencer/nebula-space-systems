# Shared terminal planning

Open the integrated Meridian mission and choose **Fleet → Settings → Enabled**. The primary spacecraft is already included. In **Members**, select Meridian 02 or leave **Next spacecraft** to use the next unassigned record. Each enabled row adds one distinct vehicle. Choose **Run mission**, then inspect the **Fleet** tables in Results.

## Coupled direct stations

[Open the network study](http://127.0.0.1:4173/?studio=meridian-network). Select **Fleet → Settings → Coupled** for shared decisions on the allocation clock. Every vehicle submits its demand before any vehicle advances to the next boundary. A grant affects pointing, radio power, onboard storage and clock history. The allocation interval limits how quickly a terminal can react. Test several intervals near short contacts. Relay capacity must be zero in this mode. Use replay for buffered relay studies.

**Members** supports per-vehicle processing throughput, battery capacity and recorder size. Zero inherits the reference for those three overrides. The downlink percentage directly scales the reference rate, so zero disables transmission. Ground processors receive completed products in a queue after the flight histories close. Their completion times determine delivery. Processing delays do not feed new commands back to the fleet.

The common program is checked against every spacecraft after ground processing. **Fleet · Checks** lists requirements, budgets and gates for each member. **Fleet · Members** shows individual results. A partner with a failed, unknown, stale or waived decision prevents a clean fleet verdict. For a pooled delivery requirement, choose `fleetOnTimePct`. A local `onTimePct` requirement applies separately to every vehicle.

The [Meridian capacity comparison](output/Engineering/systems-studies.csv) delivers 74 of 105 products at 2 Mbit/s with one channel and one processor. Doubling both capacities delivers 103. Increasing the bit rate to 9 Mbit/s at the original capacities also delivers 103. These cases use the Flight vehicle. See [coupled tests](tests/engineering-systems.test.mjs), [partner failure](tests/engineering-design.test.mjs) and [member results](output/Engineering/meridian-network-members.csv).

## Reproduce the original replay capacity study

Both vehicles fly for four hours, with initial anomalies separated by 0.45°. The scheduler uses earliest deadline first, preemption and a 5-second handover. Change the downlink rate under **Operations → Network** and change terminal channels and ground servers in **Fleet → Settings**.

| Rate per spacecraft | Channels per terminal | Ground servers | On time | Requests lost to sharing |
|---|---:|---:|---:|---:|
| 9 Mbit/s | 1 | 1 | 83 of 105 | 0 |
| 2 Mbit/s | 1 | 1 | 72 of 105 | 11 |
| 2 Mbit/s | 2 | 2 | 83 of 105 | 0 |

At 2 Mbit/s with one channel the two spacecraft delivered 35 and 37 products. The **Contention** and **Transfers** tables show when an interrupted product resumed. **Queue** shows ground processing latency after the last fragment arrived. Wait times sum over users and can exceed elapsed mission time. Use `fleetOnTimePct` in a requirement or trade to score all requests together. Empty populations remain unavailable.

## How replay scheduling works

- Select earliest deadline, highest priority or oldest request. Larger member priorities win. Ties resolve deterministically. Turn off preemption to let ongoing products retain their channel until completion, interruption or expiry. Only unsent bytes need another slot.
- Specify a member downlink percentage or request offset to change that vehicle's opportunities. Terminal overrides select channel capacity and an outage in elapsed **receipt** seconds. Zero channels closes a terminal. Propagation delays and handovers separate different spacecraft at reception. The optional scheduled relay shares its configured buffer.
- Ground servers process complete products without interruption. Zero servers means unlimited parallel service. After station contention, the replay checks recorder occupancy again. A rejected capture, an expired transfer and a late receipt all count against on-time delivery.
- **Solo** uses each vehicle's original simulation. **Isolated** reruns the fleet scheduler separately for each vehicle, preserving overrides, service time and fragment timing. Loss to sharing compares isolated and simultaneous plans. The original simulation records transfers at step boundaries. The planner can finish them within a step.

The browser replays each vehicle's powered contacts, acquisitions and processing opportunities on one timeline. It keeps the independently simulated attitude, thermal state, clock corrections and contact selection fixed. A blocked terminal does not cause a new slew, change radio consumption or recover previously missed acquisition opportunities. This is a deterministic scheduling study with a shared ground queue. It does not optimize the full constellation or propagate additional intersatellite paths. Fleet results supplement the primary spacecraft's own results.

Run `node --test tests/engineering-fleet.test.mjs` for hand-computed queue cases, guard times, outages, preemption, relay memory, recorder loss and the two-spacecraft replay. The tests reconstruct every product from its transfer fragments and check for double booking.
