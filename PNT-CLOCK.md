# Oscillator stability and holdover

Use the clock profiles to compare oscillator specifications at a common outage duration.
The browser computes a seeded time history and an independent analytical design budget.
The two answer different questions. A sampled run can happen to stay within limits even
when its clock fails a three-sigma design budget.

## A 30-minute holdover study

1. In **Clocks → Receiver**, choose the oven-controlled quartz profile. Select free-running timing
   to see the clock itself. For a direct comparison, use 30 s steps over 1,800 s.
2. In **Requirements**, set holdover to 1,800 s, the timing limit to 100 ns, the frequency limit to
   0.3 ppb and the uncertainty multiplier to 3. The default oven profile reaches
   about 117.72 ns and 0.168 ppb. Timing is the limiting requirement.
3. Inspect the maximum allowable initial frequency uncertainty, about **0.01637 ppb**.
   With the other parameters fixed, even eliminating white FM alone or random walk
   alone cannot meet the requirement.
4. In **Clocks**, select **Duplicate as new profile** and set **Initial frequency σ** to 0.015 ppb.
   Compare the bounds again. The initial calibration changed. The Allan deviation
   curve stays the same because constant frequency errors cancel in its calculation.

| Example profile | Time bound at 1,800 s | Frequency bound | Maximum holdover |
| --- | ---: | ---: | ---: |
| Oven controlled | 117.72 ns | 0.168 ppb | 1,545.56 s |
| Same oscillator with improved calibration | 93.51 ns | 0.163 ppb | 1,910.85 s |
| Stable atomic reference | 6.20 ns | 0.060 ppb | 25,771.80 s |

These profiles illustrate design choices. Replace their values with measured stability
data and the calibration uncertainty of the hardware under study. The example uses the
free-running clock at the start of the outage. A receiver coasting after a navigation
fix also inherits error in the last position, time and frequency estimates.

## Reuse the model in Workbench

From **PNT → Results → Publish**, choose an editable clock output and select
**Create report**. Each channel gets an independent copy of the receiver profile,
calibration time and design margin. The graph recalculates that channel at each
requested time. Later edits to a PNT profile leave earlier Workbench studies intact.
Publish a frozen history alongside it to retain the actual simulated trial.

To build a model directly, choose **Navigation and timing → Clock stability and
holdover** in the calculation builder. The output selector offers the expected
time and frequency errors, their uncertainties, conservative bounds and Allan
deviation at either the elapsed time or the reference averaging interval.
Allan deviation is dimensionless. Expected errors and uncertainties use ns and ppb.
Use **Explain** to see each noise contribution at the selected instant.

- A positive calibration offset delays the start. Earlier samples are unavailable.
  A negative offset represents calibration before scenario start. Elapsed-time
  Allan deviation is undefined at zero.
- To reproduce the trade above, select the time bound, vary **Initial frequency σ**
  over 0.015 and 0.020 ppb and constrain the final value at 1,800 s to at most
  100 ns. A threshold condition on that channel also gives the passing interval.
- For coupled studies, link numeric model inputs to other Workbench channels.
  At each sample the model applies the current inputs over the whole elapsed
  interval. This supports sensitivity analysis with changing assumptions. It
  does not integrate time-varying noise or temperature histories.

## What to enter

| Field | Meaning |
| --- | --- |
| `biasNs` | Signed initial time offset in ns. Positive means the local clock leads. |
| `offsetPpb` | Signed fractional frequency offset in ppb. One ppb gains one ns each second. |
| `agingPpbDay` | Signed linear frequency change per 86,400 s. |
| `phaseSigmaNs`, `frequencySigmaPpb` | Independent one-sigma initial calibration uncertainties. Drawn once per realization. |
| `whitePpb`, `walkPpb` | Separate white and random-walk frequency contributions to Allan deviation in ppb at `tauS`. |
| `tauS` | Positive reference averaging time in seconds for both noise components. |
| `gateS` | Positive averaging interval in seconds for the white FM term in frequency readout. |
| `seed` | Integer from 0 through 4,294,967,295 for repeatable noise. |

Avoid entering the full measured Allan deviation into both noise fields. If a
datasheet shows two well-separated noise regimes, use the decreasing branch to
estimate white FM and the increasing branch to estimate random walk. For example,
if white FM contributes 0.01 ppb at 25 s, its contribution at 1 s is 0.05 ppb.
If random walk contributes 0.001 ppb at 25 s, its contribution at 1 s is 0.0002 ppb.
Check the combined curve over the entire intended range of averaging times.
Flat flicker floors, periodic disturbances and temperature shifts need other models.

## Model and units

The two-state diffusion follows [Tavella and Zucca's stochastic clock model](https://iris.unito.it/handle/2318/9711).
The noise conversion agrees with [ODTK Mathematical Specifications, chapter 34, equations 34.20–34.21](https://help.agi.com/odtk/ODTK/references/MathSpec.pdf#page=275).
Write all terms below in SI units. Convert ns and ppb to seconds and fractional
frequency by multiplying by 10⁻⁹. Let `t` be elapsed seconds, `a` the aging rate
per second, `b` and `f` the initial one-sigma uncertainties, and `g` the gate.

```text
q = white² × tauS
r = 3 × walk² / tauS
Allan deviation at tau = sqrt(q / tau + r × tau / 3)

E[x(t)] = bias + offset × t + a × t² / 2
E[y(t)] = offset + a × t
Var[x(t)] = b² + f² × t² + q × t + r × t³ / 3
Var[y(t)] = f² + q / g + r × t
Cov[x(t), y(t)] = f² × t + q × min(t / g, 1) + r × t² / 2
```

The clock error `x` includes integrated white FM and the integral of a frequency
random walk. Both are Gaussian with independent driving processes. Frequency
readout `y` samples the slow terms at the epoch and averages only white FM over
the trailing gate. For the first gate, stationary white noise extends into the
prehistory before initialization. Its prehistory contributes no initial phase error.
Overlapping gates are correlated. To model a counter averaging the entire oscillator,
use the difference between two phase samples divided by their time separation.

Simulation uses exact Gaussian increments over each elapsed interval, including
the independent conditional variance `r × dt³ / 12` in the integrated frequency
walk. Brownian bridges recover the white phase at the start of each gate. Changing
the readout gate leaves the realized clock phase unchanged. A fixed seed reproduces
a fixed sample schedule, including its prefix when extending a run. Changing the
cadence can change the realization. Local and reference clocks receive distinct
streams even when the same profile is selected for both.

## Reading the results

- **Analytical holdover** sums the absolute contributions from initial offsets
  and aging, then adds `k` times the corresponding standard deviation. This
  conservative budget takes no credit for cancellation. The maximum duration is
  the longest interval satisfying both enabled bounds. A zero limit disables
  that quantity. At least one limit must remain positive.
- **Confidence** applies to one quantity at one instant under the assumed
  Gaussian model. For example, three sigma covers about 99.73% for one centered
  normal variable. It gives no joint guarantee over a complete trajectory.
- **Sizing** replaces a single one-sigma parameter at a time, holding the other
  parameters fixed. Combining all reported maxima generally exceeds the budget.
- **Stability** compares the stochastic Allan deviation curve with the overlapping
  deviation of the realized phase. The observed series includes deterministic aging.
  Theoretical stability excludes aging and calibration uncertainty. Overlapping pairs
  share samples. Few pairs at long averaging times yield noisy estimates. Any short
  final interval is excluded from that estimate.

## API and verification

The browser module [public/pnt-clock.mjs](public/pnt-clock.mjs) has no network or
package dependencies. `clockSeries(profile, elapsedSeconds)` accepts nondecreasing
times. Each row includes `biasS`, `fractional`, `meanS`, `meanY`, `sigmaS`,
`sigmaY` and `covSY`. `clockStats(profile, t)` returns just the moments.
`clockDiffusion(profile)` supplies `qPhase` and `qFreq` for estimators.
`stability(profile, tau)` and `empiricalAllan(biasSeconds, stepS, m)` return
dimensionless deviation. The empirical function requires uniform samples and
returns `null` if fewer than `2m + 1` samples are available.

`holdover(profile, {durationS, timeLimitNs, frequencyLimitPpb, k})` returns
`timeBoundNs`, `frequencyBoundPpb`, `meets`, `maxHoldS`, `maxInitialPpb`,
`maxWhitePpb` and `maxWalkPpb`. A null maximum duration means no finite bound
within this model. A null sizing result means the remaining terms alone exceed
the requirement.

Run `node --test tests/pnt-clock.test.mjs tests/pnt-design.test.mjs tests/pnt-component.test.mjs`.
The estimator reproduces the published overlapping Allan deviations at averaging
factors 1, 10 and 100 in [NIST SP 1065, section 12.4, Table 31](https://nvlpubs.nist.gov/nistpubs/Legacy/SP/nistspecialpublication1065.pdf).
Separate tests check 32,768 seeded realizations against the moments above,
including correlations between neighboring gates. Studio tests cover the worked
trade, GNSS outages and reacquisition, and saved scenario round trips. These are
numerical checks. Hardware qualification requires measurements from the actual
oscillators, environment and timing chain.
