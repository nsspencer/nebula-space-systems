# Parallel Meridian comparisons

[Open the integrated mission](http://127.0.0.1:4173/?studio=integrated) · [Comparison queue](public/engineering-batch.mjs) · [Trial computation](public/engineering-trades.mjs) · [Tests](tests/engineering-batch.test.mjs)

## Run and resume a study

1. In **Trade studies**, set the number of draws and the alternatives. Check that the objective exists in the selected scenario. For a short test, keep two alternatives plus the reference, select three draws and use `clockP95Ns` as the objective with **Minimize**.
2. Set **Parallelism** to one and run **Compare designs**. Export the trial table. Repeat with three workers, the same physical settings and the same random seed. Compare by design and draw number. The number of available browser threads and remaining trials limit actual concurrency.
3. Start a longer comparison. Use **Checkpoint** during the run. Keep this browser profile, site origin, scenario and settings. Choose **Resume** to continue. Completed trials are preserved including their verification gates. A trial still running at the time of the checkpoint starts again from its original seed.
4. Inspect the comparison, paired statistics and convergence tables after completion. Invalid designs remain in the trial population. A worker or infrastructure failure interrupts the comparison. Incomplete results cannot be ranked as a finished study.

## What runs locally

The browser initializes a module worker once per slot, sends the study definition to that worker and issues one trial index at a time. A warmed worker can be reused for a sequential comparison. Additional workers require locally available application assets. No trial data is sent to a numerical service.

Designs are evaluated in the same draw order used by the sequential comparison. Each worker reconstructs the design and draw from its integer index. The draw chooses the same random stream regardless of which worker is free. The queue restores the original order before summarizing. Each worker holds its own design copies and one active mission. Increasing concurrency can increase memory substantially for fleet runs and large studies. Use a single worker if the browser is short of memory.

The checkpoint records a sorted, potentially sparse list of completed indices and results, including failed trial outcomes. The browser stores it locally through the engineering workspace. The queue verifies a SHA-256 digest of the project inputs and configuration, checks the expected number of trials and validates each saved index, design and draw. Duplicate or incompatible checkpoints stop the run. A configuration digest helps detect accidental mixing and provides no authentication for edited results. Use the same application build for a resumed study. Browser storage limits and clearing local site data affect checkpoint persistence.

## Verification

Run `node --test tests/engineering-batch.test.mjs` with Node 22.15 or later in the development environment. The harness uses Node worker threads with a browser message adapter and a local mapping for the satellite asset. The production calculation module runs unchanged.

- One-worker and three-worker nine-trial Meridian cases reproduced the full sequential aggregate, including ordered trial rows and paired statistics. Reusing a warmed worker gave the same results.
- Cancellation after three completions retained those rows. Resuming the checkpoint in reversed completion order dispatched exactly six distinct missing trials. A complete checkpoint required no workers.
- Duplicate indices, inconsistent design names, a changed seed and fractional parallelism were rejected. Worker faults stopped the pool while preserving prior completed rows in the queue snapshot.

These checks establish deterministic scheduling for the tested cases. Browser storage behavior and performance depend on the machine, memory pressure and browser policy.
