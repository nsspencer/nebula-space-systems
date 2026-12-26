# Behavior Workbench

Use **Analysis → Behavior Workbench** in Studio to make a controller that remembers prior samples. One controller can choose the spacecraft's attitude mode, command an instrument and count acquisitions. Its outputs are ordinary Workbench quantities. Calculations run in the browser and use scenario time, independent of playback speed.

## Try a coordinated pass

Download the [example scenario](examples/behavior-survey.scenario.json) and open it in Studio. Press Play, select **supervisor** and choose **Edit controller**. Choose **Inspect** at +399 seconds, then **Next tick**. Watch the transition to calibration. **Controller history** opens a report definition, and **Show mode timeline** pins the state conditions. The saved **Coordinated survey** report also includes the mount and spacecraft rates, pointing error, geometric visibility, actual camera service and visit count.

The example uses a synthetic spacecraft in a 550 km circular orbit and a Washington, DC ground point. The controller reads full sunlight, access above 5° elevation and a calibration window. It samples once a second. The bus has a 2°/s rate limit and 0.5°/s² acceleration limit. The camera mount is limited to 3°/s and 1°/s² relative to the bus.

| Scenario time | Expected behavior |
| --- | --- |
| +0 s | Sun alignment. The camera defaults to nadir. |
| +270 s | First sample with contact. The three-second hold starts. |
| +273 s | Survey commands both the bus and camera to track the target. The physical camera still needs time to slew. |
| +287.589 s | The target enters the camera's 5° half-cone. |
| +400 s | Calibration overrides contact. The bus commands a 45° LVLH roll, the camera follows velocity, and service is disabled immediately. |
| +460 s | The controller exits calibration. The next tick starts a fresh hold. |
| +464 s | Survey resumes. The visit count is two. Service resumes around +503 s. |
| +889 s | Contact has ended in eclipse. The bus commands LVLH and the camera returns to nadir. |

Survey takes priority over lighting here. Change that policy by requiring sunlight in the survey rule and adding an exit from Survey when sunlight ends. The independent geometric access input avoids making the camera decide whether to point based on its own pointing.

## Build your own

1. Load **Timed survey**, **Illumination and contact**, **PID pointing servo**, **LQR double integrator** or **Quaternion stabilization**. Choose the control tick in seconds. Smaller ticks cost more, especially on first seek.
2. Under **Inputs**, bind aliases to existing quantities. Under **Logic**, name the states, pick the initial state and order rules by priority. **After** is minimum time in the current state. **Hold** requires continuous matching samples.
3. Under **Equations**, add constants, memory, sensing, computed outputs and updates. Expand **State entry and exit actions** to write declared memory on transitions. Use **Rigid body** for a three-axis feedback simulation. **Outputs** accepts named pointing triples and unit labels. **JSON** edits the complete program.
4. Inspect a tick before applying. Check the current state, matching samples, variables and direction components. **Stop** cancels a preview. **Create controller** adds the mode, state conditions, channels and vectors together. Apply later changes from the controller's inspector. Use Undo to revert an edit.
5. Select a state condition on a spacecraft attitude rule or a sensor or antenna pointing rule. Use a controller direction as a command vector or a spacecraft alignment reference. Use an availability condition separately to gate service. Check actual boresight error and rate in a report. Commands can exceed the hardware's ability to follow them.
6. **Export** saves a reusable template without the scenario's input IDs. **Import** loads it for rebinding. **Commands** exports a versioned command document with bindings. A saved scenario retains the program, runtime choice, tick, bindings and outputs. Reopening or scrubbing reconstructs internal state from the scenario start.

Keep states in code order while renaming. Generated state IDs are positional. Review linked consumers when reordering states. The editor preserves used outputs by rejecting removal until dependents are updated.

## Agent and SDK contract

Call `of_catalog` with `{"section":"guides","id":"behavior"}` to get the program guide, templates and an executable sequencer. Search `{"section":"examples","query":"coordinated survey"}` for a full bus and camera example. The [command document](examples/behavior-survey.commands.json) uses scenario start and epoch `1797292800000` UTC milliseconds, with end `1797294000000`. Use a fresh scenario. Preview and commit with `of_commands` at the same revision.

Use `of_commands` in inspect mode with this document to read the trace at the start of calibration.

```json
{"version":1,"commands":[],"request":{"mode":"explain","id":"supervisor","time":1797293200000}}
```

Read `answer.rows[0].details`. Run `of_run` with `{"request":{"id":"flight-log"}}` and read the resulting job via `of_wait` and `of_results`. The same commands work with the existing scenario command API.

| Component op | Fields and output |
| --- | --- |
| `behavior` | `refs` maps input aliases to IDs. `params` contains `program` as JSON text, `stepSeconds` and `engine` (auto, wasm or js). Returns a one-based state number. |
| `behaviorMode` | `refs.controller` is the controller ID and `params.key` is a state name. Returns a condition with tick-aligned intervals. |
| `behaviorValue` | Same controller reference. Choose a numeric variable with `params.key` and an optional `unit` label. |
| `behaviorDirection` | Same controller reference. Choose a direction name with `params.key`. Returns a unit vector in TEME. |

For the bus, reference the condition with `attitudeProgram.rules[].conditionId` or use `workbench:<vector-id>` in alignment. For a device, set `pointingRules[].when` and choose `law` or `command`. Use another controller's outputs as inputs if dependencies remain acyclic. For feedback, carry state inside the controller. Same-tick circular dependencies are rejected.

### Version 1 execution order

A program needs `version: 1` and distinct `states`. The optional `initial` defaults to the first state. A tick is an integer number of milliseconds. Time variables are seconds. At tick zero and every subsequent tick the controller does the following.

1. Read inputs together. Conditions and intervals become 1 or 0. Vectors expand to the alias plus X, Y and Z. A missing input yields a missing sample, freezes memory, plant and state age, and resets edge and hold history. Absolute scenario time continues.
2. Evaluate ordered `sense` equations using inputs, numeric `constants`, prior `memory`, plant state, `mode`, `elapsed`, `t`, `dt` and zero-based `tick`. Run the initial entry action on the first valid sample.
3. Evaluate `rules` in priority order. A rule uses `to`, optional `from`, `when`, `edge` (level, rising or falling), `after`, `hold` and `set`. A missing `from` matches any other state. An explicit self-transition resets the timer. Edges require a prior known sample. Only the first eligible rule fires. Apply `exit[old]`, rule `set`, switch modes, then apply `enter[new]`. Each assignment block writes simultaneously.
4. Evaluate ordered `signals`, then named `vectors` of three expressions. `transition` is the one-based rule number or zero. `entered` marks initial entry or a transition. A zero vector has no direction. Workbench trigonometry uses degrees. Use nested `if(test,yes,no)` to guard invalid branches. Undefined arithmetic identifies the equation and time.
5. Compute `update` memory assignments simultaneously and integrate the optional plant for the next tick. Outputs hold until the next tick. Sub-tick events can be missed. Compare with a smaller tick and appropriate report, mount and schedule steps. The standard report editor has a 0.1 s minimum cadence. Inspect individual ticks for faster controllers.

### Physical scope and execution limits

The optional plant integrates Euler rigid-body motion with RK4, diagonal principal `inertia` in kg m², a normalized body-to-TEME `q` in xyzw order, body `omega` in rad/s and three body `torque` expressions in N m held per tick. Read `qx, qy, qz, qw, wx, wy, wz` and use the resulting `xAxis, yAxis, zAxis` vectors as references. The plant is a simulation within the controller. The existing spacecraft and gimbal solvers still determine realized motion. The LQR example uses analytic gains for a unit double integrator with identity state cost and unit input cost. Other plants need their own gains.

The WebAssembly backend compiles the Workbench formula grammar locally. It accepts no executable binaries, user JavaScript or Python callbacks. Automatic mode can fall back to the JavaScript formula interpreter. Python remains available for separate custom analyses. Histories use a bounded sample cache and sparse checkpoints. Long high-rate runs may need significant replay time.

Run `node --test tests/behavior.test.mjs` for numerical, state, portability and mission checks. The memory-guarded `node tests/behavior.browser.mjs` exercises the editor and a paired MCP session.
