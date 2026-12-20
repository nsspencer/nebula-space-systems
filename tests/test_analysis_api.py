import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from orbital_field import Studio, StudioError


class ObjectCommands(unittest.TestCase):
    def test_same_gui_document_and_vehicle_update(self):
        examples = Path(__file__).resolve().parents[1] / 'examples'
        doc = json.loads((examples / 'tidewatch-commands.json').read_text(encoding='utf8'))
        inputs = json.loads((examples / 'tidewatch-study.json').read_text(encoding='utf8'))
        with Studio() as app:
            app.create(**inputs['scenario'])
            app.commands(doc)
            self.assertEqual(len(app.project['records']), 3)
            sat = "sat:3496317368"
            read = {"action": "describe", "id": sat}
            result = app.commands({"version": 1, "commands": [
                {"action": "set", "id": sat, "values": {"force_cd": 2.4}}, read]})
            fields = result['responses'][1]['properties']
            self.assertEqual(next(f['value'] for f in fields if f['key'] == 'force_cd'), 2.4)
            with self.assertRaises(StudioError):
                app.commands({"version": 1, "commands": [
                    {"action": "set", "id": sat, "values": {"force_cd": 2.6}},
                    {"action": "remove", "id": "missing"}]})
            self.assertEqual(app.project['records'][1][16]['forces']['cd'], 2.4)
            oem = app.orbit_oem(sat, '2026-999B', end=app.project['start'] + 120000)
            self.assertIn("OBJECT_ID = 2026-999B", oem)
            self.assertIn("REF_FRAME = TEME", oem)

    def test_checked_extension_survives_cold_reload(self):
        t = 1797292800000
        common = {"source": "Local calibration", "revision": "r1", "frame": "Scalar",
                  "from": t, "until": t+60000}
        doc = {"version": 1, "commands": [
            {"action": "insert", "kind": "provider", "id": "power", "spec": {
                **common, "kind": "series", "unit": "W", "samples": [[t, 80], [t+60000, 120]]}},
            {"action": "insert", "kind": "provider", "id": "usable", "spec": {
                **common, "kind": "formula", "refs": {"a": "power"}, "formula": "0.8 * a", "unit": "W"}}],
            "request": {"mode": "at", "id": "usable", "time": t+30000}}
        with TemporaryDirectory() as folder:
            path = Path(folder) / 'scenario.json'
            with Studio() as app:
                app.create(start=t, end=t+3600000)
                result = app.commands(doc)
                self.assertEqual(result["result"]["value"], 80)
                app.save(path, include_private=True)
            with Studio() as app:
                app.load(path)
                self.assertEqual(app.at("usable", t+30000), 80)
                self.assertIsNone(app.at("usable", t+60001))
                with self.assertRaises(StudioError):
                    app.replay_study(path)
                self.assertEqual(app.at("usable", t), 64)


if __name__ == '__main__':
    unittest.main()
