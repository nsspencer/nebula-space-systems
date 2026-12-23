# %% Open this file as notebook cells. Requires pandas and NumPy.
# Studio computes the report. NumPy provides an independent reduction check.
from nebula import Session
import numpy as np


def tracking():
    with Session(headless=True, grants=("read", "write", "run")) as client:
        examples = client.call("of_catalog", section="examples")["data"]["rows"]
        case = next(row for row in examples if row["title"] == "Look angle report")
        fresh = client.call("of_new", revision=client.status()["revision"], **case["scenario"])
        client.preview(case["document"], fresh["revision"]).commit()
        job = client.wait(client.run({"id": "angles", "stepSeconds": 10}), timeout=45)
        frame = client.dataframe(job, count=40)
        evidence = frame.attrs["nebula"]
        assert not evidence["quality"], "Review exclusions and missing cells before validating the sample."
        percentiles = [5, 50, 95]
        stats = client.call("of_query", job=job["id"], column="el", percentiles=percentiles)
        check = client.wait(stats["data"], timeout=45)
        result = next(client.pages(check, 1))["summary"]
        assert result["column"]["dimensions"] == {"°": 1}
        actual = [row["value"] for row in result["stats"]["percentiles"]]
        np.testing.assert_allclose(actual, np.percentile(frame["el"], percentiles), rtol=0, atol=1e-10)
        return frame, result["stats"]


# %%
if __name__ == "__main__":
    observations, statistics = tracking()
    print(len(observations), "samples", statistics["percentiles"])
    print(observations.head())
