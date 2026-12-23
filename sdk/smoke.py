"""Local end-to-end SDK check. Each browser receives an empty temporary profile."""
from io import BytesIO
import os
from pathlib import Path
import json
from nebula import Session, NebulaError

with Session(headless=True, grants=("read", "write", "run", "export")) as session:
    start = session.status()
    assert start["data"]["scenario"]["records"] == 0
    examples = session.call("of_catalog", section="examples")["data"]["rows"]
    case = next(item for item in examples if item["title"] == "Look angle report")
    fresh = session.call("of_new", revision=start["revision"], **case["scenario"])
    plan = session.preview(case["document"], fresh["revision"])
    plan.commit()
    try:
        plan.commit()
    except NebulaError as e:
        assert e.code == "STALE"
    else:
        raise RuntimeError("Committed a stale plan")
    job = session.wait(session.run({"id": "angles", "stepSeconds": 30}), timeout=45)
    readings = list(session.rows(job, 20))
    rows = len(readings)
    assert rows == 121
    receipt = session.call("of_reports", action="freeze", mode="commit", job=job["id"],
                           revision=session.status()["revision"], name="Python SDK sample")
    file = BytesIO()
    size = session.pack(file, include_private=True)
    file.seek(0)
    session.restore(file, receipt["revision"])
    assert session.status()["data"]["scenario"]["records"] == 1
    if os.environ.get("NEBULA_HANDOFF_FIXTURE") == "yes":
        folder = Path(__file__).resolve().parents[1] / ".orbital-cache" / "sdk-handoff"
        folder.mkdir(exist_ok=True)
        (folder / "tracking.ofp").write_bytes(file.getvalue())
        (folder / "rows.json").write_text(json.dumps(readings), encoding="utf8")
    print("Headless Python: preview, commit, stale rejection,", rows, "rows, verified", size, "byte OFP round trip")
