import io
import unittest
from nebula import Session, NebulaError


class StandaloneTests(unittest.TestCase):
    def test_science_review_never_reuses_transport_keys_or_mutable_arguments(self):
        calls = []

        class RecordingSession(Session):
            def __init__(self):
                pass

            def status(self):
                return {"revision": "R1"}

            def call(self, name, /, *, request_key=None, progress=None, **args):
                calls.append((name, args, request_key, progress))
                mode = args["mode"]
                key = "comparison" if mode == "compare" else mode
                return {"revision": "R1", "data": {"mode": mode, key: {}, "id": "job"}}

        client = RecordingSession()
        changes = [{"op": "set", "path": "parameters.gain.value", "value": 0}]
        edits = [{"mode": "patch", "id": "gainTest", "changes": changes}]
        plan = client.plan_custom("gainTest", edits=edits, use_default_study=True)
        self.assertTrue(calls[-1][1]["useDefaultStudy"])
        reviewed = client.preview_batch(edits, plan["revision"], request_key="inspect")
        before = calls[-1][1]
        changes[0]["value"] = 4
        edits.clear()
        reviewed.commit(request_key="apply")
        self.assertEqual(calls[-2][2], "inspect")
        self.assertEqual(calls[-1][2], "apply")
        self.assertEqual(calls[-1][1], {**before, "commit": True})
        self.assertEqual(before["edits"][0]["changes"][0]["value"], 0)
        patch = client.preview_patch("gainTest", changes)
        changes.clear()
        patch.commit()
        self.assertEqual(calls[-1][1]["revision"], "R1")
        self.assertEqual(calls[-1][1]["changes"][0]["value"], 4)
        client.compare_custom("one", {"id": "ref"}, output="loss", columns=["power"])
        self.assertEqual(calls[-1][1], {"mode": "compare", "runId": "one", "otherId": "ref",
                                        "output": "loss", "columns": ["power"]})
        client.compare_custom({"id": "ref"}, "two", other_output="loss")
        self.assertEqual(calls[-1][1], {"mode": "compare", "id": "ref", "otherRunId": "two",
                                        "otherOutput": "loss"})
        self.assertRaises(ValueError, client.summarize_custom, {"id": "x", "runId": "y"})
        self.assertEqual(client.resume_custom("point")["id"], "job")
        self.assertEqual(calls[-1][1], {"mode": "resume", "id": "point"})
        self.assertEqual(client.refresh_custom("linked")["id"], "job")
        self.assertEqual(calls[-1][1], {"mode": "refresh", "id": "linked"})
        self.assertRaises(ValueError, client.custom_job, "refresh", id="linked", commit=True)

    def test_failed_job_keeps_structured_diagnostics(self):
        class FailedSession(Session):
            def __init__(self):
                pass

            def tools(self):
                return [{"name": "of_wait"}]

            def call(self, name, /, **args):
                return {"data": {"state": "failed", "revision": "R3",
                                 "error": {"code": "STALE", "path": "inputs.a", "hint": "Review"}}}

        with self.assertRaises(NebulaError) as issue:
            FailedSession().wait("test")
        e = issue.exception
        self.assertEqual((e.code, e.revision, e.path, e.hint), ("STALE", "R3", "inputs.a", "Review"))

    def test_pair_required(self):
        with Session() as client:
            self.assertFalse(client.pairing()["paired"])
            self.assertTrue(any(t["name"] == "of_catalog" for t in client.tools()))
            self.assertTrue(client.resource(client.resources()[0]["uri"]))
            with self.assertRaises(NebulaError) as exc:
                client.status()
            self.assertEqual(exc.exception.code, "PAIR_REQUIRED")
            with self.assertRaises(ValueError):
                client.call("of_new", name="invalid", revision="none", start=float("nan"), end=1)
            with self.assertRaises(TimeoutError):
                client.wait_connected(0)

    def test_interactive_grants_rejected(self):
        with self.assertRaises(ValueError):
            Session(grants=("read",))
        with self.assertRaises(ValueError):
            Session(headless=True, origin="https://invalid.example")

    def test_corrupt_download_rejected(self):
        file = {"direction": "download", "transfer": "expired", "bytes": 0, "sha256": "a" * 64}
        with Session() as client:
            with self.assertRaisesRegex(ValueError, "Checksum"):
                client.download(file, io.BytesIO())


if __name__ == "__main__":
    unittest.main()
