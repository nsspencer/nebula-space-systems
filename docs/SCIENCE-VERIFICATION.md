# Verifying retained outputs

In **Custom analysis → Definition**, add evidence rules alongside numerical checks. Review and save. On **Results** select a retained calculation and choose **Verify saved outputs**. Inspect the original and current assessments, worst discrepancies, counts, units and reference provenance. Export the verified assessment for the current revision. In MCP, use `of_custom` mode `verify` and a retained `runId`. The response preserves the run, definition and rule digests. A historical result uses its archived rules. Change a current rule to recheck the existing values. This leaves the original evidence intact.

The following example uses an output named track with UTC millisecond `time` and `x` in TEME km.

```json
{
  "id":"xAccuracy","kind":"series","output":"track","column":"x","unit":"km",
  "reference":{"control":"orekit-blue"},"metric":"maxAbs","atol":0.001,"minCoverage":1
}
```

Use `of_custom` mode `controls` to inspect built-in controls, including the initial elements, frame, clock and generator hashes. The Blue Ridge, Coastal Link and Atlantic Imaging records come from the archived [Orekit generator](../validation/orekit-reference.py) and [output](../validation/orekit-reference.json). Each contains 97 samples spaced 900 s apart. Only these installed controls receive the independent-reference label. Referencing an independent product verifies the tested data against that product at the specified tolerance. It cannot establish independence of the analyst's implementation or qualify other trajectories.

To pin a user dataset, specify `reference` as an object containing the immutable file `digest` and a source `citation`. For a retained output use its digest, and for a captured dataset use its digest from list. Those references carry the user-reference label. Other authored rules and package checks are user checks. Replacing a named dataset leaves the pinned bytes in place for replay. A private project includes referenced data, including previous snapshots. A template carries the reference identities alone.

| Rule | Configuration | Interpretation |
| --- | --- | --- |
| series | reference, metric | maxAbs, mae, rmse or signed bias of observed minus reference against zero. Match column, unit, frame, shape, time and axes exactly. |
| statistic | expected, metric | Compare min, max, mean, sample sd or rms with a known value. |
| invariant | expected | Check every eligible value of a derived quantity such as specific angular momentum. Report the worst departure and violation count. |
| convergence | optional ratio | Compare the final two ordered refinement values. Optionally bound the final step relative to its predecessor. Keep the last three samples valid when using the ratio. |
| uncertainty | sigma, multiplier, expected | Empirical fraction of signed residuals within the given multiple of a positive standard uncertainty. Use a separate uncertainty column in the same unit and frame. This check does not establish a distribution. |

The column unit is always explicit. Use 1 for dimensionless inputs. Acceptance uses absolute tolerance plus relative tolerance times the magnitude of the expected metric. For series error against zero the absolute term sets the limit. Uncertainty uses fractions for expectation and tolerance. Minimum eligible coverage defaults to 1. Missing or excluded samples do not count as matching zeros. A result with no eligible samples fails. Rules operate on individual outputs. To assess an optimization or Monte Carlo report, capture the report as an input, define a downstream transform and place rules on its outputs.

The regression in [science-rules.test.mjs](../tests/science-rules.test.mjs) inserts a known 1 m offset at row 8, checks the failure at 0.5 m, rechecks at 2 m and preserves the original failure. This measures the verification pipeline. The generator was not rerun for this regression.
