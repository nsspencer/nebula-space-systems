# Sampling and sensitivity experiments

Use a [Custom Analysis study](SCIENCE-STUDIES.md) to vary independent parameters over specified ranges. In the Studio study controls choose the sampling method, input variables, count, seed and output metric. Supply the same study object to `of_custom`. With two numeric inputs in watts and a scalar `score.watts` output, this example uses 256 base samples and evaluates 1,024 cases.

```json
{
  "mode": "sensitivity",
  "seed": 17,
  "count": 256,
  "variables": [
    {"id": "x", "min": 0, "max": 2},
    {"id": "y", "min": 2, "max": 6}
  ],
  "objective": {"output": "score", "column": "watts", "direction": "min"},
  "constraints": [{"output": "score", "column": "watts", "max": 5}]
}
```

Inspect the measured cases, feasibility and the primary objective's `statistics.sensitivity`. For the example model `score = x + y`, the larger range of `y` accounts for four fifths of output variance under independent uniform sampling. Increase the base count and repeat with several seeds to check convergence. Keep the same variable order and seed when comparing models.

## Choosing a design

Here `d` is the number of varied parameters and `N` is the requested count. Cases, sample counts and diagnostic statistics are recorded separately.

| Mode | What the count means | Evaluations | Interpretation |
| --- | --- | --- | --- |
| `latin` | Positive number of samples | N | Randomly permute N strata independently in each coordinate, then jitter once inside each stratum. Suitable for marginal range coverage. |
| `sobol` | Power of two from 1 through 2³² | N | Low-discrepancy points in up to 64 dimensions. Retain every point for balance. |
| `centralComposite` | Positive center replicate count, default 1 | 2ᵈ + 2d + N | Full factorial corners, two axial face centers per factor, then center replicates. Use quantitative variables for curvature studies. |
| `sensitivity` | Power of two from 2 through 2³² | N(d + 2) | Pair the first and second halves of a 2d-dimensional Sobol point and evaluate d additional hybrids. Supports up to 32 independent inputs. |

Studio maps coordinates into each variable's declared range. For discrete choices, equal-width probability bins may select the same value more than once. For the face-centered design, use ranges whose midpoint is representable. The normalized levels are 0, 0.5 and 1 with axial distance 1 in coded units. This keeps all cases inside the supplied bounds. In one dimension the axial endpoints repeat the corners. Center replicates in a deterministic model repeat identical responses. The design supplies data for fitting a response surface and does not assume a fitted model. See the [NIST central composite design guide](https://www.itl.nist.gov/div898/handbook/pri/section3/pri3361.htm).

Sobol sampling uses the first 64 dimensions from Stephen Joe and Frances Kuo's [D(6) direction numbers](https://web.maths.unsw.edu.au/~fkuo/sobol/). The bundled numeric constants are the polynomial and initial direction entries distributed in SciPy's `_sobol_direction_numbers.npz`. Studio expands 32 direction words per coordinate and traverses them in Gray-code order. Seed zero produces the unshifted sequence including the all-zero point. A nonzero seed adds a distinct 32-bit digital XOR shift per coordinate. This is a shift only. It differs from the default scrambling in [SciPy's Sobol implementation](https://docs.scipy.org/doc/scipy/reference/generated/scipy.stats.qmc.Sobol.html). The engine rejects unsupported dimensions and non-power-of-two counts. Early coordinates receive priority in the direction-number construction.

## Reading sensitivity indices

Let A and B be the halves of each Sobol point. ABᵢ replaces only coordinate i of A with coordinate i of B. Each complete group stores cases in the order A, B, AB₁, …, ABᵈ. For m complete groups, use the sample variance V of the 2m baseline outputs f(A) and f(B), with denominator 2m − 1. For each variable, compute Jansen's squared-difference estimates.

- First-order effect Sᵢ = 1 − Σ(f(B) − f(ABᵢ))² / (2m V). This estimates the contribution from that input alone.
- Total effect Tᵢ = Σ(f(A) − f(ABᵢ))² / (2m V). This includes interactions with other inputs.

The difference Tᵢ − Sᵢ indicates interaction strength subject to sampling uncertainty. Finite samples can yield negative or above-one estimates. Studio preserves these values to expose convergence problems. See [Jansen (1999)](https://doi.org/10.1016/S0010-4655(98)00154-4) and the [sensobol estimator tables](https://www.jstatsoft.org/article/view/v102i05).

Use this interpretation with independent inputs and a deterministic response. When the goal is uncertainty in a failure indicator, compute that indicator as the objective. The constraints rank feasible candidates separately. Estimation includes all groups with valid primary scores, even when a design is infeasible. Conditioning on feasibility could introduce dependence between variables. Summary statistics over the case table include the hybrids and should not be treated as independent draws.

A missing or excluded objective removes its entire group from every index. The report retains the counts in `valid`, `omitted` and `baseCount` and warns about possible selection bias. Zero is valid. Constant baseline outputs, fewer than two complete groups or no measurable pick-freeze contrast give null indices and a warning. Extremely small and large responses use a scaled calculation. If the variance itself is outside floating-point range it is reported as null. The index estimates do not include confidence intervals.

## Browser API and verification

The standalone [sampling module](../public/science-sampling.mjs) is independent of Python, network services and persistent storage.

- `sampleDesign(mode, dimensions, count, seed = 0)` returns a frozen versioned descriptor with `count` evaluations, `baseCount` requested samples or centers and `bytes` for two concurrent iterators. The study budget also includes report, model and diagnostic costs.
- `sampleRows(plan, {signal, offset, maxBytes})` yields one normalized row at a time. Offset counts individual cases, including hybrid cases. Sobol and central composite designs seek directly. Latin designs replay earlier swaps. Latin needs one 32-bit index per stratum per variable per iterator. Other designs need workspace proportional to dimension. The standalone default workspace allowance is 32 MiB.
- `sensitivity(plan, values, names, {signal})` consumes one finite scalar, null or `{value,status}` per case in order. Supply names in the original variable order. Supported quality states are valid, missing and excluded. The reducer retains one group and per-variable accumulators.

Run `node --max-old-space-size=176 --test --test-concurrency=1 tests/science-sampling.test.mjs tests/science-study.test.mjs`. The fixtures check all 2,048 direction words and 65,536 unshifted coordinates byte for byte against SciPy 1.18.1. To regenerate the two reference digests in an independent Python environment with that SciPy version, run the following. The private matrix attribute is used only for the version-specific reference.

```python
from hashlib import sha256
from scipy.stats import qmc

reference = qmc.Sobol(64, scramble=False, bits=32)
print(sha256(reference._sv.astype("<u4").tobytes()).hexdigest())
print(sha256(reference.random_base2(10).astype("<f8").tobytes()).hexdigest())
```

The numerical tests use 4,096 paired points and seed 17. For f = x + 2y + 4z on the unit cube, the exact variance is 21/12 and the contributions are 1/21, 4/21 and 16/21. Each estimate must be within 0.0005. For the Ishigami function sin(x) + 7 sin²(y) + 0.1 z⁴ sin(x) on [−π, π]³, the first and total indices must agree with analytic variance components within 0.002. These are fixed regression tolerances for the given model and design. They do not guarantee accuracy on a new study.
