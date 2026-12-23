"""Local Python interface to the Nebula Space Systems mission analysis engine.

Use a Studio as a context manager. It owns one local Node child and one
selected scenario. Only JSON data and numerical callback results cross pipes.
See PYTHON.md for examples and units.
"""
from __future__ import annotations

import json
import math
import os
from pathlib import Path
import subprocess
import threading
from datetime import datetime, timedelta, timezone
from typing import Callable


def utc(value: int | str | datetime) -> int:
    """Convert an offset-aware datetime or ISO 8601 string to integer Unix ms."""
    if type(value) is int:
        return value
    if isinstance(value, str):
        value = datetime.fromisoformat(value.removesuffix("Z") + ("+00:00" if value.endswith("Z") else ""))
    if not isinstance(value, datetime) or value.utcoffset() is None:
        raise ValueError("Supply a UTC millisecond timestamp or a datetime with a timezone.")
    delta = value.astimezone(timezone.utc) - datetime(1970, 1, 1, tzinfo=timezone.utc)
    return delta // timedelta(milliseconds=1)


class StudioError(ValueError):
    """A request was rejected by the analysis engine."""


def _default(value):
    if isinstance(value, datetime):
        return utc(value)
    raise TypeError(f"{type(value).__name__} is not JSON data")


def _encode(value):
    return (json.dumps(value, default=_default, ensure_ascii=False, separators=(",", ":"), allow_nan=False) + "\n").encode()


class Studio:
    """A persistent local studio session. No browser or HTTP server is required."""

    def __init__(self, node: str | os.PathLike = "node"):
        self._lock = threading.RLock()
        self._probing = False
        self._project = None
        self._process = subprocess.Popen(
            [os.fspath(node), str(Path(__file__).resolve().with_name("studio-rpc.mjs"))],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()

    def close(self):
        """Stop this session's child process, including after a failed request."""
        with self._lock:
            if self._probing:
                raise RuntimeError("Do not close a Studio from inside its callback.")
            if self._process.stdin.closed:
                return
            try:
                self._process.stdin.close()
            except BrokenPipeError:
                pass
            try:
                self._process.wait(timeout=2)
            except subprocess.TimeoutExpired:
                self._process.kill()
                self._process.wait()
            finally:
                self._process.stdout.close()

    def _write(self, message):
        self._process.stdin.write(message)
        self._process.stdin.flush()

    def _read(self):
        line = self._process.stdout.readline()
        if not line:
            raise RuntimeError("Nebula Space Systems stopped responding. Check Node and project dependencies.")
        return json.loads(line)

    def _call(self, op, *, callback=None, **data):
        with self._lock:
            if self._probing:
                raise RuntimeError("A callback may not issue requests on the same Studio.")
            if self._process.stdin.closed:
                raise RuntimeError("This Studio is closed.")
            self._write(_encode({"op": op, **data}))
            while True:
                message = self._read()
                if "error" in message:
                    raise StudioError(message["error"])
                if "probe" not in message:
                    result = message["result"]
                    if op in ("load", "create", "example", "use"):
                        self._project = result
                    elif op in ("recipe", "actions"):
                        self._project = result["project"]
                    return result
                self._probing = True
                try:
                    value = callback(message["probe"])
                    if isinstance(value, bool):
                        if op != "condition":
                            raise TypeError("A scalar callback must return a finite number.")
                    elif not isinstance(value, (float, int)) or not math.isfinite(value):
                        raise TypeError("Expected a finite numerical value or a condition boolean.")
                    reply = _encode({"value": value})
                except BaseException:
                    # Drain the failed request so the following call stays aligned.
                    self._write(b'{"cancel":true}\n')
                    self._read()
                    raise
                finally:
                    self._probing = False
                self._write(reply)

    @property
    def project(self) -> dict | None:
        """Latest project snapshot. Call use(snapshot) to submit edited data."""
        return self._project

    def schema(self) -> dict:
        """Return the operation schemas and template bindings for this engine."""
        return self._call("schema")

    def vehicle(self, kind: str, **options) -> list:
        """Build a scenario record from ideal elements, TLE, OMM or ephemeris."""
        return self._call("vehicle", options={**options, "kind": kind})

    def create(self, **options) -> dict:
        """Select a new scenario. records may contain vehicle specs or records."""
        return self._call("create", options=options)

    def example(self) -> dict:
        """Select the offline Aurora survey, including graphs, grids and trades."""
        return self._call("example")

    def use(self, project: dict) -> dict:
        """Validate and select an edited scenario dictionary."""
        return self._call("use", project=project)

    def load(self, path) -> dict:
        """Import a scenario exported by this package or the web application."""
        return self._call("load", text=Path(path).read_text(encoding="utf-8-sig"))

    def save(self, path, *, include_private=False):
        """Export a scenario. Private fields and analysis nodes require opt-in."""
        text = self._call("save", includePrivate=include_private)
        Path(path).write_text(text, encoding="utf-8")

    def graph(self) -> list[dict]:
        """Get node IDs, types, input IDs and dependents."""
        return self._call("graph")

    def recipe(self, source: str) -> dict:
        """Apply a data-only Studio recipe and optionally run its final request."""
        return self._call("recipe", source=source)

    def commands(self, document: dict) -> dict:
        """Apply the Studio console's versioned JSON commands as a single edit."""
        return self._call("actions", document=document)

    def replay_study(self, path) -> dict:
        """Recompute and compare a packaged GUI study without changing the open project."""
        return self._call("replay", text=Path(path).read_text(encoding="utf-8-sig"))

    def orbit_oem(self, satellite, object_id: str, *, step_seconds=60, **options) -> str:
        """Sample an orbit as UTC TEME CCSDS OEM text, with optional start/end UTC ms."""
        key = str(satellite).removeprefix("sat:")
        return self._call("oem", id="sat:" + key,
                          options={**options, "objectId": object_id, "stepSeconds": step_seconds})

    def run(self, id: str, *, step_seconds=None, time=None) -> dict:
        """Evaluate a channel, report or spatial grid."""
        return self._call("run", id=id, stepSeconds=step_seconds, time=time)

    def at(self, id: str, time=None):
        """Get one value at UTC ms or at the current scenario time."""
        return self._call("at", id=id, time=time)["value"]

    def explain(self, id: str, time=None) -> dict:
        """Trace dependencies, available contributors and margins at one instant."""
        return self._call("explain", id=id, time=time)

    def precision(self, **options) -> dict:
        """Run the same convergence comparison as Studio's Accuracy tool."""
        return self._call("precision", options=options)

    def publish_series(self, id: str, samples, *, unit: str, source: str,
                       name=None, frame="Scalar", interpolation="exact", gap_seconds=0) -> dict:
        """Add a locally generated (UTC, value) series to the active scenario.

        This is a static data provider. Its Python code is never embedded or
        executed by the browser. A duplicate ID leaves the project unchanged.
        """
        if not self.project:
            raise StudioError("Create or load a scenario first.")
        if not unit.strip() or not source.strip():
            raise StudioError("Supply units and a source or version.")
        rows = []
        for stamp, value in samples:
            if len(rows) >= 150000 or not math.isfinite(value):
                raise StudioError("Provide up to 150,000 finite samples.")
            date = datetime(1970, 1, 1, tzinfo=timezone.utc) + timedelta(milliseconds=utc(stamp))
            rows.append(date.isoformat(timespec="milliseconds").replace("+00:00", "Z") + "," + repr(float(value)))
        params = dict(unit=unit, source=source, frame=frame, csv="\n".join(rows),
                      gapSeconds=gap_seconds, interpolation=interpolation, outside="missing")
        node = dict(id=id, name=name or id, op="measurements", type="scalar", refs={}, params=params)
        lab = self.project.get("lab") or {}
        return self.use({**self.project, "lab": {**lab, "nodes": [*lab.get("nodes", []), node]}})

    def intervals(self, id: str, *, start=None, end=None, step_seconds=10) -> list[dict]:
        """Solve a Studio condition or interval expression."""
        return self._call("intervals", id=id, start=start, end=end, stepSeconds=step_seconds)

    def state(self, satellite, time=None, *, target=None) -> dict | None:
        """Get TEME, Earth-fixed state, illumination and optional station geometry."""
        return self._call("state", satellite=satellite, target=target, time=time)

    def states(self, satellite, *, target=None, start=None, end=None, step_seconds=10) -> list[dict]:
        """Get available state samples over a half-open time window."""
        return self._call("states", satellite=satellite, target=target, start=start, end=end, stepSeconds=step_seconds)

    def scalar(self, satellite, callback: Callable[[dict], float], *, target=None, start=None,
               end=None, step_seconds=10) -> list[dict]:
        """Sample a local Python scalar callback on an available orbital span."""
        return self._call("scalar", callback=callback, satellite=satellite, target=target, start=start,
                          end=end, stepSeconds=step_seconds)

    def condition(self, satellite, callback: Callable[[dict], float | bool], *, target=None,
                  start=None, end=None, step_seconds=10) -> list[dict]:
        """Refine intervals with a signed margin >= 0 or true predicate."""
        return self._call("condition", callback=callback, satellite=satellite, target=target, start=start,
                          end=end, stepSeconds=step_seconds)

    def access(self, satellite, target, *, min_elevation=None, start=None, end=None) -> dict:
        """Solve ground passes, peak geometry and Sun/eclipse windows."""
        return self._call("access", satellite=satellite, target=target, start=start, end=end,
                          minElevation=min_elevation)

    def study(self, definition=None) -> dict:
        """Run coverage by definition ID or spec. Returns report and figures."""
        return self._call("study", definition=definition)

    def trade(self, definition=None, *, include_cases=False) -> dict:
        """Run and rank a sweep. Optionally include complete case inputs."""
        return self._call("trade", definition=definition, includeCases=include_cases)

    def lab_trade(self, recipe: dict) -> dict:
        """Vary component parameters and rank runs by multiple objectives."""
        return self._call("labTrade", recipe=recipe)

    def lab_trade_project(self, recipe: dict, index: int) -> dict:
        """Build a zero-based case as a new project without selecting it."""
        return self._call("labTradeProject", recipe=recipe, index=index)

    def lab_trade_csv(self, result: dict) -> str:
        """Serialize component trade case ranks and metrics as CSV text."""
        return self._call("labTradeCSV", result=result)

    def save_report(self, path, report: dict, *, include_private=False):
        """Write an immutable coverage report with explicit private-data opt-in."""
        text = self._call("reportExport", report=report, includePrivate=include_private)
        Path(path).write_text(text, encoding="utf-8")

    def load_report(self, path) -> dict:
        return self._call("reportImport", text=Path(path).read_text(encoding="utf-8-sig"))

    def compare(self, a: dict, b: dict) -> dict:
        return self._call("compare", a=a, b=b)

    def csv(self, result: dict, *, events=False) -> str:
        """Serialize a Studio report or grid to UTF-8-ready CSV text."""
        return self._call("csv", result=result, events=events)

    def union(self, *sets) -> list[dict]:
        return self._call("union", sets=sets)

    def intersect(self, *sets) -> list[dict]:
        return self._call("intersect", sets=sets)

    def min_duration(self, rows, seconds) -> list[dict]:
        return self._call("minDuration", rows=rows, milliseconds=seconds * 1000)
