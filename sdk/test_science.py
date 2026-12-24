"""Exercise the SDK against the local Studio worker, without opening a browser."""
import contextlib
import io
import json
from pathlib import Path
import subprocess
import sys
import threading
import unittest
from unittest.mock import patch

from nebula import Session, NebulaError
from nebula.external import prepare

REFERENCE = Path(__file__).resolve().parents[1] / "tests" / "sdk-notebook-reference.mjs"


class WorkerSession(Session):
    """Substitute only the transport with a test-owned process using the public command handler."""

    def __init__(self):
        self.proc = subprocess.Popen(["node", "--max-old-space-size=192", str(REFERENCE), "--sdk-test"],
                                     stdin=subprocess.PIPE, stdout=subprocess.PIPE, encoding="utf-8")
        self.fixture = json.loads(self.proc.stdout.readline())

    def call(self, name, /, *, request_key=None, progress=None, **args):
        self.proc.stdin.write(json.dumps({"name": name, "args": args}, allow_nan=False) + "\n")
        self.proc.stdin.flush()
        reply = json.loads(self.proc.stdout.readline())
        if not reply["ok"]:
            raise NebulaError(reply["error"], reply["revision"])
        return reply

    def tools(self):
        return [{"name": "of_wait"}]

    def close(self):
        self.proc.stdin.close()
        try:
            self.proc.wait(timeout=5)
        finally:
            if self.proc.poll() is None:
                self.proc.kill()
            self.proc.stdout.close()


def definition(source, **overrides):
    return {"id": "local", "name": "Independent reduction", "engine": "external", "version": 1,
            "source": "def analyze(inputs, parameters):\n    " + source,
            "outputs": [{"id": "answer", "columns": [{"id": "degrees", "unit": "deg"}]}], **overrides}


def terminal(plan, *, answer=None, cancel=None):
    # Simulate a one-shot terminal interaction solely for synthetic fixtures.
    screen = io.StringIO()
    screen.isatty = lambda: True
    with contextlib.redirect_stdout(screen), patch.object(sys.stdin, "isatty", return_value=True), \
            patch("nebula.external.secrets.token_hex", return_value="000abc"), \
            patch("builtins.input", return_value=answer or "RUN " + plan.sha256[:16] + " 000abc"):
        return plan.execute(cancel=cancel)


class ScienceTests(unittest.TestCase):
    def setUp(self):
        self.client = WorkerSession()
        self.addCleanup(self.client.close)

    def define(self, d):
        edit = self.client.preview_custom("define", definition=d)
        self.assertFalse(edit.review["data"]["committed"])
        d["source"] = "bad change"
        edit.commit()

    def test_analysis_plan_atomic_patch_summary_and_reference(self):
        c = self.client
        sensor = {"version": 1, "name": "Telemetry", "columns": [{"id": "x", "unit": "km"}],
                  "rows": [[0], [1], [3]]}
        transform = {"id": "screen", "name": "Screen", "version": 1, "engine": "transform",
                     "inputs": [{"id": "raw", "dataset": "survey"}],
                     "parameters": [{"id": "floor", "value": 1, "unit": "km", "min": 0}],
                     "spec": {"version": 1, "filters": [{"column": "x", "op": "ge", "value": {"$parameter": "floor"}}]},
                     "outputs": [{"id": "data"}]}
        edits = [{"mode": "capture", "id": "survey", "dataset": sensor},
                 {"mode": "define", "definition": transform}]
        plan = c.plan_custom("screen", edits=edits)
        self.assertTrue(plan["data"]["plan"]["valid"])
        self.assertEqual(c.custom("list")["data"]["datasets"], [])
        preview = c.preview_batch(edits, plan["revision"])
        self.assertFalse(preview.review["data"]["committed"])
        sensor["rows"][0][0] = 99
        committed = preview.commit()
        self.assertTrue(committed["data"]["committed"])
        graph = c.custom_graph("dataset:survey")["data"]["graph"]
        self.assertIn("analysis:screen", graph["affected"])
        self.assertGreater(c.estimate_custom("screen")["data"]["estimate"]["peakBytes"], 0)
        changes = [{"op": "set", "path": "parameters.floor.value", "value": 0}]
        patch_preview = c.preview_patch("screen", changes, committed["revision"])
        changes[0]["value"] = 2
        patch_preview.commit()
        with self.assertRaises(NebulaError) as stale:
            patch_preview.commit()
        self.assertEqual(stale.exception.code, "STALE")
        job = c.wait(c.custom_job("run", id="screen"), timeout=5)
        saved = c.preview_custom("retain", job=job["id"]).commit()
        run = saved["data"]["preview"]["runs"][-1]["id"]
        stats = c.summarize_custom(run, output="data", columns=["x"])["data"]["summary"]
        self.assertEqual(stats["total"], 3)
        self.assertAlmostEqual(stats["columns"][0]["mean"], 4/3)
        comparison = c.compare_custom(run, {"id": "survey"}, output="data", columns=["x"])["data"]["comparison"]
        self.assertEqual(comparison["columns"][0]["paired"], 3)
        self.assertEqual(comparison["columns"][0]["rmse"], 0)
        self.assertIn("storage", c.custom_storage()["data"])
        broken = [{"mode": "patch", "id": "screen", "changes": [
            {"op": "set", "path": "parameters.0.value", "value": 2}]},
            {"mode": "patch", "id": "screen", "changes": [
                {"op": "remove", "path": "parameters.nonexistent.unit"}]}]
        dry_run = c.plan_custom("screen", edits=broken)["data"]["plan"]
        self.assertFalse(dry_run["valid"])
        self.assertEqual(dry_run["issues"][0]["path"], "edits[1].changes[0]")
        with self.assertRaises(NebulaError) as rejected:
            c.preview_batch(broken)
        self.assertEqual(rejected.exception.code, "INVALID_PATH")
        self.assertEqual(rejected.exception.path, "edits[1].changes[0]")
        self.assertTrue(rejected.exception.hint)
        self.assertEqual(c.custom("inspect", id="screen")["data"]["definition"]["parameters"][0]["value"], 0)

    def test_notebook_numpy_and_imported_results(self):
        import numpy as np
        c = self.client
        p = [5, 50, 95]
        samples = c.fixture["elevations"]
        self.assertEqual(len(samples), 361)
        expected = [r["value"] for r in c.fixture["percentiles"]]
        np.testing.assert_allclose(expected, np.percentile(samples, p), rtol=0, atol=1e-10)
        self.define(definition("import numpy as np\n    return {'answer':np.percentile(column(inputs['look'],'el'), [5,50,95])}",
                               packages=["numpy"], inputs=[{"id": "look", "request": {"id": "angles", "stepSeconds": 10},
                                                            "columns": ["el"]}],
                               checks=[dict(output="answer", row=i, column="degrees", expected=x, atol=1e-10)
                                       for i, x in enumerate(expected)]))
        plan = prepare(c, "local")
        self.assertEqual(plan.review["inputs"]["look"]["rows"], 361)
        run = terminal(plan)
        self.assertEqual(run.evidence["validation"], "checks-passed")
        np.testing.assert_allclose(np.array(run.outputs["answer"]["dataset"]["rows"]).ravel(), expected, rtol=0, atol=1e-10)
        preview = run.preview_capture("answer", "percentiles")
        self.assertFalse(c.custom("list")["data"]["datasets"])
        preview.commit()
        self.assertRaises(NebulaError, preview.commit)
        job = c.wait(c.custom_job("open", id="percentiles"), timeout=5)
        results = next(c.pages(job))
        metadata = results["summary"]["table"]["run"]["metadata"]
        self.assertEqual(metadata["sourceType"], "external-python")
        self.assertEqual(metadata["external"]["outputDigests"], run.evidence["outputDigests"])
        self.assertEqual(metadata["external"]["definition"]["source"], plan.review["definition"]["source"])
        self.assertNotIn("approval", metadata["external"])
        replay = prepare(c, "local", replay=metadata["external"])
        self.assertEqual(terminal(replay).evidence["outputDigests"], run.evidence["outputDigests"])
        metadata["external"]["inputs"]["look"]["inputSha256"] = "stale"
        with self.assertRaisesRegex(ValueError, "saved inputs"):
            prepare(c, "local", replay=metadata["external"])

    def test_input_masks_and_revision(self):
        c = self.client
        dataset = {"version": 1, "columns": [{"id": "x", "unit": "km", "type": "number", "frame": "GCRF"},
                                             {"id": "hidden", "type": "text"}],
                   "quality": [{}, {"x": "excluded"}, {"x": "missing"}],
                   "rows": [[0, "private"], [19, "private"], [74, "private"]]}
        c.preview_custom("capture", id="measure", dataset=dataset).commit()
        self.define(definition("d = inputs['obs']\n    assert d['rows'] == [[0],[None],[None]]\n"
                               "    return {'answer': {'rows':d['rows'], 'quality':d['quality']}}",
                               inputs=[{"id": "obs", "dataset": "measure", "columns": ["x"], "frames": {"x": "GCRF"}}],
                               outputs=[{"id": "answer", "columns": [{"id": "x", "unit": "km", "frame": "GCRF"}]}]))
        plan = prepare(c, "local")
        self.assertEqual(terminal(plan).outputs["answer"]["dataset"]["quality"], dataset["quality"])
        c.preview_custom("remove", id="local").commit()
        with self.assertRaisesRegex(ValueError, "inputs changed"):
            terminal(plan)

    def test_coordinate_vectors_are_explicit(self):
        c = self.client
        dataset = {"version": 1, "columns": [{"id": "x", "unit": "m", "type": "number"}],
                   "rows": [[0], [1], [2], [3]]}
        axes = [{"id": "latitude", "unit": "deg", "values": [12, 13]},
                {"id": "private", "type": "text", "values": ["one", "two"]}]
        c.preview_custom("capture", id="geo", dataset=dataset, kind="matrix", shape=[2, 2], axes=axes).commit()
        self.assertNotIn("axes", c.custom("inspect", id="geo")["data"]["dataset"])
        for i, axis in enumerate(c.custom("inspect", id="geo", includeAxes=True)["data"]["dataset"]["axes"]):
            self.assertEqual(axis["values"], axes[i]["values"])
        with self.assertRaises(NebulaError):
            c.custom("inspect", id="geo", includeAxes=True, limits={"outputBytes": 8})
        self.define(definition("d = inputs['obs']\n    assert 'axes' not in d and d['rows'] == [[0],[1],[2],[3]]\n"
                               "    return {'answer': 1}", inputs=[{"id": "obs", "dataset": "geo"}]))
        plain = prepare(c, "local")
        self.assertEqual([f["id"] for f in plain.review["inputs"]["obs"]["columns"]], ["x"])
        terminal(plain)
        self.define(definition("return {'answer': inputs['obs']['axes'][0]['values']}",
                               inputs=[{"id": "obs", "dataset": "geo", "includeAxes": True}]))
        plan = prepare(c, "local")
        self.assertNotEqual(plain.review["inputs"]["obs"]["inputSha256"], plan.review["inputs"]["obs"]["inputSha256"])
        self.assertEqual(terminal(plan).outputs["answer"]["dataset"]["rows"], [[12], [13]])

    def test_no_persistent_permission_and_enforced_limits(self):
        c = self.client
        self.define(definition("return {'answer': parameters['value']}",
                               parameters=[{"id": "value", "type": "number", "min": 0, "max": 2, "value": 1}]))
        plan = prepare(c, "local")
        with patch.object(sys.stdin, "isatty", return_value=False), self.assertRaises(PermissionError):
            plan.execute()
        self.assertRaises(PermissionError, terminal, plan, answer="no")
        changed = prepare(c, "local", parameters={"value": 2})
        self.assertRaises(PermissionError, terminal, changed, answer="RUN " + plan.sha256[:16] + " 000abc")
        self.assertRaises(PermissionError, terminal, plan, answer="RUN " + plan.sha256[:16] + " 000def")
        self.assertRaises(NebulaError, prepare, c, "local", parameters={"value": 3})
        cancel = threading.Event()
        cancel.set()
        self.assertRaises(InterruptedError, terminal, plan, cancel=cancel)
        with self.assertRaises((MemoryError, ValueError)):
            terminal(prepare(c, "local", output_bytes=15))
        self.define(definition("return {'answer':1}", packages=["nebula-unavailable-fixture"]))
        with self.assertRaisesRegex(ValueError, "Missing local package"):
            prepare(c, "local")

    def test_invalid_outputs_and_timeout(self):
        c = self.client
        self.define(definition("return {'other':3}"))
        with self.assertRaisesRegex(ValueError, "declared"):
            terminal(prepare(c, "local"))
        self.define(definition("import time\n    time.sleep(8)\n    return {'answer': 5}"))
        with self.assertRaises(TimeoutError):
            terminal(prepare(c, "local", timeout_seconds=2))

    def test_documented_linear_fit_and_budget(self):
        import numpy as np
        c = self.client
        telemetry = {"version": 1, "columns": [{"id": "t", "unit": "s"}, {"id": "height", "unit": "m"}],
                     "rows": [[0, 11], [1, 11], [2, 14], [3, 15], [4, 19]]}
        c.preview_custom("capture", id="telemetry", dataset=telemetry).commit()
        self.define(definition(
            "import numpy as np\n    x, y = (column(inputs['data'], k) for k in ('t', 'height'))\n"
            "    rate, offset = np.polyfit(x, y, 1)\n    rms = np.sqrt(np.mean((y - (rate*x + offset))**2))\n"
            "    return {'fit': {'rows': [[offset, rate, rms]]}}",
            packages=["numpy"], inputs=[{"id": "data", "dataset": "telemetry", "columns": ["t", "height"],
                                        "units": {"t": "s", "height": "m"}}],
            outputs=[{"id": "fit", "kind": "table", "columns": [{"id": "offset", "unit": "m"},
                       {"id": "rate", "unit": "m/s"}, {"id": "rms", "unit": "m"}]}],
            checks=[{"output": "fit", "column": "rms", "expected": 0.8**0.5, "atol": 1e-10}]))
        with self.assertRaises(MemoryError):
            prepare(c, "local", input_bytes=32)
        result = terminal(prepare(c, "local"))
        self.assertEqual(result.evidence["validation"], "checks-passed")
        np.testing.assert_allclose(result.outputs["fit"]["dataset"]["rows"][0], [10, 2, 0.8**0.5], rtol=0, atol=1e-10)
        result.preview_capture("fit", "localFitEvidence").commit()


if __name__ == "__main__":
    unittest.main()
