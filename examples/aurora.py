"""Offline example. Run from any directory with Python 3.10+ and Node."""
from pathlib import Path
import math
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from orbital_field import Studio


def main():
    with Studio() as app:
        project = app.example()
        satellite = "sat:3000000010"
        station = "point:atlantic"
        start = project["start"]
        print(f"Aurora survey, {len(project['records'])} spacecraft")
        print(f"{len(app.run('footprint')['sites'])} locations on two height layers")

        # Add an editable channel to the scenario and evaluate the resulting report.
        response = app.recipe("""
            add height altitude {"refs":{"satellite":"sat:3000000010"}}
            report track 60 height elevation contact panel-watts
            run track
        """)
        print(f"{len(response['result']['times'])} report epochs")
        contact = app.access(satellite, station, min_elevation=5)
        print(f"{len(contact['access'])} passes above 5 deg")

        # These functions execute in Python. The local Node engine requests
        # extra states to refine each detected rise and set.
        def margin(state):
            return state["look"]["elevation"] - 5

        passes = app.condition(satellite, margin, target=station, step_seconds=30)
        sunlit = [r for r in contact["lighting"] if r["light"] == "sunlight"]
        usable = app.min_duration(app.intersect(passes, sunlit), 60)
        print(f"{len(usable)} sunlit contacts of at least 60 s")

        speed = app.scalar(satellite, lambda s: math.hypot(*s["ecef"]["velocity"].values()),
                           start=start, end=start + 600_000, step_seconds=10)
        print(f"Peak sampled Earth-relative speed {max(x['value'] for x in speed):.3f} km/s")

        # Sweep all graph parameters from the same unmodified project.
        study = app.lab_trade({
            "method": "grid", "stepSeconds": 30,
            "dimensions": [{"node": "contact", "key": "mask", "values": [0, 5, 10, 15]}],
            "metrics": [
                {"node": "contact", "stat": "coverage", "direction": "max"},
                {"node": "contact", "stat": "parameter", "key": "mask", "direction": "max"},
            ],
        })
        for row in study["rows"]:
            print(f"Mask {row['m1']:2} deg, available {row['m0']:.2f}% of the day")
        # Persist an editable scenario only when the private data belongs in the file.
        # app.save("aurora.json", include_private=True)


if __name__ == "__main__":
    main()
