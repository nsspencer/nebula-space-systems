# Nebula Space Systems from Python

Run orbital analyses locally from scripts or notebooks. A `Studio` keeps one Node process open and communicates through private stdin/stdout pipes. It uses the same propagators, component registry, event solver, report validation and trade solvers as the web application. Python callbacks stay in your Python process. This API opens no socket and requires no running website.

Use Python 3.10+ and the project's Node dependencies. The Python module uses the standard library. From the repository root, try the offline Aurora example and tests.

```sh
python examples/aurora.py
python -m unittest discover -s tests -p test_orbital_field.py -v
```

If importing from another directory, add the repository root to `PYTHONPATH`. Use `Studio(node="/path/to/node")` if Node is outside PATH. Use `with Studio()` or call `close()` explicitly to release the child process.

## Read a scenario and inspect a report

```python
from orbital_field import Studio

with Studio() as app:
    project = app.example()
    # Alternatively, project = app.load("my-scenario.json")
    print([(item["id"], item["type"]) for item in app.graph()])
    result = app.run("survey")
    for channel in result["series"]:
        print(channel["name"], channel["unit"], channel["values"][0])
    contacts = app.intervals("contact")
    print(contacts[0])
    print(app.at("panel-charge", contacts[0]["start"]))
    print(app.run("footprint")["sites"][0])
```

`example()` selects the simulated Aurora survey with three vehicles, named stations and sample studies. `project` is a local dictionary snapshot. Submit a modified snapshot with `app.use(project)` to validate and select it. The child retains one selected project across calls and reuses cached calculations when possible.

`app.save("public.json")` follows the website's sharing defaults and excludes private data such as station coordinates, recorded trajectories and graph definitions. `app.save("local.json", include_private=True)` preserves a full project for private round trips. Import assigns a fresh project ID. Filenames are handled in Python, and existing files at those paths are overwritten.

## Design an orbit

```python
from orbital_field import Studio, utc

with Studio() as app:
    start = utc("2026-12-15T00:00:00Z")
    sat = app.vehicle("ideal", id="3000000001", name="Explorer",
                      epoch=start, perigeeKm=550, inclination=65,
                      raan=30, anomaly=0, propagator="j2")
    app.create(name="North Atlantic", start=start, records=[sat],
               targets=[dict(id="site", label="Station", latitude=40,
                             longitude=-35, heightKm=0.1)])
    result = app.access(sat[0], "site", min_elevation=10)
    print(result["access"], result["lighting"])
    app.recipe("""
        add angle elevation {"refs":{"from":"point:site","to":"sat:3000000001"}}
        template power power {"satellite":"sat:3000000001"}
        report view 30 angle power-watts power-charge
    """)
    print(app.run("view")["series"][0]["values"][:5])
```

Vehicle options use the app's field names and accept `ideal`, `tle`, `omm` or `ephemeris`. Pass `source` as the TLE lines, OMM object or sampled ephemeris. Omit the custom ID for an automatically assigned ID. `create` also accepts inline vehicle specifications in `records`. Times are Unix milliseconds or timezone-aware datetimes. `utc` converts ISO timestamps carrying an explicit offset. The default duration is one day. Scenarios can span any UTC interval of at least one minute within the date and millisecond precision of the runtime.

Use a bare ID, a native graph ID like `sat:3000000001` or the record itself with state and callback methods. Pass a target ID, `point:` ID or target dictionary for station geometry. Graph recipes and graph evaluation use full IDs. `schema()` returns the current operation and template schemas. `recipe(source)` applies a data-only Studio recipe, returns the edited project and includes `result` when the recipe issues a run or instant query. See [component conventions](COMPONENTS.md) for units, equations and limits.

## Work with state vectors and custom conditions

```python
from orbital_field import Studio

with Studio() as app:
    project = app.example()
    sat = "3000000010"
    point = "atlantic"
    sample = app.state(sat, project["start"], target=point)
    print(sample["teme"]["position"], sample["ecef"]["velocity"])

    def usable(state):
        return min(state["look"]["elevation"] - 5,
                   2000 - state["look"]["rangeKm"])

    windows = app.condition(sat, usable, target=point, step_seconds=10)
    long_enough = app.min_duration(windows, 60)
    app.recipe('add sunny sunlit {"refs":{"satellite":"sat:3000000010"}}')
    available = app.intersect(long_enough, app.intervals("sunny"))
    print(available)
    heights = app.scalar(sat, lambda s: s["subpoint"]["heightKm"], step_seconds=60)
    print(heights[:2])
```

`state` returns one dictionary or `None` outside the available orbit. `states` samples a half-open UTC window, with up to 50,000 available samples per request. `teme` and `ecef` contain position in km and velocity in km/s with `x`, `y` and `z`. `look` includes elevation and azimuth in degrees, range in km, range rate in km/s and Sun elevation in degrees. `light` distinguishes sunlight, penumbra and eclipse.

For designs with Earth orientation parameters, the state, callback and access methods use the supplied offsets in Earth-fixed and look geometry. See [Earth orientation components](COMPONENTS.md#earth-orientation-parameters).

`scalar` returns rows of `time` and `value`. `condition` solves intervals where a signed margin is nonnegative or a predicate is true. The solver requests arbitrary epochs during refinement. Write pure callbacks that finish without sending further requests to the same session. Continuous signed margins help locate short events between samples. Boolean predicates can miss a whole window between probes. Check convergence with a smaller `step_seconds`. Scalar calls return up to 250,000 samples at once. Condition searches use overlapping blocks and refine event boundaries on demand. The number of callbacks grows with the requested span.

Use `app.union(*sets)`, `app.intersect(*sets)` and `app.min_duration(rows, seconds)` to combine lists of half-open intervals with integer `start` and `end`. `app.csv(result, events=True)` exports event rows from a graph report. Omit `events` for sampled channel values or spatial grids. The returned string already includes CSV line endings, so write it with `newline=""` in Python.

## Coverage studies and ranked designs

```python
from orbital_field import Studio

with Studio() as app:
    app.example()
    definition = {
        "settings": {"mask": 5},
        "sweep": {"parameter": "mask", "values": [1, 5, 10]},
    }
    data = app.study(definition)
    print(data["figures"])
    print(app.trade(definition)["pareto"])

    experiment = app.lab_trade({
        "method": "grid",
        "stepSeconds": 30,
        "dimensions": [{"node": "contact", "key": "mask", "values": [0, 5, 10]}],
        "metrics": [
            {"node": "contact", "stat": "coverage", "direction": "max"},
            {"node": "contact", "stat": "parameter", "key": "mask",
             "direction": "max", "relation": "gte", "threshold": 5},
        ],
    })
    for row in experiment["rows"]:
        print(row["rank"], row["m0"], row["m1"])
    best = next(row for row in experiment["rows"] if row["feasible"])
    variant = app.lab_trade_project(experiment["recipe"], best["index"])
    app.use(variant)
```

`study` and `trade` accept a coverage definition ID, an inline specification or the active definition by default. The study returns `report` and `figures`. `save_report(path, report, include_private=True)` explicitly includes target coordinates and study inputs. Use `load_report(path)` and `compare(a, b)` for saved coverage reports. `trade(..., include_cases=True)` adds the full case inputs to the rankings.

`lab_trade` accepts up to 2,048 cases (8,192 with the recipe field `large=True`), eight inputs, sixteen measures and four objectives. Methods are `grid`, `latin`, `monte-carlo`, `correlated` and `optimize`. Use `samples`, `seed` and explicit `values` or `min` and `max` per dimension. Correlated sampling requires two continuous inputs first and a `rho` value. Optimization supports lists, continuous ranges and integer ranges. Use one `min` or `max` objective, or up to four simultaneous `direction: 'target'` measures. Give each target a numeric `goal` and positive `tolerance` in the result units. Search reduces the largest absolute error divided by its tolerance. Optional `gte` and `lte` limits restrict feasible cases. The result maps `p0`, `m0` and subsequent columns to readable `titles`. Export rows with `lab_trade_csv(result)` or replay a case by its original zero-based `index` on the unchanged source project.

## Publish data and inspect a linked calculation

Use `publish_series` to expose a new local data provider to Workbench. Supply a unique ID, increasing UTC timestamps, finite values, units, frame or physical context, and a versioned source. Interpolation defaults to exact times. Other options are `linear`, `hold` and `nearest`. Supply a positive `gap_seconds` to limit interpolation. Outside the series, values are unavailable. The data is captured when you call this method. Use a new ID to keep earlier versions. The browser receives measurements only. Keep the generating script separately.

```python
from orbital_field import Studio

with Studio() as app:
    p = app.load("output/Atlantic-service.json")
    t = p["time"]
    app.publish_series("calibration", [(t, 0.25), (t + 60000, 0.26)],
                       unit="V", source="Bench calibration v1")
    app.recipe('link instant {"source":"coverage:station"}')
    print(app.at("instant", t))
    print(app.explain("available", t)["rows"][0]["details"])
    print(app.precision(kind="sampling", id="available",
                        stepSeconds=30, eventStep=10)["rows"])
    app.save("local-example.json", include_private=True)
```

For a linked group use a source, group, role and reduction, such as `link highest {"source":"elevation","group":"fleet","role":"sat:3000000010","reduction":"max"}`. The same command works in the Studio console. The field follows membership changes. Use `app.precision(kind="coverage", id="coverage:global", axis="spacing")` to refine a grid when the doubled resolution stays inside grid limits.

All of these calculations are local estimates based on the supplied orbit and model assumptions. Vehicle telemetry, measured weather and live catalog updates require separate input.
