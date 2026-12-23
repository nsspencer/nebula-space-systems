"""Optional trusted local Python. Nothing executes on project open or via MCP."""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone
import hashlib
import json
import math
import os
from pathlib import Path
import re
import secrets
import subprocess
import sys
import tempfile
import time
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from . import Session, CustomPreview


def _encode(value) -> bytes:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, allow_nan=False, separators=(",", ":")).encode()


def _digest(value) -> str:
    return hashlib.sha256(value if isinstance(value, bytes) else _encode(value)).hexdigest()


def _child(runner: bytes, packet: dict, timeout: float, cancel=None):
    # Only trusted local SDK code enters the command line. No project text,
    # command arguments or package names can choose a program or shell.
    env = {k: os.environ[k] for k in ("SYSTEMROOT", "WINDIR", "LANG", "LC_ALL") if k in os.environ}
    env.update(OPENBLAS_NUM_THREADS="1", OMP_NUM_THREADS="1", MKL_NUM_THREADS="1")
    with tempfile.TemporaryDirectory(prefix="nebula-local-") as cwd, tempfile.TemporaryFile() as src, tempfile.TemporaryFile() as dst:
        env.update(TEMP=cwd, TMP=cwd, TMPDIR=cwd)
        src.write(_encode(packet))
        src.seek(0)
        child = subprocess.Popen([sys.executable, "-I", "-B", "-X", "utf8", "-c", runner.decode("utf-8")],
                                 cwd=cwd, env=env, stdin=src, stdout=dst, stderr=subprocess.DEVNULL)
        deadline = time.monotonic() + timeout
        try:
            while child.poll() is None:
                if cancel is not None and cancel.is_set():
                    raise InterruptedError("Local calculation cancelled")
                if time.monotonic() >= deadline:
                    raise TimeoutError("Local Python timed out")
                if os.fstat(dst.fileno()).st_size > packet["limit"]:
                    raise ValueError("Result exceeds output budget")
                time.sleep(0.02)
        finally:
            if child.poll() is None:
                child.kill()
            child.wait()
        if child.returncode or os.fstat(dst.fileno()).st_size == 0:
            raise RuntimeError("Local Python stopped without a result")
        dst.seek(0)
        data = dst.read(packet["limit"] + 1)
        if len(data) > packet["limit"]:
            raise ValueError("Result exceeds output budget")
        reply = json.loads(data)
        if "error" in reply:
            raise ValueError(ascii(reply["error"]))
        return reply["result"]


def _value(row, key, index):
    if isinstance(row, list):
        return row[index] if index < len(row) else None
    return row.get(key) if isinstance(row, dict) else None


def _time(value):
    if isinstance(value, str):
        t = datetime.fromisoformat(value.replace("Z", "+00:00"))
        if t.tzinfo is None:
            raise ValueError("Expected a UTC timestamp")
        value = round(t.timestamp() * 1000)
    if type(value) not in (int, float) or not math.isfinite(value) or abs(value) > 8.64e15:
        raise ValueError("Invalid UTC time")
    return value


def _table(session, job, port, remaining, descriptor):
    rows, quality, table, total = [], [], None, None
    for page in session.pages(job):
        state = page["job"]
        if not state["current"] or state["id"] != job["id"] or page["offset"] != len(rows):
            raise ValueError("The selected input changed or pages are out of order")
        schema = page["summary"]["table"]
        if table is None:
            table, total = schema, page["total"]
            indices = {f["id"]: i for i, f in enumerate(table["columns"])}
            # Opening for display can append numeric axis columns. Computation
            # receives original measurements only, with separately opted-in axes.
            declared = [f["id"] for f in descriptor.get("columns", table["columns"])]
            keys = port.get("columns", declared)
            if any(key not in declared for key in keys):
                raise ValueError("Select only declared fields. Use includeAxes for coordinates.")
            fields = [table["columns"][indices[k]] for k in keys]
            columns = [{k: v for k, v in f.items() if k in ("id", "type", "frame", "unit")} for f in fields]
            for attr in ("unit", "frame"):
                expected = port.get(attr + "s", {})
                for key, value in expected.items():
                    if key not in keys or fields[keys.index(key)].get(attr) != value:
                        raise ValueError(f"Input {key} requires {attr} {value}")
        elif schema != table or page["total"] != total:
            raise ValueError("The selected input changed mid-read")
        for i, row in enumerate(page["rows"]):
            cells, flags = [], {}
            masks = page.get("quality") or []
            for key, f in zip(keys, fields):
                value = _value(row, key, indices[key])
                flag = _value(masks[i] if i < len(masks) else None, key, indices[key])
                if f.get("qualityColumn"):
                    aux = f["qualityColumn"]
                    q = _value(row, aux, indices[aux])
                    if q is not None and flag is not None and flag != q:
                        raise ValueError("Conflicting quality flags for " + key)
                    if flag is None:
                        flag = q
                if flag is None:
                    flag = "missing" if value is None else "valid"
                if flag not in ("valid", "missing", "excluded") or flag == "valid" and value is None:
                    raise ValueError("Invalid quality for " + key)
                if flag != "valid":
                    value = None
                elif f.get("type") == "time":
                    value = _time(value)
                cells.append(value)
                flags[key] = flag
            remaining -= len(_encode([cells, flags]))
            if remaining < 0:
                raise MemoryError("Input budget exceeded. Project fewer columns or reduce the selection.")
            rows.append(cells)
            quality.append(flags)
    if table is None or total != len(rows):
        raise ValueError("Incomplete input")
    dataset = dict(kind=descriptor.get("kind", "table"), shape=descriptor.get("shape", [total]),
                   columns=columns, rows=rows, quality=quality)
    if table.get("time") in keys:
        dataset["time"] = table["time"]
    if table.get("epoch") is not None:
        dataset["epoch"] = _time(table["epoch"])
    if port.get("includeAxes") and "axes" in descriptor:
        dataset["axes"] = descriptor["axes"]
        remaining -= len(_encode(dataset["axes"]))
        if remaining < 0:
            raise MemoryError("Input coordinates exceed the input allowance")
    evidence = {"revision": table.get("revision"), "inputSha256": _digest(dataset),
                "rows": total, "columns": columns, "datasetDigest": descriptor.get("digest")}
    return dataset, evidence, remaining


def _flatten(value):
    if not isinstance(value, list):
        return [], [value]
    shape, flat = None, []
    for item in value:
        inner, values = _flatten(item)
        if shape is not None and inner != shape:
            raise ValueError("Ragged array")
        shape = inner
        flat.extend(values)
    return [len(value), *(shape or [])], flat


def _output(schema, value):
    fields = schema["columns"]
    kind = schema.get("kind", "table")
    shape = schema.get("shape")
    if isinstance(value, dict):
        if set(value) - {"rows", "quality"}:
            raise ValueError("Return rows and optional quality")
        rows, masks = value["rows"], value.get("quality")
    else:
        rank, cells = _flatten(value)
        if len(fields) != 1:
            raise ValueError("Use explicit rows for multiple output columns")
        if len(rank) > 1 and shape is not None and shape != rank:
            raise ValueError("Output shape differs from declaration")
        if shape is None and len(rank) > 1:
            shape = rank
        rows, masks = [[x] for x in cells], None
    if not isinstance(rows, list) or masks is not None and (not isinstance(masks, list) or len(masks) != len(rows)):
        raise ValueError("Supply ordered rows with matching masks")
    if shape is None:
        shape = [] if kind == "scalar" else [len(rows)]
    if math.prod(shape) != len(rows):
        raise ValueError("Output row count differs from declaration")
    keys = {f["id"] for f in fields}
    quality = []
    for i, row in enumerate(rows):
        mask = masks[i] if masks else {}
        if not isinstance(row, list) or len(row) != len(fields):
            raise ValueError("Output row width differs from declaration")
        if not (isinstance(mask, dict) and not set(mask) - keys or isinstance(mask, list) and len(mask) <= len(fields)):
            raise ValueError("Output mask differs from declaration")
        flags = {}
        for j, f in enumerate(fields):
            key, kind_of = f["id"], f.get("type", "number")
            q = _value(mask, key, j)
            if q is None:
                q = "missing" if row[j] is None else "valid"
            if q not in ("missing", "excluded", "valid") or q == "valid" and row[j] is None:
                raise ValueError("Invalid output mask for " + key)
            if q != "valid":
                if schema.get("time") == key:
                    raise ValueError("Invalid output clock")
                flags[key] = q
                row[j] = None
                continue
            if kind_of == "time":
                row[j] = _time(row[j])
            elif kind_of == "text" and type(row[j]) is not str or kind_of == "boolean" and type(row[j]) is not bool:
                raise ValueError("Incorrect output type for " + key)
            elif kind_of in ("number", "scalar") and (type(row[j]) not in (int, float) or not math.isfinite(row[j])):
                raise ValueError("Expected a finite number for " + key)
        quality.append(flags)
    dataset = {"version": 1, "columns": fields, "rows": rows, "quality": quality,
               **{k: schema[k] for k in ("time", "epoch") if k in schema}}
    return {"kind": kind, "shape": shape, "dataset": dataset, **({"axes": schema["axes"]} if "axes" in schema else {})}


def _checks(definition, outputs):
    checks = []
    for check in definition.get("checks", []):
        data = outputs[check["output"]]["dataset"]
        col = next(i for i, f in enumerate(data["columns"]) if f["id"] == check["column"])
        row = check.get("row", 0)
        if row >= len(data["rows"]):
            raise ValueError("Missing validation sample")
        actual = data["rows"][row][col]
        tolerance = check.get("atol", 0) + check.get("rtol", 0) * abs(check["expected"])
        passed = type(actual) in (int, float) and abs(actual - check["expected"]) <= tolerance
        checks.append(dict(check, actual=actual, passed=passed))
    return checks


@dataclass(frozen=True)
class ExternalResult:
    """Data only. Inspect before asking Studio to capture a named output."""
    _results: bytes = field(repr=False)
    _session: Session = field(repr=False)
    revision: str

    @property
    def evidence(self):
        return json.loads(self._results)["evidence"]

    @property
    def outputs(self):
        return json.loads(self._results)["outputs"]

    def preview_capture(self, output: str, dataset_id: str) -> CustomPreview:
        record = json.loads(self._results)
        payload, evidence = record["outputs"][output], record["evidence"]
        if _digest(payload) != evidence["outputDigests"][output]:
            raise ValueError("Local result changed")
        payload["dataset"]["metadata"] = {"sourceType": "external-python", "output": output, "external": evidence}
        return self._session.preview_custom("capture", id=dataset_id, revision=self.revision,
                                            name="External · " + output, **payload)


@dataclass(frozen=True)
class ExternalPlan:
    """Immutable snapshot for a single interactive execution. No grant is saved."""
    _packet: bytes = field(repr=False)
    _runner: bytes = field(repr=False)
    _session: Session = field(repr=False)
    revision: str

    @property
    def review(self):
        return json.loads(self._packet)["review"]

    @property
    def sha256(self):
        return _digest(self._packet)

    def _guard(self):
        if self._session.status()["revision"] != self.revision:
            raise ValueError("Studio inputs changed. Prepare again and review the updated selection.")

    def execute(self, *, cancel=None) -> ExternalResult:
        """Confirm exact source, inputs and runtime locally. No API or stored bypass."""
        self._guard()
        packet = json.loads(self._packet)
        review = packet["review"]
        if not sys.stdin.isatty() or not sys.stdout.isatty():
            raise PermissionError("Trusted local Python requires an interactive terminal")
        # Escape control characters and Unicode direction overrides before displaying project text.
        print("LOCAL PYTHON. Trusted code only. Runs with your file and network permissions.")
        print(json.dumps(review, ensure_ascii=True, indent=2))
        print("Plan SHA-256", self.sha256)
        challenge = "RUN " + self.sha256[:16] + " " + secrets.token_hex(3)
        if input("To run once type " + challenge + " > ") != challenge:
            raise PermissionError("Local execution was not authorized")
        self._guard()
        if cancel is not None and cancel.is_set():
            raise InterruptedError("Local calculation cancelled")
        definition = review["definition"]
        if _digest(self._runner) != review["workerSha256"]:
            raise ValueError("Local worker changed since review")
        result = _child(self._runner, {"source": definition["source"], "seed": definition.get("seed", 0),
                        "packages": definition.get("packages", []), "inputs": packet["inputs"],
                        "parameters": review["parameters"], "environment": review["environment"],
                        "limit": review["outputBytes"]}, review["timeoutSeconds"], cancel)
        if not isinstance(result, dict) or set(result) != {s["id"] for s in definition["outputs"]}:
            raise ValueError("Return exactly the declared named outputs")
        outputs = {o["id"]: _output(o, result[o["id"]]) for o in definition["outputs"]}
        checks = _checks(definition, outputs)
        status = "checks-passed" if checks and all(c["passed"] for c in checks) else "checks-failed" if checks else "unchecked"
        evidence = {**review, "planSha256": self.sha256, "sourceRevision": self.revision,
                    "executedUTC": datetime.now(timezone.utc).isoformat(), "validation": status, "checks": checks,
                    "outputDigests": {k: _digest(v) for k, v in outputs.items()}}
        encoded = _encode({"outputs": outputs, "evidence": evidence})
        if len(encoded) > review["outputBytes"]:
            raise MemoryError("Typed outputs and provenance exceed the output allowance")
        return ExternalResult(encoded, self._session, self.revision)


def prepare(session: Session, analysis: str, *, parameters: dict | None = None,
            input_bytes: int = 8 << 20, output_bytes: int = 8 << 20, timeout_seconds: float = 60,
            replay: dict | None = None) -> ExternalPlan:
    """Resolve a saved external definition. No project code runs before execute()."""
    if (type(input_bytes) is not int or type(output_bytes) is not int or min(input_bytes, output_bytes) <= 0
            or not math.isfinite(timeout_seconds) or timeout_seconds <= 0):
        raise ValueError("Choose positive input and output budgets and a finite timeout")
    if replay is not None:
        if parameters is not None:
            raise ValueError("Replay uses the original parameters")
        parameters = replay["parameters"]
    response = session.custom("validate", id=analysis, parameters=parameters or {})
    revision, definition = response["revision"], response["data"]["definition"]
    if definition.get("engine") != "external" or definition.get("mode", "batch") != "batch":
        raise ValueError("Select an explicitly external batch analysis")
    if any(not re.fullmatch(r"[a-zA-Z0-9_.-]+", p) for p in definition.get("packages", [])):
        raise ValueError("Only installed local package names are accepted")
    values = {p["id"]: p["value"] for p in definition.get("parameters", [])}
    values.update(parameters or {})
    runner = Path(__file__).with_name("_external_worker.py").read_bytes().replace(b"\r\n", b"\n")
    runtime = _child(runner, {"mode": "probe", "packages": definition.get("packages", []), "limit": 1 << 20}, timeout_seconds)
    model = session.custom("list", revision=revision)["data"]
    inputs, digests, remaining = {}, {}, input_bytes
    for port in definition.get("inputs", []):
        descriptor = {}
        if "request" in port:
            job = session.run(port["request"])
        elif "dataset" in port:
            descriptor = next((f for f in model["datasets"] if f["id"] == port["dataset"]), None)
            if not descriptor:
                raise ValueError("Dataset unavailable for " + port["id"])
            if port.get("includeAxes"):
                descriptor = session.custom("inspect", id=port["dataset"], includeAxes=True, revision=revision)["data"]["dataset"]
            job = session.custom_job("open", id=port["dataset"], revision=revision)
        else:
            run_id = next((d.get("current") for d in model["definitions"] if d["id"] == port["analysis"]), None)
            if not run_id:
                raise ValueError("Compute and retain a current upstream result for " + port["id"])
            prior = session.custom("inspect", runId=run_id, revision=revision, output=port["output"],
                                   includeAxes=bool(port.get("includeAxes")))["data"]
            descriptor = next(f for f in prior["outputs"] if f["id"] == port["output"])
            job = session.custom_job("open", runId=run_id, output=port["output"], revision=revision)
        complete = session.wait(job, timeout=timeout_seconds)
        if complete["state"] != "complete" or not complete["current"]:
            raise ValueError("Input is incomplete or historical")
        key = port["id"]
        inputs[key], digests[key], remaining = _table(session, complete, port, remaining, descriptor)
    if len(_encode(inputs)) > input_bytes:
        raise MemoryError("The selected inputs and schemas exceed the input allowance")
    review = {"version": 1, "definition": definition, "sourceSha256": _digest(definition["source"].encode()),
              "environment": runtime, "environmentSha256": _digest(runtime), "workerSha256": _digest(runner),
              "inputs": digests, "parameters": values, "timeoutSeconds": timeout_seconds,
              "inputBytes": input_bytes, "outputBytes": output_bytes}
    if replay is not None:
        for key in ("definition", "environmentSha256", "workerSha256", "inputs", "parameters", "sourceSha256"):
            if _encode(review[key]) != _encode(replay[key]):
                raise ValueError("Replay differs from saved " + key)
    plan = ExternalPlan(_encode({"review": review, "inputs": inputs}), runner, session, revision)
    plan._guard()
    return plan
