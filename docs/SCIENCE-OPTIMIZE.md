# Adaptive optimization

An adaptive study chooses the next point from earlier measured results. Use it for bounded, continuous variables and one primary minimization or maximization objective. Add inclusive constraints to rule out impractical designs. Additional objectives can describe tradeoffs across measured designs. The adaptive search follows the primary objective.

Choose **gradient** when a smooth response makes small perturbations meaningful. Try **pattern** for a nonsmooth response or when derivative estimates are unreliable. Choose **differential evolution** to explore several basins if the evaluation budget supports a population. No method guarantees a global optimum.

## Configuration

For example, consider two adjustable power fractions `x` and `y`, a requested combined fraction of at least one and a loss proportional to `x² + y²`. Declare a single-row output named `performance` with numeric columns `loss` and `delivered`. Have the model return the loss and `x + y`. The following study minimizes the loss.

```json
{
  "mode": "pattern",
  "count": 500,
  "variables": [
    {"id": "x", "min": 0, "max": 1},
    {"id": "y", "min": 0, "max": 1}
  ],
  "objective": {"output": "performance", "column": "loss", "direction": "min"},
  "constraints": [{"output": "performance", "column": "delivered", "min": 1}],
  "solver": {"initialStep": 0.2, "reduction": 0.5, "xtol": 0.000001}
}
```

The analytical optimum is `x = y = 0.5` with loss `0.5`. The identity `2(x² + y²) = (x + y)² + (x - y)²` supplies the lower bound and its equality conditions.

Each variable has finite, strictly increasing bounds. The starting point comes from the declared parameter values, clamped to the study box. An absent coordinate in a direct solver call starts at its midpoint. Each coordinate is normalized to the unit interval, so the same step fraction works across different physical scales. Fixed parameters stay in the parent study. Adaptive feedback is sequential and requires vector grouping to be off.

| Control | Default | Meaning |
| --- | ---: | --- |
| `count` | Required | Maximum number of objective evaluations, including all derivative probes, polling moves and population initialization. |
| `solver.xtol` | 1e-6 | Stop when local radius or the largest coordinate span of the population reaches this fraction of the allowed range. |
| `solver.ftol` | 1e-10 | A significant improvement exceeds this fraction of the larger of one and the magnitudes of the old and new scores. Choose zero for strict improvement at very small scales. |
| `solver.stallGenerations` | 25 | Stop after this many consecutive iterations without significant improvement. |
| `solver.initialStep` | 0.2 | Starting radius as a fraction of each variable range for gradient and pattern search. |
| `solver.reduction` | 0.5 | Local radius contraction factor strictly between zero and one. |
| `solver.difference` | 1e-5 | Gradient perturbation fraction, limited to the current radius. Increase for a coarse or noisy response. |
| `solver.population` | 8 × dimension, minimum 8 | Differential evolution population, at least four. Budget more than one population to permit evolution. |
| `solver.mutation` | 0.8 | Differential evolution difference multiplier, greater than zero and at most two. |
| `solver.crossover` | 0.9 | Binomial crossover probability in [0, 1]. At least one donor coordinate is always used. |

Only controls for the chosen algorithm are accepted. The data-only discovery schema lives in `public/science-solver-schema.mjs`. `validateSolver(summary)` checks mode-specific requirements and resolves defaults before execution.

## Search behavior and stopping

- **Gradient** estimates central differences in normalized coordinates and uses a one-sided difference at bounds or beside missing data. It projects candidate steps into the box. An unsuccessful gradient move triggers a coordinate poll to catch descent along a shallow direction.
- **Pattern** polls the two directions of each free coordinate around a common center. A successful poll can extrapolate the move. An unsuccessful poll contracts the search radius. Both local methods can test paired moves along a binding resource constraint when individual changes cannot improve the incumbent.
- **Differential evolution** uses seeded DE/rand/1/bin. One initial member uses the starting point, while the rest are sampled uniformly. Each target uses three distinct other members from the previous generation. New points are clipped to the allowed box. Strict improvement wins. The solver keeps at most two populations and grows initialization only up to the evaluation budget.

Feasible scores always outrank infeasible ones. Until a feasible point is found, the solver favors lower aggregate violation and uses the objective to break ties. Exact ties keep the first winner. This strategy depends on the units and scaling used to combine residuals. Thin or disconnected feasible regions may require multiple starting points, a larger budget, a reformulation or an independent search.

The core API is a synchronous generator. Call `optimize(summary).next()` to get the first point from a newly created iterator. Keep that iterator and call `next({value, feasible, violation})` with each measurement. The value is the raw primary objective, or null when missing. Supply a nonnegative violation, zero for feasible cases. A missing metric can use positive infinity as its internal violation. The portable report encodes that unavailable violation as null.

The terminal report includes the evaluation count, completed iterations, number of feasible measurements, consecutive stalled iterations and the best measured point with its zero-based index. An infeasible best point describes a least-violation candidate and must be checked before use. `positionTolerance` reports convergence only with a feasible point. `stalled` and `evaluationLimit` are useful stopping reasons without convergence. A small radius or span describes numerical search progress. It cannot establish physical validity or prove a unique or global optimum.

## Numerical checks

Run `node --max-old-space-size=192 --test --test-concurrency=1 tests/science-optimize.test.mjs`. Eight tests exercise bounds, modes, constraint handling, determinism, non-smooth objectives, incomplete trials, plateaus, missing samples, numerical scale and schema validation.

A separate positive-definite quadratic uses `((x − 1386000)/1e6)² + 0.2((y − 7.43e−7)/1e−6)²`. The variable spans are one million and one millionth. The exact minimum is zero. With seed 7, zero function tolerance and an 80-iteration stall window, all three solvers reached the position tolerance. Tests require coordinate errors no larger than `2` and `2e−12` and objective error below `4e−12`.

| Method | Evaluations | Final objective |
| --- | ---: | ---: |
| Gradient | 357 | 1.50e−13 |
| Pattern | 168 | 1.11e−13 |
| Differential evolution | 1,328 | 4.14e−15 |

These checks compare measured results with known analytical solutions. Performance depends on the response surface and the cost of the study model.
