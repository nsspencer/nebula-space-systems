import csv
from datetime import datetime, timedelta, timezone
import io
import json
import math
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from orbital_field import Studio, StudioError, utc


class StudioTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.app = Studio()
        cls.addClassCleanup(cls.app.close)

    def setUp(self):
        self.project = self.app.example()
        self.epoch = self.project["start"]
        self.sat = "sat:3000000010"
        self.site = "point:atlantic"

    def test_utc(self):
        self.assertEqual(utc("2026-12-15T00:00:00Z"), self.epoch)
        offset = timezone(timedelta(hours=-5))
        self.assertEqual(utc(datetime(2026, 12, 14, 19, tzinfo=offset)), self.epoch)
        self.assertEqual(utc(self.epoch), self.epoch)
        with self.assertRaises(ValueError):
            utc(datetime.now())

    def test_provider_and_live_result(self):
        t = self.epoch
        self.app.publish_series("sensor", [(t, 0), (t + 30000, 2)], unit="V", source="Test v1")
        self.assertEqual(self.app.at("sensor", t), 0)
        self.assertIsNone(self.app.at("sensor", t + 1))
        self.assertEqual(self.app.explain("sensor", t)["rows"][0]["source"], "Test v1")
        self.app.recipe('link oceanNow {"source":"coverage:ocean"}')
        self.assertEqual(self.app.explain("oceanNow", t)["rows"][0]["value"], self.app.at("oceanNow", t))
        with self.assertRaises(StudioError):
            self.app.publish_series("sensor", [(t, 1)], unit="V", source="Test v2")
        self.assertEqual(self.app.at("sensor", t), 0)

    def test_atlantic_package(self):
        path = Path(__file__).resolve().parents[1] / "output" / "Atlantic-service.json"
        self.app.load(path)
        intervals = self.app.intervals("available")
        self.assertEqual(len(intervals), 7)
        ms = sum(r["end"] - r["start"] for r in intervals)
        # Geometric sunlight uses the full GCRF to TEME rotation.
        self.assertEqual(ms, 2045224)
        self.assertAlmostEqual(self.app.at("powered-percent"), ms / 864000)
        self.assertEqual(self.app.run("service-report")["series"][2]["intervals"], intervals)
        study = json.loads(path.read_text(encoding="utf-8"))["study"]
        recreated = self.app.lab_trade(study["recipe"])
        self.assertEqual(recreated["rows"], study["result"]["rows"])
        self.assertTrue(self.app.explain("available")["rows"][0]["details"][2]["value"])

    def test_example_recipe_grid_and_report(self):
        self.assertIn("solarPower", self.app.schema()["operations"])
        graph = {n["id"]: n for n in self.app.graph()}
        self.assertIn("panel-charge", graph["panel-watts"]["users"])
        result = self.app.recipe("""
          add radial range {"refs":{"from":"earth","to":"sat:3000000010"}}
          report h 120 radial contact
          run h
        """)["result"]
        self.assertAlmostEqual(result["series"][0]["values"][0], self.app.at("radial"))
        self.assertEqual(result["series"][1]["intervals"], self.app.intervals("contact", step_seconds=120))
        self.assertGreater(len(self.app.csv(result, events=True).splitlines()), 1)
        self.assertIn("UTC", self.app.csv(result))
        sites = self.app.run("footprint")["sites"]
        self.assertEqual(len(sites), 442)
        self.assertEqual({s["heightKm"] for s in sites}, {0, 10})
        with self.assertRaises(StudioError):
            self.app.recipe("remove radial")
        self.assertGreater(self.app.at("radial"), 6500)

    def test_callbacks_and_passes(self):
        result = self.app.access(self.sat, self.site, min_elevation=5)
        windows = self.app.condition(self.sat, lambda s: s["look"]["elevation"] - 5, target=self.site)
        self.assertTrue(windows)
        self.assertEqual(windows, self.app.intervals("contact"))
        self.assertEqual(windows, [{"start": r["start"], "end": r["end"]} for r in result["access"]])
        self.assertEqual(self.app.intersect(windows, windows), windows)
        self.assertEqual(self.app.union(windows, windows), windows)
        self.assertFalse(self.app.min_duration(windows, 86400))
        step = self.epoch + 10203
        self.assertEqual(self.app.condition(self.sat, lambda s: s["time"] >= step, end=step+30000),
                         [{"start": step, "end": step+30000}])
        # This whole 201 ms window falls between regular samples.
        narrow = self.app.condition(self.sat, lambda s: 100-abs(s["time"]-step), end=step+30000, step_seconds=5)
        self.assertEqual(narrow, [{"start": step-100, "end": step+101}])

    def test_states_and_scalars(self):
        states = self.app.states("3000000010", target="atlantic", end=self.epoch + 60000, step_seconds=15)
        self.assertEqual(len(states), 4)
        self.assertEqual(self.app.state(self.sat, target=self.site), states[0])
        values = self.app.scalar(self.sat, lambda s: math.hypot(*s["teme"]["velocity"].values()),
                                 end=self.epoch + 60000, step_seconds=15)
        self.assertEqual([v["time"] for v in values], [s["time"] for s in states])
        self.assertTrue(all(7 < v["value"] < 8 for v in values))

    def test_failed_callbacks_preserve_session(self):
        for callback, error in [
            (lambda s: float("nan"), TypeError), (lambda s: 1/0, ZeroDivisionError),
            (lambda s: self.app.graph(), RuntimeError), (lambda s: False, TypeError),
        ]:
            with self.assertRaises(error):
                self.app.scalar(self.sat, callback)
            self.assertTrue(math.isfinite(self.app.at("elevation")))
        with self.assertRaises(StudioError):
            self.app.states(self.sat, step_seconds=0.001)
        with self.assertRaises(StudioError):
            self.app.at("no-such-node")

    def test_create_vehicle_and_edited_project(self):
        record = self.app.vehicle("ideal", name="Explorer", id="3000000999", epoch=self.epoch+1000,
                                  perigeeKm=520, inclination=60, raan=22, anomaly=20, propagator="j2")
        project = self.app.create(name="Custom", records=[record], start=self.epoch, end=self.epoch+900000,
                                  targets=[dict(label="Site", id="p", latitude=20, longitude=33)])
        self.assertIsNone(self.app.state(record[0]))
        first = self.app.states(record, target="p")[0]
        self.assertEqual(first["time"], self.epoch+1000)
        self.assertEqual(first["light"], self.app.state(record[0], self.epoch+1000)["light"])
        self.assertEqual(self.app.use({**project, "name": "Edited"})["name"], "Edited")
        self.assertEqual(self.app.project["name"], "Edited")

    def test_public_and_private_scenario_roundtrips(self):
        with TemporaryDirectory() as folder:
            file = Path(folder) / "Aurora.json"
            self.app.save(file)
            shared = json.loads(file.read_text(encoding="utf-8"))["project"]
            self.assertEqual(shared["targets"], [])
            self.assertNotIn("lab", shared)
            self.app.save(file, include_private=True)
            value = self.app.at("panel-charge")
            self.app.create()
            loaded = self.app.load(file)
            self.assertEqual(loaded["name"], self.project["name"])
            self.assertNotEqual(loaded["id"], self.project["id"])
            self.assertEqual(self.app.at("panel-charge"), value)
            # Exercise a request spanning more than one read buffer.
            self.assertGreater(len(self.app.csv(self.app.run("survey"))), 65536)

    def test_coverage_reports_and_trade(self):
        definition = {"settings": {"mask": 5}, "sweep": {"parameter": "mask", "values": [1, 5, 10]}}
        result = self.app.study(definition)
        self.assertTrue(result["figures"])
        with TemporaryDirectory() as folder:
            path = Path(folder) / "report.json"
            with self.assertRaises(StudioError):
                self.app.save_report(path, result["report"])
            self.assertFalse(path.exists())
            self.app.save_report(path, result["report"], include_private=True)
            reloaded = self.app.load_report(path)
            self.assertEqual(self.app.compare(result["report"], reloaded)["deltaPct"], 0)
        sweep = self.app.trade(definition, include_cases=True)
        self.assertEqual(len(sweep["cases"]), 3)
        middle = next(r for r in sweep["rows"] if r["value"] == 5)
        self.assertAlmostEqual(middle["meanCoveragePct"], result["report"]["result"]["meanCoveragePct"])

    def test_component_design_replay(self):
        recipe = {"method": "grid", "dimensions": [{"node": "contact", "key": "mask", "values": [0, 5, 10]}],
                  "metrics": [{"node": "contact", "stat": "coverage", "direction": "max"},
                              {"node": "contact", "stat": "parameter", "key": "mask",
                               "direction": "max", "relation": "gte", "threshold": 5}]}
        result = self.app.lab_trade(recipe)
        self.assertEqual(result["stats"]["feasible"], 2)
        self.assertEqual(len(list(csv.reader(io.StringIO(self.app.lab_trade_csv(result))))), 4)
        case = self.app.lab_trade_project(result["recipe"], 2)
        self.assertEqual(self.app.project["id"], self.project["id"])
        self.app.use(case)
        duration = sum(r["end"]-r["start"] for r in self.app.intervals("contact", step_seconds=30))
        row = next(r for r in result["rows"] if r["index"] == 2)
        self.assertAlmostEqual(row["m0"], duration/864000)
        self.assertEqual(row["m1"], 10)

    def test_studio_shutdown(self):
        with Studio() as studio:
            studio.example()
        studio.close()
        with self.assertRaises(RuntimeError):
            studio.graph()


if __name__ == "__main__":
    unittest.main()
